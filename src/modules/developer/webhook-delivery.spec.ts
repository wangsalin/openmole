import assert from 'node:assert/strict';
import { BadRequestException } from '@nestjs/common';
import { validate } from 'class-validator';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import { DeveloperService } from './developer.service';
import { CreateWebhookDto } from './dto/developer.dto';
import { WebhookDeliveryService } from './webhook-delivery.service';

const superAdminContext: TenantContext = {
  appId: 'app-a',
  tenantId: null,
  userId: 'user-a',
  isPlatform: true,
  isSuperAdmin: true,
  roleIds: ['role-a'],
};

function webhookBody(secretRef?: string) {
  return Object.assign(new CreateWebhookDto(), {
    appId: 'app-a',
    tenantId: 'tenant-a',
    name: 'Events',
    url: 'https://hooks.example/events',
    events: ['api_key.disabled'],
    secretRef,
  });
}

test('webhook DTOs allow WEBHOOK_ references and reject reserved variables', async () => {
  assert.deepEqual(await validate(webhookBody('WEBHOOK_SIGNING_SECRET')), []);

  for (const secretRef of [
    'JWT_SECRET',
    'DATABASE_URL',
    'AUTH_CONFIG_ENCRYPTION_KEY',
    'PAYMENT_WEBHOOK_SECRET',
  ]) {
    const errors = await validate(webhookBody(secretRef));
    assert.equal(
      errors.some((error) => error.property === 'secretRef'),
      true,
      secretRef,
    );
  }
});

test('webhook creation rejects unsafe secretRef values at the service boundary', async () => {
  const service = new DeveloperService({} as never, {} as never);

  await assert.rejects(
    service.createWebhook(webhookBody('JWT_SECRET'), superAdminContext),
    BadRequestException,
  );
});

test('webhook delivery rejects unsafe stored secretRef values before reading config', async () => {
  let readUnsafeKey = false;
  const service = new WebhookDeliveryService(
    {
      webhook: {
        findUnique: async () => ({
          id: 'webhook-a',
          url: 'https://hooks.example/events',
          status: 'active',
          secretRef: 'JWT_SECRET',
        }),
      },
      webhookDelivery: {
        findUnique: async () => ({
          id: 'delivery-a',
          webhookId: 'webhook-a',
          eventType: 'api_key.disabled',
          payload: {},
          createdAt: new Date('2026-12-14T08:00:00.000Z'),
        }),
        update: async (input: {
          data: Record<string, unknown>;
        }) => ({
          id: 'delivery-a',
          webhookId: 'webhook-a',
          eventType: 'api_key.disabled',
          payload: {},
          createdAt: new Date('2026-12-14T08:00:00.000Z'),
          updatedAt: new Date('2026-12-14T08:00:01.000Z'),
          attemptCount: 1,
          responseStatus: null,
          nextRetryAt: input.data.nextRetryAt,
          ...input.data,
        }),
      },
    } as never,
    {
      get: (key: string) => {
        if (key === 'JWT_SECRET') readUnsafeKey = true;
        return undefined;
      },
    } as never,
  );

  const failed = await service.retry('webhook-a', 'delivery-a');
  assert.equal(failed.status, 'failed');
  assert.match(String(failed.responseBody), /reserved/);
  assert.equal(readUnsafeKey, false);
});

test('webhook retry rejects disabled subscriptions without recording a delivery', async () => {
  let deliveryUpdates = 0;
  const service = new WebhookDeliveryService(
    {
      webhook: {
        findUnique: async () => ({
          id: 'webhook-a',
          url: 'https://hooks.example/events',
          status: 'disabled',
          secretRef: null,
        }),
      },
      webhookDelivery: {
        findUnique: async () => ({
          id: 'delivery-a',
          webhookId: 'webhook-a',
          eventType: 'api_key.disabled',
          payload: {},
          createdAt: new Date('2026-12-14T08:00:00.000Z'),
        }),
        update: async () => {
          deliveryUpdates += 1;
          return {};
        },
      },
    } as never,
    { get: () => undefined } as never,
  );

  await assert.rejects(
    () => service.retry('webhook-a', 'delivery-a'),
    BadRequestException,
  );
  assert.equal(deliveryUpdates, 0);
});
