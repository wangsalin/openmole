import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import {
  RequestUser,
  TenantContext,
} from '../../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  CreateAnnouncementDto,
  CreateNotificationTemplateDto,
  ListManagedAnnouncementsDto,
  ListNotificationDeliveriesDto,
  ListNotificationTemplatesDto,
  ListNotificationsDto,
  PreviewNotificationTemplateDto,
  UpdateAnnouncementDto,
  UpdateNotificationTemplateDto,
} from './dto/notification.dto';
import { NotificationOutboxService } from './notification-outbox.service';
import { NotificationTemplateService } from './notification-template.service';
import { NotificationsService } from './notifications.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/v1/notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @RequirePermissions('notification.read')
  list(
    @Query() query: ListNotificationsDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.notifications.list(query, user, context);
  }

  @Get('unread-count')
  @RequirePermissions('notification.read')
  unreadCount(
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.notifications.unreadCount(user, context);
  }

  @Post('read-all')
  @RequirePermissions('notification.read')
  markAllRead(
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.notifications.markAllRead(user, context);
  }

  @Post(':id/read')
  @RequirePermissions('notification.read')
  markRead(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.notifications.markRead(id, user, context);
  }
}

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/v1/announcements')
export class AnnouncementsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @RequirePermissions('notification.manage')
  list(
    @Query() query: ListManagedAnnouncementsDto,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.notifications.listManaged(query, context);
  }

  @Get(':id')
  @RequirePermissions('notification.manage')
  get(
    @Param('id') id: string,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.notifications.getManaged(id, context);
  }

  @Post()
  @RequirePermissions('notification.manage')
  create(
    @Body() body: CreateAnnouncementDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.notifications.create(body, user, context);
  }

  @Patch(':id')
  @RequirePermissions('notification.manage')
  update(
    @Param('id') id: string,
    @Body() body: UpdateAnnouncementDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.notifications.update(id, body, user, context);
  }

  @Post(':id/publish')
  @RequirePermissions('notification.publish')
  publish(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.notifications.publish(id, user, context);
  }

  @Post(':id/archive')
  @RequirePermissions('notification.manage')
  archive(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.notifications.archive(id, user, context);
  }
}

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/v1/notification-templates')
export class NotificationTemplatesController {
  constructor(private readonly templates: NotificationTemplateService) {}

  @Get()
  @RequirePermissions('notification.manage')
  list(
    @Query() query: ListNotificationTemplatesDto,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.templates.list(query, context);
  }

  @Get(':id')
  @RequirePermissions('notification.manage')
  get(
    @Param('id') id: string,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.templates.get(id, context);
  }

  @Post()
  @RequirePermissions('notification.manage')
  create(
    @Body() body: CreateNotificationTemplateDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.templates.create(body, user, context);
  }

  @Patch(':id')
  @RequirePermissions('notification.manage')
  update(
    @Param('id') id: string,
    @Body() body: UpdateNotificationTemplateDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.templates.update(id, body, user, context);
  }

  @Post(':id/archive')
  @RequirePermissions('notification.manage')
  archive(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.templates.archive(id, user, context);
  }

  @Post(':id/preview')
  @RequirePermissions('notification.manage')
  preview(
    @Param('id') id: string,
    @Body() body: PreviewNotificationTemplateDto,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.templates.preview(id, body, context);
  }
}

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/v1/notification-deliveries')
export class NotificationDeliveriesController {
  constructor(private readonly outbox: NotificationOutboxService) {}

  @Get()
  @RequirePermissions('notification.manage')
  list(
    @Query() query: ListNotificationDeliveriesDto,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.outbox.list(query, context);
  }

  @Get(':id')
  @RequirePermissions('notification.manage')
  get(
    @Param('id') id: string,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.outbox.get(id, context);
  }

  @Post(':id/retry')
  @RequirePermissions('notification.publish')
  retry(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.outbox.retry(id, user, context);
  }
}
