import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAiRouteModelCandidates,
  getAiRouteFallbackModelIds,
  normalizeAiRouteFallbackModelIds,
  withAiRouteFallbackModelIds,
} from './ai-route-models';

test('route model candidates preserve the ordered fallback chain', () => {
  const candidates = buildAiRouteModelCandidates({
    primaryModelId: 'primary',
    fallbackModelId: 'legacy',
    config: {
      temperature: 0.2,
      fallbackModelIds: ['secondary', 'tertiary', 'secondary'],
    },
  });

  assert.deepEqual(candidates, [
    'primary',
    'secondary',
    'tertiary',
    'legacy',
  ]);
});

test('legacy fallback remains compatible when no ordered chain exists', () => {
  assert.deepEqual(
    buildAiRouteModelCandidates({
      primaryModelId: 'primary',
      fallbackModelId: 'legacy',
      config: { temperature: 0.2 },
    }),
    ['primary', 'legacy'],
  );
});

test('workflow overrides lead the chain and additional fallbacks follow it', () => {
  assert.deepEqual(
    buildAiRouteModelCandidates(
      {
        primaryModelId: 'primary',
        fallbackModelId: null,
        config: { fallbackModelIds: ['secondary'] },
      },
      {
        preferredModelIds: ['node-primary', 'primary'],
        additionalFallbackModelIds: ['node-fallback', 'secondary'],
      },
    ),
    ['node-primary', 'primary', 'secondary', 'node-fallback'],
  );
});

test('fallback configuration normalization removes primary and duplicates', () => {
  const fallbackIds = normalizeAiRouteFallbackModelIds(
    ['secondary', 'primary', 'tertiary', 'secondary', ''],
    'primary',
  );
  assert.deepEqual(fallbackIds, ['secondary', 'tertiary']);
  assert.deepEqual(
    withAiRouteFallbackModelIds(
      { temperature: 0.4, fallbackModelIds: ['old'] },
      fallbackIds,
    ),
    {
      temperature: 0.4,
      fallbackModelIds: ['secondary', 'tertiary'],
    },
  );
  assert.deepEqual(getAiRouteFallbackModelIds({
    fallbackModelId: 'legacy',
    config: { fallbackModelIds: fallbackIds },
  }), ['secondary', 'tertiary', 'legacy']);
});
