import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PlanFeature,
  Prisma,
  WalletTransactionType,
} from '@prisma/client';
import { buildPagination, omitUndefined } from '../../common/prisma-list';
import {
  assertTenantScopedAccess,
  tenantScopedQuery,
} from '../../common/tenant-scope';
import { TenantContext } from '../../common/types/authenticated-request';
import {
  calculateRechargePointBreakdown,
  MAX_WALLET_POINTS,
  rechargePointBudgetIsValid,
} from '../../common/wallet-points-policy';
import { PrismaService } from '../prisma/prisma.service';
import {
  AdjustWalletDto,
  CreateRechargePackageDto,
  ListPricingFeaturesDto,
  ListRechargePackagesDto,
  ListWalletsDto,
  ListWalletTransactionsDto,
  UpdatePricingFeatureDto,
  UpdatePricingFeaturesBatchDto,
  UpdateRechargePackageDto,
} from './dto/wallet-pricing.dto';
import { PaginatedBillingResponse } from './billing.types';

const LOW_BALANCE_THRESHOLD = 100;

interface WalletRow {
  id: string;
  appId: string;
  tenantId: string;
  balance: number;
  reservedBalance: number;
  version: number;
  lowBalanceThreshold: number;
  createdAt: Date;
  updatedAt: Date;
}

interface LockedWalletRow {
  balance: number;
  reservedBalance: number;
  version: number;
}

interface WalletListRow {
  walletId: string | null;
  appId: string;
  tenantId: string;
  tenantName: string;
  tenantStatus: string;
  contactName: string | null;
  email: string | null;
  balance: number;
  reservedBalance: number;
  availableBalance: number;
  version: number;
  lowBalanceThreshold: number;
  walletCreatedAt: Date | null;
  walletUpdatedAt: Date | null;
}

interface WalletMovementInput {
  appId: string;
  tenantId: string;
  type: WalletTransactionType;
  points: number;
  referenceType?: string;
  referenceId?: string;
  note?: string;
  idempotencyKey?: string;
  createdBy?: string;
}

@Injectable()
export class WalletPricingService {
  constructor(private readonly prisma: PrismaService) {}

  async wallets(
    query: ListWalletsDto,
    tenantContext?: TenantContext,
  ): Promise<PaginatedBillingResponse<unknown>> {
    const { page, pageSize, skip, take } = this.pagination(query);
    const scope = tenantScopedQuery(query, tenantContext);
    const search = query.search?.trim();
    const filters: Prisma.Sql[] = [Prisma.sql`t."deleted_at" IS NULL`];
    if (scope.appId) {
      filters.push(Prisma.sql`t."app_id" = ${scope.appId}`);
    }
    if (scope.tenantId) {
      filters.push(Prisma.sql`t."id" = ${scope.tenantId}`);
    }
    if (search) {
      const pattern = `%${search}%`;
      filters.push(Prisma.sql`(
        t."id" ILIKE ${pattern}
        OR t."name" ILIKE ${pattern}
        OR COALESCE(t."contact_name", '') ILIKE ${pattern}
        OR COALESCE(t."email", '') ILIKE ${pattern}
      )`);
    }
    const baseRows = Prisma.sql`
      SELECT
        w."id" AS "walletId",
        t."app_id" AS "appId",
        t."id" AS "tenantId",
        t."name" AS "tenantName",
        t."status"::text AS "tenantStatus",
        t."contact_name" AS "contactName",
        t."email" AS "email",
        COALESCE(w."balance", 0)::int AS "balance",
        COALESCE(w."reserved_balance", 0)::int AS "reservedBalance",
        (
          COALESCE(w."balance", 0) - COALESCE(w."reserved_balance", 0)
        )::int AS "availableBalance",
        COALESCE(w."version", 0)::int AS "version",
        COALESCE(w."low_balance_threshold", ${LOW_BALANCE_THRESHOLD})::int
          AS "lowBalanceThreshold",
        w."created_at" AS "walletCreatedAt",
        w."updated_at" AS "walletUpdatedAt",
        t."created_at" AS "tenantCreatedAt"
      FROM "tenants" t
      LEFT JOIN "tenant_wallets" w
        ON w."app_id" = t."app_id"
        AND w."tenant_id" = t."id"
      WHERE ${Prisma.join(filters, ' AND ')}
    `;
    const balanceFilter =
      query.lowBalance === true
        ? Prisma.sql`WHERE "availableBalance" <= "lowBalanceThreshold"`
        : query.lowBalance === false
          ? Prisma.sql`WHERE "availableBalance" > "lowBalanceThreshold"`
          : Prisma.empty;
    const [countRows, rows] = await Promise.all([
      this.prisma.$queryRaw<Array<{ total: number | bigint }>>(
        Prisma.sql`
          /* wallet-list-count */
          WITH "walletRows" AS (${baseRows})
          SELECT COUNT(*)::int AS "total"
          FROM "walletRows"
          ${balanceFilter}
        `,
      ),
      this.prisma.$queryRaw<WalletListRow[]>(
        Prisma.sql`
          /* wallet-list-items */
          WITH "walletRows" AS (${baseRows})
          SELECT *
          FROM "walletRows"
          ${balanceFilter}
          ORDER BY
            "availableBalance" ASC,
            "tenantCreatedAt" DESC,
            "tenantId" DESC
          LIMIT ${take}
          OFFSET ${skip}
        `,
      ),
    ]);
    const total = Number(countRows[0]?.total ?? 0);
    return {
      items: rows.map((row) => this.presentWalletListRow(row)),
      page,
      pageSize,
      total,
      hasMore: skip + rows.length < total,
    };
  }

  async tenantWallet(tenantId: string, tenantContext?: TenantContext) {
    const tenant = await this.findTenant(tenantId);
    assertTenantScopedAccess(
      { appId: tenant.appId, tenantId: tenant.id },
      tenantContext,
      'Wallet is outside current tenant context',
    );
    const wallet = await this.prisma.tenantWallet.findUnique({
      where: {
        appId_tenantId: {
          appId: tenant.appId,
          tenantId: tenant.id,
        },
      },
    });
    return this.presentWallet(wallet as WalletRow | null, tenant);
  }

  async walletTransactions(
    tenantId: string,
    query: ListWalletTransactionsDto,
    tenantContext?: TenantContext,
  ): Promise<PaginatedBillingResponse<unknown>> {
    const tenant = await this.findTenant(tenantId);
    assertTenantScopedAccess(
      { appId: tenant.appId, tenantId: tenant.id },
      tenantContext,
      'Wallet is outside current tenant context',
    );
    const { page, pageSize, skip, take } = this.pagination(query);
    const wallet = await this.prisma.tenantWallet.findUnique({
      where: {
        appId_tenantId: {
          appId: tenant.appId,
          tenantId: tenant.id,
        },
      },
      select: { id: true },
    });
    if (!wallet) return this.emptyPage(page, pageSize);

    const where: Prisma.WalletTransactionWhereInput = {
      walletId: wallet.id,
      appId: tenant.appId,
      tenantId: tenant.id,
      ...(query.type
        ? { type: query.type as WalletTransactionType }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.walletTransaction.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.walletTransaction.count({ where }),
    ]);
    return {
      items,
      page,
      pageSize,
      total,
      hasMore: skip + items.length < total,
    };
  }

  async adjustWallet(
    tenantId: string,
    body: AdjustWalletDto,
    tenantContext?: TenantContext,
  ) {
    this.assertWalletMovement(body);
    const tenant = await this.findTenant(tenantId);
    assertTenantScopedAccess(
      { appId: tenant.appId, tenantId: tenant.id },
      tenantContext,
      'Wallet is outside current tenant context',
    );
    const app = await this.prisma.app.findUnique({
      where: { id: tenant.appId },
      select: { id: true, deletedAt: true },
    });
    if (!app || app.deletedAt) {
      throw new BadRequestException('Cannot adjust a wallet for a deleted app');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const existingWallet = await tx.tenantWallet.findUnique({
          where: {
            appId_tenantId: {
              appId: tenant.appId,
              tenantId: tenant.id,
            },
          },
        });
        if (existingWallet) {
          const existingTransaction = await tx.walletTransaction.findUnique({
            where: {
              walletId_idempotencyKey: {
                walletId: existingWallet.id,
                idempotencyKey: body.idempotencyKey,
              },
            },
          });
          if (existingTransaction) {
            this.assertSameAdjustment(existingTransaction, body);
            return {
              transaction: existingTransaction,
              wallet: this.presentWallet(
                existingWallet as WalletRow,
                tenant,
              ),
              idempotent: true,
            };
          }
        }

        const movement = await this.applyWalletMovement(tx, {
          appId: tenant.appId,
          tenantId: tenant.id,
          type: 'adjustment',
          points: body.points,
          note: body.note.trim(),
          idempotencyKey: body.idempotencyKey,
          createdBy: tenantContext?.userId,
        });
        await tx.auditLog.create({
          data: {
            appId: tenant.appId,
            tenantId: tenant.id,
            userId: tenantContext?.userId,
            action: 'WALLET_ADJUST',
            resource: 'billing.wallet',
            resourceId: movement.transaction.id,
            after: {
              points: body.points,
              balanceBefore: movement.transaction.balanceBefore,
              balanceAfter: movement.transaction.balanceAfter,
              note: body.note.trim(),
              idempotencyKey: body.idempotencyKey,
            } as never,
          },
        });
        return {
          ...movement,
          wallet: this.presentWallet(movement.wallet, tenant),
          idempotent: false,
        };
      });
    } catch (error) {
      if (!this.isUniqueConstraintError(error)) throw error;
      const wallet = await this.prisma.tenantWallet.findUnique({
        where: {
          appId_tenantId: {
            appId: tenant.appId,
            tenantId: tenant.id,
          },
        },
      });
      const transaction = wallet
        ? await this.prisma.walletTransaction.findUnique({
            where: {
              walletId_idempotencyKey: {
                walletId: wallet.id,
                idempotencyKey: body.idempotencyKey,
              },
            },
          })
        : null;
      if (!wallet || !transaction) throw error;
      this.assertSameAdjustment(transaction, body);
      return {
        transaction,
        wallet: this.presentWallet(wallet as WalletRow, tenant),
        idempotent: true,
      };
    }
  }

  async rechargePackages(
    query: ListRechargePackagesDto,
    tenantContext?: TenantContext,
  ): Promise<PaginatedBillingResponse<unknown>> {
    const { page, pageSize, skip, take } = this.pagination(query);
    const scope = tenantScopedQuery(query, tenantContext);
    const search = query.search?.trim();
    const where: Prisma.RechargePackageWhereInput = {
      ...(scope.appId ? { appId: scope.appId } : {}),
      ...(query.status ? { status: query.status as never } : {}),
      ...(query.enabled !== undefined ? { enabled: query.enabled } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { note: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.rechargePackage.findMany({
        where,
        skip,
        take,
        orderBy: [
          { sortOrder: 'asc' },
          { amount: 'asc' },
          { createdAt: 'desc' },
        ],
      }),
      this.prisma.rechargePackage.count({ where }),
    ]);
    return {
      items: items.map((item) => this.presentRechargePackage(item)),
      page,
      pageSize,
      total,
      hasMore: skip + items.length < total,
    };
  }

  async createRechargePackage(
    body: CreateRechargePackageDto,
    tenantContext?: TenantContext,
  ) {
    assertTenantScopedAccess(
      { appId: body.appId, tenantId: undefined },
      tenantContext,
      'Recharge package is outside current app context',
    );
    await this.ensureActiveApp(body.appId);
    this.assertRechargePointBudget(
      body.basePoints,
      body.giftRate ?? 0,
    );
    try {
      const created = await this.prisma.rechargePackage.create({
        data: {
          appId: body.appId,
          name: body.name.trim(),
          amount: new Prisma.Decimal(body.amount),
          currency: body.currency ?? 'CNY',
          basePoints: body.basePoints,
          giftRate: new Prisma.Decimal(body.giftRate ?? 0),
          enabled: body.enabled ?? true,
          status: (body.status ?? 'active') as never,
          sortOrder: body.sortOrder ?? 0,
          note: body.note?.trim() || null,
        },
      });
      return this.presentRechargePackage(created);
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException(
          'A recharge package with this name already exists in the app',
        );
      }
      throw error;
    }
  }

  async updateRechargePackage(
    id: string,
    body: UpdateRechargePackageDto,
    tenantContext?: TenantContext,
  ) {
    if (!Object.values(body).some((value) => value !== undefined)) {
      throw new BadRequestException('At least one field must be updated');
    }
    const current = await this.prisma.rechargePackage.findUnique({
      where: { id },
    });
    if (!current) throw new NotFoundException('Recharge package not found');
    assertTenantScopedAccess(
      { appId: current.appId, tenantId: undefined },
      tenantContext,
      'Recharge package is outside current app context',
    );
    this.assertRechargePointBudget(
      body.basePoints ?? current.basePoints,
      body.giftRate ?? Number(current.giftRate),
    );
    try {
      const updated = await this.prisma.rechargePackage.update({
        where: { id },
        data: omitUndefined({
          name: body.name?.trim(),
          amount:
            body.amount === undefined
              ? undefined
              : new Prisma.Decimal(body.amount),
          currency: body.currency,
          basePoints: body.basePoints,
          giftRate:
            body.giftRate === undefined
              ? undefined
              : new Prisma.Decimal(body.giftRate),
          enabled: body.enabled,
          status: body.status as never,
          sortOrder: body.sortOrder,
          note: body.note === undefined ? undefined : body.note.trim() || null,
        }) as never,
      });
      return this.presentRechargePackage(updated);
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException(
          'A recharge package with this name already exists in the app',
        );
      }
      throw error;
    }
  }

  async pricingFeatures(
    query: ListPricingFeaturesDto,
    tenantContext?: TenantContext,
  ): Promise<PaginatedBillingResponse<unknown>> {
    const { page, pageSize, skip, take } = this.pagination(query);
    const scope = tenantScopedQuery(query, tenantContext);
    const plans = await this.prisma.plan.findMany({
      where: {
        ...(scope.appId ? { appId: scope.appId } : {}),
        ...(query.planId ? { id: query.planId } : {}),
      },
      select: { id: true, name: true, appId: true },
    });
    if (query.planId && !plans.length) {
      throw new NotFoundException('Plan not found in current app context');
    }
    if (!plans.length) return this.emptyPage(page, pageSize);

    const search = query.search?.trim();
    let featureIds: string[] | undefined;
    let matchedPlanIds: string[] | undefined;
    if (search) {
      const [features, matchedPlans] = await Promise.all([
        this.prisma.feature.findMany({
          where: {
            OR: [
              { featureKey: { contains: search, mode: 'insensitive' } },
              { name: { contains: search, mode: 'insensitive' } },
            ],
          },
          select: { id: true },
        }),
        this.prisma.plan.findMany({
          where: {
            id: { in: plans.map((plan) => plan.id) },
            name: { contains: search, mode: 'insensitive' },
          },
          select: { id: true },
        }),
      ]);
      featureIds = features.map((feature) => feature.id);
      matchedPlanIds = matchedPlans.map((plan) => plan.id);
      if (!featureIds.length && !matchedPlanIds.length) {
        return this.emptyPage(page, pageSize);
      }
    }

    const where: Prisma.PlanFeatureWhereInput = {
      planId: { in: plans.map((plan) => plan.id) },
      ...(search
        ? {
            AND: [
              {
                OR: [
                  ...(featureIds?.length
                    ? [{ featureId: { in: featureIds } }]
                    : []),
                  ...(matchedPlanIds?.length
                    ? [{ planId: { in: matchedPlanIds } }]
                    : []),
                ],
              },
            ],
          }
        : {}),
    };
    const [planFeatures, total] = await Promise.all([
      this.prisma.planFeature.findMany({
        where,
        skip,
        take,
        orderBy: [{ planId: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.planFeature.count({ where }),
    ]);
    const features = await this.prisma.feature.findMany({
      where: {
        id: { in: planFeatures.map((item) => item.featureId) },
      },
    });
    const planById = new Map(plans.map((plan) => [plan.id, plan]));
    const featureById = new Map(
      features.map((feature) => [feature.id, feature]),
    );
    return {
      items: planFeatures.map((item) => {
        const plan = planById.get(item.planId);
        const feature = featureById.get(item.featureId);
        return {
          ...item,
          planName: plan?.name,
          featureKey: feature?.featureKey,
          featureName: feature?.name,
          module: feature?.module,
        };
      }),
      page,
      pageSize,
      total,
      hasMore: skip + planFeatures.length < total,
    };
  }

  async updatePricingFeature(
    id: string,
    body: UpdatePricingFeatureDto,
    tenantContext?: TenantContext,
  ) {
    if (!Object.values(body).some((value) => value !== undefined)) {
      throw new BadRequestException('At least one pricing field must be updated');
    }
    this.assertNonNegativePoints(body.unitPricePoints, 'unitPricePoints');
    this.assertNonNegativePoints(
      body.advancedAddonPoints,
      'advancedAddonPoints',
    );
    const planFeature = await this.prisma.planFeature.findUnique({
      where: { id },
    });
    if (!planFeature) throw new NotFoundException('Plan feature not found');
    const plan = await this.prisma.plan.findUnique({
      where: { id: planFeature.planId },
    });
    if (!plan) throw new NotFoundException('Plan not found');
    assertTenantScopedAccess(
      { appId: plan.appId, tenantId: undefined },
      tenantContext,
      'Pricing row is outside current app context',
    );
    const pricingNote =
      body.pricingNote === undefined
        ? planFeature.pricingNote
        : body.pricingNote.trim() || null;
    this.assertPricingRule({
      unitPricePoints:
        body.unitPricePoints ?? planFeature.unitPricePoints,
      advancedAddonPoints:
        body.advancedAddonPoints ?? planFeature.advancedAddonPoints,
      pricingNote,
    });
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.planFeature.update({
        where: { id },
        data: omitUndefined({
          unitPricePoints: body.unitPricePoints,
          advancedAddonPoints: body.advancedAddonPoints,
          pricingNote:
            body.pricingNote === undefined
              ? undefined
              : body.pricingNote.trim() || null,
        }) as never,
      });
      await tx.auditLog.create({
        data: {
          appId: plan.appId,
          userId: tenantContext?.userId,
          action: 'PRICING_FEATURE_UPDATE',
          resource: 'billing.pricing_feature',
          resourceId: id,
          before: {
            unitPricePoints: planFeature.unitPricePoints,
            advancedAddonPoints: planFeature.advancedAddonPoints,
            pricingNote: planFeature.pricingNote,
          },
          after: {
            unitPricePoints: updated.unitPricePoints,
            advancedAddonPoints: updated.advancedAddonPoints,
            pricingNote: updated.pricingNote,
          },
        },
      });
      return updated;
    });
  }

  async updatePricingFeaturesBatch(
    body: UpdatePricingFeaturesBatchDto,
    tenantContext?: TenantContext,
  ) {
    const ids = body.items.map((item) => item.id);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException(
        'Pricing batch contains duplicate plan feature ids',
      );
    }
    const currentRows = await this.prisma.planFeature.findMany({
      where: { id: { in: ids } },
    });
    if (currentRows.length !== ids.length) {
      throw new NotFoundException(
        'One or more pricing rows were not found',
      );
    }
    const planIds = [...new Set(currentRows.map((item) => item.planId))];
    if (planIds.length !== 1) {
      throw new BadRequestException(
        'A pricing batch must belong to one plan',
      );
    }
    const plan = await this.prisma.plan.findUnique({
      where: { id: planIds[0] },
    });
    if (!plan) throw new NotFoundException('Plan not found');
    assertTenantScopedAccess(
      { appId: plan.appId, tenantId: undefined },
      tenantContext,
      'Pricing batch is outside current app context',
    );

    const currentById = new Map(
      currentRows.map((item) => [item.id, item]),
    );
    const updates = body.items.map((item) => {
      const current = currentById.get(item.id)!;
      const pricingNote = item.pricingNote?.trim() || null;
      this.assertPricingRule({
        unitPricePoints: item.unitPricePoints,
        advancedAddonPoints: item.advancedAddonPoints,
        pricingNote,
      });
      return {
        id: item.id,
        before: {
          unitPricePoints: current.unitPricePoints,
          advancedAddonPoints: current.advancedAddonPoints,
          pricingNote: current.pricingNote,
        },
        data: {
          unitPricePoints: item.unitPricePoints,
          advancedAddonPoints: item.advancedAddonPoints,
          pricingNote,
        },
      };
    });

    const updatedRows = await this.prisma.$transaction(async (tx) => {
      const rows: PlanFeature[] = [];
      for (const update of updates) {
        rows.push(
          await tx.planFeature.update({
            where: { id: update.id },
            data: update.data as never,
          }),
        );
      }
      await tx.auditLog.create({
        data: {
          appId: plan.appId,
          userId: tenantContext?.userId,
          action: 'PRICING_FEATURES_BATCH_UPDATE',
          resource: 'billing.plan',
          resourceId: plan.id,
          before: {
            items: updates.map((item) => ({
              id: item.id,
              ...item.before,
            })),
          } as never,
          after: {
            items: rows.map((row) => ({
              id: row.id,
              unitPricePoints: row.unitPricePoints,
              advancedAddonPoints: row.advancedAddonPoints,
              pricingNote: row.pricingNote,
            })),
          } as never,
        },
      });
      return rows;
    });
    const features = await this.prisma.feature.findMany({
      where: {
        id: { in: updatedRows.map((item) => item.featureId) },
      },
    });
    const featureById = new Map(
      features.map((feature) => [feature.id, feature]),
    );
    return {
      updated: updatedRows.length,
      items: updatedRows.map((row) => {
        const feature = featureById.get(row.featureId);
        return {
          ...row,
          planName: plan.name,
          featureKey: feature?.featureKey,
          featureName: feature?.name,
          module: feature?.module,
        };
      }),
    };
  }

  private async applyWalletMovement(
    tx: Prisma.TransactionClient,
    input: WalletMovementInput,
  ) {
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
        lowBalanceThreshold: LOW_BALANCE_THRESHOLD,
      },
    });
    const [locked] = await tx.$queryRaw<LockedWalletRow[]>(
      Prisma.sql`
        UPDATE "tenant_wallets"
        SET
          "balance" = "balance" + ${input.points},
          "version" = "version" + 1,
          "updated_at" = CURRENT_TIMESTAMP
        WHERE "id" = ${wallet.id}
          AND ("balance" + ${input.points}) BETWEEN 0 AND ${MAX_WALLET_POINTS}
          AND ("balance" + ${input.points}) >= "reserved_balance"
        RETURNING
          "balance"::int AS "balance",
          "reserved_balance"::int AS "reservedBalance",
          "version"::int AS "version"
      `,
    );
    if (!locked) {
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
      throw new BadRequestException(
        'Wallet unreserved balance is insufficient',
      );
    }
    const balanceAfter = Number(locked.balance);
    const balanceBefore = balanceAfter - input.points;
    const transaction = await tx.walletTransaction.create({
      data: {
        walletId: wallet.id,
        appId: input.appId,
        tenantId: input.tenantId,
        type: input.type,
        points: input.points,
        balanceBefore,
        balanceAfter,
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
        balance: balanceAfter,
        reservedBalance: Number(locked.reservedBalance),
        version: Number(locked.version),
        updatedAt: new Date(),
      } as WalletRow,
    };
  }

  private async findTenant(id: string) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id } });
    if (!tenant || tenant.deletedAt) throw new NotFoundException('Tenant not found');
    return tenant;
  }

  private async ensureActiveApp(appId: string) {
    const app = await this.prisma.app.findUnique({ where: { id: appId } });
    if (!app || app.deletedAt) throw new NotFoundException('App not found');
    if (app.status !== 'active') {
      throw new BadRequestException('App is not active');
    }
  }

  private presentWalletListRow(row: WalletListRow) {
    const balance = Number(row.balance);
    const reservedBalance = Number(row.reservedBalance);
    const availableBalance = balance - reservedBalance;
    const lowBalanceThreshold = Number(row.lowBalanceThreshold);
    return {
      id: row.walletId,
      appId: row.appId,
      tenantId: row.tenantId,
      tenantName: row.tenantName,
      tenantStatus: row.tenantStatus,
      contactName: row.contactName,
      email: row.email,
      balance,
      reservedBalance,
      availableBalance,
      version: Number(row.version),
      lowBalanceThreshold,
      isLowBalance: availableBalance <= lowBalanceThreshold,
      createdAt: row.walletCreatedAt,
      updatedAt: row.walletUpdatedAt,
    };
  }

  private presentWallet(
    wallet: WalletRow | null,
    tenant?: {
      id: string;
      appId?: string;
      name?: string;
      status?: string;
      contactName?: string | null;
      email?: string | null;
    } | null,
  ) {
    const threshold =
      wallet?.lowBalanceThreshold ?? LOW_BALANCE_THRESHOLD;
    const balance = Number(wallet?.balance ?? 0);
    return {
      id: wallet?.id ?? null,
      appId: wallet?.appId ?? tenant?.appId,
      tenantId: wallet?.tenantId ?? tenant?.id,
      tenantName: tenant?.name,
      tenantStatus: tenant?.status,
      contactName: tenant?.contactName,
      email: tenant?.email,
      balance,
      reservedBalance: Number(wallet?.reservedBalance ?? 0),
      availableBalance:
        balance - Number(wallet?.reservedBalance ?? 0),
      version: wallet?.version ?? 0,
      lowBalanceThreshold: threshold,
      isLowBalance:
        balance - Number(wallet?.reservedBalance ?? 0) <= threshold,
      createdAt: wallet?.createdAt,
      updatedAt: wallet?.updatedAt,
    };
  }

  private presentRechargePackage(
    item: {
      id: string;
      appId: string;
      name: string;
      amount: Prisma.Decimal;
      currency: string;
      basePoints: number;
      giftRate: Prisma.Decimal;
      enabled: boolean;
      status: string;
      sortOrder: number;
      note: string | null;
      createdAt: Date;
      updatedAt: Date;
    },
  ) {
    const giftRate = Number(item.giftRate);
    const { giftPoints, totalPoints } =
      calculateRechargePointBreakdown(item.basePoints, giftRate);
    return {
      ...item,
      amount: Number(item.amount),
      giftRate,
      giftPoints,
      totalPoints,
    };
  }

  private assertWalletMovement(body: AdjustWalletDto) {
    if (
      !Number.isSafeInteger(body.points) ||
      body.points === 0 ||
      Math.abs(body.points) > MAX_WALLET_POINTS
    ) {
      throw new BadRequestException(
        `Wallet adjustment points must be a non-zero safe integer within ${MAX_WALLET_POINTS}`,
      );
    }
    if (body.note.trim().length < 3) {
      throw new BadRequestException('Wallet adjustment note is required');
    }
  }

  private assertRechargePointBudget(
    basePoints: number,
    giftRate: number,
  ) {
    if (!rechargePointBudgetIsValid(basePoints, giftRate)) {
      throw new BadRequestException({
        code: 'RECHARGE_POINT_LIMIT_EXCEEDED',
        message: `Recharge package total points must not exceed ${MAX_WALLET_POINTS}`,
      });
    }
  }

  private assertSameAdjustment(
    transaction: {
      type: WalletTransactionType;
      points: number;
      note: string | null;
    },
    body: AdjustWalletDto,
  ) {
    if (
      transaction.type !== 'adjustment' ||
      transaction.points !== body.points ||
      transaction.note !== body.note.trim()
    ) {
      throw new ConflictException(
        'Idempotency key was already used with different adjustment data',
      );
    }
  }

  private assertNonNegativePoints(value: number | undefined, field: string) {
    if (
      value !== undefined &&
      (!Number.isSafeInteger(value) || value < 0)
    ) {
      throw new BadRequestException(`${field} must be a non-negative integer`);
    }
  }

  private assertPricingRule(input: {
    unitPricePoints: number;
    advancedAddonPoints: number;
    pricingNote: string | null;
  }) {
    this.assertNonNegativePoints(input.unitPricePoints, 'unitPricePoints');
    this.assertNonNegativePoints(
      input.advancedAddonPoints,
      'advancedAddonPoints',
    );
    if (
      (input.unitPricePoints > 0 || input.advancedAddonPoints > 0) &&
      !input.pricingNote?.trim()
    ) {
      throw new BadRequestException(
        'A charged feature requires a pricing note',
      );
    }
  }

  private pagination(query: { page?: number; pageSize?: number }) {
    const page = Math.max(1, Number(query.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 20)));
    const { skip, take } = buildPagination({ page, pageSize });
    return { page, pageSize, skip, take };
  }

  private emptyPage(page: number, pageSize: number) {
    return {
      items: [],
      page,
      pageSize,
      total: 0,
      hasMore: false,
    };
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
