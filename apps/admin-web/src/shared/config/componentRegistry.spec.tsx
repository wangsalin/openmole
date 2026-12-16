import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Shield } from 'lucide-react';
import { renderToStaticMarkup } from 'react-dom/server';
import { renderRegisteredPage } from './componentRegistry';
import { isRegisteredComponentKey } from './componentKeys';

const item = {
  path: '/system/future-widget',
  menuKey: 'system.future-widget',
  componentKey: 'future-widget',
  label: 'Future widget',
  icon: Shield,
  moduleId: 'core',
};

const context = {
  activeContext: undefined,
  allowedMenuKeys: new Set(['system.future-widget']),
  allowedPermissionKeys: new Set<string>(),
  visiblePaths: new Set(['/system/future-widget']),
  isPlatformSuperAdmin: true,
  isFinanceOperator: false,
  financeQuickLinks: [],
  locale: 'en-US' as const,
};

test('only compiled component keys are accepted by the registry', () => {
  assert.equal(isRegisteredComponentKey('overview'), true);
  assert.equal(isRegisteredComponentKey('future-widget'), false);
  assert.equal(isRegisteredComponentKey('__proto__'), false);
});

test('an unknown component key renders a safe diagnostic placeholder', () => {
  const html = renderToStaticMarkup(
    renderRegisteredPage(item, context),
  );

  assert.match(html, /Page component is not registered/);
  assert.match(html, /future-widget/);
  assert.match(html, /\/system\/future-widget/);
});

test('component diagnostics are hidden from non-super-administrators', () => {
  const html = renderToStaticMarkup(
    renderRegisteredPage(item, {
      ...context,
      isPlatformSuperAdmin: false,
    }),
  );

  assert.match(html, /Page component is not registered/);
  assert.doesNotMatch(html, /future-widget/);
  assert.doesNotMatch(html, /Component key/);
});
