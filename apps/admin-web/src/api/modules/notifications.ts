import { apiRequest } from '../../api';
import { ActiveContext } from '../../types';
import {
  AnnouncementInput,
  AnnouncementUpdateInput,
  ManagedAnnouncement,
  ManagedAnnouncementListResponse,
  NotificationDelivery,
  NotificationDeliveryListResponse,
  NotificationListResponse,
  NotificationTemplate,
  NotificationTemplateInput,
  NotificationTemplateListResponse,
  RenderedNotificationTemplate,
} from '../../types/notification';

function queryString(values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return params.size ? `?${params.toString()}` : '';
}

export function listNotifications(
  context?: ActiveContext,
  filters: {
    page?: number;
    pageSize?: number;
    unread?: boolean;
    search?: string;
  } = {},
  signal?: AbortSignal,
) {
  return apiRequest<NotificationListResponse>(
    `/admin/v1/notifications${queryString({
      page: filters.page,
      pageSize: filters.pageSize,
      unread: filters.unread ? 'true' : undefined,
      search: filters.search,
    })}`,
    { context, signal },
  );
}

export function getUnreadNotificationCount(context?: ActiveContext) {
  return apiRequest<{ count: number }>('/admin/v1/notifications/unread-count', {
    context,
  });
}

export function markNotificationRead(id: string, context?: ActiveContext) {
  return apiRequest<{ ok: boolean; announcementId: string }>(
    `/admin/v1/notifications/${encodeURIComponent(id)}/read`,
    { method: 'POST', context },
  );
}

export function markAllNotificationsRead(context?: ActiveContext) {
  return apiRequest<{ ok: boolean; marked: number }>(
    '/admin/v1/notifications/read-all',
    { method: 'POST', context },
  );
}

export function listManagedAnnouncements(
  context?: ActiveContext,
  filters: {
    page?: number;
    pageSize?: number;
    status?: string;
    scope?: string;
    level?: string;
    search?: string;
  } = {},
  signal?: AbortSignal,
) {
  return apiRequest<ManagedAnnouncementListResponse>(
    `/admin/v1/announcements${queryString(filters)}`,
    { context, signal },
  );
}

export function getManagedAnnouncement(id: string, context?: ActiveContext) {
  return apiRequest<ManagedAnnouncement>(
    `/admin/v1/announcements/${encodeURIComponent(id)}`,
    { context },
  );
}

export function createAnnouncement(
  input: AnnouncementInput,
  context?: ActiveContext,
) {
  return apiRequest<ManagedAnnouncement>('/admin/v1/announcements', {
    method: 'POST',
    body: JSON.stringify(input),
    context,
  });
}

export function updateAnnouncement(
  id: string,
  input: AnnouncementUpdateInput,
  context?: ActiveContext,
) {
  return apiRequest<ManagedAnnouncement>(
    `/admin/v1/announcements/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
      context,
    },
  );
}

export function publishAnnouncement(id: string, context?: ActiveContext) {
  return apiRequest<ManagedAnnouncement>(
    `/admin/v1/announcements/${encodeURIComponent(id)}/publish`,
    { method: 'POST', context },
  );
}

export function archiveAnnouncement(id: string, context?: ActiveContext) {
  return apiRequest<ManagedAnnouncement>(
    `/admin/v1/announcements/${encodeURIComponent(id)}/archive`,
    { method: 'POST', context },
  );
}

export function listNotificationTemplates(
  context?: ActiveContext,
  filters: {
    page?: number;
    pageSize?: number;
    status?: string;
    channel?: string;
    scope?: string;
    search?: string;
  } = {},
  signal?: AbortSignal,
) {
  return apiRequest<NotificationTemplateListResponse>(
    `/admin/v1/notification-templates${queryString(filters)}`,
    { context, signal },
  );
}

export function getNotificationTemplate(id: string, context?: ActiveContext) {
  return apiRequest<NotificationTemplate>(
    `/admin/v1/notification-templates/${encodeURIComponent(id)}`,
    { context },
  );
}

export function createNotificationTemplate(
  input: NotificationTemplateInput,
  context?: ActiveContext,
) {
  return apiRequest<NotificationTemplate>('/admin/v1/notification-templates', {
    method: 'POST',
    body: JSON.stringify(input),
    context,
  });
}

export function updateNotificationTemplate(
  id: string,
  input: Partial<NotificationTemplateInput>,
  context?: ActiveContext,
) {
  return apiRequest<NotificationTemplate>(
    `/admin/v1/notification-templates/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
      context,
    },
  );
}

export function archiveNotificationTemplate(
  id: string,
  context?: ActiveContext,
) {
  return apiRequest<NotificationTemplate>(
    `/admin/v1/notification-templates/${encodeURIComponent(id)}/archive`,
    { method: 'POST', context },
  );
}

export function previewNotificationTemplate(
  id: string,
  variables: Record<string, string>,
  context?: ActiveContext,
) {
  return apiRequest<RenderedNotificationTemplate>(
    `/admin/v1/notification-templates/${encodeURIComponent(id)}/preview`,
    {
      method: 'POST',
      body: JSON.stringify({ variables }),
      context,
    },
  );
}

export function listNotificationDeliveries(
  context?: ActiveContext,
  filters: {
    page?: number;
    pageSize?: number;
    status?: string;
    channel?: string;
    announcementId?: string;
    search?: string;
    from?: string;
    to?: string;
  } = {},
  signal?: AbortSignal,
) {
  return apiRequest<NotificationDeliveryListResponse>(
    `/admin/v1/notification-deliveries${queryString(filters)}`,
    { context, signal },
  );
}

export function getNotificationDelivery(id: string, context?: ActiveContext) {
  return apiRequest<NotificationDelivery>(
    `/admin/v1/notification-deliveries/${encodeURIComponent(id)}`,
    { context },
  );
}

export function retryNotificationDelivery(
  id: string,
  context?: ActiveContext,
) {
  return apiRequest<NotificationDelivery>(
    `/admin/v1/notification-deliveries/${encodeURIComponent(id)}/retry`,
    { method: 'POST', context },
  );
}
