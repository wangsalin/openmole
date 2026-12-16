import {
  Body,
  Controller,
  Get,
  Patch,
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
import { UpdateSiteSettingsDto } from './dto/site-settings.dto';
import { SiteSettingsService } from './site-settings.service';

@Controller('public/v1/site-settings')
export class PublicSiteSettingsController {
  constructor(private readonly settings: SiteSettingsService) {}

  @Get()
  get() {
    return this.settings.publicSettings();
  }
}

@Controller('public/v1/site-status')
export class PublicSiteStatusController {
  constructor(private readonly settings: SiteSettingsService) {}

  @Get()
  get() {
    return this.settings.publicStatus();
  }
}

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/v1/system/site-settings')
export class SiteSettingsController {
  constructor(private readonly settings: SiteSettingsService) {}

  @Get()
  @RequirePermissions('system.setting.read')
  get() {
    return this.settings.adminSettings();
  }

  @Patch()
  @RequirePermissions('system.setting.update')
  update(
    @Body() body: UpdateSiteSettingsDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.settings.update(body, tenantContext, request);
  }
}
