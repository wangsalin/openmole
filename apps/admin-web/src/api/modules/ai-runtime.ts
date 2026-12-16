import { apiRequest } from '../../api';
import { ActiveContext } from '../../types';
import { AiProviderTestResult } from '../../types/ai';

export function testAiProvider(
  id: string,
  context?: ActiveContext,
  timeoutMs?: number,
) {
  return apiRequest<AiProviderTestResult>(
    `/admin/v1/ai/providers/${encodeURIComponent(id)}/test`,
    {
      method: 'POST',
      body: JSON.stringify(
        timeoutMs === undefined ? {} : { timeoutMs },
      ),
      context,
    },
  );
}
