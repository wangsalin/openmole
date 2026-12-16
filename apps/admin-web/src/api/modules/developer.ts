import { apiRequest } from '../../api';
import { ActiveContext } from '../../types';
import {
  CreatedDeveloperApiKey,
  DeveloperApiKey,
  DeveloperApiKeyPage,
  DeveloperCatalog,
  DeveloperWebhook,
  DeveloperWebhookPage,
  RotatedDeveloperApiKey,
  WebhookDelivery,
  WebhookDeliveryPage,
} from '../../types/developer';

function queryString(values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') {
      params.set(key, String(value));
    }
  }
  return params.size ? `?${params.toString()}` : '';
}

export function getDeveloperCatalog(context?: ActiveContext) {
  return apiRequest<DeveloperCatalog>('/admin/v1/developer/catalog', {
    context,
  });
}

export function listDeveloperApiKeys(
  context: ActiveContext | undefined,
  filters: {
    page?: number;
    pageSize?: number;
    status?: string;
  } = {},
) {
  return apiRequest<DeveloperApiKeyPage>(
    `/admin/v1/developer/api-keys${queryString(filters)}`,
    { context },
  );
}

export function createDeveloperApiKey(
  payload: {
    appId: string;
    tenantId: string;
    name: string;
    scopes: string[];
    expiresAt?: string;
  },
  context?: ActiveContext,
) {
  return apiRequest<CreatedDeveloperApiKey>(
    '/admin/v1/developer/api-keys',
    {
      method: 'POST',
      body: JSON.stringify(payload),
      context,
    },
  );
}

export function rotateDeveloperApiKey(
  id: string,
  payload: {
    name?: string;
    scopes?: string[];
    expiresAt?: string;
    overlapSeconds?: number;
  },
  context?: ActiveContext,
) {
  return apiRequest<RotatedDeveloperApiKey>(
    `/admin/v1/developer/api-keys/${encodeURIComponent(id)}/rotate`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      context,
    },
  );
}

export function disableDeveloperApiKey(
  id: string,
  context?: ActiveContext,
) {
  return apiRequest<DeveloperApiKey>(
    `/admin/v1/developer/api-keys/${encodeURIComponent(id)}/disable`,
    {
      method: 'POST',
      body: JSON.stringify({}),
      context,
    },
  );
}

export function listDeveloperWebhooks(
  context: ActiveContext | undefined,
  filters: {
    page?: number;
    pageSize?: number;
    status?: string;
  } = {},
) {
  return apiRequest<DeveloperWebhookPage>(
    `/admin/v1/developer/webhooks${queryString(filters)}`,
    { context },
  );
}

export function createDeveloperWebhook(
  payload: {
    appId: string;
    tenantId: string;
    name: string;
    url: string;
    events: string[];
    secretRef?: string;
  },
  context?: ActiveContext,
) {
  return apiRequest<DeveloperWebhook>('/admin/v1/developer/webhooks', {
    method: 'POST',
    body: JSON.stringify(payload),
    context,
  });
}

export function updateDeveloperWebhook(
  id: string,
  payload: {
    name?: string;
    url?: string;
    events?: string[];
    secretRef?: string | null;
    status?: 'active' | 'disabled';
  },
  context?: ActiveContext,
) {
  return apiRequest<DeveloperWebhook>(
    `/admin/v1/developer/webhooks/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
      context,
    },
  );
}

export function archiveDeveloperWebhook(
  id: string,
  reason: string,
  context?: ActiveContext,
) {
  return apiRequest<{
    idempotent: boolean;
    webhook: DeveloperWebhook;
  }>(`/admin/v1/developer/webhooks/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    body: JSON.stringify({ reason }),
    context,
  });
}

export function testDeveloperWebhook(
  id: string,
  context?: ActiveContext,
) {
  return apiRequest<WebhookDelivery>(
    `/admin/v1/developer/webhooks/${encodeURIComponent(id)}/test`,
    {
      method: 'POST',
      body: JSON.stringify({}),
      context,
    },
  );
}

export function rotateDeveloperWebhookSecret(
  id: string,
  payload: {
    secretRef: string;
    overlapSeconds?: number;
  },
  context?: ActiveContext,
) {
  return apiRequest<DeveloperWebhook>(
    `/admin/v1/developer/webhooks/${encodeURIComponent(id)}/rotate-secret`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      context,
    },
  );
}

export function listDeveloperWebhookDeliveries(
  webhookId: string,
  context: ActiveContext | undefined,
  filters: {
    page?: number;
    pageSize?: number;
    status?: string;
    eventType?: string;
  } = {},
) {
  return apiRequest<WebhookDeliveryPage>(
    `/admin/v1/developer/webhooks/${encodeURIComponent(
      webhookId,
    )}/deliveries${queryString(filters)}`,
    { context },
  );
}

export function getDeveloperWebhookDelivery(
  webhookId: string,
  deliveryId: string,
  context?: ActiveContext,
) {
  return apiRequest<WebhookDelivery>(
    `/admin/v1/developer/webhooks/${encodeURIComponent(
      webhookId,
    )}/deliveries/${encodeURIComponent(deliveryId)}`,
    { context },
  );
}

export function retryDeveloperWebhookDelivery(
  webhookId: string,
  deliveryId: string,
  context?: ActiveContext,
) {
  return apiRequest<WebhookDelivery>(
    `/admin/v1/developer/webhooks/${encodeURIComponent(
      webhookId,
    )}/deliveries/${encodeURIComponent(deliveryId)}/retry`,
    {
      method: 'POST',
      body: JSON.stringify({}),
      context,
    },
  );
}
