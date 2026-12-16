const path = require('node:path');
const { test: setup, expect } = require('@playwright/test');

const authFile = path.join(__dirname, '../../.auth/admin.json');

setup('authenticate the platform administrator', async ({ page }) => {
  const email =
    process.env.E2E_ADMIN_EMAIL ?? process.env.DEFAULT_SUPER_ADMIN_EMAIL;
  const password =
    process.env.E2E_ADMIN_PASSWORD ?? process.env.DEFAULT_SUPER_ADMIN_PASSWORD;

  expect(
    email,
    'Set E2E_ADMIN_EMAIL or DEFAULT_SUPER_ADMIN_EMAIL before running E2E tests.',
  ).toBeTruthy();
  expect(
    password,
    'Set E2E_ADMIN_PASSWORD or DEFAULT_SUPER_ADMIN_PASSWORD before running E2E tests.',
  ).toBeTruthy();

  await page.goto('/');
  await expect(
    page.getByLabel('邮箱或手机号', { exact: true }),
  ).toBeVisible();
  await page.getByLabel('邮箱或手机号', { exact: true }).fill(email);
  await page.locator('input[autocomplete="current-password"]').fill(password);
  await page.getByRole('button', { name: '登录', exact: true }).click();

  await expect(
    page.getByRole('navigation', { name: '管理台导航' }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: '总览', exact: true }),
  ).toBeVisible();

  await page.context().storageState({ path: authFile });
});
