import { SetMetadata } from '@nestjs/common';

export const RATE_LIMIT_METADATA = 'openmole:rate-limit';

export type RateLimitKeyBy = 'ip' | 'authorization' | 'authorization-or-ip';

export interface RateLimitOptions {
  name: string;
  limit: number;
  windowSec: number;
  keyBy?: RateLimitKeyBy;
}

export const RateLimit = (options: RateLimitOptions) =>
  SetMetadata(RATE_LIMIT_METADATA, options);
