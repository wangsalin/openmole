import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  WalletReservationStatus,
  WalletTransactionType,
} from '@prisma/client';
import { MAX_WALLET_POINTS } from '../../common/wallet-points-policy';
import { PrismaService } from '../prisma/prisma.service';
import { UsageMaintenanceScope } from './usage.types';

export interface ReserveWalletPointsInput {
  appId: string;
  tenantId: string;
  points: number;
  idempotencyKey: string;
  referenceType?: string;
  referenceId?: string;
  createdBy?: string;
  expiresAt?: Date;
}

export interface CreditWalletPointsInput {
  appId: string;
  tenantId: string;
  points: number;
  type: 'gift' | 'recharge' | 'refund';
  idempotencyKey: string;
  referenceType?: string;
  referenceId?: string;
  note?: string;
  createdBy?: string;
}

export interface ReverseWalletPointsInput {
  appId: string;
  tenantId: string;
  points: number;
  idempotencyKey: string;
  referenceType?: string;
  referenceId?: string;
  note?: string;
  createdBy?: string;
}

export interface WalletPointReservation {
  reservationId: string;
  walletId: string;
  appId: string;
  tenantId: string;
  points: number;
  status: WalletReservationStatus;
  expiresAt?: Date | null;
}

export type ReserveWalletPointsResult =
  | {
      reserved: true;
      reservation: WalletPointReservation;
      availableBalance: number;
      idempotent: boolean;
    }
  | {
      reserved: false;
      reason:
        | 'insufficient_wallet_points'
        | 'reservation_released'
        | 'reservation_confirmed'
        | 'reservation_expired';
      availableBalance: number;
    };

interface WalletAccountingRow {
  balance: number;
  reservedBalance: number;
  version: number;
}

interface WalletRefundAccountingRow extends WalletAccountingRow {
  recoveredPoints: number;
  balanceBefore: number;
}

@Injectable()
export class WalletPointsService {
  private readonly logger = new Logger(WalletPointsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async creditPoints(input: CreditWalletPointsInput) {
    try {
      return await this.prisma.$transaction((tx) =>
        this.creditPointsInTransaction(tx, input),
      );
    } catch (error) {
      if (!this.isUniqueConstraintError(error)) throw error;
      const wallet = await this.prisma.tenantWallet.findUnique({
        where: {
          appId_tenantId: {
            appId: input.appId,
            tenantId: input.tenantId,
          },
        },
      });
      const transaction = wallet
        ? await this.prisma.walletTransaction.findUnique({
            where: {
              walletId_idempotencyKey: {
                walletId: wallet.id,
                idempotencyKey: input.idempotencyKey,
              },
            },
          })
        : null;
      if (!wallet || !transaction) throw error;
      this.assertSameCredit(transaction, input);
      return {
        transaction,
        wallet,
        idempotent: true,
      };
    }
  }

  async creditPointsInTransaction(
    tx: Prisma.TransactionClient,
    input: CreditWalletPointsInput,
  ) {
    if (
      !Number.isSafeInteger(input.points) ||
      input.points <= 0 ||
      input.points > MAX_WALLET_POINTS
    ) {
      throw new BadRequestException(
        `Wallet credit points must be a positive safe integer within ${MAX_WALLET_POINTS}`,
      );
    }
    if (input.idempotencyKey.trim().length < 8) {
      throw new BadRequestException('Wallet credit idempotency key is required');
    }
    const wallet = await tx.tenantWallet.upsert({
      where: {
        appId_tenantId: {
          appId: input.appId,
          tenantId: input.tenantId,
        },
      },
      update: {},
      create: {
        appId: input.appId,
        tenantId: input.tenantId,
        balance: 0,
        reservedBalance: 0,
      },
    });
    const existing = await tx.walletTransaction.findUnique({
      where: {
        walletId_idempotencyKey: {
          walletId: wallet.id,
          idempotencyKey: input.idempotencyKey,
        },
      },
    });
    if (existing) {
      this.assertSameCredit(existing, input);
      return {
        transaction: existing,
        wallet,
        idempotent: true,
      };
    }
    const [accounting] = await tx.$queryRaw<WalletAccountingRow[]>(
      Prisma.sql`
        UPDATE "tenant_wallets"
        SET
          "balance" = "balance" + ${input.points},
          "version" = "version" + 1,
          "updated_at" = CURRENT_TIMESTAMP
        WHERE "id" = ${wallet.id}
          AND ("balance" + ${input.points}) <= ${MAX_WALLET_POINTS}
        RETURNING
          "balance"::int AS "balance",
          "reserved_balance"::int AS "reservedBalance",
          "version"::int AS "version"
      `,
    );
    if (!accounting) {
      const current = await tx.tenantWallet.findUnique({
        where: { id: wallet.id },
        select: { balance: true },
      });
      if (
        current &&
        Number(current.balance) + input.points > MAX_WALLET_POINTS
      ) {
        throw new BadRequestException({
          code: 'WALLET_POINT_LIMIT_EXCEEDED',
          message: `Wallet balance cannot exceed ${MAX_WALLET_POINTS} points`,
        });
      }
      throw new ConflictException('Wallet credit failed');
    }
    const transaction = await tx.walletTransaction.create({
      data: {
        walletId: wallet.id,
        appId: input.appId,
        tenantId: input.tenantId,
        type: input.type,
        points: input.points,
        balanceBefore: Number(accounting.balance) - input.points,
        balanceAfter: Number(accounting.balance),
        referenceType: input.referenceType,
        referenceId: input.referenceId,
        note: input.note,
        idempotencyKey: input.idempotencyKey,
        createdBy: input.createdBy,
      },
    });
    return {
      transaction,
      wallet: {
        ...wallet,
        balance: Number(accounting.balance),
        reservedBalance: Number(accounting.reservedBalance),
        version: Number(accounting.version),
      },
      idempotent: false,
    };
  }

  async reversePoints(input: ReverseWalletPointsInput) {
    return this.prisma.$transaction((tx) =>
      this.reversePointsInTransaction(tx, input),
    );
  }

  async reversePointsInTransaction(
    tx: Prisma.TransactionClient,
    input: ReverseWalletPointsInput,
  ) {
    if (
      !Number.isSafeInteger(input.points) ||
      input.points <= 0 ||
      input.points > MAX_WALLET_POINTS
    ) {
      throw new BadRequestException(
        `Wallet refund points must be a positive safe integer within ${MAX_WALLET_POINTS}`,
      );
    }
    if (input.idempotencyKey.trim().length < 8) {
      throw new BadRequestException('Wallet refund idempotency key is required');
    }
    const wallet = await tx.tenantWallet.upsert({
      where: {
        appId_tenantId: {
          appId: input.appId,
          tenantId: input.tenantId,
        },
      },
      update: {},
      create: {
        appId: input.appId,
        tenantId: input.tenantId,
        balance: 0,
        reservedBalance: 0,
      },
    });
    const existing = await tx.walletTransaction.findUnique({
      where: {
        walletId_idempotencyKey: {
          walletId: wallet.id,
          idempotencyKey: input.idempotencyKey,
        },
      },
    });
    if (existing) {
      this.assertSameReversal(existing, input);
      const recoveredPoints = Math.max(0, -existing.points);
      return {
        transaction: existing,
        wallet,
        recoveredPoints,
        outstandingPoints: Math.max(0, input.points - recoveredPoints),
        idempotent: true,
      };
    }

    const [accounting] = await tx.$queryRaw<WalletRefundAccountingRow[]>(
      Prisma.sql`
        WITH "accounting" AS (
          SELECT
            "id",
            "balance",
            "reserved_balance",
            LEAST(
              ${input.points},
              GREATEST("balance" - "reserved_balance", 0)
            )::int AS "recoveredPoints",
            "balance"::int AS "balanceBefore"
          FROM "tenant_wallets"
          WHERE "id" = ${wallet.id}
          FOR UPDATE
        ),
        "updated" AS (
          UPDATE "tenant_wallets" AS "wallet"
          SET
            "balance" = "wallet"."balance" - "accounting"."recoveredPoints",
            "version" = "wallet"."version" + 1,
            "updated_at" = CURRENT_TIMESTAMP
          FROM "accounting"
          WHERE "wallet"."id" = "accounting"."id"
          RETURNING
            "wallet"."balance",
            "wallet"."reserved_balance",
            "wallet"."version",
            "accounting"."recoveredPoints",
            "accounting"."balanceBefore"
        )
        SELECT
          "balance"::int AS "balance",
          "reserved_balance"::int AS "reservedBalance",
          "version"::int AS "version",
          "recoveredPoints"::int AS "recoveredPoints",
          "balanceBefore"::int AS "balanceBefore"
        FROM "updated"
      `,
    );
    if (!accounting) {
      throw new ConflictException('Wallet refund accounting failed');
    }

    const recoveredPoints = Number(accounting.recoveredPoints);
    const outstandingPoints = input.points - recoveredPoints;
    const transaction =
      recoveredPoints > 0
        ? await tx.walletTransaction.create({
            data: {
              walletId: wallet.id,
              appId: input.appId,
              tenantId: input.tenantId,
              type: WalletTransactionType.refund,
              points: -recoveredPoints,
              balanceBefore: Number(accounting.balanceBefore),
              balanceAfter: Number(accounting.balance),
              referenceType: input.referenceType,
              referenceId: input.referenceId,
              note: input.note,
              idempotencyKey: input.idempotencyKey,
              createdBy: input.createdBy,
            },
          })
        : null;
    return {
      transaction,
      wallet: {
        ...wallet,
        balance: Number(accounting.balance),
        reservedBalance: Number(accounting.reservedBalance),
        version: Number(accounting.version),
      },
      recoveredPoints,
      outstandingPoints,
      idempotent: false,
    };
  }

  async reservePoints(
    rawInput: ReserveWalletPointsInput,
  ): Promise<ReserveWalletPointsResult> {
    const input = this.normalizeReservationInput(rawInput);
    this.assertReservationInput(input);
    try {
      return await this.prisma.$transaction((tx) =>
        this.reservePointsInTransaction(tx, input),
      );
    } catch (error) {
      if (!this.isUniqueConstraintError(error)) throw error;
      const wallet = await this.prisma.tenantWallet.findUnique({
        where: {
          appId_tenantId: {
            appId: input.appId,
            tenantId: input.tenantId,
          },
        },
      });
      const reservation = wallet
        ? await this.prisma.walletReservation.findUnique({
            where: {
              walletId_idempotencyKey: {
                walletId: wallet.id,
                idempotencyKey: input.idempotencyKey,
              },
            },
          })
        : null;
      if (!wallet || !reservation) throw error;
      this.assertSameReservation(reservation, input);
      if (
        reservation.status === 'reserved' &&
        reservation.expiresAt &&
        reservation.expiresAt.getTime() <= Date.now()
      ) {
        try {
          const released = await this.releaseReservation(reservation.id);
          const currentWallet =
            'availableBalance' in released
              ? null
              : await this.prisma.tenantWallet.findUnique({
                  where: { id: reservation.walletId },
                  select: { balance: true, reservedBalance: true },
                });
          return {
            reserved: false,
            reason: 'reservation_expired',
            availableBalance:
              'availableBalance' in released
                ? (released.availableBalance ?? 0)
                : currentWallet
                  ? Number(currentWallet.balance) -
                    Number(currentWallet.reservedBalance)
                  : 0,
          };
        } catch (releaseError) {
          if (!(releaseError instanceof ConflictException)) {
            throw releaseError;
          }
        }
      }
      const availableBalance =
        Number(wallet.balance) - Number(wallet.reservedBalance);
      if (reservation.status === 'released') {
        return {
          reserved: false,
          reason: 'reservation_released',
          availableBalance,
        };
      }
      if (reservation.status === 'confirmed') {
        return {
          reserved: false,
          reason: 'reservation_confirmed',
          availableBalance,
        };
      }
      return {
        reserved: true,
        reservation: this.presentReservation(reservation),
        availableBalance,
        idempotent: true,
      };
    }
  }

  async confirmReservation(id: string) {
    return this.prisma.$transaction((tx) =>
      this.confirmReservationInTransaction(tx, id),
    );
  }

  async confirmReservationInTransaction(
    tx: Prisma.TransactionClient,
    id: string,
  ) {
    const reservation = await tx.walletReservation.findUnique({
      where: { id },
    });
    if (!reservation) throw new NotFoundException('Wallet reservation not found');
    if (reservation.status === 'confirmed') {
      const transaction = await tx.walletTransaction.findUnique({
        where: {
          walletId_idempotencyKey: {
            walletId: reservation.walletId,
            idempotencyKey: `wallet-reservation:${reservation.id}`,
          },
        },
      });
      return {
        reservation: this.presentReservation(reservation),
        transaction,
        idempotent: true,
      };
    }
    if (reservation.status === 'released') {
      throw new ConflictException('Wallet reservation was already released');
    }
    if (
      reservation.expiresAt &&
      reservation.expiresAt.getTime() <= Date.now()
    ) {
      throw new ConflictException({
        code: 'WALLET_RESERVATION_EXPIRED',
        message: 'Wallet reservation expired before confirmation',
      });
    }

    const claimed = await tx.walletReservation.updateMany({
      where: { id: reservation.id, status: 'reserved' },
      data: {
        status: 'confirmed',
        confirmedAt: new Date(),
      },
    });
    if (claimed.count !== 1) {
      const current = await tx.walletReservation.findUnique({
        where: { id: reservation.id },
      });
      if (current?.status === 'confirmed') {
        const transaction = await tx.walletTransaction.findUnique({
          where: {
            walletId_idempotencyKey: {
              walletId: current.walletId,
              idempotencyKey: `wallet-reservation:${current.id}`,
            },
          },
        });
        return {
          reservation: this.presentReservation(current),
          transaction,
          idempotent: true,
        };
      }
      throw new ConflictException('Wallet reservation state changed concurrently');
    }
    const [wallet] = await tx.$queryRaw<WalletAccountingRow[]>(
      Prisma.sql`
        UPDATE "tenant_wallets"
        SET
          "balance" = "balance" - ${reservation.points},
          "reserved_balance" = "reserved_balance" - ${reservation.points},
          "version" = "version" + 1,
          "updated_at" = CURRENT_TIMESTAMP
        WHERE "id" = ${reservation.walletId}
          AND "balance" >= ${reservation.points}
          AND "reserved_balance" >= ${reservation.points}
        RETURNING
          "balance"::int AS "balance",
          "reserved_balance"::int AS "reservedBalance",
          "version"::int AS "version"
      `,
    );
    if (!wallet) {
      throw new ConflictException('Wallet reservation accounting is inconsistent');
    }
    const transaction = await tx.walletTransaction.create({
      data: {
        walletId: reservation.walletId,
        appId: reservation.appId,
        tenantId: reservation.tenantId,
        type: WalletTransactionType.usage,
        points: -reservation.points,
        balanceBefore: Number(wallet.balance) + reservation.points,
        balanceAfter: Number(wallet.balance),
        referenceType: reservation.referenceType,
        referenceId: reservation.referenceId,
        note: 'Metered feature usage',
        idempotencyKey: `wallet-reservation:${reservation.id}`,
        createdBy: reservation.createdBy,
      },
    });
    await tx.auditLog.create({
      data: {
        appId: reservation.appId,
        tenantId: reservation.tenantId,
        userId: reservation.createdBy,
        action: 'WALLET_USAGE_CONFIRM',
        resource: 'billing.wallet',
        resourceId: transaction.id,
        after: {
          reservationId: reservation.id,
          points: reservation.points,
          balanceBefore: transaction.balanceBefore,
          balanceAfter: transaction.balanceAfter,
          referenceType: reservation.referenceType,
          referenceId: reservation.referenceId,
        } as never,
      },
    });
    return {
      reservation: this.presentReservation({
        ...reservation,
        status: 'confirmed',
      }),
      transaction,
      idempotent: false,
    };
  }

  async releaseReservation(id: string) {
    return this.prisma.$transaction((tx) =>
      this.releaseReservationInTransaction(tx, id),
    );
  }

  async releaseReservationInTransaction(
    tx: Prisma.TransactionClient,
    id: string,
  ) {
    const reservation = await tx.walletReservation.findUnique({
      where: { id },
    });
    if (!reservation) {
      throw new NotFoundException('Wallet reservation not found');
    }
    if (reservation.status === 'released') {
      return {
        reservation: this.presentReservation(reservation),
        idempotent: true,
      };
    }
    if (reservation.status === 'confirmed') {
      throw new ConflictException('Wallet reservation was already confirmed');
    }
    const claimed = await tx.walletReservation.updateMany({
      where: { id: reservation.id, status: 'reserved' },
      data: {
        status: 'released',
        releasedAt: new Date(),
      },
    });
    if (claimed.count !== 1) {
      const current = await tx.walletReservation.findUnique({
        where: { id: reservation.id },
      });
      if (current?.status === 'released') {
        return {
          reservation: this.presentReservation(current),
          idempotent: true,
        };
      }
      throw new ConflictException(
        'Wallet reservation state changed concurrently',
      );
    }
    const [wallet] = await tx.$queryRaw<WalletAccountingRow[]>(
      Prisma.sql`
        UPDATE "tenant_wallets"
        SET
          "reserved_balance" = "reserved_balance" - ${reservation.points},
          "version" = "version" + 1,
          "updated_at" = CURRENT_TIMESTAMP
        WHERE "id" = ${reservation.walletId}
          AND "reserved_balance" >= ${reservation.points}
        RETURNING
          "balance"::int AS "balance",
          "reserved_balance"::int AS "reservedBalance",
          "version"::int AS "version"
      `,
    );
    if (!wallet) {
      throw new ConflictException(
        'Wallet reservation accounting is inconsistent',
      );
    }
    return {
      reservation: this.presentReservation({
        ...reservation,
        status: 'released',
      }),
      availableBalance:
        Number(wallet.balance) - Number(wallet.reservedBalance),
      idempotent: false,
    };
  }

  async cleanupExpiredReservations(
    limit = 50,
    scope: UsageMaintenanceScope = {},
  ) {
    const now = new Date();
    const reservations = await this.prisma.walletReservation.findMany({
      where: {
        status: 'reserved',
        expiresAt: { lte: now },
        ...(scope.appId ? { appId: scope.appId } : {}),
        ...(scope.tenantId ? { tenantId: scope.tenantId } : {}),
      },
      select: { id: true },
      orderBy: { expiresAt: 'asc' },
      take: Math.min(Math.max(limit, 1), 200),
    });
    let released = 0;
    let failed = 0;
    for (const reservation of reservations) {
      try {
        const result = await this.prisma.$transaction((tx) =>
          this.releaseReservationInTransaction(tx, reservation.id),
        );
        if (!result.idempotent) {
          released += 1;
        }
      } catch (error) {
        if (error instanceof ConflictException) continue;
        failed += 1;
        this.logger.warn(
          `Expired wallet reservation ${reservation.id} could not be released`,
        );
      }
    }
    return { scanned: reservations.length, released, failed };
  }

  async reservePointsInTransaction(
    tx: Prisma.TransactionClient,
    rawInput: ReserveWalletPointsInput,
  ): Promise<ReserveWalletPointsResult> {
    const input = this.normalizeReservationInput(rawInput);
    this.assertReservationInput(input);
    const wallet = await tx.tenantWallet.upsert({
      where: {
        appId_tenantId: {
          appId: input.appId,
          tenantId: input.tenantId,
        },
      },
      update: {},
      create: {
        appId: input.appId,
        tenantId: input.tenantId,
        balance: 0,
        reservedBalance: 0,
      },
    });
    const existing = await tx.walletReservation.findUnique({
      where: {
        walletId_idempotencyKey: {
          walletId: wallet.id,
          idempotencyKey: input.idempotencyKey,
        },
      },
    });
    if (existing) {
      this.assertSameReservation(existing, input);
      if (
        existing.status === 'reserved' &&
        existing.expiresAt &&
        existing.expiresAt.getTime() <= Date.now()
      ) {
        await this.releaseReservationInTransaction(tx, existing.id);
        return {
          reserved: false,
          reason: 'reservation_expired',
          availableBalance: await this.availableBalanceInTransaction(
            tx,
            wallet.id,
          ),
        };
      }
      const availableBalance =
        Number(wallet.balance) - Number(wallet.reservedBalance);
      if (existing.status === 'released') {
        return {
          reserved: false,
          reason: 'reservation_released',
          availableBalance,
        };
      }
      if (existing.status === 'confirmed') {
        return {
          reserved: false,
          reason: 'reservation_confirmed',
          availableBalance,
        };
      }
      return {
        reserved: true,
        reservation: this.presentReservation(existing),
        availableBalance,
        idempotent: true,
      };
    }
    const [accounting] = await tx.$queryRaw<WalletAccountingRow[]>(
      Prisma.sql`
        UPDATE "tenant_wallets"
        SET
          "reserved_balance" = "reserved_balance" + ${input.points},
          "version" = "version" + 1,
          "updated_at" = CURRENT_TIMESTAMP
        WHERE "id" = ${wallet.id}
          AND ("balance" - "reserved_balance") >= ${input.points}
        RETURNING
          "balance"::int AS "balance",
          "reserved_balance"::int AS "reservedBalance",
          "version"::int AS "version"
      `,
    );
    if (!accounting) {
      return {
        reserved: false,
        reason: 'insufficient_wallet_points',
        availableBalance:
          Number(wallet.balance) - Number(wallet.reservedBalance),
      };
    }
    const reservation = await tx.walletReservation.create({
      data: {
        walletId: wallet.id,
        appId: input.appId,
        tenantId: input.tenantId,
        points: input.points,
        status: 'reserved',
        idempotencyKey: input.idempotencyKey,
        referenceType: input.referenceType,
        referenceId: input.referenceId,
        createdBy: input.createdBy,
        expiresAt: input.expiresAt,
      },
    });
    return {
      reserved: true,
      reservation: this.presentReservation(reservation),
      availableBalance:
        Number(accounting.balance) - Number(accounting.reservedBalance),
      idempotent: false,
    };
  }

  private presentReservation(reservation: {
    id: string;
    walletId: string;
    appId: string;
    tenantId: string;
    points: number;
    status: WalletReservationStatus;
    expiresAt?: Date | null;
  }): WalletPointReservation {
    return {
      reservationId: reservation.id,
      walletId: reservation.walletId,
      appId: reservation.appId,
      tenantId: reservation.tenantId,
      points: reservation.points,
      status: reservation.status,
      expiresAt: reservation.expiresAt,
    };
  }

  private async availableBalanceInTransaction(
    tx: Pick<Prisma.TransactionClient, 'tenantWallet'>,
    walletId: string,
  ) {
    const wallet = await tx.tenantWallet.findUnique({
      where: { id: walletId },
      select: { balance: true, reservedBalance: true },
    });
    return wallet
      ? Number(wallet.balance) - Number(wallet.reservedBalance)
      : 0;
  }

  private assertReservationInput(input: ReserveWalletPointsInput) {
    if (
      !Number.isSafeInteger(input.points) ||
      input.points <= 0 ||
      input.points > MAX_WALLET_POINTS
    ) {
      throw new BadRequestException(
        `Wallet reservation points must be a positive safe integer within ${MAX_WALLET_POINTS}`,
      );
    }
    if (input.idempotencyKey.trim().length < 8) {
      throw new BadRequestException('Wallet reservation idempotency key is required');
    }
    if (!input.expiresAt || input.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException(
        'Wallet reservation expiry must be in the future',
      );
    }
  }

  private normalizeReservationInput(
    input: ReserveWalletPointsInput,
  ): ReserveWalletPointsInput {
    return {
      ...input,
      expiresAt:
        input.expiresAt ?? new Date(Date.now() + 5 * 60 * 1000),
    };
  }

  private assertSameReservation(
    reservation: {
      points: number;
      referenceType: string | null;
      referenceId: string | null;
    },
    input: ReserveWalletPointsInput,
  ) {
    if (
      reservation.points !== input.points ||
      reservation.referenceType !== (input.referenceType ?? null) ||
      reservation.referenceId !== (input.referenceId ?? null)
    ) {
      throw new ConflictException(
        'Wallet reservation idempotency key was reused with different data',
      );
    }
  }

  private assertSameCredit(
    transaction: {
      type: WalletTransactionType;
      points: number;
      referenceType: string | null;
      referenceId: string | null;
    },
    input: CreditWalletPointsInput,
  ) {
    if (
      transaction.type !== input.type ||
      transaction.points !== input.points ||
      transaction.referenceType !== (input.referenceType ?? null) ||
      transaction.referenceId !== (input.referenceId ?? null)
    ) {
      throw new ConflictException(
        'Wallet credit idempotency key was reused with different data',
      );
    }
  }

  private assertSameReversal(
    transaction: {
      type: WalletTransactionType;
      points: number;
      referenceType: string | null;
      referenceId: string | null;
    },
    input: ReverseWalletPointsInput,
  ) {
    if (
      transaction.type !== WalletTransactionType.refund ||
      transaction.points >= 0 ||
      transaction.referenceType !== (input.referenceType ?? null) ||
      transaction.referenceId !== (input.referenceId ?? null)
    ) {
      throw new ConflictException(
        'Wallet refund idempotency key was reused with different data',
      );
    }
  }

  private isUniqueConstraintError(error: unknown) {
    return Boolean(
      error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code?: string }).code === 'P2002',
    );
  }
}
