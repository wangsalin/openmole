import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isAllowedAiProviderSecretRef,
  resolveAiProviderSecret,
} from './ai-provider-secret';

test('AI provider secret references allow provider keys and env prefixes', () => {
  for (const secretRef of [
    'AI_PROVIDER_LOCAL_API_KEY',
    'OPENAI_API_KEY',
    'DEEPSEEK_API_KEY',
    'MINIMAX_API_KEY',
    'ANTHROPIC_API_KEY',
    'GOOGLE_API_KEY',
    'GEMINI_API_KEY',
    'MOONSHOT_API_KEY',
    'DASHSCOPE_API_KEY',
    'ZHIPU_API_KEY',
    'env:OPENAI_API_KEY',
  ]) {
    assert.equal(isAllowedAiProviderSecretRef(secretRef), true, secretRef);
  }

  assert.equal(
    resolveAiProviderSecret('env:OPENAI_API_KEY', (key) =>
      key === 'OPENAI_API_KEY' ? 'test-secret' : undefined,
    ),
    'test-secret',
  );
});

test('AI provider secret references reject unrelated environment variables', () => {
  for (const secretRef of [
    'DATABASE_URL',
    'JWT_SECRET',
    'OPENAI_API_KEY_SUFFIX',
    'env:DATABASE_URL',
    'AI_PROVIDER_',
    'openai_api_key',
  ]) {
    assert.equal(isAllowedAiProviderSecretRef(secretRef), false, secretRef);
    assert.equal(
      resolveAiProviderSecret(secretRef, () => 'must-not-resolve'),
      undefined,
      secretRef,
    );
  }
});
