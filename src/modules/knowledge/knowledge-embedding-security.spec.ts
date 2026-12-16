import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KnowledgeService } from './knowledge.service';

function serviceWith(options: {
  baseUrl: string;
  secretRef: string;
  config: Record<string, string | undefined>;
}) {
  const prisma = {
    aiModelRoute: {
      findMany: async () => [
        {
          id: 'route-a',
          appId: 'app-a',
          tenantId: 'tenant-a',
          primaryModelId: 'model-a',
        },
      ],
    },
    aiModel: {
      findUnique: async () => ({
        id: 'model-a',
        providerId: 'provider-a',
        modelKey: 'embedding-model',
        status: 'active',
      }),
    },
    aiProvider: {
      findUnique: async () => ({
        id: 'provider-a',
        baseUrl: options.baseUrl,
        secretRef: options.secretRef,
        status: 'active',
      }),
    },
  };
  const config = {
    get: (key: string) => options.config[key],
  };
  return new KnowledgeService(
    prisma as never,
    config as never,
    {} as never,
    {} as never,
  );
}

function embedWithProvider(service: KnowledgeService) {
  return (
    service as unknown as {
      embedWithProvider(
        appId: string,
        tenantId: string | null,
        content: string,
      ): Promise<number[] | undefined>;
    }
  ).embedWithProvider.bind(service);
}

test('knowledge embeddings reject unrelated secret references before fetching', async () => {
  const originalFetch = globalThis.fetch;
  let fetched = false;
  globalThis.fetch = (async () => {
    fetched = true;
    throw new Error('global fetch must not be used');
  }) as typeof fetch;

  try {
    const service = serviceWith({
      baseUrl: 'https://api.example.com/v1',
      secretRef: 'DATABASE_URL',
      config: { DATABASE_URL: 'must-not-be-used' },
    });
    const embedding = await embedWithProvider(service)(
      'app-a',
      'tenant-a',
      'private content',
    );

    assert.equal(embedding, undefined);
    assert.equal(fetched, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('knowledge embeddings reject private provider addresses through the safe fetch wrapper', async () => {
  const originalFetch = globalThis.fetch;
  let fetched = false;
  globalThis.fetch = (async () => {
    fetched = true;
    throw new Error('global fetch must not be used');
  }) as typeof fetch;

  try {
    const service = serviceWith({
      baseUrl: 'https://10.0.0.1/v1',
      secretRef: 'OPENAI_API_KEY',
      config: { OPENAI_API_KEY: 'test-secret' },
    });
    const embedding = await embedWithProvider(service)(
      'app-a',
      'tenant-a',
      'private content',
    );

    assert.equal(embedding, undefined);
    assert.equal(fetched, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
