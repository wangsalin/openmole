import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import {
  AuthenticatedRequest,
  TenantContext,
} from '../../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { BackupService } from './backup.service';
import {
  ListBackupDrillsDto,
  ListBackupRunsDto,
  RecordBackupDrillDto,
  TriggerBackupDto,
  UpdateBackupPolicyDto,
} from './dto/backup.dto';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/v1/system/backups')
export class BackupController {
  constructor(private readonly backups: BackupService) {}

  @Get('policy')
  @RequirePermissions('system.backup.read')
  policy() {
    return this.backups.policy();
  }

  @Patch('policy')
  @RequirePermissions('system.backup.update')
  updatePolicy(
    @Body() body: UpdateBackupPolicyDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.backups.updatePolicy(body, tenantContext, request);
  }

  @Get('drills')
  @RequirePermissions('system.backup.read')
  listDrills(
    @Query() query: ListBackupDrillsDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.backups.listDrills(query).then((result) => {
      response.setHeader('X-Page', String(result.page));
      response.setHeader('X-Page-Size', String(result.pageSize));
      response.setHeader('X-Total-Count', String(result.total));
      response.setHeader('X-Has-More', String(result.hasMore));
      return result;
    });
  }

  @Get()
  @RequirePermissions('system.backup.read')
  list(
    @Query() query: ListBackupRunsDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.backups.list(query).then((result) => {
      response.setHeader('X-Page', String(result.page));
      response.setHeader('X-Page-Size', String(result.pageSize));
      response.setHeader('X-Total-Count', String(result.total));
      response.setHeader('X-Has-More', String(result.hasMore));
      return result;
    });
  }

  @Post()
  @RequirePermissions('system.backup.run')
  trigger(
    @Body() body: TriggerBackupDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.backups.trigger(body, tenantContext, request);
  }

  @Get(':id')
  @RequirePermissions('system.backup.read')
  detail(@Param('id') id: string) {
    return this.backups.detail(id);
  }

  @Get(':id/drills')
  @RequirePermissions('system.backup.read')
  listRunDrills(
    @Param('id') id: string,
    @Query() query: ListBackupDrillsDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.backups
      .listDrills({ ...query, backupRunId: id })
      .then((result) => {
        response.setHeader('X-Page', String(result.page));
        response.setHeader('X-Page-Size', String(result.pageSize));
        response.setHeader('X-Total-Count', String(result.total));
        response.setHeader('X-Has-More', String(result.hasMore));
        return result;
      });
  }

  @Post(':id/drills')
  @RequirePermissions('system.backup.run')
  recordDrill(
    @Param('id') id: string,
    @Body() body: RecordBackupDrillDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.backups.recordDrill(id, body, tenantContext, request);
  }

  @Post(':id/verify')
  @RequirePermissions('system.backup.run')
  verify(
    @Param('id') id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.backups.verify(id, tenantContext, request);
  }

  @Get(':id/download')
  @RequirePermissions('system.backup.run')
  async download(
    @Param('id') id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    const result = await this.backups.download(id, tenantContext, request);
    return new StreamableFile(result.stream, {
      type: 'application/gzip',
      disposition: `attachment; filename="${result.fileName}"`,
      length: result.sizeBytes,
    });
  }
}
