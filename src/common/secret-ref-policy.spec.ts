import assert from 'node:assert/strict';
import { BadRequestException } from '@nestjs/common';
import { test } from 'node:test';
import {
  assertAllowedSecretRef,
  isAllowedSecretRef,
} from './secret-ref-policy';

test('webhook secret references require the WEBHOOK_ namespace', () => {
  assert.equal(
    assertAllowedSecretRef(' WEBHOOK_SIGNING_SECRET ', 'webhook'),
    'WEBHOOK_SIGNING_SECRET',
  );
  assert.equal(isAllowedSecretRef('WEBHOOK_DELIVERY_SECRET', 'webhook'), true);
  assert.equal(isAllowedSecretRef('webhook_signing_secret', 'webhook'), false);
  assert.equal(isAllowedSecretRef('PAYMENT_WEBHOOK_SECRET', 'webhook'), false);
});

test('payment secret references allow PAYMENT_ and provider namespaces', () => {
  for (const secretRef of [
    'PAYMENT_WEBHOOK_SECRET',
    'STRIPE_WEBHOOK_SECRET',
    'WECHAT_WEBHOOK_SECRET',
    'ALIPAY_WEBHOOK_SECRET',
  ]) {
    assert.equal(isAllowedSecretRef(secretRef, 'payment'), true, secretRef);
  }
  assert.equal(isAllowedSecretRef('CHANNEL_WEBHOOK_SECRET', 'payment'), false);
});

test('reserved environment variables are rejected for both secret scopes', () => {
  for (const scope of ['webhook', 'payment'] as const) {
    for (const secretRef of [
      'JWT_SECRET',
      'DATABASE_URL',
      'AUTH_CONFIG_ENCRYPTION_KEY',
    ]) {
      assert.equal(isAllowedSecretRef(secretRef, scope), false, secretRef);
      assert.throws(
        () => assertAllowedSecretRef(secretRef, scope),
        BadRequestException,
        `${scope}:${secretRef}`,
      );
    }
  }
});
