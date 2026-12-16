export type AiCostModality =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'embedding'
  | 'multimodal';

export type AiCostRuleStatus = 'draft' | 'active' | 'retired' | 'rejected';

export interface FinOpsMetric {
  totalCost: number;
  failedSunkCost: number;
  callCount: number;
  failedCount: number;
  totalTokens: number;
  averageCallCost: number;
}

export interface FinOpsDailyPoint extends FinOpsMetric {
  date: string;
}

export interface FinOpsBreakdown extends FinOpsMetric {
  key: string;
  label: string;
  modality?: AiCostModality;
  providerKey?: string;
  modelKey?: string;
  sharePercent?: number;
}

export interface FinOpsWorkflowBreakdown extends FinOpsMetric {
  key: string;
  label: string;
  workflowId: string | null;
  workflowKey: string | null;
  workflowName: string | null;
  runCount: number;
  attribution: 'workflow' | 'unattributed';
  sharePercent?: number;
}

export interface FinOpsRoutePromptBreakdown extends FinOpsMetric {
  key: string;
  label: string;
  routeKey: string | null;
  promptKey: string | null;
  attribution: 'route_prompt' | 'unattributed';
  sharePercent?: number;
}

export interface FinOpsWorkflowAttribution {
  mode: 'source_type_source_id';
  exactScenarioAttribution: false;
  attributedCallCount: number;
  attributedCost: number;
  attributedCostSharePercent: number;
  attributedRunCount: number;
  unattributedCallCount: number;
  unattributedCost: number;
  unattributedCostSharePercent: number;
  note: string;
}

export interface ProviderCostSummary {
  scope: {
    appId: string | null;
    tenantId: string | null;
  };
  period: {
    from: string;
    to: string;
  };
  currency: string;
  currencyMode?: 'unspecified' | 'single' | 'mixed';
  currencyNote?: string;
  aiEnabled?: boolean;
  metrics: FinOpsMetric;
  dailyTrend: FinOpsDailyPoint[];
  byProvider: FinOpsBreakdown[];
  byModel: FinOpsBreakdown[];
  byModality: FinOpsBreakdown[];
  byWorkflow?: FinOpsWorkflowBreakdown[];
  byRoutePrompt?: FinOpsRoutePromptBreakdown[];
  workflowAttribution?: FinOpsWorkflowAttribution;
}

export interface ProviderCostDetail {
  id: string;
  createdAt: string | null;
  status: string;
  providerKey: string | null;
  modelKey: string | null;
  modality: AiCostModality;
  routeKey: string | null;
  promptKey: string | null;
  totalTokens: number;
  costAmount: number;
  latencyMs: number | null;
}

export interface AiCostRule {
  id: string;
  providerKey: string;
  modelKey: string;
  modality: AiCostModality;
  currency: string;
  inputTokenPricePerMillion: number | null;
  outputTokenPricePerMillion: number | null;
  unitPrice: number | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  version: number;
  status: AiCostRuleStatus;
  notes: string | null;
  reviewNotes: string | null;
  createdBy: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AiCostCatalog {
  providers: Array<{
    id: string;
    providerKey: string;
    name: string;
    status: string;
  }>;
  models: Array<{
    id: string;
    providerId: string;
    modelKey: string;
    name: string;
    modality: string;
    status: string;
  }>;
}

export interface PaginatedFinOpsResponse<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export interface ProviderCostDetailsResponse
  extends PaginatedFinOpsResponse<ProviderCostDetail> {
  currency?: string;
  currencyMode?: 'unspecified' | 'single' | 'mixed';
  currencyNote?: string;
  aiEnabled?: boolean;
}

export interface ProviderCostQuery {
  from?: string;
  to?: string;
  providerKey?: string;
  modelKey?: string;
  modality?: AiCostModality | '';
  page?: number;
  pageSize?: number;
}

export interface AiCostRuleQuery {
  status?: AiCostRuleStatus | '';
  providerKey?: string;
  modelKey?: string;
  modality?: AiCostModality | '';
  page?: number;
  pageSize?: number;
}

export interface CreateAiCostRuleInput {
  providerKey: string;
  modelKey: string;
  modality: AiCostModality;
  currency: string;
  inputTokenPricePerMillion?: number;
  outputTokenPricePerMillion?: number;
  unitPrice?: number;
  effectiveFrom: string;
  effectiveTo?: string;
  notes?: string;
}
