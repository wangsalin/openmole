import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAiModuleEnabled, resolveJwtSecret } from './deployment-profile';

function config(values: Record<string, string> = {}) {
  return { get: (key: string) => values[key] };
}

test('selects the AI modules from the configured deployment profile', () => {
  assert.equal(isAiModuleEnabled(config()), true);
  assert.equal(isAiModuleEnabled(config({ OPENMOLE_PROFILE: 'core' })), false);
  assert.throws(() => isAiModuleEnabled(config({ OPENMOLE_PROFILE: 'invalid' })), /OPENMOLE_PROFILE/);
});

test('requires a production JWT secret and preserves the configured key bytes', () => {
  assert.throws(() => resolveJwtSecret(config({ NODE_ENV: 'production' })), /JWT_SECRET/);
  assert.throws(() => resolveJwtSecret(config({ NODE_ENV: 'production', JWT_SECRET: 'change-me-in-production' })), /JWT_SECRET/);
  const exampleKey = ` ${'a'.repeat(32)} `;
  assert.equal(resolveJwtSecret(config({ NODE_ENV: 'production', JWT_SECRET: exampleKey })), exampleKey);
  assert.equal(resolveJwtSecret(config()), 'change-me');
});
