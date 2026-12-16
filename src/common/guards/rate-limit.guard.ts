import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'crypto';
import { Response } from 'express';
import {
  RATE_LIMIT_METADATA,
  RateLimitOptions,
} from '../decorators/rate-limit.decorator';
import {
  RateLimitBackendUnavailableError,
  RateLimitService,
} from '../rate-limit/rate-limit.service';
import { AuthenticatedRequest } from '../types/authenticated-request';

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly rateLimits: RateLimitService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const options = this.reflector.getAllAndOverride<RateLimitOptions>(
      RATE_LIMIT_METADATA,
      [context.getHandler(), context.getClass()],
    );
    if (!options) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const actor = this.actor(options, request);
    let decision;
    try {
      decision = await this.rateLimits.consume({
        name: options.name,
        actor: actor ?? 'unknown',
        limit: options.limit,
        windowSec: options.windowSec,
      });
    } catch (error) {
      if (!(error instanceof RateLimitBackendUnavailableError)) throw error;
      throw new HttpException(
        {
          code: 'RATE_LIMIT_BACKEND_UNAVAILABLE',
          message: 'Rate limiting is temporarily unavailable',
          details: {
            retryAfterSec: 1,
          },
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const response = context.switchToHttp().getResponse<Response>();
    response.setHeader('x-ratelimit-limit', decision.limit);
    response.setHeader('x-ratelimit-remaining', decision.remaining);
    response.setHeader(
      'x-ratelimit-reset',
      Math.ceil(decision.resetAt / 1_000),
    );
    response.setHeader('x-ratelimit-backend', decision.backend);
    if (decision.degraded) {
      response.setHeader('x-ratelimit-degraded', '1');
    }
    if (decision.allowed) return true;

    response.setHeader('retry-after', decision.retryAfterSec);
    throw new HttpException(
      {
        code: 'RATE_LIMITED',
        message: 'Too many requests',
        details: {
          limit: options.limit,
          windowSec: options.windowSec,
          retryAfterSec: decision.retryAfterSec,
        },
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  private actor(options: RateLimitOptions, request: AuthenticatedRequest) {
    const authorization = this.firstHeader(request.headers.authorization);
    const keyBy = options.keyBy ?? 'authorization-or-ip';
    return this.resolveActor(keyBy, authorization, request.ip);
  }

  private resolveActor(
    keyBy: NonNullable<RateLimitOptions['keyBy']>,
    authorization?: string,
    ip?: string,
  ) {
    if (keyBy === 'ip') return ip;
    if (authorization) return this.hash(authorization);
    return keyBy === 'authorization-or-ip' ? ip : undefined;
  }

  private firstHeader(value: string | string[] | undefined) {
    return Array.isArray(value) ? value[0] : value;
  }

  private hash(value: string) {
    return createHash('sha256').update(value).digest('hex').slice(0, 24);
  }
}
