import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MaintenanceModeMiddleware } from './maintenance-mode.middleware';

function responseHarness() {
  const state = {
    statusCode: 0,
    headers: {} as Record<string, string>,
    body: undefined as unknown,
  };
  const response = {
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    setHeader(name: string, value: string) {
      state.headers[name] = value;
      return this;
    },
    json(body: unknown) {
      state.body = body;
      return this;
    },
  };
  return { response, state };
}

test('maintenance middleware blocks business APIs with a public-safe error', async () => {
  const middleware = new MaintenanceModeMiddleware({
    getMaintenanceState: async () => ({
      maintenanceEnabled: true,
      maintenanceMessage: 'Upgrade in progress',
    }),
  } as never);
  const { response, state } = responseHarness();
  let calledNext = false;
  await middleware.use(
    {
      method: 'GET',
      path: '/admin/v1/users',
      originalUrl: '/admin/v1/users?page=1',
      requestId: 'request-1',
    } as never,
    response as never,
    () => {
      calledNext = true;
    },
  );
  assert.equal(calledNext, false);
  assert.equal(state.statusCode, 503);
  assert.equal(state.headers['retry-after'], '60');
  assert.equal(
    (state.body as { code: string }).code,
    'MAINTENANCE_MODE',
  );
  assert.equal(
    (state.body as { message: string }).message,
    'Upgrade in progress',
  );
});

test('maintenance middleware preserves health and administrator recovery routes', async () => {
  const middleware = new MaintenanceModeMiddleware({
    getMaintenanceState: async () => ({
      maintenanceEnabled: true,
      maintenanceMessage: 'Upgrade in progress',
    }),
  } as never);
  for (const path of [
    '/health',
    '/auth/login',
    '/public/v1/site-status',
    '/admin/v1/system/site-settings',
    '/admin/v1/apps',
  ]) {
    let calledNext = false;
    await middleware.use(
      { method: 'GET', path, originalUrl: path } as never,
      responseHarness().response as never,
      () => {
        calledNext = true;
      },
    );
    assert.equal(calledNext, true, path);
  }
});
