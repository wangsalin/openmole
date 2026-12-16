export interface DashboardSummaryCounts {
  tenants: number;
  orders: number;
  aiCalls: number;
  tasks: number;
  todayRevenueCents: number;
  todayAiCostAmount: number;
  workflowSuccessRate24h: number | null;
}

export interface DashboardTodos {
  pendingTasks: number;
  failedTasks: number;
  aiFailures24h: number;
  expiringSubscriptions7d: number;
  failedWebhooks: number;
  lowBalanceTenants: number;
  expiringTenants7d: number;
  disabledWorkflows: number;
  workflowFailures24h: number;
  highFailureProviders: number;
  pendingVerifications: number;
  openSupportTickets: number;
}

export interface DashboardTrendPoint {
  date: string;
  orders: number;
  revenueCents: number;
  aiCalls: number;
  aiCostAmount: number;
  failedTasks: number;
}

export interface DashboardExceptionItem {
  id: string;
  source: 'task' | 'ai_call';
  title: string;
  reason: string;
  requestId: string | null;
  createdAt: string;
}

export interface DashboardInsightsResponse {
  todos: DashboardTodos;
  trends7d: DashboardTrendPoint[];
  trends30d: DashboardTrendPoint[];
  recentExceptions: DashboardExceptionItem[];
}

export interface DashboardOverviewResponse
  extends DashboardSummaryCounts,
    DashboardInsightsResponse {}
