import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { SiteSettingsService } from '../../modules/system/site-settings.service';

const MAINTENANCE_ALLOWED_PATHS = [
  '/public/v1/site-status',
  '/public/v1/site-settings',
  '/admin/v1/system/site-settings',
];

@Injectable()
export class MaintenanceModeMiddleware implements NestMiddleware {
  constructor(private readonly siteSettings: SiteSettingsService) {}

  async use(request: Request, response: Response, next: NextFunction) {
    if (
      request.method === 'OPTIONS' ||
      this.isAlwaysAllowed(request.path, request.method)
    ) {
      next();
      return;
    }

    try {
      const state = await this.siteSettings.getMaintenanceState();
      if (!state.maintenanceEnabled) {
        next();
        return;
      }

      response
        .status(503)
        .setHeader('cache-control', 'no-store')
        .setHeader('retry-after', '60')
        .json({
          requestId:
            (request as Request & { requestId?: string }).requestId ?? undefined,
          code: 'MAINTENANCE_MODE',
          message: state.maintenanceMessage || '系统正在维护，请稍后再试。',
          statusCode: 503,
          timestamp: new Date().toISOString(),
          path: request.originalUrl ?? request.url,
        });
    } catch {
      // Dependency failures are reported by the target endpoint and health checks.
      next();
    }
  }

  private isAlwaysAllowed(path: string, method: string) {
    return (
      path === '/' ||
      path === '/health' ||
      path.startsWith('/health/') ||
      path === '/metrics' ||
      path === '/docs' ||
      path.startsWith('/docs/') ||
      path === '/docs-json' ||
      path === '/docs-yaml' ||
      path === '/auth' ||
      path.startsWith('/auth/') ||
      path === '/favicon.ico' ||
      MAINTENANCE_ALLOWED_PATHS.includes(path) ||
      (method === 'GET' &&
        (path === '/admin/v1/apps' ||
          path.startsWith('/admin/v1/apps/')))
    );
  }
}
