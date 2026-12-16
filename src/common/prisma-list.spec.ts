import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildPaginatedResponse,
  buildPagination,
} from './prisma-list';

test('buildPagination normalizes page metadata and database offsets', () => {
  assert.deepEqual(buildPagination({ page: 3, pageSize: 25 }), {
    page: 3,
    pageSize: 25,
    skip: 50,
    take: 25,
  });
});

test('buildPaginatedResponse returns a stable list contract', () => {
  assert.deepEqual(
    buildPaginatedResponse([{ id: 'row-21' }], { page: 2, pageSize: 20 }, 41),
    {
      items: [{ id: 'row-21' }],
      page: 2,
      pageSize: 20,
      total: 41,
      hasMore: true,
    },
  );
});
