import assert from 'node:assert/strict';
import { ConflictException, HttpException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { test } from 'node:test';
import {
  AuthenticatedRequest,
} from '../../common/types/authenticated-request';
import { AiCenterService } from './ai-center.service';

interface OperationState {
  id: string;
  requestHash: string;
  status: 'pending' | 'succeeded' | 'failed';
  httpStatus?: number;
  response?: unknown;
  usageLedgerId?: string;
}

function createAiHarness(options: {
  ledgerCreateError?: Error;
  providerError?: Error;
} = {}) {
  const rawApiKey = 'sk_ai_idempotency_test_key_123456';
  const state = {
    operation: null as OperationState | null,
    providerCalls: 0,
    logs: [] as Array<Record<string, unknown>>,
    ledgers: [] as Array<Record<string, unknown>>,
    webhookCalls: [] as Array<Record<string, unknown>>,
  };
  let resolveProvider: (value: {
    output: string;
    requestTokens: number;
    responseTokens: number;
    totalTokens: number;
  }) => void = () => undefined;
  let providerStartedResolve: () => void = () => undefined;
  const providerStarted = new Promise<void>((resolve) => {
    providerStartedResolve = resolve;
  });

  const apiKey = {
    id: 'key-a',
    appId: 'app-a',
    tenantId: 'tenant-a',
    name: 'AI key',
    keyHash: bcrypt.hashSync(rawApiKey, 4),
    keyPrefix: rawApiKey.slice(0, 10),
    scopes: ['ai:chat', 'ai:generate'],
    expiresAt: null,
    lastUsedAt: null,
    status: 'active',
    createdBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const prisma = {
    apiKey: {
      findMany: async () => [apiKey],
      update: async () => undefined,
    },
    app: {
      findFirst: async () => ({ id: 'app-a' }),
    },
    tenant: {
      findFirst: async () => ({ id: 'tenant-a' }),
    },
    aiModelRoute: {
      findMany: async () => [
        {
          id: 'route-a',
          appId: 'app-a',
          tenantId: 'tenant-a',
          routeKey: 'chat',
          primaryModelId: 'model-a',
          fallbackModelId: null,
          status: 'active',
        },
      ],
    },
    aiModel: {
      findUnique: async () => ({
        id: 'model-a',
        providerId: 'provider-a',
        modelKey: 'model-test',
        status: 'active',
        inputTokenPrice: 1,
        outputTokenPrice: 2,
      }),
    },
    aiProvider: {
      findUnique: async () => ({
        id: 'provider-a',
        providerKey: 'provider-test',
        status: 'active',
        baseUrl: 'https://example.invalid/v1',
        secretRef: 'TEST_KEY',
      }),
    },
    aiCallLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const log = {
          id: `log-${state.logs.length + 1}`,
          ...data,
        };
        state.logs.push(log);
        return log;
      },
    },
    usageLedger: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        if (options.ledgerCreateError) {
          throw options.ledgerCreateError;
        }
        const ledger = {
          id: `ledger-${state.ledgers.length + 1}`,
          ...data,
        };
        state.ledgers.push(ledger);
        return ledger;
      },
    },
    $transaction: async <T>(
      callback: (client: {
        aiCallLog: typeof prisma.aiCallLog;
        usageLedger: typeof prisma.usageLedger;
      }) => Promise<T>,
    ): Promise<T> => {
      const snapshot = {
        operation: state.operation
          ? structuredClone(state.operation)
          : null,
        logs: structuredClone(state.logs),
        ledgers: structuredClone(state.ledgers),
      };
      try {
        return await callback({
          aiCallLog: prisma.aiCallLog,
          usageLedger: prisma.usageLedger,
        });
      } catch (error) {
        state.operation = snapshot.operation;
        state.logs = snapshot.logs;
        state.ledgers = snapshot.ledgers;
        throw error;
      }
    },
  };

  const usage = {
    beginOperation: async (input: { requestHash: string }) => {
      if (state.operation) {
        if (state.operation.requestHash !== input.requestHash) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_KEY_REUSED',
            message: 'different request',
          });
        }
        if (state.operation.status === 'pending') {
          throw new ConflictException({
            code: 'USAGE_OPERATION_IN_PROGRESS',
            message: 'operation in progress',
          });
        }
        return {
          replay: true,
          operationId: state.operation.id,
          status: state.operation.status,
          httpStatus: state.operation.httpStatus,
          response: state.operation.response,
        };
      }
      state.operation = {
        id: 'operation-a',
        requestHash: input.requestHash,
        status: 'pending',
      };
      return {
        replay: false,
        operation: {
          operationId: state.operation.id,
          requestHash: input.requestHash,
          entitlement: {
            allowed: true,
            appId: 'app-a',
            remaining: 10,
          },
        },
      };
    },
    completeOperationInTransaction: async (
      tx: { usageLedger: typeof prisma.usageLedger },
      operationId: string,
      body: Record<string, unknown>,
      completion: {
        aiCallLogId?: string;
        httpStatus?: number;
        response?: unknown | ((ledger: { id: string }) => unknown);
      },
    ) => {
      const ledger = await tx.usageLedger.create({ data: body });
      const response =
        typeof completion.response === 'function'
          ? completion.response(ledger)
          : completion.response;
      if (!state.operation) throw new Error('missing operation');
      state.operation.status = 'succeeded';
      state.operation.httpStatus = completion.httpStatus;
      state.operation.response = response;
      state.operation.usageLedgerId = ledger.id;
      return {
        ledger,
        operation: { ...state.operation },
        idempotent: false,
      };
    },
    failOperationInTransaction: async (
      _tx: unknown,
      operationId: string,
      errorCode: string,
      failure: { response?: unknown; httpStatus?: number } = {},
    ) => {
      if (!state.operation) throw new Error('missing operation');
      state.operation.status = 'failed';
      state.operation.httpStatus = failure.httpStatus;
      state.operation.response = failure.response;
      return {
        operation: {
          ...state.operation,
          id: operationId,
          errorCode,
        },
        idempotent: false,
      };
    },
    failOperation: async (
      operationId: string,
      errorCode: string,
      response?: unknown,
    ) => {
      if (!state.operation) throw new Error('missing operation');
      state.operation.status = 'failed';
      state.operation.response = response;
      return {
        operation: {
          ...state.operation,
          id: operationId,
          errorCode,
        },
        idempotent: false,
      };
    },
  };

  const adapter = {
    callOpenAiCompatible: async () => {
      state.providerCalls += 1;
      providerStartedResolve();
      if (options.providerError) {
        throw options.providerError;
      }
      return new Promise<{
        output: string;
        requestTokens: number;
        responseTokens: number;
        totalTokens: number;
      }>((resolve) => {
        resolveProvider = resolve;
      });
    },
  };
  const webhookDelivery = {
    dispatch: async (input: Record<string, unknown>) => {
      state.webhookCalls.push(input);
    },
  };
  const moduleRegistry = {
    assertModuleEnabled: async () => undefined,
  };
  const service = new AiCenterService(
    prisma as never,
    usage as never,
    adapter as never,
    webhookDelivery as never,
    moduleRegistry as never,
  );

  return {
    service,
    state,
    rawApiKey,
    providerStarted,
    resolveProvider: (value: {
      output: string;
      requestTokens: number;
      responseTokens: number;
      totalTokens: number;
    }) => resolveProvider(value),
  };
}

function requestFor(rawApiKey: string, key = 'ai-idempotency-key-001') {
  return {
    headers: {
      'x-api-key': rawApiKey,
      'idempotency-key': key,
    },
    method: 'POST',
  } as AuthenticatedRequest;
}

test('concurrent AI requests with one idempotency key call the provider once', async () => {
  const harness = createAiHarness();
  const request = requestFor(harness.rawApiKey);
  const first = harness.service.openAiCall(
    'chat',
    { input: 'hello' },
    request,
  );
  await harness.providerStarted;

  await assert.rejects(
    harness.service.openAiCall('chat', { input: 'hello' }, request),
    (error: unknown) =>
      error instanceof ConflictException &&
      (error.getResponse() as { code?: string }).code ===
        'USAGE_OPERATION_IN_PROGRESS',
  );
  harness.resolveProvider({
    output: 'hello response',
    requestTokens: 2,
    responseTokens: 3,
    totalTokens: 5,
  });

  const result = await first;
  assert.equal(result.output, 'hello response');
  assert.equal(harness.state.providerCalls, 1);
  assert.equal(harness.state.logs.length, 1);
  assert.equal(harness.state.ledgers.length, 1);
  assert.equal(harness.state.operation?.status, 'succeeded');
});

test('completed AI operation replays without calling the provider again', async () => {
  const harness = createAiHarness();
  const request = requestFor(harness.rawApiKey, 'ai-replay-key-001');
  const first = harness.service.openAiCall(
    'chat',
    { input: 'hello replay' },
    request,
  );
  await harness.providerStarted;
  harness.resolveProvider({
    output: 'replayed response',
    requestTokens: 1,
    responseTokens: 1,
    totalTokens: 2,
  });
  const result = await first;

  const replay = await harness.service.openAiCall(
    'chat',
    { input: 'hello replay' },
    request,
  );

  assert.deepEqual(replay, result);
  assert.equal(harness.state.providerCalls, 1);
  assert.equal(harness.state.logs.length, 1);
  assert.equal(harness.state.ledgers.length, 1);
});

test('AI accounting failure rolls back the success transaction and fails the operation', async () => {
  const harness = createAiHarness({
    ledgerCreateError: new Error('ledger unavailable'),
  });
  const request = requestFor(harness.rawApiKey, 'ai-accounting-key-001');
  const call = harness.service.openAiCall(
    'chat',
    { input: 'accounting failure' },
    request,
  );
  await harness.providerStarted;
  harness.resolveProvider({
    output: 'provider output',
    requestTokens: 1,
    responseTokens: 1,
    totalTokens: 2,
  });

  await assert.rejects(call, /accounting could not be completed/);
  assert.equal(harness.state.operation?.status, 'failed');
  assert.equal(harness.state.ledgers.length, 0);
  assert.equal(harness.state.logs.length, 1);
});

test('AI provider failure records a failed operation in the failure transaction', async () => {
  const harness = createAiHarness({
    providerError: new Error('provider unavailable'),
  });
  const request = requestFor(harness.rawApiKey, 'ai-provider-key-001');
  const call = harness.service.openAiCall(
    'chat',
    { input: 'provider failure' },
    request,
  );
  await harness.providerStarted;

  await assert.rejects(call, /provider unavailable/);
  assert.equal(harness.state.operation?.status, 'failed');
  assert.equal(harness.state.logs.length, 1);
  assert.equal(harness.state.ledgers.length, 0);
});

test('failed AI operation replay preserves the original HTTP status', async () => {
  const harness = createAiHarness({
    providerError: new Error('provider unavailable'),
  });
  const request = requestFor(harness.rawApiKey, 'ai-failed-replay-key');
  await assert.rejects(
    harness.service.openAiCall(
      'chat',
      { input: 'provider failure replay' },
      request,
    ),
    /provider unavailable/,
  );

  await assert.rejects(
    harness.service.openAiCall(
      'chat',
      { input: 'provider failure replay' },
      request,
    ),
    (error: unknown) =>
      error instanceof HttpException && error.getStatus() === 502,
  );
  assert.equal(harness.state.providerCalls, 1);
  assert.equal(harness.state.logs.length, 1);
});
