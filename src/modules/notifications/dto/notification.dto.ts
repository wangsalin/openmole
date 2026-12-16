import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export const ANNOUNCEMENT_LEVELS = ['info', 'success', 'warning', 'critical'] as const;
export const ANNOUNCEMENT_SCOPES = ['platform', 'app', 'tenant'] as const;
export const ANNOUNCEMENT_STATUSES = ['draft', 'published', 'archived'] as const;
export const NOTIFICATION_CHANNELS = ['email'] as const;
export const NOTIFICATION_TEMPLATE_STATUSES = [
  'active',
  'inactive',
  'archived',
] as const;
export const NOTIFICATION_DELIVERY_STATUSES = [
  'pending',
  'processing',
  'succeeded',
  'failed',
  'cancelled',
] as const;

export type AnnouncementLevel = (typeof ANNOUNCEMENT_LEVELS)[number];
export type AnnouncementScope = (typeof ANNOUNCEMENT_SCOPES)[number];
export type AnnouncementStatus = (typeof ANNOUNCEMENT_STATUSES)[number];
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];
export type NotificationTemplateStatus =
  (typeof NOTIFICATION_TEMPLATE_STATUSES)[number];
export type NotificationDeliveryStatus =
  (typeof NOTIFICATION_DELIVERY_STATUSES)[number];

export class ListNotificationsDto extends PaginationDto {
  @IsOptional()
  @IsIn(['true', 'false'])
  unread?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class ListManagedAnnouncementsDto extends PaginationDto {
  @IsOptional()
  @IsIn(ANNOUNCEMENT_STATUSES)
  status?: AnnouncementStatus;

  @IsOptional()
  @IsIn(ANNOUNCEMENT_SCOPES)
  scope?: AnnouncementScope;

  @IsOptional()
  @IsIn(ANNOUNCEMENT_LEVELS)
  level?: AnnouncementLevel;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class CreateAnnouncementDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(10000)
  content!: string;

  @IsOptional()
  @IsIn(ANNOUNCEMENT_LEVELS)
  level?: AnnouncementLevel;

  @IsOptional()
  @IsIn(ANNOUNCEMENT_SCOPES)
  scope?: AnnouncementScope;

  @IsOptional()
  @IsBoolean()
  pinned?: boolean;

  @IsOptional()
  @IsBoolean()
  emailEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  templateId?: string | null;

  @IsOptional()
  @IsDateString()
  startsAt?: string;

  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

export class UpdateAnnouncementDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(10000)
  content?: string;

  @IsOptional()
  @IsIn(ANNOUNCEMENT_LEVELS)
  level?: AnnouncementLevel;

  @IsOptional()
  @IsIn(ANNOUNCEMENT_SCOPES)
  scope?: AnnouncementScope;

  @IsOptional()
  @IsBoolean()
  pinned?: boolean;

  @IsOptional()
  @IsBoolean()
  emailEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  templateId?: string | null;

  @IsOptional()
  @Type(() => String)
  @IsDateString()
  startsAt?: string | null;

  @IsOptional()
  @Type(() => String)
  @IsDateString()
  expiresAt?: string | null;
}

export class ListNotificationTemplatesDto extends PaginationDto {
  @IsOptional()
  @IsIn(NOTIFICATION_TEMPLATE_STATUSES)
  status?: NotificationTemplateStatus;

  @IsOptional()
  @IsIn(NOTIFICATION_CHANNELS)
  channel?: NotificationChannel;

  @IsOptional()
  @IsIn(ANNOUNCEMENT_SCOPES)
  scope?: AnnouncementScope;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class CreateNotificationTemplateDto {
  @IsString()
  @Matches(/^[a-z][a-z0-9_.-]{1,63}$/)
  templateKey!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsIn(NOTIFICATION_CHANNELS)
  channel?: NotificationChannel;

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  subject!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50000)
  body!: string;

  @IsOptional()
  @IsObject()
  variables?: Record<string, string>;

  @IsOptional()
  @IsIn(ANNOUNCEMENT_SCOPES)
  scope?: AnnouncementScope;
}

export class UpdateNotificationTemplateDto {
  @IsOptional()
  @IsString()
  @Matches(/^[a-z][a-z0-9_.-]{1,63}$/)
  templateKey?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  subject?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50000)
  body?: string;

  @IsOptional()
  @IsObject()
  variables?: Record<string, string> | null;

  @IsOptional()
  @IsIn(ANNOUNCEMENT_SCOPES)
  scope?: AnnouncementScope;

  @IsOptional()
  @IsIn(NOTIFICATION_TEMPLATE_STATUSES)
  status?: NotificationTemplateStatus;
}

export class PreviewNotificationTemplateDto {
  @IsOptional()
  @IsObject()
  variables?: Record<string, string>;
}

export class ListNotificationDeliveriesDto extends PaginationDto {
  @IsOptional()
  @IsIn(NOTIFICATION_DELIVERY_STATUSES)
  status?: NotificationDeliveryStatus;

  @IsOptional()
  @IsIn(NOTIFICATION_CHANNELS)
  channel?: NotificationChannel;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  announcementId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}
