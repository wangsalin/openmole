import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

export const RATE_LIMIT_REDIS_CLIENT = Symbol('RATE_LIMIT_REDIS_CLIENT');

const FIXED_WINDOW_SCRIPT = `
local ttlTarget = tonumber(ARGV[1]) or 1
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if count == 1 or ttl < ttlTarget then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = redis.call('PTTL', KEYS[1])
end
return {count, ttl}
`;

export type RateLimitBackend = 'auto' | 'memory' | 'redis';
export type RateLimitFailureMode = 'closed' | 'open';

export interface RateLimitDecision {
  allowed: boolean;
  count: number;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSec: number;
  backend: 'memory' | 'redis';
  degraded: boolean;
}

export interface RateLimitConsumeInput {
  name: string;
  actor: string;
  limit: number;
  windowSec: number;
}

export interface RateLimitRedisClient {
  readonly status: string;
  connect(): Promise<void>;
  disconnect(): void;
  eval(
    script: string,
    numberOfKeys: number,
    key: string,
    ttlMs: string,
  ): Promise<unknown>;
}

interface MemoryBucket {
  count: number;
  resetAt: number;
}

export class RateLimitBackendUnavailableError extends Error {
  constructor() {
    super('Distributed rate-limit backend is unavailable');
    this.name = 'RateLimitBackendUnavailableError';
  }
}

@Injectable()
export class RateLimitService implements OnModuleDestroy {
  private readonly logger = new Logger(RateLimitService.name);
  private readonly backend: Exclude<RateLimitBackend, 'auto'>;
  private readonly failureMode: RateLimitFailureMode;
  private readonly prefix: string;
  private readonly connectTimeoutMs: number;
  private readonly commandTimeoutMs: number;
  private readonly memoryBuckets = new Map<string, MemoryBucket>();
  private lastSweepAt = Date.now();
  private lastBackendWarningAt = 0;
  private redis?: RateLimitRedisClient;
  private redisInitialized = false;

  constructor(
    private readonly config: ConfigService,
    @Optional()
    @Inject(RATE_LIMIT_REDIS_CLIENT)
    redisClient?: RateLimitRedisClient,
  ) {
    const configuredBackend = this.parseBackend(
      this.config.get<string>('RATE_LIMIT_BACKEND'),
    );
    const isProduction =
      (this.config.get<string>('NODE_ENV') ?? process.env.NODE_ENV) ===
      'production';
    this.backend =
      configuredBackend === 'auto'
        ? isProduction
          ? 'redis'
          : 'memory'
        : configuredBackend;
    this.failureMode =
      this.config.get<string>('RATE_LIMIT_FAILURE_MODE')?.trim().toLowerCase() ===
      'open'
        ? 'open'
        : 'closed';
    this.prefix =
      this.config.get<string>('RATE_LIMIT_REDIS_PREFIX')?.trim() ||
      'openmole:rate-limit';
    this.connectTimeoutMs = this.readInteger(
      'RATE_LIMIT_REDIS_CONNECT_TIMEOUT_MS',
      1_000,
      100,
      30_000,
    );
    this.commandTimeoutMs = this.readInteger(
      'RATE_LIMIT_REDIS_COMMAND_TIMEOUT_MS',
      750,
      100,
      30_000,
    );
    this.redis = redisClient;
    this.redisInitialized = Boolean(redisClient);
  }

  onModuleDestroy() {
    this.redis?.disconnect();
  }

  async consume(input: RateLimitConsumeInput): Promise<RateLimitDecision> {
    if (this.backend === 'memory') {
      return this.consumeMemory(input, false);
    }

    try {
      return await this.consumeRedis(input);
    } catch {
      if (this.failureMode === 'open') {
        this.warnBackendFailure(
          'Redis rate-limit backend unavailable, using per-instance fallback',
        );
        return this.consumeMemory(input, true);
      }
      this.warnBackendFailure(
        'Redis rate-limit backend unavailable, rejecting limited requests',
      );
      throw new RateLimitBackendUnavailableError();
    }
  }

  private async consumeRedis(
    input: RateLimitConsumeInput,
  ): Promise<RateLimitDecision> {
    const client = await this.getRedisClient();
    const now = Date.now();
    const windowMs = input.windowSec * 1_000;
    const windowStart = Math.floor(now / windowMs) * windowMs;
    const resetAt = windowStart + windowMs;
    const windowTtlMs = Math.max(1, resetAt - now + 1_000);
    const key = [
      this.prefix,
      input.name,
      input.actor,
      String(windowStart),
    ].join(':');
    const result = await this.withTimeout(
      client.eval(
        FIXED_WINDOW_SCRIPT,
        1,
        key,
        String(windowTtlMs),
      ),
      this.commandTimeoutMs,
    );
    const [rawCount, rawTtl] = Array.isArray(result) ? result : [];
    const count = Number(rawCount);
    const returnedTtlMs = Number(rawTtl);
    if (
      !Number.isSafeInteger(count) ||
      count < 1 ||
      !Number.isFinite(returnedTtlMs) ||
      returnedTtlMs <= 0
    ) {
      throw new RateLimitBackendUnavailableError();
    }

    return this.decision(
      input,
      count,
      resetAt,
      'redis',
      false,
    );
  }

  private consumeMemory(
    input: RateLimitConsumeInput,
    degraded: boolean,
  ): RateLimitDecision {
    const now = Date.now();
    this.sweepMemory(now);
    const key = `${input.name}:${input.actor}`;
    const current = this.memoryBuckets.get(key);
    const bucket =
      current && current.resetAt > now
        ? current
        : {
            count: 0,
            resetAt: now + input.windowSec * 1_000,
          };
    bucket.count += 1;
    this.memoryBuckets.set(key, bucket);
    return this.decision(
      input,
      bucket.count,
      bucket.resetAt,
      'memory',
      degraded,
    );
  }

  private decision(
    input: RateLimitConsumeInput,
    count: number,
    resetAt: number,
    backend: 'memory' | 'redis',
    degraded: boolean,
  ): RateLimitDecision {
    return {
      allowed: count <= input.limit,
      count,
      limit: input.limit,
      remaining: Math.max(0, input.limit - count),
      resetAt,
      retryAfterSec: Math.max(
        1,
        Math.ceil((resetAt - Date.now()) / 1_000),
      ),
      backend,
      degraded,
    };
  }

  private async getRedisClient() {
    if (!this.redisInitialized) {
      this.redis = this.createRedisClient();
      this.redisInitialized = true;
    }
    const client = this.redis;
    if (!client) throw new RateLimitBackendUnavailableError();
    if (client.status === 'wait') {
      await this.withTimeout(client.connect(), this.connectTimeoutMs);
    }
    if (client.status !== 'ready') {
      throw new RateLimitBackendUnavailableError();
    }
    return client;
  }

  private createRedisClient(): RateLimitRedisClient {
    const commonOptions = {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      connectTimeout: this.connectTimeoutMs,
    };
    const redisUrl = this.config.get<string>('REDIS_URL')?.trim();
    if (redisUrl) {
      return new Redis(redisUrl, commonOptions);
    }
    return new Redis({
      ...commonOptions,
      host: this.config.get<string>('REDIS_HOST') ?? 'localhost',
      port: this.readInteger('REDIS_PORT', 6379, 1, 65_535),
      password: this.config.get<string>('REDIS_PASSWORD') || undefined,
      db: this.readInteger('REDIS_DB', 0, 0, 15),
    });
  }

  private parseBackend(value?: string): RateLimitBackend {
    const normalized = value?.trim().toLowerCase();
    if (normalized === 'memory' || normalized === 'redis') {
      return normalized;
    }
    return 'auto';
  }

  private readInteger(
    key: string,
    fallback: number,
    min: number,
    max: number,
  ) {
    const raw = this.config.get<string | number>(key);
    const value = Number(raw ?? fallback);
    if (!Number.isInteger(value) || value < min || value > max) {
      return fallback;
    }
    return value;
  }

  private async withTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
  ): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new RateLimitBackendUnavailableError()),
            timeoutMs,
          );
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private sweepMemory(now: number) {
    if (now - this.lastSweepAt < 60_000) return;
    this.lastSweepAt = now;
    for (const [key, bucket] of this.memoryBuckets) {
      if (bucket.resetAt <= now) {
        this.memoryBuckets.delete(key);
      }
    }
  }

  private warnBackendFailure(message: string) {
    const now = Date.now();
    if (now - this.lastBackendWarningAt < 60_000) return;
    this.lastBackendWarningAt = now;
    this.logger.warn(message);
  }
}
