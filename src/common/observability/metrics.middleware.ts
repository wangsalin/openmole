import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { MetricsService } from './metrics.service';

export interface RouteTemplateSource {
  route?: {
    path?: unknown;
  } | null;
  baseUrl?: string;
}

export function resolveRequestRouteTemplate(
  request: RouteTemplateSource,
): string {
  const routePath = request.route?.path;
  if (typeof routePath !== 'string' || !routePath.trim()) {
    return 'unmatched';
  }
  const normalizedRoute = routePath.trim();
  const baseUrl = request.baseUrl?.trim() ?? '';
  if (!baseUrl || normalizedRoute.startsWith(baseUrl)) {
    return normalizedRoute;
  }
  return `${baseUrl}${normalizedRoute}`;
}

@Injectable()
export class MetricsMiddleware implements NestMiddleware {
  constructor(private readonly metrics: MetricsService) {}

  use(request: Request, response: Response, next: NextFunction): void {
    const pathname = (request.originalUrl ?? request.url ?? '').split('?')[0];
    if (request.method === 'GET' && pathname === '/metrics') {
      next();
      return;
    }

    const startedAt = process.hrtime.bigint();
    let recorded = false;
    const record = (statusCode: number) => {
      if (recorded) return;
      recorded = true;
      const durationSeconds =
        Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
      this.metrics.recordHttpRequest({
        method: request.method,
        route: resolveRequestRouteTemplate(
          request as unknown as RouteTemplateSource,
        ),
        statusCode,
        durationSeconds,
      });
    };

    response.once('finish', () => record(response.statusCode));
    response.once('close', () => {
      if (!response.writableEnded) record(0);
    });
    next();
  }
}
