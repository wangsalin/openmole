import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import {
  AuthenticatedRequest,
  TenantContext,
} from '../../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  ListObjectStorageHistoryDto,
  UpsertObjectStorageConfigurationDto,
} from './dto/object-storage.dto';
import { ObjectStorageService } from './object-storage.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/v1/system/storage')
export class ObjectStorageController {
  constructor(private readonly storage: ObjectStorageService) {}

  @Get()
  @RequirePermissions('system.storage.read')
  list(@CurrentTenantContext() tenantContext: TenantContext) {
    return this.storage.list(tenantContext);
  }

  @Get('history')
  @RequirePermissions('system.storage.read')
  history(
    @Query() query: ListObjectStorageHistoryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.storage.history(query, tenantContext);
  }

  @Put(':purpose')
  @RequirePermissions('system.storage.update')
  upsert(
    @Param('purpose') purpose: string,
    @Body() body: UpsertObjectStorageConfigurationDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.storage.upsert(purpose, body, tenantContext, request);
  }

  @Post(':purpose/test')
  @RequirePermissions('system.storage.test')
  test(
    @Param('purpose') purpose: string,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.storage.test(purpose, tenantContext, request);
  }
}
