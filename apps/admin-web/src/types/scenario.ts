import type { AiModelSelectionAttempt } from './ai';

export type ScenarioStatus = 'draft' | 'published' | 'offline' | 'archived';
export type ScenarioDriverMode = 'workflow' | 'prompt' | 'native';
export type ScenarioOutputType =
  | 'text'
  | 'json'
  | 'image'
  | 'video'
  | 'audio';

export interface ScenarioSubFeature {
  key: string;
  name: string;
  description?: string;
  enabled?: boolean;
  targetKey?: string;
}

export interface AiScenario {
  id: string;
  appId: string;
  tenantId?: string | null;
  scope: 'app' | 'tenant';
  scenarioKey: string;
  name: string;
  description?: string | null;
  icon?: string | null;
  groupKey: string;
  driverMode: ScenarioDriverMode;
  targetKey?: string | null;
  targetVersion?: number | null;
  outputType: ScenarioOutputType;
  status: ScenarioStatus;
  sortOrder: number;
  guards: Record<string, unknown>;
  subFeatures: ScenarioSubFeature[];
  tenant?: {
    id: string;
    name: string;
    status: string;
    deleted: boolean;
  } | null;
  createdBy: string;
  updatedBy?: string | null;
  publishedAt?: string | null;
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScenarioPage {
  items: AiScenario[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
  counts: {
    draft: number;
    published: number;
    offline: number;
    archived: number;
  };
}

export interface ScenarioFilters {
  appId?: string;
  tenantId?: string;
  status?: string;
  driverMode?: string;
  outputType?: string;
  groupKey?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface ScenarioInput {
  appId?: string;
  tenantId?: string;
  scenarioKey: string;
  name: string;
  description?: string;
  icon?: string;
  groupKey?: string;
  driverMode: ScenarioDriverMode;
  targetKey?: string;
  targetVersion?: number;
  outputType?: ScenarioOutputType;
  sortOrder?: number;
  guards?: Record<string, unknown>;
  subFeatures?: ScenarioSubFeature[];
}

export type ScenarioUpdateInput = Partial<
  Omit<ScenarioInput, 'appId' | 'tenantId' | 'scenarioKey'>
>;

export interface ScenarioTestRunInput {
  input?: Record<string, unknown>;
  variables?: Record<string, unknown>;
  routeKey?: string;
  text?: string;
  version?: number;
  tenantId?: string;
  featureKey?: string;
  maxAttempts?: number;
  timeoutMs?: number;
  idempotencyKey?: string;
}

export interface ScenarioTestRunResult {
  promptId?: string;
  promptKey?: string;
  workflowId?: string;
  runId?: string;
  id?: string;
  mode?: string;
  ok?: boolean;
  status?: string;
  progress?: number;
  routeKey?: string | null;
  providerKey?: string | null;
  modelKey?: string | null;
  renderedPrompt?: string;
  output?: unknown;
  finalOutput?: unknown;
  usage?: {
    requestTokens?: number;
    responseTokens?: number;
    totalTokens?: number;
  };
  latencyMs?: number;
  fallbackUsed?: boolean;
  modelAttempts?: AiModelSelectionAttempt[];
  providerCalls?: Array<Record<string, unknown>>;
  nodeResults?: Array<Record<string, unknown>>;
  errorCode?: string | null;
  errorMessage?: string | null;
  diagnostic?: string;
  retryable?: boolean;
  [key: string]: unknown;
}

export interface ScenarioTestRunResponse {
  scenarioId: string;
  scenarioKey: string;
  driverMode: ScenarioDriverMode;
  targetKey?: string | null;
  targetVersion?: number | null;
  workflowId?: string;
  promptId?: string;
  routeKey?: string;
  status: string;
  result: ScenarioTestRunResult;
  runId?: string;
  fallbackUsed?: boolean;
  modelAttempts?: AiModelSelectionAttempt[];
  output?: unknown;
  finalOutput?: unknown;
  error?: string;
  [key: string]: unknown;
}
