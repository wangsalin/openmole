import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MenuItem } from '../../types';
import {
  mergeServerMenusWithNavigation,
  normalizeNavigationPath,
} from './navigation';

test('server menu manifest overrides paths and labels while preserving aliases', () => {
  const menus: MenuItem[] = [
    {
      id: 'users',
      menuKey: 'identity.users',
      title: 'Customers',
      path: '/customers',
      componentKey: 'users',
      moduleId: 'core',
      sortOrder: 10,
      permissionKey: 'identity.user.read',
      children: [],
    },
  ];

  const merged = mergeServerMenusWithNavigation(
    menus,
    new Set(['identity.user.read']),
    true,
  );
  const users = merged.find((item) => item.menuKey === 'identity.users');

  assert.ok(users);
  assert.equal(users.path, '/customers');
  assert.equal(users.componentKey, 'users');
  assert.equal(users.moduleId, 'core');
  assert.equal(users.label, 'Customers');
  assert.ok(users.aliases?.includes('/users'));
  assert.ok(users.aliases?.includes('/identity/users'));
});

test('only server-granted menus are rendered and frontend-only recovery routes follow their parent grant', () => {
  const menus: MenuItem[] = [
    {
      id: 'users',
      menuKey: 'identity.users',
      title: 'Users',
      path: '/identity/users',
      componentKey: 'users',
      moduleId: 'core',
      permissionKey: 'identity.user.read',
      children: [],
    },
  ];

  const merged = mergeServerMenusWithNavigation(
    menus,
    new Set(['identity.user.read']),
    true,
  );

  assert.ok(merged.some((item) => item.componentKey === 'users'));
  assert.ok(merged.some((item) => item.componentKey === 'users-recovery'));
  assert.equal(
    merged.some((item) => item.componentKey === 'platform-members'),
    false,
  );
});

test('custom menus preserve an unknown component key for safe frontend diagnostics', () => {
  const merged = mergeServerMenusWithNavigation(
    [
      {
        id: 'extension',
        menuKey: 'system.future-widget',
        title: 'Future widget',
        path: '/system/future-widget',
        componentKey: 'future-widget',
        moduleId: 'core',
        sortOrder: 5,
        children: [],
      },
    ],
    new Set(),
    true,
  );

  assert.deepEqual(
    merged.map(({ path, componentKey, moduleId, group }) => ({
      path,
      componentKey,
      moduleId,
      group,
    })),
    [
      {
        path: '/system/future-widget',
        componentKey: 'future-widget',
        moduleId: 'core',
        group: '系统与运维',
      },
    ],
  );
});

test('unsafe or ambiguous dynamic paths are rejected before route registration', () => {
  assert.equal(normalizeNavigationPath('/safe/path/'), '/safe/path');
  assert.equal(normalizeNavigationPath('//evil.example/path'), undefined);
  assert.equal(normalizeNavigationPath('/params/:id'), undefined);
  assert.equal(normalizeNavigationPath('/wildcard/*'), undefined);
  assert.equal(normalizeNavigationPath('https://evil.example'), undefined);
  assert.equal(normalizeNavigationPath('/query?next=evil'), undefined);
});
