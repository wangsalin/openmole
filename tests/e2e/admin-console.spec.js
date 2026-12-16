const { test, expect } = require('@playwright/test');
const { authenticateAdmin } = require('./auth-helpers');

const consolePages = [
  {
    path: '/finance/wallets',
    heading: '租户钱包',
    readyText: '钱包列表',
  },
  {
    path: '/finance/pricing',
    heading: '套餐与点数定价',
    readyText: '定价保存前检查',
  },
  {
    path: '/ai/rag',
    heading: 'RAG 调优与召回测试',
    readyText: '在线召回测试',
  },
  {
    path: '/ai/workflows',
    heading: 'Workflow Studio',
    readyText: '工作流列表',
  },
  {
    path: '/system/backups',
    heading: '备份与恢复',
    readyText: '备份策略',
  },
  {
    path: '/system/auth-config',
    heading: '登录与认证策略',
    readyText: '登录方式',
  },
  {
    path: '/system/sessions',
    heading: '会话管理',
  },
  {
    path: '/system/storage',
    heading: '对象存储',
  },
  {
    path: '/notifications/manage',
    heading: '公告管理',
    readyText: '新建公告',
  },
];

const mobilePages = [
  {
    path: '/finance/wallets',
    heading: '租户钱包',
  },
  {
    path: '/finance/pricing',
    heading: '套餐与点数定价',
  },
  {
    path: '/ai/rag',
    heading: 'RAG 调优与召回测试',
  },
  {
    path: '/system/backups',
    heading: '备份与恢复',
  },
];

async function openPage(page, pathname, heading) {
  await page.goto(`/#${pathname}`);
  await expect(
    page.getByRole('heading', { name: heading, exact: true }).first(),
  ).toBeVisible();
  await expect(page.locator('.page-loading')).toHaveCount(0);
}

test('dynamic navigation exposes the administration modules', async ({
  page,
}) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await authenticateAdmin(page);
  const navigation = page.getByRole('navigation', { name: '管理台导航' });
  await expect(navigation).toBeVisible();

  for (const group of [
    '工作台',
    '消息与协作',
    '组织与权限',
    '商业化',
    'AI 与开发者',
    '系统与运维',
  ]) {
    await expect(
      navigation.getByRole('group', { name: group, exact: true }),
    ).toBeVisible();
  }

  for (const label of [
    '总览',
    '套餐与点数定价',
    '租户钱包',
    'RAG 调优',
    'Workflow Studio',
    '备份与恢复',
    '认证策略',
    '会话管理',
    '对象存储',
  ]) {
    await expect(
      navigation.getByRole('link', { name: label, exact: true }),
    ).toBeVisible();
  }

  expect(pageErrors).toEqual([]);
});

test('core administration pages render without query failures', async ({
  page,
}) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await authenticateAdmin(page);

  for (const item of consolePages) {
    await openPage(page, item.path, item.heading);
    if (item.readyText) {
      await expect(
        page.getByText(item.readyText, { exact: true }).first(),
      ).toBeVisible();
    }
    await expect(page.locator('.error-banner')).toHaveCount(0);
  }

  expect(pageErrors).toEqual([]);
});

test('a failed wallet query shows a recoverable error state', async ({
  page,
}) => {
  await authenticateAdmin(page);
  await page.route('**/admin/v1/wallets*', async (route) => {
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({
        statusCode: 503,
        code: 'E2E_WALLET_UNAVAILABLE',
        message: '钱包服务暂不可用',
      }),
    });
  });

  await page.goto('/#/finance/wallets');
  await expect(
    page.getByRole('heading', { name: '租户钱包', exact: true }).first(),
  ).toBeVisible();
  await expect(page.locator('.query-error .error-banner')).toContainText(
    '钱包服务暂不可用',
  );
  await expect(
    page.getByRole('button', { name: '重试', exact: true }),
  ).toBeVisible();
});

test.describe('mobile administration layout', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('core pages do not create page-level horizontal overflow', async ({
    page,
  }) => {
    await authenticateAdmin(page);
    for (const item of mobilePages) {
      await openPage(page, item.path, item.heading);

      const layout = await page.evaluate(() => ({
        viewportWidth: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        bodyWidth: document.body.scrollWidth,
      }));
      expect(layout.documentWidth).toBeLessThanOrEqual(
        layout.viewportWidth + 1,
      );
      expect(layout.bodyWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
      await expect(
        page.getByRole('button', { name: '展开导航菜单', exact: true }),
      ).toBeVisible();
    }
  });
});
