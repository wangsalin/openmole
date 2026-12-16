export interface DeveloperCatalog {
  events: WebhookEventDefinition[];
  apiKeyScopes: ApiKeyScopeDefinition[];
}

export interface WebhookEventDefinition {
  eventType: string;
  label: string;
  description: string;
  category: 'billing' | 'ai' | 'usage' | 'developer';
}

export interface ApiKeyScopeDefinition {
  scope: string;
  label: string;
  description: string;
}

export interface DeveloperApiKey {
  id: string;
  appId: string;
  tenantId?: string | null;
  name: string;
  keyPrefix: string;
  scopes: string[];
  expiresAt?: string | null;
  lastUsedAt?: string | null;
  status: string;
  createdBy?: string | null;
  rotatedFromId?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface DeveloperApiKeyPage {
  items: DeveloperApiKey[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export interface CreatedDeveloperApiKey extends DeveloperApiKey {
  apiKey: string;
}

export interface RotatedDeveloperApiKey {
  apiKey: string;
  key: DeveloperApiKey;
  previous: Pick<
    DeveloperApiKey,
    'id' | 'name' | 'keyPrefix' | 'expiresAt' | 'status'
  >;
}

export interface DeveloperWebhook {
  id: string;
  appId: string;
  tenantId?: string | null;
  name: string;
  url: string;
  secretConfigured: boolean;
  previousSecretConfigured: boolean;
  previousSecretExpiresAt?: string | null;
  events: string[];
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface DeveloperWebhookPage {
  items: DeveloperWebhook[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export interface WebhookDelivery {
  id: string;
  webhookId: string;
  eventType: string;
  payload: unknown;
  status: 'pending' | 'succeeded' | 'failed';
  attemptCount: number;
  responseStatus?: number | null;
  responseBody?: string | null;
  nextRetryAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WebhookDeliveryPage {
  items: WebhookDelivery[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}
