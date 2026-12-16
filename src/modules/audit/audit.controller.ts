import { Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { TenantContext } from '../../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuditQueryDto } from './dto/audit-query.dto';
import { ExportAuditLogsDto } from './dto/export-audit-logs.dto';
import { AuditService } from './audit.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/v1/audit-logs')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @RequirePermissions('system.audit.read')
  list(
    @Query() query: AuditQueryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.audit.list(query, tenantContext);
  }

  @Get('export')
  @RequirePermissions('system.audit.read')
  async exportCsv(
    @Query() query: ExportAuditLogsDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Res() response: Response,
  ) {
    const result = await this.audit.exportCsv(query, tenantContext);
    response.setHeader('Content-Type', result.contentType);
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${result.filename}"`,
    );
    response.setHeader('Content-Length', String(Buffer.byteLength(result.csv)));
    response.setHeader('X-Export-Row-Count', String(result.rowCount));
    response.setHeader('X-Export-Truncated', String(result.truncated));
    response.send(result.csv);
  }
}
