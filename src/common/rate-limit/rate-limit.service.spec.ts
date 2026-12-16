import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { test } from 'node:test';
import {
  RateLimitBackendUnavailableError,
  RateLimitRedisClient,
  RateLimitService,
} from './rate-limit.service';

function makeConfig(values: Record<string, string | number>) {
  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

class SharedRedis implements RateLimitRedisClient {
  status = 'ready';
  readonly buckets = new Map<string, number>();
  readonly keys: string[] = [];
  readonly ttls: number[] = [];

  async connect() {
    this.status = 'ready';
  }

  disconnect() {
    this.status = 'end';
  }

  async eval(
    _script: string,
    _numberOfKeys: number,
    key: string,
    ttlMs: string,
  ): Promise<unknown> {
    this.keys.push(key);
    this.ttls.push(Number(ttlMs));
    const count = (this.buckets.get(key) ?? 0) + 1;
    this.buckets.set(key, count);
    return [count, Number(ttlMs)];
  }
}

class FailingRedis extends SharedRedis {
  override async eval(
    _script: string,
    _numberOfKeys: number,
    _key: string,
    _ttlMs: string,
  ): Promise<unknown> {
    throw new Error('redis unavailable');
  }
}

test('two service instances share the same Redis fixed-window bucket', async () => {
  const redis = new SharedRedis();
  const config = makeConfig({
    NODE_ENV: 'production',
    RATE_LIMIT_BACKEND: 'redis',
    RATE_LIMIT_REDIS_PREFIX: 'test-limit',
  });
  const first = new RateLimitService(config, redis);
  const second = new RateLimitService(config, redis);
  const input = {
    name: 'auth.login',
    actor: '203.0.113.10',
    limit: 1,
    windowSec: 60,
  };

  const initial = await first.consume(input);
  const shared = await second.consume(input);

  assert.equal(initial.allowed, true);
  assert.equal(initial.backend, 'redis');
  assert.equal(shared.allowed, false);
  assert.equal(shared.remaining, 0);
  assert.equal(redis.buckets.size, 1);
  assert.ok(redis.ttls[0] > 0);
  assert.ok(redis.ttls[0] <= 61_000);
  assert.equal(shared.resetAt % 60_000, 0);
  assert.match(
    redis.keys[0],
    /^test-limit:auth\.login:203\.0\.113\.10:\d+$/,
  );
});

test('production failure mode fails closed when Redis is unavailable', async () => {
  const service = new RateLimitService(
    makeConfig({
      NODE_ENV: 'production',
      RATE_LIMIT_BACKEND: 'redis',
      RATE_LIMIT_FAILURE_MODE: 'closed',
    }),
    new FailingRedis(),
  );

  await assert.rejects(
    service.consume({
      name: 'auth.login',
      actor: '203.0.113.10',
      limit: 5,
      windowSec: 60,
    }),
    RateLimitBackendUnavailableError,
  );
});

test('explicit fail-open mode degrades to a bounded per-instance bucket', async () => {
  const service = new RateLimitService(
    makeConfig({
      NODE_ENV: 'production',
      RATE_LIMIT_BACKEND: 'redis',
      RATE_LIMIT_FAILURE_MODE: 'open',
    }),
    new FailingRedis(),
  );
  const input = {
    name: 'auth.login',
    actor: '203.0.113.10',
    limit: 1,
    windowSec: 60,
  };

  const first = await service.consume(input);
  const second = await service.consume(input);

  assert.equal(first.allowed, true);
  assert.equal(first.backend, 'memory');
  assert.equal(first.degraded, true);
  assert.equal(second.allowed, false);
});

test('auto mode uses local memory outside production without touching Redis', async () => {
  const redis = new FailingRedis();
  const service = new RateLimitService(
    makeConfig({
      NODE_ENV: 'test',
      RATE_LIMIT_BACKEND: 'auto',
    }),
    redis,
  );

  const decision = await service.consume({
    name: 'open.ai.chat',
    actor: 'key-hash',
    limit: 2,
    windowSec: 60,
  });

  assert.equal(decision.allowed, true);
  assert.equal(decision.backend, 'memory');
  assert.equal(decision.degraded, false);
});
