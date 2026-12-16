export interface FinOpsScope {
  appId?: string;
  tenantId?: string;
}

export interface FinOpsPeriod {
  from: Date;
  to: Date;
}

export interface FinOpsMetricBreakdown {
  totalCost: number;
  failedSunkCost: number;
  callCount: number;
  failedCount: number;
  totalTokens: number;
  averageCallCost: number;
}

export interface FinOpsDailyPoint extends FinOpsMetricBreakdown {
  date: string;
}

export interface FinOpsBreakdownRow extends FinOpsMetricBreakdown {
  key: string;
  label: string;
  modality?: string;
  providerKey?: string;
  modelKey?: string;
  sharePercent: number;
}

export interface FinOpsWorkflowBreakdownRow extends FinOpsMetricBreakdown {
  key: string;
  label: string;
  workflowId: string | null;
  workflowKey: string | null;
  workflowName: string | null;
  runCount: number;
  attribution: 'workflow' | 'unattributed';
  sharePercent: number;
}

export interface FinOpsRoutePromptBreakdownRow
  extends FinOpsMetricBreakdown {
  key: string;
  label: string;
  routeKey: string | null;
  promptKey: string | null;
  attribution: 'route_prompt' | 'unattributed';
  sharePercent: number;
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
