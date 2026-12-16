import {
  Controller,
  Get,
  NotFoundException,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request, Response } from 'express';
import {
  isMetricsRequestAuthorized,
  MetricsService,
} from './metrics.service';

function isEnabledFlag(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return false;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

@Controller()
export class MetricsController {
  constructor(
    private readonly metrics: MetricsService,
    private readonly config: ConfigService,
  ) {}

  @Get('metrics')
  scrape(@Req() request: Request, @Res() response: Response): void {
    if (!isEnabledFlag(this.config.get<string>('METRICS_ENABLED'))) {
      throw new NotFoundException();
    }

    const expectedToken =
      this.config.get<string>('METRICS_TOKEN')?.trim() ?? '';
    if (expectedToken) {
      if (!isMetricsRequestAuthorized(request.headers, expectedToken)) {
        throw new UnauthorizedException('Invalid metrics token');
      }
    } else if (
      !isEnabledFlag(
        this.config.get<string>('METRICS_ALLOW_UNAUTHENTICATED'),
      )
    ) {
      throw new ServiceUnavailableException({
        code: 'METRICS_NOT_CONFIGURED',
        message:
          'Metrics endpoint requires METRICS_TOKEN or explicit METRICS_ALLOW_UNAUTHENTICATED=true',
      });
    }

    response.setHeader(
      'Content-Type',
      'text/plain; version=0.0.4; charset=utf-8',
    );
    response.setHeader('Cache-Control', 'no-store');
    response.status(200).send(this.metrics.renderPrometheus());
  }
}
