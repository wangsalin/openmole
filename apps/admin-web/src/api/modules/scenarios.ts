import { apiRequest } from '../../api';
import { ActiveContext } from '../../types';
import {
  AiScenario,
  ScenarioFilters,
  ScenarioInput,
  ScenarioPage,
  ScenarioTestRunInput,
  ScenarioTestRunResponse,
  ScenarioUpdateInput,
} from '../../types/scenario';

function queryString(values: ScenarioFilters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === '') continue;
    params.set(key, String(value));
  }
  return params.size ? `?${params.toString()}` : '';
}

export function listScenarios(
  context?: ActiveContext,
  filters: ScenarioFilters = {},
) {
  return apiRequest<ScenarioPage>(
    `/admin/v1/ai/scenarios${queryString(filters)}`,
    { context },
  );
}

export function getScenario(id: string, context?: ActiveContext) {
  return apiRequest<AiScenario>(
    `/admin/v1/ai/scenarios/${encodeURIComponent(id)}`,
    { context },
  );
}

export function createScenario(
  input: ScenarioInput,
  context?: ActiveContext,
) {
  return apiRequest<AiScenario>('/admin/v1/ai/scenarios', {
    method: 'POST',
    body: JSON.stringify(input),
    context,
  });
}

export function updateScenario(
  id: string,
  input: ScenarioUpdateInput,
  context?: ActiveContext,
) {
  return apiRequest<AiScenario>(
    `/admin/v1/ai/scenarios/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
      context,
    },
  );
}

export function publishScenario(id: string, context?: ActiveContext) {
  return apiRequest<AiScenario>(
    `/admin/v1/ai/scenarios/${encodeURIComponent(id)}/publish`,
    {
      method: 'POST',
      body: JSON.stringify({}),
      context,
    },
  );
}

export function offlineScenario(id: string, context?: ActiveContext) {
  return apiRequest<AiScenario>(
    `/admin/v1/ai/scenarios/${encodeURIComponent(id)}/offline`,
    {
      method: 'POST',
      body: JSON.stringify({}),
      context,
    },
  );
}

export function archiveScenario(id: string, context?: ActiveContext) {
  return apiRequest<AiScenario>(
    `/admin/v1/ai/scenarios/${encodeURIComponent(id)}/archive`,
    {
      method: 'POST',
      body: JSON.stringify({}),
      context,
    },
  );
}

export function duplicateScenario(id: string, context?: ActiveContext) {
  return apiRequest<AiScenario>(
    `/admin/v1/ai/scenarios/${encodeURIComponent(id)}/duplicate`,
    {
      method: 'POST',
      body: JSON.stringify({}),
      context,
    },
  );
}

export function testRunScenario(
  id: string,
  input: ScenarioTestRunInput,
  context?: ActiveContext,
) {
  return apiRequest<ScenarioTestRunResponse>(
    `/admin/v1/ai/scenarios/${encodeURIComponent(id)}/test-run`,
    {
      method: 'POST',
      body: JSON.stringify(input),
      context,
    },
  );
}
