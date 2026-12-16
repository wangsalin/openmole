import assert from 'node:assert/strict';
import {
  ExecutionContext,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { test } from 'node:test';
import {
  RateLimitOptions,
  RATE_LIMIT_METADATA,
} from '../decorators/rate-limit.decorator';
import {
  RateLimitRedisClient,
  RateLimitService,
} from '../rate-limit/rate-limit.service';
import { AuthenticatedRequest } from '../types/authenticated-request';
import { AuthController } from '../../modules/auth/auth.controller';
import { RateLimitGuard } from './rate-limit.guard';

function makeGuard(options: RateLimitOptions) {
  const reflector = {
    getAllAndOverride: (metadata: string) =>
      metadata === RATE_LIMIT_METADATA ? options : undefined,
  } as unknown as Reflector;
  const config = {
    get: (key: string) =>
      key === 'RATE_LIMIT_BACKEND' ? 'memory' : undefined,
  } as unknown as ConfigService;
  return new RateLimitGuard(reflector, new RateLimitService(config));
}

function makeContext(
  request: AuthenticatedRequest,
  headers: Record<string, string | number> = {},
): ExecutionContext {
  return {
    getHandler: () => (() => undefined),
    getClass: () => class DummyController {},
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({
        setHeader: (name: string, value: string | number) => {
          headers[name] = value;
        },
      }),
    }),
  } as unknown as ExecutionContext;
}

function isRateLimited(error: unknown) {
  return (
    error instanceof HttpException &&
    error.getStatus() === HttpStatus.TOO_MANY_REQUESTS
  );
}

test('login metadata always keys the rate limit by client IP', () => {
  const options = Reflect.getMetadata(
    RATE_LIMIT_METADATA,
    AuthController.prototype.login,
  ) as RateLimitOptions;

  assert.equal(options.name, 'auth.login');
  assert.equal(options.keyBy, 'ip');
});

test('login IP buckets ignore spoofed forwarding and authorization headers', async () => {
  const guard = makeGuard({
    name: 'auth.login',
    limit: 1,
    windowSec: 60,
    keyBy: 'ip',
  });

  assert.equal(
    await guard.canActivate(
      makeContext({
        ip: '203.0.113.10',
        method: 'POST',
        headers: {
          'x-forwarded-for': '198.51.100.1',
          authorization: 'Bearer forged-one',
        },
      }),
    ),
    true,
  );

  await assert.rejects(
    () =>
      guard.canActivate(
        makeContext({
          ip: '203.0.113.10',
          method: 'POST',
          headers: {
            'x-forwarded-for': '198.51.100.2',
            authorization: 'Bearer forged-two',
          },
        }),
      ),
    isRateLimited,
  );
});

test('trusted proxy client IP creates independent rate-limit buckets', async () => {
  const guard = makeGuard({
    name: 'auth.login',
    limit: 1,
    windowSec: 60,
    keyBy: 'ip',
  });

  assert.equal(
    await guard.canActivate(
      makeContext({
        ip: '198.51.100.10',
        method: 'POST',
        headers: {},
      }),
    ),
    true,
  );
  await assert.rejects(
    () =>
      guard.canActivate(
        makeContext({
          ip: '198.51.100.10',
          method: 'POST',
          headers: {},
        }),
      ),
    isRateLimited,
  );
  assert.equal(
    await guard.canActivate(
      makeContext({
        ip: '198.51.100.11',
        method: 'POST',
        headers: {},
      }),
    ),
    true,
  );
});

test('guard returns a stable 503 when fail-closed Redis is unavailable', async () => {
  const options: RateLimitOptions = {
    name: 'auth.login',
    limit: 5,
    windowSec: 60,
    keyBy: 'ip',
  };
  const reflector = {
    getAllAndOverride: (metadata: string) =>
      metadata === RATE_LIMIT_METADATA ? options : undefined,
  } as unknown as Reflector;
  const config = {
    get: (key: string) => {
      if (key === 'NODE_ENV') return 'production';
      if (key === 'RATE_LIMIT_BACKEND') return 'redis';
      if (key === 'RATE_LIMIT_FAILURE_MODE') return 'closed';
      return undefined;
    },
  } as unknown as ConfigService;
  const redis: RateLimitRedisClient = {
    status: 'ready',
    connect: async () => undefined,
    disconnect: () => undefined,
    eval: async () => {
      throw new Error('redis unavailable');
    },
  };
  const guard = new RateLimitGuard(
    reflector,
    new RateLimitService(config, redis),
  );

  await assert.rejects(
    () =>
      guard.canActivate(
        makeContext({
          ip: '203.0.113.10',
          method: 'POST',
          headers: {},
        }),
      ),
    (error) =>
      error instanceof HttpException &&
      error.getStatus() === HttpStatus.SERVICE_UNAVAILABLE &&
      (error.getResponse() as { code?: string }).code ===
        'RATE_LIMIT_BACKEND_UNAVAILABLE',
  );
});
