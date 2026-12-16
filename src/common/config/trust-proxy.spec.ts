import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import { test } from 'node:test';
import express from 'express';
import { resolveTrustProxySetting } from './trust-proxy';

async function requestIp(trustProxy: string | undefined, forwardedFor: string) {
  const app = express();
  app.set('trust proxy', resolveTrustProxySetting(trustProxy));
  app.get('/', (request, response) => {
    response.json({ ip: request.ip });
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  try {
    const address = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${address.port}`, {
      headers: { 'x-forwarded-for': forwardedFor },
    });
    return ((await response.json()) as { ip: string }).ip;
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

test('parses disabled, boolean, hop-count, and proxy-list settings', () => {
  assert.equal(resolveTrustProxySetting(undefined), false);
  assert.equal(resolveTrustProxySetting(' false '), false);
  assert.equal(resolveTrustProxySetting('0'), false);
  assert.equal(resolveTrustProxySetting('true'), true);
  assert.equal(resolveTrustProxySetting('2'), 2);
  assert.equal(resolveTrustProxySetting('loopback'), 'loopback');
  assert.deepEqual(
    resolveTrustProxySetting('loopback, 10.0.0.0/8, 172.16.0.0/12'),
    ['loopback', '10.0.0.0/8', '172.16.0.0/12'],
  );
});

test('Express ignores spoofed forwarding headers without a trusted proxy', async () => {
  const first = await requestIp(undefined, '198.51.100.10');
  const second = await requestIp(undefined, '198.51.100.11');

  assert.equal(first, '127.0.0.1');
  assert.equal(second, first);
});

test('Express uses the forwarded client IP from a trusted loopback proxy', async () => {
  const first = await requestIp('loopback', '198.51.100.10');
  const second = await requestIp('loopback', '198.51.100.11');

  assert.equal(first, '198.51.100.10');
  assert.equal(second, '198.51.100.11');
});
