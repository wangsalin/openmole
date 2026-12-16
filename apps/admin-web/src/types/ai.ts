export interface AiPage<T> {
  items: T[];
  page?: number;
  pageSize?: number;
  total?: number;
  hasMore?: boolean;
}

export type AiPromptContextStrategy = 'balanced' | 'precision' | 'compact';

export interface AiPromptContextPolicy {
  privateKnowledge: boolean;
  publicKnowledge: boolean;
  structuredAssets: boolean;
  runtimeParameters: boolean;
  maxContextTokens?: number;
  strategy?: AiPromptContextStrategy;
}

export interface AiPromptMetadata {
  category: string;
  tags: string[];
  applicableScenarioKeys: string[];
  contextPolicy: AiPromptContextPolicy;
}

export interface AiPrompt {
  id: string;
  promptKey: string;
  name?: string;
  description?: string;
  status?: string;
  currentVersion?: number;
  category?: string;
  tags?: string[];
  applicableScenarioKeys?: string[];
  contextPolicy?: Partial<AiPromptContextPolicy>;
  content?: string;
  variables?: string[];
  variableSchema?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface AiPromptDetail {
  prompt: AiPrompt;
  versions: AiPromptVersion[];
}

export interface AiPromptVersion {
  id: string;
  version?: number;
  content: string;
  variables?: string[];
  variableSchema?: Record<string, unknown>;
  status?: string;
  createdAt?: string;
  [key: string]: unknown;
}

export interface AiPromptTestResult {
  mode?: string;
  ok?: boolean;
  renderedPrompt?: string;
  missingVariables?: string[];
  unusedVariables?: string[];
  output?: unknown;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  durationMs?: number;
  latencyMs?: number;
  errorMessage?: string;
  errorCode?: string;
  fallbackUsed?: boolean;
  modelAttempts?: AiModelSelectionAttempt[];
  usage?: { requestTokens?: number; responseTokens?: number; totalTokens?: number };
  error?: string;
  [key: string]: unknown;
}

export type AiProviderErrorClassification =
  | 'AI_PROVIDER_AUTH_FAILED'
  | 'AI_PROVIDER_CONFIG_INVALID'
  | 'AI_PROVIDER_TIMEOUT'
  | 'AI_PROVIDER_RATE_LIMITED'
  | 'AI_PROVIDER_UNAVAILABLE'
  | 'AI_PROVIDER_FAILED'
  | 'AI_PROVIDER_INVALID_RESPONSE';

export interface AiModelSelectionAttempt {
  modelId: string;
  providerKey?: string | null;
  modelKey?: string | null;
  status: 'succeeded' | 'failed';
  errorCode?: string | null;
  retryable?: boolean;
  httpStatus?: number | null;
}

export interface AiProviderTestResult {
  providerId: string;
  providerKey: string;
  name: string;
  status: string;
  baseUrl?: string | null;
  secretRef?: string | null;
  ok: boolean;
  mode: 'live' | 'mock';
  reachable: boolean;
  secretConfigured: boolean;
  httpStatus?: number | null;
  latencyMs: number;
  classification: AiProviderErrorClassification | null;
  retryable: boolean;
  modelsDiscovered?: number;
  message: string;
}

export interface AiCall {
  id: string;
  appId?: string;
  tenantId?: string | null;
  userId?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  status?: string;
  provider?: string;
  providerName?: string;
  model?: string;
  modelName?: string;
  routeKey?: string;
  promptKey?: string;
  promptVersion?: number;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  durationMs?: number;
  cost?: number;
  error?: string;
  usageReconciled?: boolean;
  usageStatus?: string;
  usageLedger?: Array<Record<string, unknown>>;
  errorMessage?: string;
  errorClassification?: string;
  diagnosticTimeline?: AiCallDiagnosticEvent[];
  providerKey?: string;
  modelKey?: string;
  latencyMs?: number;
  totalCostAmount?: number;
  costAmount?: number;
  requestTokens?: number;
  responseTokens?: number;
  createdAt?: string;
  [key: string]: unknown;
}

export interface AiCallDiagnosticEvent {
  at?: string | null;
  type: string;
  label: string;
  status?: string | null;
  detail?: string | null;
}

export interface AiMonitorSummary {
  successRate?: number;
  failures?: number;
  p95DurationMs?: number;
  cost?: number;
  reconciliationAnomalies?: number;
  metrics?: {
    total?: number;
    success?: number;
    failed?: number;
    rejected?: number;
    timeoutCount?: number;
    errorCount?: number;
    successRate?: number;
    totalTokens?: number;
    totalCostAmount?: number;
    avgLatencyMs?: number;
    p95DurationMs?: number | null;
    fallbackCount?: number;
  };
  reconciliation?: {
    statusMismatchCount?: number;
    totalDiscrepancyCost?: number;
    anomalies?: AiReconciliationAnomaly[];
  };
  recentFailures?: AiCall[];
}

export interface AiReconciliationAnomaly {
  aiCallLogId: string;
  usageLedgerId?: string | null;
  issueType: string;
  callStatus: string;
  providerKey?: string | null;
  modelKey?: string | null;
  routeKey?: string | null;
  callCostAmount?: number;
  ledgerQuantity?: number;
  ledgerChargeAmount?: number;
  createdAt?: string;
  message?: string;
  reviewStatus?: string;
}

export type AiCallOperationType =
  | 'retry'
  | 'refund'
  | 'write_off'
  | 'review'
  | 'note';

export interface AiCallOperation {
  id: string;
  type: AiCallOperationType | string;
  status: 'pending' | 'succeeded' | 'failed' | string;
  reviewStatus?: string | null;
  points?: number | null;
  note?: string | null;
  workflowRunId?: string | null;
  walletTransactionId?: string | null;
  usageLedgerId?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  completedAt?: string | null;
}

export interface AiCallOperationsResponse {
  items: AiCallOperation[];
  disposition: {
    status: string;
    reviewedBy?: string | null;
    reviewedAt?: string | null;
  };
  retryable: boolean;
}

export interface AiQueueHealth {
  status: 'ok' | 'degraded' | 'critical';
  timestamp: string;
  queue: {
    name: string;
    counts: Record<string, number>;
    waiting: number;
    active: number;
    delayed: number;
    failed: number;
    paused: number;
    oldestWaitingAgeMs?: number | null;
    error?: string | null;
  };
  runs: {
    stale: number;
    oldestQueuedAgeMs?: number | null;
    heartbeatTimeoutMs: number;
  };
  workers: {
    count: number;
    liveCount: number;
    staleCount: number;
    lastHeartbeatAt?: string | null;
    staleAfterMs: number;
    heartbeats?: Array<{
      workerId: string;
      hostname?: string | null;
      pid?: number | null;
      heartbeatAt: string;
      stale: boolean;
    }>;
  };
  thresholds: Record<string, number>;
}
