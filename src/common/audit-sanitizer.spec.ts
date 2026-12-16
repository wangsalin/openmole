import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sanitizeAuditRecord, sanitizeAuditValue } from './audit-sanitizer';

test('audit sanitization recursively removes sensitive keys case-insensitively', () => {
  const sanitized = sanitizeAuditValue({
    name: 'Visible name',
    status: 'active',
    Password: 'plain-password',
    nested: {
      API_TOKEN: 'plain-token',
      RAWPAYLOAD: { customer: 'private' },
      visibleCount: 3,
    },
    items: [
      {
        id: 'item-1',
        Authorization: 'Bearer plain-token',
        messages: [{ content: 'private prompt' }],
        rawOutput: 'private output',
      },
    ],
    clientSecretCiphertext: 'encrypted-client-secret',
    renderedPrompt: 'private rendered prompt',
    response: { body: 'private response' },
  });

  assert.deepEqual(sanitized, {
    name: 'Visible name',
    status: 'active',
    nested: {
      visibleCount: 3,
    },
    items: [
      {
        id: 'item-1',
      },
    ],
  });
});

test('audit record sanitization preserves non-sensitive audit metadata', () => {
  const record = sanitizeAuditRecord({
    id: 'audit-1',
    action: 'tenant.update',
    resource: 'tenant',
    before: {
      name: 'Previous name',
      secret: 'plain-secret',
    },
    after: {
      name: 'Current name',
      nested: [{ token: 'plain-token', enabled: true }],
    },
  });

  assert.deepEqual(record, {
    id: 'audit-1',
    action: 'tenant.update',
    resource: 'tenant',
    before: {
      name: 'Previous name',
    },
    after: {
      name: 'Current name',
      nested: [{ enabled: true }],
    },
  });
});
