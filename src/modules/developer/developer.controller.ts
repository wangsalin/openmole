import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { RequireAnyPermissions } from '../../common/decorators/require-any-permissions.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { ModuleEnabledGuard } from '../../common/modules/module-enabled.guard';
import { RequireModule } from '../../common/modules/require-module.decorator';
import {
  AuthenticatedRequest,
  TenantContext,
} from '../../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  CreateApiKeyDto,
  CreateWebhookDto,
  DeleteWebhookDto,
  ListApiKeysDto,
  ListWebhookDeliveriesDto,
  ListWebhooksDto,
  RotateApiKeyDto,
  RotateWebhookSecretDto,
  UpdateWebhookDto,
} from './dto/developer.dto';
import { DeveloperService } from './developer.service';

@UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
@RequireModule('developer')
@Controller('admin/v1/developer')
export class DeveloperController {
  constructor(private readonly developer: DeveloperService) {}

  @Get('catalog')
  @RequireAnyPermissions(
    'developer.api_key.read',
    'developer.webhook.read',
  )
  catalog() {
    return this.developer.catalog();
  }

  @Get('api-keys')
  @RequirePermissions('developer.api_key.read')
  apiKeys(
    @Query() query: ListApiKeysDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.developer.apiKeys(query, tenantContext);
  }

  @Post('api-keys')
  @RequirePermissions('developer.api_key.create')
  createApiKey(
    @Body() body: CreateApiKeyDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.developer.createApiKey(body, tenantContext, request);
  }

  @Post('api-keys/:id/rotate')
  @RequirePermissions('developer.api_key.rotate')
  rotateApiKey(
    @Param('id') id: string,
    @Body() body: RotateApiKeyDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.developer.rotateApiKey(id, body, tenantContext, request);
  }

  @Post('api-keys/:id/disable')
  @RequirePermissions('developer.api_key.disable')
  disableApiKey(
    @Param('id') id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.developer.disableApiKey(id, tenantContext, request);
  }

  @Get('webhooks')
  @RequirePermissions('developer.webhook.read')
  webhooks(
    @Query() query: ListWebhooksDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.developer.webhooks(query, tenantContext);
  }

  @Post('webhooks')
  @RequirePermissions('developer.webhook.create')
  createWebhook(
    @Body() body: CreateWebhookDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.developer.createWebhook(body, tenantContext, request);
  }

  @Patch('webhooks/:id')
  @RequirePermissions('developer.webhook.update')
  updateWebhook(
    @Param('id') id: string,
    @Body() body: UpdateWebhookDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.developer.updateWebhook(id, body, tenantContext, request);
  }

  @Delete('webhooks/:id')
  @RequirePermissions('developer.webhook.delete')
  archiveWebhook(
    @Param('id') id: string,
    @Body() body: DeleteWebhookDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.developer.archiveWebhook(id, body, tenantContext, request);
  }

  @Post('webhooks/:id/test')
  @RequirePermissions('developer.webhook.test')
  testWebhook(
    @Param('id') id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.developer.testWebhook(id, tenantContext, request);
  }

  @Post('webhooks/:id/rotate-secret')
  @RequirePermissions('developer.webhook.secret.rotate')
  rotateWebhookSecret(
    @Param('id') id: string,
    @Body() body: RotateWebhookSecretDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.developer.rotateWebhookSecret(
      id,
      body,
      tenantContext,
      request,
    );
  }

  @Get('webhooks/:id/deliveries')
  @RequirePermissions('developer.webhook.delivery.read')
  deliveries(
    @Param('id') webhookId: string,
    @Query() query: ListWebhookDeliveriesDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.developer.deliveries(webhookId, query, tenantContext);
  }

  @Get('webhooks/:id/deliveries/:deliveryId')
  @RequirePermissions('developer.webhook.delivery.read')
  deliveryDetail(
    @Param('id') webhookId: string,
    @Param('deliveryId') deliveryId: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.developer.deliveryDetail(
      webhookId,
      deliveryId,
      tenantContext,
    );
  }

  @Post('webhooks/:id/deliveries/:deliveryId/retry')
  @RequirePermissions('developer.webhook.delivery.retry')
  retryDelivery(
    @Param('id') webhookId: string,
    @Param('deliveryId') deliveryId: string,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.developer.retryDelivery(
      webhookId,
      deliveryId,
      tenantContext,
      request,
    );
  }
}
