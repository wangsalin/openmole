export interface ApiKeyScopeDefinition {
  scope: string;
  label: string;
  description: string;
}

export const API_KEY_SCOPE_CATALOG: ApiKeyScopeDefinition[] = [
  {
    scope: 'ai:*',
    label: 'All AI operations',
    description: 'Allows chat, generation, and future AI runtime endpoints.',
  },
  {
    scope: 'ai:chat',
    label: 'AI chat',
    description: 'Allows OpenAI-compatible chat completion requests.',
  },
  {
    scope: 'ai:generate',
    label: 'AI generation',
    description: 'Allows general text generation requests.',
  },
  {
    scope: 'rag:*',
    label: 'All RAG operations',
    description: 'Allows all knowledge retrieval endpoints.',
  },
  {
    scope: 'rag:query',
    label: 'RAG query',
    description: 'Allows retrieval against tenant knowledge bases.',
  },
  {
    scope: 'knowledge:query',
    label: 'Knowledge query',
    description: 'Allows the knowledge-base query compatibility endpoint.',
  },
];

export const ALLOWED_API_KEY_SCOPES = API_KEY_SCOPE_CATALOG.map(
  (scope) => scope.scope,
);
