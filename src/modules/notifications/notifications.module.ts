import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NOTIFICATION_QUEUE } from './notification.constants';
import { NotificationOutboxProcessor } from './notification-outbox.processor';
import { NotificationOutboxService } from './notification-outbox.service';
import { NotificationTemplateService } from './notification-template.service';
import {
  AnnouncementsController,
  NotificationDeliveriesController,
  NotificationsController,
  NotificationTemplatesController,
} from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Module({
  imports: [
    AuthModule,
    BullModule.registerQueue({ name: NOTIFICATION_QUEUE }),
  ],
  controllers: [
    NotificationsController,
    AnnouncementsController,
    NotificationTemplatesController,
    NotificationDeliveriesController,
  ],
  providers: [
    NotificationsService,
    NotificationTemplateService,
    NotificationOutboxService,
    NotificationOutboxProcessor,
  ],
  exports: [NotificationsService, NotificationOutboxService],
})
export class NotificationsModule {}
