import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveWhitelistedListSort } from './list-sort';

const whitelist = ['createdAt', 'email', 'status'] as const;

test('whitelisted list sort accepts allowed fields and appends a stable id tie-breaker', () => {
  assert.deepEqual(
    resolveWhitelistedListSort(
      { sortBy: 'email', sortOrder: 'asc' },
      whitelist,
      { field: 'createdAt', direction: 'desc' },
    ),
    [
      { field: 'email', direction: 'asc' },
      { field: 'id', direction: 'asc' },
    ],
  );
});

test('whitelisted list sort defaults direction and falls back for unknown fields', () => {
  assert.deepEqual(
    resolveWhitelistedListSort(
      { sortBy: 'email' },
      whitelist,
      { field: 'createdAt', direction: 'desc' },
    ),
    [
      { field: 'email', direction: 'desc' },
      { field: 'id', direction: 'desc' },
    ],
  );

  assert.deepEqual(
    resolveWhitelistedListSort(
      { sortBy: 'passwordHash', sortOrder: 'asc' },
      whitelist,
      { field: 'createdAt', direction: 'desc' },
    ),
    [
      { field: 'createdAt', direction: 'desc' },
      { field: 'id', direction: 'desc' },
    ],
  );
});
