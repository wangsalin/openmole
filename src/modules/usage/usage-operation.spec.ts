import assert from 'node:assert/strict';
import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { test } from 'node:test';
import { UsageService } from './usage.service';

interface OperationRecord {
  id: string;
  appId: string;
  tenantId: string;
  idempotencyKey: string;
  requestHash: string;
  featureKey: string;
  metric: string;
  quantity: number;
  status: 'pending' | 'succeeded' | 'failed' | 'expired';
  quotaBucketId: string | null;
  walletReservationId: string | null;
  usageLedgerId: string | null;
  aiCallLogId: string | null;
  httpStatus: number | null;
  response: unknown;
  errorCode: string | null;
  expiresAt: Date;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface LedgerRecord {
  id: string;
  appId: string;
  tenantId: string;
  featureKey: string;
  metric: string;
  quantity: number;
  sourceType?: string;
  sourceId?: string;
  costAmount?: number;
}

interface OperationHarnessOptions {
  quotaLimit?: number;
  quotaUsed?: number;
  unitPricePoints?: number;
  walletBalance?: number;
  walletPoints?: boolean;
  walletReserveError?: Error;
}

function createOperationHarness(options: OperationHarnessOptions = {}) {
  const state = {
    operations: [] as OperationRecord[],
    ledger: [] as LedgerRecord[],
    quotaUsed: options.quotaUsed ?? 9,
    walletReserved: 0,
    walletBalance: options.walletBalance ?? 100,
    walletReservations: new Map<
      string,
      { points: number; status: 'reserved' | 'confirmed' | 'released' }
    >(),
    quotaUpdateCalls: 0,
    walletReserveCalls: 0,
  };
  let operationSequence = 0;
  let reservationSequence = 0;
  let transactionTail = Promise.resolve();

  const cloneState = () => ({
    operations: structuredClone(state.operations),
    ledger: structuredClone(state.ledger),
    quotaUsed: state.quotaUsed,
    walletReserved: state.walletReserved,
    walletBalance: state.walletBalance,
    walletReservations: new Map(state.walletReservations),
  });
  const restoreState = (snapshot: ReturnType<typeof cloneState>) => {
    state.operations = snapshot.operations;
    state.ledger = snapshot.ledger;
    state.quotaUsed = snapshot.quotaUsed;
    state.walletReserved = snapshot.walletReserved;
    state.walletBalance = snapshot.walletBalance;
    state.walletReservations = snapshot.walletReservations;
  };

  const quotaBucket = {
    id: 'quota-a',
    appId: 'app-a',
    tenantId: 'tenant-a',
    featureKey: 'ai_text_generate',
    metric: 'count',
    limit: options.quotaLimit ?? 10,
    periodStart: new Date(Date.now() - 60_000),
    periodEnd: new Date(Date.now() + 86_400_000),
  };

  const usageOperation = {
    findUnique: async ({
      where,
    }: {
      where: {
        id?: string;
        appId_tenantId_idempotencyKey?: {
          appId: string;
          tenantId: string;
          idempotencyKey: string;
        };
      };
    }) => {
      if (where.id) {
        return (
          state.operations.find((operation) => operation.id === where.id) ??
          null
        );
      }
      const key = where.appId_tenantId_idempotencyKey;
      if (!key) return null;
      return (
        state.operations.find(
          (operation) =>
            operation.appId === key.appId &&
            operation.tenantId === key.tenantId &&
            operation.idempotencyKey === key.idempotencyKey,
        ) ?? null
      );
    },
    findMany: async ({
      where,
      take,
    }: {
      where: { status: string; expiresAt: { lte: Date } };
      take: number;
    }) =>
      state.operations
        .filter(
          (operation) =>
            operation.status === where.status &&
            operation.expiresAt.getTime() <= where.expiresAt.lte.getTime(),
        )
        .slice(0, take),
    create: async ({ data }: { data: Partial<OperationRecord> }) => {
      const duplicate = state.operations.some(
        (operation) =>
          operation.appId === data.appId &&
          operation.tenantId === data.tenantId &&
          operation.idempotencyKey === data.idempotencyKey,
      );
      if (duplicate) {
        throw Object.assign(new Error('duplicate operation'), {
          code: 'P2002',
        });
      }
      const now = new Date();
      const operation: OperationRecord = {
        id: `operation-${++operationSequence}`,
        appId: data.appId!,
        tenantId: data.tenantId!,
        idempotencyKey: data.idempotencyKey!,
        requestHash: data.requestHash!,
        featureKey: data.featureKey!,
        metric: data.metric!,
        quantity: data.quantity!,
        status: data.status ?? 'pending',
        quotaBucketId: data.quotaBucketId ?? null,
        walletReservationId: data.walletReservationId ?? null,
        usageLedgerId: data.usageLedgerId ?? null,
        aiCallLogId: data.aiCallLogId ?? null,
        httpStatus: data.httpStatus ?? null,
        response: data.response ?? null,
        errorCode: data.errorCode ?? null,
        expiresAt: data.expiresAt ?? new Date(Date.now() + 60_000),
        completedAt: data.completedAt ?? null,
        createdAt: now,
        updatedAt: now,
      };
      state.operations.push(operation);
      return operation;
    },
    update: async ({
      where,
      data,
    }: {
      where: { id: string };
      data: Partial<OperationRecord>;
    }) => {
      const operation = state.operations.find(
        (entry) => entry.id === where.id,
      );
      if (!operation) throw new Error('operation not found');
      for (const [key, value] of Object.entries(data)) {
        if (value !== undefined) {
          (operation as Record<string, unknown>)[key] = value;
        }
      }
      operation.updatedAt = new Date();
      return operation;
    },
    updateMany: async ({
      where,
      data,
    }: {
      where: { id: string; status?: string };
      data: Partial<OperationRecord>;
    }) => {
      const operation = state.operations.find(
        (entry) =>
          entry.id === where.id &&
          (!where.status || entry.status === where.status),
      );
      if (!operation) return { count: 0 };
      for (const [key, value] of Object.entries(data)) {
        if (value !== undefined) {
          (operation as Record<string, unknown>)[key] = value;
        }
      }
      operation.updatedAt = new Date();
      return { count: 1 };
    },
  };

  const quotaBucketClient = {
    findFirst: async () => ({
      ...quotaBucket,
      used: state.quotaUsed,
    }),
    updateMany: async ({
      where,
      data,
    }: {
      where: { id: string; used?: { lte?: number; gte?: number } };
      data: { used: { increment?: number; decrement?: number } };
    }) => {
      state.quotaUpdateCalls += 1;
      if (where.id !== quotaBucket.id) return { count: 0 };
      const increment = data.used.increment ?? 0;
      const decrement = data.used.decrement ?? 0;
      if (
        increment > 0 &&
        where.used?.lte !== undefined &&
        state.quotaUsed > where.used.lte
      ) {
        return { count: 0 };
      }
      if (
        decrement > 0 &&
        where.used?.gte !== undefined &&
        state.quotaUsed < where.used.gte
      ) {
        return { count: 0 };
      }
      state.quotaUsed += increment - decrement;
      return { count: 1 };
    },
  };

  const usageLedger = {
    create: async ({ data }: { data: Omit<LedgerRecord, 'id'> }) => {
      const ledger = {
        id: `ledger-${state.ledger.length + 1}`,
        ...data,
      };
      state.ledger.push(ledger);
      return ledger;
    },
    findUnique: async ({ where }: { where: { id: string } }) =>
      state.ledger.find((entry) => entry.id === where.id) ?? null,
  };

  const tx = {
    usageOperation,
    quotaBucket: quotaBucketClient,
    usageLedger,
  };

  const walletPoints =
    options.walletPoints === false
      ? undefined
      : {
          reservePointsInTransaction: async (
            _tx: unknown,
            input: { points: number; expiresAt?: Date },
          ) => {
            state.walletReserveCalls += 1;
            if (options.walletReserveError) {
              throw options.walletReserveError;
            }
            if (
              state.walletBalance - state.walletReserved <
              input.points
            ) {
              return {
                reserved: false,
                reason: 'insufficient_wallet_points',
                availableBalance:
                  state.walletBalance - state.walletReserved,
              };
            }
            const reservationId = `wallet-${++reservationSequence}`;
            state.walletReserved += input.points;
            state.walletReservations.set(reservationId, {
              points: input.points,
              status: 'reserved',
            });
            return {
              reserved: true,
              reservation: {
                reservationId,
                walletId: 'wallet-a',
                appId: 'app-a',
                tenantId: 'tenant-a',
                points: input.points,
                status: 'reserved',
                expiresAt: input.expiresAt,
              },
              availableBalance:
                state.walletBalance - state.walletReserved,
              idempotent: false,
            };
          },
          confirmReservationInTransaction: async (
            _tx: unknown,
            reservationId: string,
          ) => {
            const reservation = state.walletReservations.get(reservationId);
            if (!reservation) {
              throw new ConflictException('missing reservation');
            }
            if (reservation.status === 'released') {
              throw new ConflictException('released reservation');
            }
            if (reservation.status === 'reserved') {
              reservation.status = 'confirmed';
              state.walletBalance -= reservation.points;
              state.walletReserved -= reservation.points;
            }
            return { reservation, transaction: { id: 'wallet-tx' } };
          },
          releaseReservationInTransaction: async (
            _tx: unknown,
            reservationId: string,
          ) => {
            const reservation = state.walletReservations.get(reservationId);
            if (!reservation) {
              throw new ConflictException('missing reservation');
            }
            if (reservation.status === 'reserved') {
              reservation.status = 'released';
              state.walletReserved -= reservation.points;
            } else if (reservation.status !== 'released') {
              throw new ConflictException('confirmed reservation');
            }
            return { reservation, idempotent: false };
          },
          cleanupExpiredReservations: async () => ({
            scanned: 0,
            released: 0,
            failed: 0,
          }),
        };

  const prisma = {
    tenant: {
      findUnique: async () => ({ id: 'tenant-a', appId: 'app-a' }),
    },
    subscription: {
      findFirst: async () => ({
        id: 'subscription-a',
        planId: 'plan-a',
      }),
    },
    feature: {
      findUnique: async () => ({
        id: 'feature-a',
        featureKey: 'ai_text_generate',
        isMetered: true,
        status: 'active',
      }),
    },
    planFeature: {
      findUnique: async () => ({
        enabled: true,
        quotaLimit: quotaBucket.limit,
        quotaType: 'count',
        unitPricePoints: options.unitPricePoints ?? 0,
      }),
    },
    quotaBucket: quotaBucketClient,
    usageOperation,
    usageLedger,
    $transaction: async <T>(
      callback: (client: typeof tx) => Promise<T>,
    ): Promise<T> => {
      const previous = transactionTail;
      let release: () => void = () => undefined;
      transactionTail = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      const snapshot = cloneState();
      try {
        return await callback(tx);
      } catch (error) {
        restoreState(snapshot);
        throw error;
      } finally {
        release();
      }
    },
  };

  return {
    service: new UsageService(prisma as never, walletPoints as never),
    state,
    tx,
    prisma,
  };
}

const operationInput = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  idempotencyKey: 'operation-key-001',
  requestHash: 'request-hash-001',
  featureKey: 'ai_text_generate',
  metric: 'count',
  quantity: 1,
};

const usageBody = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  featureKey: 'ai_text_generate',
  metric: 'count',
  quantity: 1,
  sourceType: 'ai_call',
  sourceId: 'call-a',
};

test('same key and request replays the persisted operation result', async () => {
  const { service, state, tx } = createOperationHarness();
  const started = await service.beginOperation(operationInput);
  assert.equal(started.replay, false);
  if (started.replay) return;

  await service.completeOperationInTransaction(
    tx as never,
    started.operation.operationId,
    usageBody,
    { response: { ok: true, operationId: started.operation.operationId } },
  );
  const replayed = await service.beginOperation(operationInput);

  assert.equal(replayed.replay, true);
  if (!replayed.replay) return;
  assert.equal(replayed.status, 'succeeded');
  assert.deepEqual(replayed.response, {
    ok: true,
    operationId: started.operation.operationId,
  });
  assert.equal(state.operations.length, 1);
  assert.equal(state.quotaUsed, 10);
});

test('same key with a different request returns a conflict', async () => {
  const { service } = createOperationHarness();
  await service.beginOperation(operationInput);

  await assert.rejects(
    service.beginOperation({
      ...operationInput,
      requestHash: 'different-request-hash',
    }),
    (error: unknown) =>
      error instanceof ConflictException &&
      (error.getResponse() as { code?: string }).code ===
        'IDEMPOTENCY_KEY_REUSED',
  );
});

test('a pending operation is rejected while it is still running', async () => {
  const { service } = createOperationHarness();
  await service.beginOperation(operationInput);

  await assert.rejects(
    service.beginOperation(operationInput),
    (error: unknown) =>
      error instanceof ConflictException &&
      (error.getResponse() as { code?: string }).code ===
        'USAGE_OPERATION_IN_PROGRESS',
  );
});

test('concurrent same-key starts create one operation and one reservation', async () => {
  const { service, state } = createOperationHarness();
  const results = await Promise.allSettled([
    service.beginOperation(operationInput),
    service.beginOperation(operationInput),
  ]);

  assert.equal(
    results.filter((result) => result.status === 'fulfilled').length,
    1,
  );
  assert.equal(
    results.filter((result) => result.status === 'rejected').length,
    1,
  );
  assert.equal(state.operations.length, 1);
  assert.equal(state.quotaUsed, 10);
  assert.equal(state.walletReserved, 0);
});

test('wallet reservation failure rolls back the operation and quota', async () => {
  const { service, state } = createOperationHarness({
    unitPricePoints: 2,
    walletReserveError: new Error('wallet unavailable'),
  });

  await assert.rejects(
    service.beginOperation(operationInput),
    /wallet unavailable/,
  );
  assert.equal(state.operations.length, 0);
  assert.equal(state.quotaUsed, 9);
  assert.equal(state.walletReserveCalls, 1);
});

test('missing wallet service fails closed when points are required', async () => {
  const { service, state } = createOperationHarness({
    unitPricePoints: 2,
    walletPoints: false,
  });
  const result = await service.beginOperation(operationInput);

  assert.equal(result.replay, false);
  if (result.replay) return;
  assert.equal(result.operation.entitlement.allowed, false);
  assert.equal(
    result.operation.entitlement.reason,
    'wallet_points_unavailable',
  );
  assert.equal(state.operations.length, 1);
  assert.equal(state.operations[0].status, 'failed');
  assert.equal(state.quotaUsed, 9);
});

test('failing a pending operation releases quota and wallet reservation', async () => {
  const { service, state, tx } = createOperationHarness({
    unitPricePoints: 2,
  });
  const started = await service.beginOperation(operationInput);
  assert.equal(started.replay, false);
  if (started.replay) return;

  await service.failOperation(
    started.operation.operationId,
    'PROVIDER_FAILED',
    { status: 'failed' },
  );

  assert.equal(state.operations[0].status, 'failed');
  assert.equal(state.quotaUsed, 9);
  assert.equal(state.walletReserved, 0);
  assert.equal(state.walletReservations.size, 1);
  assert.equal(
    [...state.walletReservations.values()][0].status,
    'released',
  );
  assert.equal(tx.quotaBucket.updateMany !== undefined, true);
});

test('quota release failure keeps the operation pending for retry', async () => {
  const { service, state } = createOperationHarness();
  const started = await service.beginOperation(operationInput);
  assert.equal(started.replay, false);
  if (started.replay) return;

  state.quotaUsed = 0;
  await assert.rejects(
    service.failOperation(started.operation.operationId, 'PROVIDER_FAILED'),
    /could not be released safely/,
  );
  assert.equal(state.operations[0].status, 'pending');
});

test('expired pending operations are cleaned up and reservations released', async () => {
  const { service, state } = createOperationHarness();
  const started = await service.beginOperation({
    ...operationInput,
    ttlSeconds: 60,
  });
  assert.equal(started.replay, false);
  if (started.replay) return;

  state.operations[0].expiresAt = new Date(Date.now() - 1_000);
  const cleanup = await service.cleanupExpiredOperations();

  assert.equal(cleanup.scanned, 1);
  assert.equal(cleanup.expired, 1);
  assert.equal(cleanup.failed, 0);
  assert.deepEqual(cleanup.walletReservations, {
    scanned: 0,
    released: 0,
    failed: 0,
  });
  assert.equal(state.operations[0].status, 'expired');
  assert.equal(state.quotaUsed, 9);
});

test('late completion is rejected and can be failed for cleanup', async () => {
  const { service, state, tx } = createOperationHarness();
  const started = await service.beginOperation(operationInput);
  assert.equal(started.replay, false);
  if (started.replay) return;
  state.operations[0].expiresAt = new Date(Date.now() - 1_000);

  await assert.rejects(
    service.completeOperationInTransaction(
      tx as never,
      started.operation.operationId,
      usageBody,
    ),
    /expired/i,
  );
  await service.failOperation(started.operation.operationId, 'LATE');
  assert.equal(state.operations[0].status, 'failed');
  assert.equal(state.quotaUsed, 9);
});

test('completed operation replay does not create a second ledger', async () => {
  const { service, state, tx } = createOperationHarness();
  const started = await service.beginOperation(operationInput);
  assert.equal(started.replay, false);
  if (started.replay) return;

  await service.completeOperationInTransaction(
    tx as never,
    started.operation.operationId,
    usageBody,
    { response: { ok: true } },
  );
  await service.beginOperation(operationInput);

  assert.equal(state.ledger.length, 1);
  assert.equal(state.operations[0].usageLedgerId, 'ledger-1');
});

test('missing wallet accounting is fail-closed for legacy reservations', async () => {
  const { service } = createOperationHarness({ walletPoints: false });
  const reservation = {
    appId: 'app-a',
    tenantId: 'tenant-a',
    featureKey: 'ai_text_generate',
    metric: 'count',
    quantity: 1,
    walletReservation: {
      reservationId: 'wallet-a',
      walletId: 'wallet-a',
      appId: 'app-a',
      tenantId: 'tenant-a',
      points: 2,
      status: 'reserved' as const,
    },
  };

  await assert.rejects(
    service.recordReserved(usageBody, reservation),
    (error: unknown) => error instanceof ServiceUnavailableException,
  );
});
