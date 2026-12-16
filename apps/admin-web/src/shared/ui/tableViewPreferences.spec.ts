import assert from 'node:assert/strict';
import test from 'node:test';
import {
  readColumnPreferences,
  readSavedViews,
  removeSavedView,
  resetColumnPreferences,
  tableSortToQuery,
  upsertSavedView,
  writeColumnPreferences,
  type TableStorage,
} from './tableViewPreferences';

function memoryStorage(initial: Record<string, string> = {}): TableStorage {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

test('column preferences persist by table id and ignore stale columns', () => {
  const storage = memoryStorage();
  writeColumnPreferences('users.active', ['email', 'email', 'unknown', 'status'], storage);

  assert.deepEqual(
    readColumnPreferences(
      'users.active',
      ['email', 'displayName', 'status'],
      storage,
    ),
    ['email', 'status'],
  );
  assert.deepEqual(
    readColumnPreferences('tenants', ['name', 'status'], storage),
    [],
  );

  resetColumnPreferences('users.active', storage);
  assert.deepEqual(
    readColumnPreferences(
      'users.active',
      ['email', 'displayName', 'status'],
      storage,
    ),
    [],
  );
});

test('corrupt column preference JSON falls back to defaults without throwing', () => {
  const storage = memoryStorage({
    'openmole.tableView.users.columns.v1': '{broken',
  });
  assert.deepEqual(
    readColumnPreferences('users', ['email', 'status'], storage),
    [],
  );
});

test('saved views persist columns, sort, and filters and can be overwritten or removed', () => {
  const storage = memoryStorage();
  const created = upsertSavedView(
    'orders',
    {
      name: '  大额已支付  ',
      columns: ['orderNo', 'amount', 'status'],
      sort: { column: 'amount', direction: 'descending' },
      filters: { status: 'paid', search: 'ORD' },
    },
    storage,
    new Date('2026-12-14T08:00:00.000Z'),
  );

  assert.equal(created.length, 1);
  assert.equal(created[0].name, '大额已支付');
  assert.deepEqual(created[0].filters, { status: 'paid', search: 'ORD' });
  assert.deepEqual(created[0].sort, {
    column: 'amount',
    direction: 'descending',
  });

  const updated = upsertSavedView(
    'orders',
    {
      name: '大额已支付',
      columns: ['orderNo', 'amount'],
      filters: { status: 'refunded' },
    },
    storage,
    new Date('2026-12-14T09:00:00.000Z'),
  );
  assert.equal(updated.length, 1);
  assert.equal(updated[0].id, created[0].id);
  assert.equal(updated[0].createdAt, '2026-12-14T08:00:00.000Z');
  assert.equal(updated[0].updatedAt, '2026-12-14T09:00:00.000Z');
  assert.equal(updated[0].sort, undefined);
  assert.deepEqual(updated[0].filters, { status: 'refunded' });

  assert.deepEqual(removeSavedView('orders', updated[0].id, storage), []);
  assert.deepEqual(readSavedViews('orders', storage), []);
});

test('saved view reader discards malformed entries and unsafe filter shapes', () => {
  const storage = memoryStorage({
    'openmole.tableView.tenants.views.v1': JSON.stringify([
      null,
      { id: 'missing-name', columns: ['name'] },
      {
        id: 'valid',
        name: '活跃租户',
        columns: ['name', 42, 'name'],
        sort: { column: 'name', direction: 'sideways' },
        filters: {
          status: 'active',
          nested: { secret: true },
          empty: '',
        },
      },
    ]),
  });

  const views = readSavedViews('tenants', storage);
  assert.equal(views.length, 1);
  assert.equal(views[0].id, 'valid');
  assert.deepEqual(views[0].columns, ['name']);
  assert.equal(views[0].sort, undefined);
  assert.deepEqual(views[0].filters, { status: 'active' });
});

test('table sort maps to whitelisted query parameters', () => {
  assert.deepEqual(
    tableSortToQuery({ column: 'createdAt', direction: 'ascending' }),
    { sortBy: 'createdAt', sortOrder: 'asc' },
  );
  assert.deepEqual(
    tableSortToQuery({ column: 'amount', direction: 'descending' }),
    { sortBy: 'amount', sortOrder: 'desc' },
  );
  assert.deepEqual(tableSortToQuery(undefined), {});
});
