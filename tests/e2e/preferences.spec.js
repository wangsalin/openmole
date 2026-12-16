const { test, expect } = require('@playwright/test');
const { authenticateAdmin } = require('./auth-helpers');

test('runtime language and theme preferences persist across reloads', async ({
  page,
}) => {
  await page.addInitScript(() => {
    try {
      if (!window.sessionStorage.getItem('e2e-preferences-initialized')) {
        window.localStorage.removeItem('openmole.locale');
        window.localStorage.setItem('openmole.theme', 'light');
        window.sessionStorage.setItem('e2e-preferences-initialized', 'true');
      }
    } catch {
      // The first about:blank document can reject storage access.
    }
  });
  await authenticateAdmin(page);

  await expect(
    page.getByRole('navigation', { name: '管理台导航' }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: '总览', exact: true }),
  ).toBeVisible();

  await page
    .getByRole('button', { name: 'Switch to English', exact: true })
    .click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  await expect(page).toHaveTitle(/Admin Console/);
  await expect(
    page.getByRole('navigation', { name: 'Administration navigation' }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Overview', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('Operations Overview', { exact: true }),
  ).toBeVisible();

  await page
    .getByRole('button', { name: 'Theme: Light. Click to change.', exact: true })
    .click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect
    .poll(() =>
      page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    )
    .toBe('rgb(0, 0, 0)');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const panel = document.querySelector('.panel');
        return panel ? getComputedStyle(panel).backgroundImage : '';
      }),
    )
    .toContain('linear-gradient');
  expect(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue('--ios-card')
        .trim(),
    ),
  ).toBe('#1c1c1e');

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(
    page.getByRole('navigation', { name: 'Administration navigation' }),
  ).toBeVisible();
});

test.describe('mobile preference controls', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('compact controls stay inside the viewport', async ({ page }) => {
    await authenticateAdmin(page);

    await expect(
      page.getByRole('button', { name: 'Switch to English', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /主题：.*点击切换/ }),
    ).toBeVisible();

    const layout = await page.evaluate(() => ({
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
    }));
    expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
    expect(layout.bodyWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
  });
});

test('personal security is available from the account entry', async ({
  page,
}) => {
  await authenticateAdmin(page);
  const securityEntry = page.getByRole('link', {
    name: /个人安全设置/,
  });
  await expect(securityEntry).toBeVisible();
  await securityEntry.click();
  await expect(
    page.getByRole('heading', { name: '个人安全', exact: true }).first(),
  ).toBeVisible();
});

test('password login can transition into the MFA challenge', async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width: 1280, height: 800 },
  });
  await context.clearCookies();
  const page = await context.newPage();
  await page.addInitScript(() => {
    try {
      window.localStorage.clear();
      window.sessionStorage.clear();
    } catch {
      // The first about:blank document can reject storage access.
    }
  });

  await page.route('**/auth/config', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        emailPasswordEnabled: true,
        registrationEnabled: false,
        passwordMinLength: 8,
        mfaPolicy: 'required',
        oauthProviders: [],
      }),
    });
  });
  await page.route('**/public/v1/site-settings', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        brandName: 'OpenMole',
        logoUrl: null,
        faviconUrl: null,
        primaryColor: '#1f6f6b',
        secondaryColor: '#18212f',
        siteDomain: null,
        footerText: '',
        defaultLocale: 'zh-CN',
        timezone: 'Asia/Shanghai',
        registrationEnabled: false,
        registrationGiftCredits: 0,
        registrationAppId: null,
        maintenanceEnabled: false,
        maintenanceMessage: '',
        updatedAt: null,
      }),
    });
  });
  await page.route('**/auth/login', async (route) => {
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        mfaRequired: true,
        enrollmentRequired: false,
        challengeToken: 'e2e-challenge',
        expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        methods: ['totp', 'recovery_code'],
      }),
    });
  });

  await page.goto('/');
  await page
    .getByLabel('邮箱或手机号', { exact: true })
    .fill('admin@example.com');
  await page
    .locator('input[autocomplete="current-password"]')
    .fill('test-password');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(
    page.getByRole('heading', {
      name: '完成第二因子验证',
      exact: true,
    }),
  ).toBeVisible();

  await context.close();
});
