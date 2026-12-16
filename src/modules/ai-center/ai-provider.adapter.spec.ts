import assert from 'node:assert/strict';
import { BadGatewayException } from '@nestjs/common';
import { test } from 'node:test';
import {
  AiProviderAdapter,
  AiProviderRequestError,
  classifyAiProviderHttpStatus,
} from './ai-provider.adapter';

function adapterWith(values: Record<string, string | undefined> = {}) {
  return new AiProviderAdapter({
    get: (key: string) => values[key],
  } as never);
}

const provider = {
  providerKey: 'local-openai-compatible',
  name: 'Local provider',
  baseUrl: 'http://127.0.0.1:8000/v1',
  secretRef: 'AI_PROVIDER_LOCAL_API_KEY',
  status: 'active',
};

test('AI provider rejects insecure HTTP by default', async () => {
  let fetched = false;
  const adapter = adapterWith({
    AI_PROVIDER_LOCAL_API_KEY: 'test-secret',
  });

  const result = await adapter.testConnection(provider, {
    fetchFn: async () => {
      fetched = true;
      return new Response('{}');
    },
  });

  assert.equal(result.ok, false);
  assert.match(result.message, /HTTPS/);
  assert.equal(fetched, false);
  await assert.rejects(
    () =>
      adapter.callOpenAiCompatible({
        kind: 'chat',
        provider: provider as never,
        model: { modelKey: 'local-model' } as never,
        body: { input: 'hello' },
      }),
    BadGatewayException,
  );
});

test('AI provider permits explicit development HTTP override', async () => {
  const adapter = adapterWith({
    AI_PROVIDER_LOCAL_API_KEY: 'test-secret',
    AI_ALLOW_INSECURE_HTTP: 'true',
  });
  let requestUrl = '';

  const result = await adapter.testConnection(provider, {
    fetchFn: async (input) => {
      requestUrl = String(input);
      return new Response(
        JSON.stringify({ data: [{ id: 'local-model' }] }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      );
    },
  });

  assert.equal(result.ok, true);
  assert.equal(requestUrl, 'http://127.0.0.1:8000/v1/models');
});

test('AI provider classifies HTTP failures without exposing provider text', async () => {
  const adapter = adapterWith({
    AI_PROVIDER_LOCAL_API_KEY: 'test-secret',
  });
  await assert.rejects(
    () =>
      adapter.callOpenAiCompatible(
        {
          kind: 'chat',
          provider: {
            ...provider,
            baseUrl: 'https://provider.example/v1',
          } as never,
          model: { modelKey: 'local-model' } as never,
          body: { input: 'hello' },
        },
        {
          fetchFn: async () =>
            new Response(
              JSON.stringify({
                error: {
                  message: 'raw upstream account detail',
                },
              }),
              { status: 429 },
            ),
        },
      ),
    (error: unknown) => {
      assert.ok(error instanceof AiProviderRequestError);
      assert.equal(error.classification, 'AI_PROVIDER_RATE_LIMITED');
      assert.equal(error.retryable, true);
      assert.equal(error.httpStatus, 429);
      assert.doesNotMatch(error.message, /raw upstream account detail/);
      return true;
    },
  );
});

test('AI provider maps common provider statuses to stable classifications', () => {
  assert.deepEqual(classifyAiProviderHttpStatus(401), {
    classification: 'AI_PROVIDER_AUTH_FAILED',
    retryable: false,
  });
  assert.deepEqual(classifyAiProviderHttpStatus(408), {
    classification: 'AI_PROVIDER_TIMEOUT',
    retryable: true,
  });
  assert.deepEqual(classifyAiProviderHttpStatus(503), {
    classification: 'AI_PROVIDER_UNAVAILABLE',
    retryable: true,
  });
});
