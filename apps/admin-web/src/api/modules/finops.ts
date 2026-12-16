import { apiRequest } from '../../api';
import { ActiveContext } from '../../types';
import {
  AiCostCatalog,
  AiCostRule,
  AiCostRuleQuery,
  CreateAiCostRuleInput,
  PaginatedFinOpsResponse,
  ProviderCostDetailsResponse,
  ProviderCostQuery,
  ProviderCostSummary,
} from '../../types/finops';

function queryString(query: object) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const encoded = params.toString();
  return encoded ? `?${encoded}` : '';
}

export function getProviderCostSummary(
  query: ProviderCostQuery,
  context: ActiveContext | undefined,
  signal?: AbortSignal,
) {
  return apiRequest<ProviderCostSummary>(
    `/admin/v1/finance/provider-costs/summary${queryString(query)}`,
    { context, signal },
  );
}

export function listProviderCostDetails(
  query: ProviderCostQuery,
  context: ActiveContext | undefined,
  signal?: AbortSignal,
) {
  return apiRequest<ProviderCostDetailsResponse>(
    `/admin/v1/finance/provider-costs/details${queryString(query)}`,
    { context, signal },
  );
}

export function listAiCostRules(
  query: AiCostRuleQuery,
  context: ActiveContext | undefined,
  signal?: AbortSignal,
) {
  return apiRequest<PaginatedFinOpsResponse<AiCostRule>>(
    `/admin/v1/finance/provider-cost-rules${queryString(query)}`,
    { context, signal },
  );
}

export function getAiCostCatalog(
  context: ActiveContext | undefined,
  signal?: AbortSignal,
) {
  return apiRequest<AiCostCatalog>(
    '/admin/v1/finance/provider-cost-rules/catalog',
    { context, signal },
  );
}

export function createAiCostRule(
  input: CreateAiCostRuleInput,
  context: ActiveContext | undefined,
) {
  return apiRequest<AiCostRule>('/admin/v1/finance/provider-cost-rules', {
    method: 'POST',
    body: JSON.stringify(input),
    context,
  });
}

export function updateAiCostRule(
  id: string,
  input: Partial<CreateAiCostRuleInput>,
  context: ActiveContext | undefined,
) {
  return apiRequest<AiCostRule>(
    `/admin/v1/finance/provider-cost-rules/${id}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
      context,
    },
  );
}

export function reviewAiCostRule(
  id: string,
  decision: 'approve' | 'reject',
  notes: string | undefined,
  context: ActiveContext | undefined,
) {
  return apiRequest<AiCostRule>(
    `/admin/v1/finance/provider-cost-rules/${id}/review`,
    {
      method: 'POST',
      body: JSON.stringify({ decision, notes }),
      context,
    },
  );
}

export function disableAiCostRule(
  id: string,
  reason: string,
  context: ActiveContext | undefined,
) {
  return apiRequest<AiCostRule>(
    `/admin/v1/finance/provider-cost-rules/${id}/disable`,
    {
      method: 'POST',
      body: JSON.stringify({ reason, effectiveNow: true }),
      context,
    },
  );
}
