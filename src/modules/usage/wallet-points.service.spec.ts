import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WalletReservationStatus } from '@prisma/client';
import { MAX_WALLET_POINTS } from '../../common/wallet-points-policy';
import { WalletPointsService } from './wallet-points.service';

function createHarness(balance = 100) {
  const state = {
    balance,
    reservedBalance: 0,
    version: 0,
    reservations: [] as Array<Record<string, unknown>>,
    transactions: [] as Array<Record<string, unknown>>,
    audits: [] as Array<Record<string, unknown>>,
  };
  let queue = Promise.resolve();

  const wallet = () => ({
    id: 'wallet-a',
    appId: 'app-a',
    tenantId: 'tenant-a',
    balance: state.balance,
    reservedBalance: state.reservedBalance,
    version: state.version,
    lowBalanceThreshold: 100,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  const tx = {
    tenantWallet: {
      upsert: async () => wallet(),
      findUnique: async () => wallet(),
    },
    walletReservation: {
      findUnique: async ({
        where,
      }: {
        where: {
          id?: string;
          walletId_idempotencyKey?: {
            walletId: string;
            idempotencyKey: string;
          };
        };
      }) => {
        if (where.id) {
          return (
            state.reservations.find((entry) => entry.id === where.id) ?? null
          );
        }
        const key = where.walletId_idempotencyKey;
        if (!key) return null;
        return (
          state.reservations.find(
            (entry) =>
              entry.walletId === key.walletId &&
              entry.idempotencyKey === key.idempotencyKey,
          ) ?? null
        );
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        if (
          state.reservations.some(
            (entry) =>
              entry.walletId === data.walletId &&
              entry.idempotencyKey === data.idempotencyKey,
          )
        ) {
          throw Object.assign(new Error('duplicate'), { code: 'P2002' });
        }
        const created = {
          id: `reservation-${state.reservations.length + 1}`,
          ...data,
          referenceType: data.referenceType ?? null,
          referenceId: data.referenceId ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        state.reservations.push(created);
        return created;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string; status: string };
        data: Record<string, unknown>;
      }) => {
        const reservation = state.reservations.find(
          (entry) =>
            entry.id === where.id && entry.status === where.status,
        );
        if (!reservation) return { count: 0 };
        Object.assign(reservation, data);
        return { count: 1 };
      },
    },
    walletTransaction: {
      findUnique: async ({
        where,
      }: {
        where: {
          walletId_idempotencyKey: {
            walletId: string;
            idempotencyKey: string;
          };
        };
      }) =>
        state.transactions.find(
          (entry) =>
            entry.walletId ===
              where.walletId_idempotencyKey.walletId &&
            entry.idempotencyKey ===
              where.walletId_idempotencyKey.idempotencyKey,
        ) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const created = {
          id: `transaction-${state.transactions.length + 1}`,
          ...data,
          createdAt: new Date(),
        };
        state.transactions.push(created);
        return created;
      },
    },
    auditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        state.audits.push(data);
        return { id: 'audit-a', ...data };
      },
    },
    $queryRaw: async (query: { strings: string[]; values: unknown[] }) => {
      const sql = query.strings.join(' ');
      const points = Number(query.values[0]);
      if (sql.includes('"recoveredPoints"') && sql.includes('FOR UPDATE')) {
        const available = state.balance - state.reservedBalance;
        const recoveredPoints = Math.min(points, Math.max(available, 0));
        const balanceBefore = state.balance;
        state.balance -= recoveredPoints;
        state.version += 1;
        return [
          {
            balance: state.balance,
            reservedBalance: state.reservedBalance,
            version: state.version,
            recoveredPoints,
            balanceBefore,
          },
        ];
      }
      if (sql.includes('"reserved_balance" = "reserved_balance" +')) {
        if (state.balance - state.reservedBalance < points) return [];
        state.reservedBalance += points;
      } else if (sql.includes('"balance" = "balance" +')) {
        if (state.balance + points > MAX_WALLET_POINTS) return [];
        state.balance += points;
      } else if (sql.includes('"balance" = "balance" -')) {
        if (
          state.balance < points ||
          state.reservedBalance < points
        ) {
          return [];
        }
        state.balance -= points;
        state.reservedBalance -= points;
      } else if (sql.includes('"reserved_balance" = "reserved_balance" -')) {
        if (state.reservedBalance < points) return [];
        state.reservedBalance -= points;
      } else {
        throw new Error(`Unexpected SQL: ${sql}`);
      }
      state.version += 1;
      return [
        {
          balance: state.balance,
          reservedBalance: state.reservedBalance,
          version: state.version,
        },
      ];
    },
  };

  const prisma = {
    tenantWallet: {
      findUnique: async () => wallet(),
    },
    walletReservation: {
      findUnique: tx.walletReservation.findUnique,
      findMany: async ({
        where,
        take,
      }: {
        where: { status: string; expiresAt: { lte: Date } };
        take: number;
      }) =>
        state.reservations
          .filter(
            (entry) =>
              entry.status === where.status &&
              entry.expiresAt instanceof Date &&
              entry.expiresAt.getTime() <= where.expiresAt.lte.getTime(),
          )
          .slice(0, take),
    },
    $transaction: async <T>(
      callback: (client: typeof tx) => Promise<T>,
    ): Promise<T> => {
      const previous = queue;
      let release: () => void = () => undefined;
      queue = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      try {
        return await callback(tx);
      } finally {
        release();
      }
    },
  };

  return {
    service: new WalletPointsService(prisma as never),
    state,
  };
}

test('concurrent point reservations cannot overspend available balance', async () => {
  const { service, state } = createHarness(100);

  const [first, second] = await Promise.all([
    service.reservePoints({
      appId: 'app-a',
      tenantId: 'tenant-a',
      points: 60,
      idempotencyKey: 'reserve-call-a',
    }),
    service.reservePoints({
      appId: 'app-a',
      tenantId: 'tenant-a',
      points: 60,
      idempotencyKey: 'reserve-call-b',
    }),
  ]);

  assert.equal([first, second].filter((result) => result.reserved).length, 1);
  assert.equal(state.reservedBalance, 60);
  assert.equal(state.balance, 100);
});

test('confirmed reservation deducts points once and writes a usage ledger', async () => {
  const { service, state } = createHarness(100);
  const reserved = await service.reservePoints({
    appId: 'app-a',
    tenantId: 'tenant-a',
    points: 30,
    idempotencyKey: 'reserve-confirm-001',
    referenceType: 'ai_call',
    referenceId: 'call-a',
  });
  assert.equal(reserved.reserved, true);
  if (!reserved.reserved) return;

  const confirmed = await service.confirmReservation(
    reserved.reservation.reservationId,
  );
  const repeated = await service.confirmReservation(
    reserved.reservation.reservationId,
  );

  assert.equal(confirmed.idempotent, false);
  assert.equal(repeated.idempotent, true);
  assert.equal(state.balance, 70);
  assert.equal(state.reservedBalance, 0);
  assert.equal(state.transactions.length, 1);
  assert.equal(state.transactions[0].points, -30);
  assert.equal(state.audits.length, 1);
});

test('released reservation restores availability without a charge', async () => {
  const { service, state } = createHarness(100);
  const reserved = await service.reservePoints({
    appId: 'app-a',
    tenantId: 'tenant-a',
    points: 40,
    idempotencyKey: 'reserve-release-001',
  });
  assert.equal(reserved.reserved, true);
  if (!reserved.reserved) return;

  const released = await service.releaseReservation(
    reserved.reservation.reservationId,
  );
  const repeated = await service.releaseReservation(
    reserved.reservation.reservationId,
  );

  assert.equal(released.idempotent, false);
  assert.equal(repeated.idempotent, true);
  assert.equal(state.balance, 100);
  assert.equal(state.reservedBalance, 0);
  assert.equal(state.transactions.length, 0);
  assert.equal(
    state.reservations[0].status,
    WalletReservationStatus.released,
  );
});

test('reservation idempotency keys cannot be reused with different points', async () => {
  const { service, state } = createHarness(100);
  await service.reservePoints({
    appId: 'app-a',
    tenantId: 'tenant-a',
    points: 10,
    idempotencyKey: 'reserve-reused-001',
  });

  await assert.rejects(
    service.reservePoints({
      appId: 'app-a',
      tenantId: 'tenant-a',
      points: 20,
      idempotencyKey: 'reserve-reused-001',
    }),
    /different data/,
  );
  assert.equal(state.reservedBalance, 10);
  assert.equal(state.reservations.length, 1);
});

test('wallet credits are idempotent and create one ledger transaction', async () => {
  const { service, state } = createHarness(100);
  const input = {
    appId: 'app-a',
    tenantId: 'tenant-a',
    points: 20,
    type: 'gift' as const,
    idempotencyKey: 'gift-credit-001',
    referenceType: 'subscription',
    referenceId: 'subscription-a',
  };

  const [first, second] = await Promise.all([
    service.creditPoints(input),
    service.creditPoints(input),
  ]);

  assert.equal(state.balance, 120);
  assert.equal(state.transactions.length, 1);
  assert.deepEqual(
    [first.idempotent, second.idempotent].sort(),
    [false, true],
  );
});

test('wallet credits reject cumulative balances above the point limit', async () => {
  const { service, state } = createHarness(MAX_WALLET_POINTS - 10);

  await assert.rejects(
    service.creditPoints({
      appId: 'app-a',
      tenantId: 'tenant-a',
      points: 11,
      type: 'gift',
      idempotencyKey: 'gift-overflow-001',
    }),
    /cannot exceed/,
  );
  assert.equal(state.balance, MAX_WALLET_POINTS - 10);
  assert.equal(state.transactions.length, 0);
});

test('a confirmed reservation is not executable again', async () => {
  const { service, state } = createHarness(100);
  const input = {
    appId: 'app-a',
    tenantId: 'tenant-a',
    points: 25,
    idempotencyKey: 'reserve-confirmed-reuse',
  };
  const reserved = await service.reservePoints(input);
  assert.equal(reserved.reserved, true);
  if (!reserved.reserved) return;

  await service.confirmReservation(reserved.reservation.reservationId);
  const repeated = await service.reservePoints(input);

  assert.equal(repeated.reserved, false);
  assert.equal(
    repeated.reserved === false ? repeated.reason : undefined,
    'reservation_confirmed',
  );
  assert.equal(state.balance, 75);
  assert.equal(state.reservedBalance, 0);
  assert.equal(state.transactions.length, 1);
});

test('refund reversal never consumes reserved points and reports outstanding debt', async () => {
  const { service, state } = createHarness(100);
  const reserved = await service.reservePoints({
    appId: 'app-a',
    tenantId: 'tenant-a',
    points: 30,
    idempotencyKey: 'reserve-before-refund',
  });
  assert.equal(reserved.reserved, true);

  const input = {
    appId: 'app-a',
    tenantId: 'tenant-a',
    points: 100,
    idempotencyKey: 'refund-order-a-reversal',
    referenceType: 'recharge_order',
    referenceId: 'order-a',
  };
  const first = await service.reversePoints(input);
  const repeated = await service.reversePoints(input);

  assert.equal(first.recoveredPoints, 70);
  assert.equal(first.outstandingPoints, 30);
  assert.equal(first.idempotent, false);
  assert.equal(repeated.idempotent, true);
  assert.equal(state.balance, 30);
  assert.equal(state.reservedBalance, 30);
  assert.equal(state.transactions.length, 1);
  assert.equal(state.transactions[0].points, -70);
  assert.equal(state.transactions[0].balanceAfter, 30);
});

test('confirm and release race has one winner', async () => {
  const { service, state } = createHarness(100);
  const reserved = await service.reservePoints({
    appId: 'app-a',
    tenantId: 'tenant-a',
    points: 30,
    idempotencyKey: 'reserve-confirm-release-race',
  });
  assert.equal(reserved.reserved, true);
  if (!reserved.reserved) return;

  const results = await Promise.allSettled([
    service.confirmReservation(reserved.reservation.reservationId),
    service.releaseReservation(reserved.reservation.reservationId),
  ]);
  const fulfilled = results.filter(
    (result) => result.status === 'fulfilled',
  );
  const rejected = results.filter(
    (result) => result.status === 'rejected',
  );

  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(state.reservedBalance, 0);
  assert.equal(
    state.reservations[0].status,
    WalletReservationStatus.confirmed,
  );
  assert.equal(state.transactions.length, 1);
});

test('expired reservations are released by cleanup', async () => {
  const { service, state } = createHarness(100);
  const reserved = await service.reservePoints({
    appId: 'app-a',
    tenantId: 'tenant-a',
    points: 35,
    idempotencyKey: 'reserve-expired-cleanup',
    expiresAt: new Date(Date.now() + 60_000),
  });
  assert.equal(reserved.reserved, true);
  if (!reserved.reserved) return;

  state.reservations[0].expiresAt = new Date(Date.now() - 1_000);
  const cleanup = await service.cleanupExpiredReservations();

  assert.deepEqual(cleanup, { scanned: 1, released: 1, failed: 0 });
  assert.equal(state.reservedBalance, 0);
  assert.equal(
    state.reservations[0].status,
    WalletReservationStatus.released,
  );
});

test('an expired reservation cannot be confirmed or reused as reserved', async () => {
  const { service, state } = createHarness(100);
  const reserved = await service.reservePoints({
    appId: 'app-a',
    tenantId: 'tenant-a',
    points: 20,
    idempotencyKey: 'reserve-expired-reuse',
    expiresAt: new Date(Date.now() + 60_000),
  });
  assert.equal(reserved.reserved, true);
  if (!reserved.reserved) return;

  state.reservations[0].expiresAt = new Date(Date.now() - 1_000);
  await assert.rejects(
    service.confirmReservation(reserved.reservation.reservationId),
    /expired/i,
  );
  const repeated = await service.reservePoints({
    appId: 'app-a',
    tenantId: 'tenant-a',
    points: 20,
    idempotencyKey: 'reserve-expired-reuse',
  });

  assert.equal(repeated.reserved, false);
  assert.equal(
    repeated.reserved === false ? repeated.reason : undefined,
    'reservation_expired',
  );
  assert.equal(state.reservedBalance, 0);
  assert.equal(
    state.reservations[0].status,
    WalletReservationStatus.released,
  );
});
