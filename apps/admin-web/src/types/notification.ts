import { PaginatedListResponse } from '../types';

export type NotificationLevel = 'info' | 'success' | 'warning' | 'critical';
export type NotificationScope = 'platform' | 'app' | 'tenant';
export type AnnouncementStatus = 'draft' | 'published' | 'archived';
export type NotificationChannel = 'email';
export type NotificationTemplateStatus = 'active' | 'inactive' | 'archived';
export type NotificationDeliveryStatus =
  | 'pending'
  | 'processing'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export interface NotificationItem {
  id: string;
  title: string;
  content: string;
  level: NotificationLevel;
  pinned: boolean;
  scope: NotificationScope;
  startsAt?: string | null;
  expiresAt?: string | null;
  publishedAt?: string | null;
  read: boolean;
  readAt?: string | null;
  createdAt: string;
}

export interface NotificationListResponse
  extends PaginatedListResponse<NotificationItem> {
  counts: {
    all: number;
    unread: number;
    pinned: number;
  };
}

export interface ManagedAnnouncement extends Omit<NotificationItem, 'read' | 'readAt'> {
  status: AnnouncementStatus;
  readCount: number;
  createdBy: string;
  updatedBy?: string | null;
  archivedAt?: string | null;
  emailEnabled: boolean;
  notificationTemplateId?: string | null;
  updatedAt: string;
  canManage: boolean;
  scheduled?: boolean;
  scheduledFor?: string | null;
  delivery?: {
    queued: number;
    failed: number;
  };
}

export interface ManagedAnnouncementListResponse
  extends PaginatedListResponse<ManagedAnnouncement> {
  counts: {
    all: number;
    draft: number;
    published: number;
    archived: number;
  };
}

export interface AnnouncementInput {
  title: string;
  content: string;
  level: NotificationLevel;
  scope: NotificationScope;
  pinned: boolean;
  emailEnabled?: boolean;
  templateId?: string | null;
  startsAt?: string;
  expiresAt?: string;
}

export interface AnnouncementUpdateInput
  extends Partial<Omit<AnnouncementInput, 'startsAt' | 'expiresAt'>> {
  startsAt?: string | null;
  expiresAt?: string | null;
}

export interface NotificationTemplate {
  id: string;
  scopeKey: string;
  appId?: string | null;
  tenantId?: string | null;
  templateKey: string;
  name: string;
  description?: string | null;
  channel: NotificationChannel;
  subject: string;
  body: string;
  variables?: Record<string, string> | null;
  status: NotificationTemplateStatus;
  scope: NotificationScope;
  createdBy: string;
  updatedBy?: string | null;
  createdAt: string;
  updatedAt: string;
  canManage?: boolean;
}

export interface NotificationTemplateInput {
  templateKey: string;
  name: string;
  description?: string;
  channel?: NotificationChannel;
  subject: string;
  body: string;
  variables?: Record<string, string>;
  scope?: NotificationScope;
  status?: NotificationTemplateStatus;
}

export interface NotificationTemplateListResponse
  extends PaginatedListResponse<NotificationTemplate> {
  counts: {
    all: number;
    active: number;
    inactive: number;
    archived: number;
  };
}

export interface RenderedNotificationTemplate {
  subject: string;
  text: string;
  html: string;
}

export interface NotificationDeliveryAttempt {
  id: string;
  outboxId: string;
  attemptNumber: number;
  status: 'processing' | 'succeeded' | 'failed';
  providerMessageId?: string | null;
  errorMessage?: string | null;
  startedAt: string;
  finishedAt?: string | null;
}

export interface NotificationDelivery {
  id: string;
  dedupeKey: string;
  announcementId?: string | null;
  templateId?: string | null;
  appId?: string | null;
  tenantId?: string | null;
  userId?: string | null;
  channel: NotificationChannel;
  recipient: string;
  subject: string;
  body: string;
  status: NotificationDeliveryStatus;
  attemptCount: number;
  maxAttempts: number;
  availableAt: string;
  lockedAt?: string | null;
  sentAt?: string | null;
  providerMessageId?: string | null;
  lastError?: string | null;
  createdAt: string;
  updatedAt: string;
  attemptLogCount?: number;
  attempts?: NotificationDeliveryAttempt[];
  dispatch?: {
    queued: number;
    failed: number;
  };
}

export interface NotificationDeliveryListResponse
  extends PaginatedListResponse<NotificationDelivery> {
  counts: {
    all: number;
    pending: number;
    processing: number;
    succeeded: number;
    failed: number;
    cancelled: number;
  };
}
