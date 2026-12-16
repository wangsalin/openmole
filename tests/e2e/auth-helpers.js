const { expect } = require('@playwright/test');

const REFRESH_COOKIE_NAME = 'openmole_refresh';
const LOGIN_ATTEMPTS = 3;

function credentials() {
  return {
    email:
      process.env.E2E_ADMIN_EMAIL ?? process.env.DEFAULT_SUPER_ADMIN_EMAIL,
    password:
      process.env.E2E_ADMIN_PASSWORD ?? process.env.DEFAULT_SUPER_ADMIN_PASSWORD,
  };
}

function retryAfterMs(response) {
  const raw = response.headers()['retry-after'];
  if (!raw) return 2_000;

  const seconds = Number(raw);
  if (Number.isFinite(seconds)) {
    return Math.min(65_000, Math.max(1_000, seconds * 1_000 + 250));
  }

  const retryAt = Date.parse(raw);
  if (Number.isFinite(retryAt)) {
    return Math.min(
      65_000,
      Math.max(1_000, retryAt - Date.now() + 250),
    );
  }
  return 2_000;
}

async function loginThroughApi(context) {
  const { email, password } = credentials();
  expect(
    email,
    'Set E2E_ADMIN_EMAIL or DEFAULT_SUPER_ADMIN_EMAIL before running E2E tests.',
  ).toBeTruthy();
  expect(
    password,
    'Set E2E_ADMIN_PASSWORD or DEFAULT_SUPER_ADMIN_PASSWORD before running E2E tests.',
  ).toBeTruthy();

  for (let attempt = 1; attempt <= LOGIN_ATTEMPTS; attempt += 1) {
    const response = await context.request.post('/auth/login', {
      data: { identifier: email, password },
    });
    if (response.status() === 429) {
      expect(
        attempt,
        'The login rate limit did not clear after repeated Retry-After waits.',
      ).toBeLessThan(LOGIN_ATTEMPTS);
      await new Promise((resolve) =>
        setTimeout(resolve, retryAfterMs(response)),
      );
      continue;
    }

    expect(
      response.status(),
      'The platform administrator API login should succeed.',
    ).toBe(201);
    const payload = await response.json();
    expect(
      typeof payload.accessToken === 'string' && payload.accessToken.length > 0,
      'The API login should return a usable access token.',
    ).toBe(true);
    return response;
  }

  throw new Error('Unable to authenticate the platform administrator.');
}

async function authenticateAdmin(page) {
  const context = page.context();
  // BrowserContext.request shares cookie storage with its pages, so the login
  // response stores this HttpOnly refresh cookie only in the current context.
  await loginThroughApi(context);

  const refreshCookie = (await context.cookies()).find(
    (cookie) => cookie.name === REFRESH_COOKIE_NAME,
  );

  expect(
    refreshCookie,
    'Each browser context should receive its own refresh cookie.',
  ).toBeTruthy();
  expect(refreshCookie.httpOnly).toBe(true);
  expect(refreshCookie.path).toBe('/auth');

  await page.goto('/');
  await expect(
    page.getByRole('navigation', { name: '管理台导航' }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: '总览', exact: true }),
  ).toBeVisible();
}

module.exports = { authenticateAdmin };
