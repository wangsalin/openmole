import assert from 'node:assert/strict';
import {
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { validate } from 'class-validator';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import { DeveloperService } from './developer.service';
import {
  CreateWebhookDto,
  UpdateWebhookDto,
} from './dto/developer.dto';

const tenantContext: TenantContext = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  userId: 'user-a',
  isPlatform: false,
  isAppScope: false,
  roleIds: ['role-a'],
};

function webhookFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'webhook-a',
    appId: 'app-a',
    tenantId: 'tenant-a',
    name: 'Billing events',
    url: 'https://hooks.example/events',
    secretRef: 'WEBHOOK_CURRENT_SECRET',
    previousSecretRef: 'WEBHOOK_PREVIOUS_SECRET',
    previousSecretExpiresAt: new Date(Date.now() + 60_000),
    events: ['subscription.opened'],
    status: 'active',
    createdAt: new Date('2026-12-14T08:00:00.000Z'),
    updatedAt: new Date('2026-12-14T08:00:00.000Z'),
    ...overrides,
  };
}

test('developer lists return pagination objects without webhook secret references', async () => {
  const service = new DeveloperService(
    {
      webhook: {
        findMany: async () => [webhookFixture()],
        count: async () => 1,
      },
    } as never,
    {} as never,
  );

  const page = await service.webhooks(
    { page: 1, pageSize: 20 },
    tenantContext,
  );
  const webhook = page.items[0] as Record<string, unknown>;

  assert.equal(page.total, 1);
  assert.equal(page.page, 1);
  assert.equal(page.pageSize, 20);
  assert.equal(page.hasMore, false);
  assert.equal(webhook.secretConfigured, true);
  assert.equal(webhook.previousSecretConfigured, true);
  assert.equal('secretRef' in webhook, false);
  assert.equal('previousSecretRef' in webhook, false);
});

test('API key rotation creates a replacement and preserves only the configured overlap', async () => {
  const currentExpiresAt = new Date(Date.now() + 86_400_000);
  let createdData: Record<string, unknown> | undefined;
  let previousUpdate: Record<string, unknown> | undefined;
  const service = new DeveloperService(
    {
      apiKey: {
        findUnique: async () =>
          webhookFixture({
            id: 'api-key-a',
            keyPrefix: 'sk_oldpref',
            scopes: ['ai:chat'],
            expiresAt: currentExpiresAt,
          }),
      },
      $transaction: async (
        operation: (transaction: unknown) => Promise<unknown>,
      ) =>
        operation({
          apiKey: {
            create: async (input: { data: Record<string, unknown> }) => {
              createdData = input.data;
              return {
                id: 'api-key-b',
                appId: 'app-a',
                tenantId: 'tenant-a',
                name: input.data.name,
                keyPrefix: 'sk_newpref',
                scopes: input.data.scopes,
                expiresAt: input.data.expiresAt,
                status: 'active',
                createdBy: input.data.createdBy,
                rotatedFromId: input.data.rotatedFromId,
                createdAt: new Date(),
              };
            },
            update: async (input: {
              data: Record<string, unknown>;
            }) => {
              previousUpdate = input.data;
              return {
                id: 'api-key-a',
                name: 'Production key',
                keyPrefix: 'sk_oldpref',
                expiresAt: input.data.expiresAt,
                status: input.data.status ?? 'active',
              };
            },
          },
        }),
    } as never,
    {} as never,
  );
  (service as unknown as {
    createKeyMaterial: () => Promise<{
      rawKey: string;
      keyPrefix: string;
      keyHash: string;
    }>;
  }).createKeyMaterial = async () => ({
    rawKey: 'sk_new_once_only_value',
    keyPrefix: 'sk_newpref',
    keyHash: 'hash',
  });

  const before = Date.now();
  const result = await service.rotateApiKey(
    'api-key-a',
    { overlapSeconds: 120 },
    tenantContext,
  );
  const after = Date.now();

  assert.equal(result.apiKey, 'sk_new_once_only_value');
  assert.equal(result.key.id, 'api-key-b');
  assert.equal(createdData?.rotatedFromId, 'api-key-a');
  assert.deepEqual(createdData?.scopes, ['ai:chat']);
  assert.equal(previousUpdate?.status, undefined);
  const retireAt = (previousUpdate?.expiresAt as Date).getTime();
  assert.ok(retireAt >= before + 119_000);
  assert.ok(retireAt <= after + 121_000);
});

test('developer resource mutations reject cross-App and cross-Tenant access', async () => {
  const service = new DeveloperService(
    {
      apiKey: {
        findUnique: async () => ({
          id: 'api-key-a',
          appId: 'app-b',
          tenantId: 'tenant-b',
          status: 'active',
        }),
      },
      webhook: {
        findUnique: async () => webhookFixture({ tenantId: 'tenant-b' }),
      },
    } as never,
    {} as never,
  );

  await assert.rejects(
    () => service.disableApiKey('api-key-a', tenantContext),
    ForbiddenException,
  );
  await assert.rejects(
    () =>
      service.updateWebhook(
        'webhook-a',
        { name: 'Blocked update' },
        tenantContext,
      ),
    ForbiddenException,
  );
});

test('webhook updates validate URLs before persistence and redact secrets in responses', async () => {
  let updateCalls = 0;
  const service = new DeveloperService(
    {
      webhook: {
        findUnique: async () => webhookFixture(),
        update: async () => {
          updateCalls += 1;
          return webhookFixture({
            name: 'Updated',
            secretRef: 'WEBHOOK_NEXT_SECRET',
          });
        },
      },
    } as never,
    {} as never,
  );

  await assert.rejects(
    () =>
      service.updateWebhook(
        'webhook-a',
        { url: 'http://127.0.0.1/internal' },
        tenantContext,
      ),
    BadRequestException,
  );
  assert.equal(updateCalls, 0);

  const updated = await service.updateWebhook(
    'webhook-a',
    { name: 'Updated', secretRef: 'WEBHOOK_NEXT_SECRET' },
    tenantContext,
  );
  assert.equal(updateCalls, 1);
  assert.equal('secretRef' in updated, false);
  assert.equal('previousSecretRef' in updated, false);
  assert.equal(updated.secretConfigured, true);
});

test('webhook tests and delivery retries use the scoped delivery service', async () => {
  const calls: string[] = [];
  const delivery = {
    id: 'delivery-a',
    webhookId: 'webhook-a',
    eventType: 'webhook.test',
    payload: { test: true },
    status: 'succeeded',
    attemptCount: 1,
    responseStatus: 202,
    responseBody: 'accepted',
    nextRetryAt: null,
    createdAt: new Date('2026-12-14T08:00:00.000Z'),
    updatedAt: new Date('2026-12-14T08:00:01.000Z'),
  };
  const service = new DeveloperService(
    {
      webhook: {
        findUnique: async () => webhookFixture(),
      },
    } as never,
    {
      test: async (webhookId: string) => {
        calls.push(`test:${webhookId}`);
        return delivery;
      },
      retry: async (webhookId: string, deliveryId: string) => {
        calls.push(`retry:${webhookId}:${deliveryId}`);
        return delivery;
      },
    } as never,
  );

  assert.equal((await service.testWebhook('webhook-a', tenantContext)).id, 'delivery-a');
  assert.equal(
    (await service.retryDelivery('webhook-a', 'delivery-a', tenantContext)).id,
    'delivery-a',
  );
  assert.deepEqual(calls, [
    'test:webhook-a',
    'retry:webhook-a:delivery-a',
  ]);
});

test('webhook DTOs only accept catalog events and nullable secret references', async () => {
  const invalidCreate = Object.assign(new CreateWebhookDto(), {
    appId: 'app-a',
    tenantId: 'tenant-a',
    name: 'Unsafe',
    url: 'https://hooks.example/events',
    events: ['custom.manual.event'],
  });
  const invalidUpdate = Object.assign(new UpdateWebhookDto(), {
    secretRef: 'JWT_SECRET',
  });
  const nullableUpdate = Object.assign(new UpdateWebhookDto(), {
    secretRef: null,
  });

  assert.equal(
    (await validate(invalidCreate)).some(
      (error) => error.property === 'events',
    ),
    true,
  );
  assert.equal(
    (await validate(invalidUpdate)).some(
      (error) => error.property === 'secretRef',
    ),
    true,
  );
  assert.deepEqual(await validate(nullableUpdate), []);
});
