const { test, expect } = require('@playwright/test');

async function loginAs(page, roleLabel = '平台超级管理员') {
  await page.goto('/');
  await expect(
    page.getByRole('region', { name: 'Mock 演示角色' }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: `演示角色：${roleLabel}`, exact: true })
    .click();
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(
    page
      .getByRole('navigation', { name: '管理台导航' })
      .or(page.getByRole('button', { name: '展开导航菜单' }))
      .first(),
  ).toBeVisible();
  await expect(page.getByTestId('mock-runtime-badge')).toBeVisible();
}

async function openMockPage(page, pathname, heading, readyText) {
  await page.goto(`/#${pathname}`);
  await expect(
    page.getByRole('heading', { name: heading, exact: true }).first(),
  ).toBeVisible();
  await expect(page.locator('.page-loading')).toHaveCount(0);
  if (readyText) {
    await expect(page.getByText(readyText, { exact: true }).first()).toBeVisible();
  }
  await expect(page.locator('.error-banner')).toHaveCount(0);
}

async function switchToDarkTheme(page) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const theme = await page.evaluate(
      () => document.documentElement.dataset.theme,
    );
    if (theme === 'dark') return;
    await page.getByRole('button', { name: /主题/ }).click();
    await page.waitForTimeout(60);
  }
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
}

test('iOS theme tokens, shell surfaces, and dark mode respond together', async ({
  page,
}) => {
  await loginAs(page);
  await expect(page.locator('html')).toHaveAttribute('data-ui-system', 'ios');
  await expect(page.locator('.ios-shell')).toBeVisible();
  await expect(page.locator('[data-ui-surface="sidebar"]')).toBeVisible();
  await expect(page.locator('[data-ui-surface="toolbar"]')).toBeVisible();
  await expect(page.locator('.page-loading')).toHaveCount(0);
  await expect(page.locator('.panel').first()).toBeVisible();

  const light = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const topbar = getComputedStyle(document.querySelector('.topbar'));
    const panel = getComputedStyle(document.querySelector('.panel'));
    return {
      canvas: root.getPropertyValue('--ios-canvas').trim(),
      surface: root.getPropertyValue('--ios-surface').trim(),
      accentText: root.getPropertyValue('--ios-accent-text').trim(),
      topbarBackground: topbar.backgroundColor,
      topbarBackdrop: topbar.backdropFilter,
      panelRadius: panel.borderRadius,
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
    };
  });
  expect(light.canvas).toBe('#f5f5f7');
  expect(light.surface).toBe('#ffffff');
  expect(light.accentText).not.toBe('');
  expect(light.topbarBackground).toBe('rgba(255, 255, 255, 0.72)');
  expect(light.topbarBackdrop).toContain('blur(24px)');
  expect(Number.parseFloat(light.panelRadius)).toBeGreaterThanOrEqual(20);
  expect(light.documentWidth).toBeLessThanOrEqual(light.viewportWidth + 1);

  await switchToDarkTheme(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const dark = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const body = getComputedStyle(document.body);
    const topbar = getComputedStyle(document.querySelector('.topbar'));
    const panel = getComputedStyle(document.querySelector('.panel'));
    return {
      canvas: root.getPropertyValue('--ios-canvas').trim(),
      surface: root.getPropertyValue('--ios-surface').trim(),
      accentText: root.getPropertyValue('--ios-accent-text').trim(),
      bodyBackground: body.backgroundColor,
      topbarBackground: topbar.backgroundColor,
      topbarBackdrop: topbar.backdropFilter,
      panelColor: panel.color,
      panelBackgroundImage: panel.backgroundImage,
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
    };
  });
  expect(dark.canvas).toBe('#000000');
  expect(dark.surface).toBe('#1c1c1e');
  expect(dark.accentText).toMatch(/color-mix|color\(|rgb\(/);
  expect(dark.accentText).not.toBe(light.accentText);
  expect(dark.bodyBackground).toBe('rgb(0, 0, 0)');
  expect(dark.topbarBackground).toBe('rgba(28, 28, 30, 0.72)');
  expect(dark.topbarBackdrop).toContain('blur(24px)');
  expect(dark.panelColor).toBe('rgb(245, 245, 247)');
  expect(dark.panelBackgroundImage).toContain('28, 28, 30');
  expect(dark.documentWidth).toBeLessThanOrEqual(dark.viewportWidth + 1);
});

test('iOS theme honors prefers-reduced-motion without breaking interactions', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loginAs(page);
  const button = page.locator('.primary-button').first();
  await expect(button).toBeVisible();
  await button.hover();
  expect(
    await button.evaluate((element) => getComputedStyle(element).transform),
  ).toBe('none');
  await page.mouse.down();
  expect(
    await button.evaluate((element) => getComputedStyle(element).transform),
  ).toBe('none');
  await page.mouse.move(0, 0);
  await page.mouse.up();
  const motion = await button.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      transition: style.transitionDuration,
      animation: style.animationDuration,
    };
  });
  const toMilliseconds = (value) =>
    Math.max(
      ...value.split(',').map((part) => {
        const trimmed = part.trim();
        return trimmed.endsWith('ms')
          ? Number.parseFloat(trimmed)
          : Number.parseFloat(trimmed) * 1000;
      }),
    );
  expect(toMilliseconds(motion.transition)).toBeLessThanOrEqual(1);
  expect(toMilliseconds(motion.animation)).toBeLessThanOrEqual(1);
});

test('mock mode logs in and renders core administration pages without API calls', async ({
  page,
}) => {
  const pageErrors = [];
  const backendRequests = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (
      url.port !== '5174' ||
      ['/auth/', '/admin/', '/public/', '/health'].some((prefix) =>
        url.pathname.startsWith(prefix),
      )
    ) {
      if (url.port !== '5174') return;
      backendRequests.push(request.url());
    }
  });

  await loginAs(page);
  await expect(
    page
      .getByRole('heading', {
        name: /今日共有|当前工作空间运行平稳/,
      })
      .first(),
  ).toBeVisible();

  const pages = [
    ['/tenants', '租户管理', '全部租户'],
    ['/finance/wallets', '租户钱包', '钱包列表'],
    ['/finance/pricing', '套餐与点数定价', '定价保存前检查'],
    ['/ai/monitor', 'AI 任务监控', '成功率'],
    ['/ai/rag', 'RAG 调优与召回测试', '在线召回测试'],
    ['/ai/workflows', 'Workflow Studio', '工作流列表'],
    ['/developer', '开发者中心', 'API 密钥'],
    ['/system/backups', '备份与恢复', '备份策略'],
  ];
  for (const [pathname, heading, readyText] of pages) {
    await openMockPage(page, pathname, heading, readyText);
  }

  expect(backendRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('mock role selection changes the dynamic finance menu', async ({ page }) => {
  await loginAs(page, '平台财务');
  const navigation = page.getByRole('navigation', { name: '管理台导航' });

  await expect(
    navigation.getByRole('link', { name: '租户钱包', exact: true }),
  ).toBeVisible();
  await expect(
    navigation.getByRole('link', { name: '订单管理', exact: true }),
  ).toBeVisible();
  await expect(
    navigation.getByRole('link', { name: '平台成员', exact: true }),
  ).toHaveCount(0);
  await expect(
    navigation.getByRole('link', { name: '对象存储', exact: true }),
  ).toHaveCount(0);
});

test('public account lifecycle routes remain reachable before sign-in', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('link', { name: '忘记密码？', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '找回密码', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: '返回登录', exact: true }),
  ).toBeVisible();

  await page.goto('/#/auth/reset-password');
  await expect(
    page.getByRole('heading', { name: '设置新密码', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: '重置链接不可用', exact: true }),
  ).toBeVisible();

  await page.goto('/#/auth/verify-email');
  await expect(
    page.getByRole('heading', { name: '验证链接不可用', exact: true }),
  ).toBeVisible();

  await page.goto('/#/auth/register');
  await expect(
    page.getByRole('heading', { name: '创建你的工作空间', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: '当前未开放注册', exact: true }),
  ).toBeVisible();
});

test('workflow focus mode hides the shell and preserves the draft canvas', async ({
  page,
}) => {
  await loginAs(page);
  await openMockPage(page, '/ai/workflows', 'Workflow Studio', '工作流列表');

  const navigation = page.getByRole('navigation', { name: '管理台导航' });
  const nodes = page.locator('.workflow-node');
  await expect(nodes.first()).toBeVisible();
  const initialNodeCount = await nodes.count();

  const focusButton = page.getByRole('button', {
    name: '专注画布',
    exact: true,
  });
  await focusButton.click();
  await expect(
    page.getByRole('button', { name: '退出专注', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(navigation).toBeHidden();

  await page.getByRole('button', { name: 'LLM', exact: true }).click();
  await expect(nodes).toHaveCount(initialNodeCount + 1);

  await page.keyboard.press('Escape');
  await expect(navigation).toBeVisible();
  await expect(nodes).toHaveCount(initialNodeCount + 1);
});

test('AI monitor exposes queue health and writes an audited remediation note', async ({
  page,
}) => {
  await loginAs(page);
  await openMockPage(page, '/ai/monitor', 'AI 任务监控', '成功率');

  await expect(
    page.getByRole('heading', { name: '队列与 Worker 健康', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('在线 Worker', { exact: true })).toBeVisible();

  const failedRow = page
    .locator('tr')
    .filter({ hasText: '上游请求超时' })
    .first();
  await failedRow.getByRole('button', { name: '详情', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '运营处置', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: '重试原工作流', exact: true }),
  ).toBeVisible();

  await page
    .getByPlaceholder('退款与写平必须填写原因，备注内容会写入审计。')
    .fill('已知供应商短时故障，人工核销。');
  await page.getByRole('button', { name: '写平异常', exact: true }).click();
  await expect(
    page.getByText('已知供应商短时故障，人工核销。', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('异常写平', { exact: true })).toBeVisible();
});

test('AI monitor filters and prompt workbench expose version diff and dry-run testing', async ({
  page,
}) => {
  await loginAs(page);
  await openMockPage(page, '/ai/monitor', 'AI 任务监控', '成功率');

  await page.getByLabel('Provider Key').fill('deepseek');
  await expect(
    page.getByRole('button', { name: /Provider: deepseek/ }),
  ).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await page.getByRole('button', { name: '重置筛选', exact: true }).click();
  await expect(page.locator('tbody tr')).toHaveCount(4);

  await openMockPage(page, '/ai/prompts', 'Prompt 工作台', '客服回答');
  const promptRow = page
    .locator('tr')
    .filter({ hasText: 'support.answer' })
    .first();
  await promptRow
    .getByRole('button', { name: '版本 / 测试', exact: true })
    .click();

  const dialog = page.getByRole('dialog', { name: 'Prompt 工作台' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /v3/ }).first().click();
  await expect(
    dialog.getByText(/当前线上版本为 v4。回滚并发布 v3/),
  ).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: '回滚并发布 v3', exact: true }),
  ).toBeVisible();
  await expect(dialog.locator('[aria-label="版本差异"]')).toContainText(
    '资深客服助手',
  );

  await dialog
    .getByRole('button', { name: '填充示例变量', exact: true })
    .click();
  await dialog
    .getByRole('button', { name: 'Dry-run 测试', exact: true })
    .click();
  await expect(
    dialog.getByText('Dry-run（未调用 Provider）', { exact: true }),
  ).toBeVisible();
  await expect(dialog.locator('.ai-test-result')).toContainText(
    '你是 OpenMole 的客服助手',
  );
});

test('RAG debug shows citations and knowledge index rebuild history', async ({
  page,
}) => {
  await loginAs(page);
  await openMockPage(page, '/ai/rag', 'RAG 调优与召回测试', '在线召回测试');

  await page
    .locator('input[name="rag-scope"][value="knowledge_base"]')
    .check();
  await page.locator('.rag-select-field select').selectOption('kb-support');

  await expect(
    page.getByRole('heading', { name: '索引重建版本', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.knowledge-index-card').first()).toContainText(
    'v3',
  );
  await expect(
    page.getByText('重建失败信息', { exact: true }),
  ).toBeVisible();

  await page
    .getByRole('button', { name: '重建索引', exact: true })
    .click();
  await expect(
    page.getByText('已提交索引重建任务，版本 v4 进入队列。', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: '重建进行中', exact: true }),
  ).toBeDisabled();

  await page.getByLabel('测试问题').fill('企业版退款');
  await page
    .getByRole('button', { name: '运行召回测试', exact: true })
    .click();
  await expect(page.locator('.rag-citation-list')).toContainText('[1]');
  await expect(page.locator('.rag-citation-list')).toContainText(
    '退款政策-2026.pdf',
  );
  await expect(page.locator('.rag-hit-card').first()).toContainText(
    '知识文件',
  );
});

test('knowledge files support batch upload, partial success, and reselection', async ({
  page,
}) => {
  await loginAs(page);
  await openMockPage(page, '/knowledge/files', '知识资产与媒体治理', '知识文件');

  await page.getByRole('button', { name: '上传文件', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '上传知识文件', exact: true }),
  ).toBeVisible();
  const firstUpload = Buffer.from('OpenMole knowledge upload smoke test');
  await page.locator('input[type="file"]').setInputFiles([
    {
      name: 'upload-smoke.txt',
      mimeType: 'text/plain',
      buffer: firstUpload,
    },
    {
      name: 'upload-smoke.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"title":"batch upload"}'),
    },
  ]);
  await expect(
    page.locator('.knowledge-upload-summary'),
  ).toContainText('已选择 2 个文件');
  await page.getByRole('button', { name: '上传并解析', exact: true }).click();

  await expect(
    page.getByText('文件已上传，解析任务已进入队列。', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('upload-smoke.txt', { exact: true })).toBeVisible();
  await expect(
    page.getByText('upload-smoke.json', { exact: true }),
  ).toBeVisible();

  await page.getByRole('button', { name: '上传文件', exact: true }).click();
  await page.locator('input[type="file"]').setInputFiles([
    {
      name: 'upload-smoke.txt',
      mimeType: 'text/plain',
      buffer: firstUpload,
    },
    {
      name: 'upload-retry.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('A newly accepted file in a partial batch'),
    },
  ]);
  await page.getByRole('button', { name: '上传并解析', exact: true }).click();

  await expect(
    page.getByRole('heading', { name: '上传知识文件', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.knowledge-upload-summary')).toContainText(
    '已创建 1 个，未完成 1 个',
  );
  await expect(
    page.locator('.knowledge-upload-item.status-rejected'),
  ).toContainText('该文件已存在于当前知识库。');

  await page
    .getByRole('button', { name: '移除 upload-smoke.txt', exact: true })
    .click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'upload-replacement.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Replacement file'),
  });
  await page.getByRole('button', { name: '上传并解析', exact: true }).click();

  await expect(
    page.getByText('文件已上传，解析任务已进入队列。', { exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('tbody tr').filter({ hasText: 'upload-retry.txt' }).first(),
  ).toBeVisible();
  await expect(
    page
      .locator('tbody tr')
      .filter({ hasText: 'upload-replacement.md' })
      .first(),
  ).toBeVisible();
});

test('developer center creates a one-time API key and a catalog-backed webhook', async ({
  page,
}) => {
  await loginAs(page);
  const contextSelect = page.getByLabel('切换 App / Tenant');
  await expect(contextSelect).toBeEnabled();
  await contextSelect.selectOption({ label: 'Aurora AI / Acme 智造' });
  await expect(contextSelect).toHaveValue('1');
  await openMockPage(page, '/developer', '开发者中心', 'API 密钥');

  await page
    .getByRole('button', { name: '创建 API 密钥', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: '创建 API 密钥', exact: true }),
  ).toBeVisible();
  await page.getByPlaceholder('例如：生产环境服务端').fill('E2E 服务端密钥');
  await page
    .locator('.developer-choice-card')
    .filter({ hasText: 'AI 聊天' })
    .getByRole('checkbox')
    .check();
  await page.getByRole('button', { name: '创建密钥', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'API 密钥已创建', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.developer-secret-value code')).toHaveText(
    /^sk_mock_/,
  );
  await page.getByRole('button', { name: '我已安全保存', exact: true }).click();
  await expect(
    page.getByText('API 密钥“E2E 服务端密钥”已创建。', { exact: true }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Webhooks', exact: true }).click();
  await page
    .getByRole('button', { name: '创建 Webhook', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: '创建 Webhook', exact: true }),
  ).toBeVisible();
  await page
    .getByPlaceholder('例如：订单事件同步')
    .fill('E2E 订阅事件');
  await page
    .getByPlaceholder('https://hooks.example.com/openmole')
    .fill('https://hooks.example.com/e2e');
  await page
    .locator('.developer-choice-card')
    .filter({ hasText: '订阅开通' })
    .getByRole('checkbox')
    .check();
  await page
    .getByRole('button', { name: '创建 Webhook', exact: true })
    .last()
    .click();
  await expect(
    page.getByText('Webhook“E2E 订阅事件”已创建。', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('cell', { name: 'E2E 订阅事件', exact: true }),
  ).toBeVisible();
});

test('notification management switches between announcements, templates, and deliveries', async ({
  page,
}) => {
  await loginAs(page);
  await openMockPage(page, '/notifications/manage', '公告管理', '新建公告');

  await page.getByRole('tab', { name: '邮件模板', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '通知模板', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: /平台公告邮件/ }).first(),
  ).toBeVisible();

  await page.getByRole('tab', { name: '投递记录', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '邮件投递记录', exact: true }),
  ).toBeVisible();
  await page.getByRole('tab', { name: /失败/ }).click();
  await page.getByRole('button', { name: '重试', exact: true }).first().click();
  await expect(
    page.getByText(
      '已重新加入邮件发送队列',
      { exact: true },
    ),
  ).toBeVisible();
});

async function expectKeyboardFocus(target) {
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  expect(await target.evaluate((element) => {
    const style = getComputedStyle(element);
    return element.matches(':focus-visible') && style.outlineStyle !== 'none'
      && parseFloat(style.outlineWidth) > 0;
  })).toBe(true);
}

test('command palette supports keyboard navigation and restores visible focus', async ({
  page,
}) => {
  await loginAs(page);
  const trigger = page.getByRole('button', { name: '打开全局命令搜索 (Ctrl+K)' });
  const dialog = page.getByRole('dialog');
  const input = dialog.getByRole('combobox');
  const options = dialog.getByRole('option');

  await trigger.focus();
  await page.keyboard.press('Meta+k');
  await expect(input).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expectKeyboardFocus(trigger);

  await page.keyboard.press('Control+k');
  await expect(input).toBeFocused();
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowUp');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  const selectedPath = await dialog.getByRole('option', { selected: true }).locator('code').innerText();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.url()).toContain(`#${selectedPath}`);
  await expect(dialog).toHaveCount(0);
  await expectKeyboardFocus(page.getByRole('main'));
});

test.describe('mock mobile smoke', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('iOS mobile shell fills the viewport and exposes 44px controls', async ({
    page,
  }) => {
    await loginAs(page);
    await expect(page.locator('html')).toHaveAttribute('data-ui-system', 'ios');
    const layout = await page.evaluate(() => {
      const main = document.querySelector('.main-column');
      const topbar = document.querySelector('.topbar');
      const trigger = document.querySelector('.command-trigger');
      const navLink = document.querySelector('.nav-list a');
      return {
        viewportWidth: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        mainWidth: main.getBoundingClientRect().width,
        triggerHeight: trigger.getBoundingClientRect().height,
        triggerWidth: trigger.getBoundingClientRect().width,
        navMinHeight: Number.parseFloat(getComputedStyle(navLink).minHeight),
        topbarBackdrop: getComputedStyle(topbar).backdropFilter,
      };
    });
    expect(layout.mainWidth).toBeGreaterThanOrEqual(
      layout.viewportWidth - 2,
    );
    expect(layout.documentWidth).toBeLessThanOrEqual(
      layout.viewportWidth + 1,
    );
    expect(layout.triggerHeight).toBeGreaterThanOrEqual(44);
    expect(layout.triggerWidth).toBeGreaterThanOrEqual(44);
    expect(layout.triggerWidth).toBeLessThanOrEqual(layout.viewportWidth);
    expect(layout.navMinHeight).toBeGreaterThanOrEqual(44);
    expect(layout.topbarBackdrop).toContain('blur(24px)');
  });

  test('mobile navigation opens, navigates, and closes after selection', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await loginAs(page);
    const toggle = page.getByRole('button', { name: '展开导航菜单' });
    const navigation = page.getByRole('navigation', {
      name: '管理台导航',
    });

    await expect(navigation).toBeHidden();
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const firstLink = navigation.getByRole('link').first();
    await expectKeyboardFocus(firstLink);

    // Selecting the current page does not change location, so it must still
    // dismiss the mobile drawer before focus moves to the main content.
    await page.keyboard.press('Control+k');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('combobox')).toBeFocused();
    await expect(dialog.getByRole('option').first()).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(dialog.getByRole('option').first().locator('code')).toHaveText('/');
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(navigation).toBeHidden();
    await expectKeyboardFocus(page.getByRole('main'));

    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expectKeyboardFocus(firstLink);

    // Escape dismisses the topmost surface first.
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog').getByRole('combobox')).toBeFocused();
    await page.keyboard.press('Tab');
    await expectKeyboardFocus(page.getByRole('dialog').getByRole('button', { name: 'Esc' }));
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expectKeyboardFocus(firstLink);
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(navigation).toBeHidden();
    await expectKeyboardFocus(toggle);

    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await navigation.getByRole('link', { name: '租户管理', exact: true }).press('Enter');
    await expect(page).toHaveURL(/#\/tenants$/);
    await expect(
      page.getByRole('heading', { name: '租户管理', exact: true }).first(),
    ).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(navigation).toBeHidden();
    await expectKeyboardFocus(page.getByRole('main'));
  });

  test('core demo pages do not create page-level horizontal overflow', async ({
    page,
  }) => {
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await loginAs(page);

    for (const [pathname, heading] of [
      ['/', /今日共有|当前工作空间运行平稳/],
      ['/tenants', '租户管理'],
      ['/finance/wallets', '租户钱包'],
      ['/finance/pricing', '套餐与点数定价'],
      ['/ai/rag', 'RAG 调优与召回测试'],
      ['/knowledge/files', '知识资产与媒体治理'],
      ['/developer', '开发者中心'],
      ['/notifications/manage', '公告管理'],
      ['/system/backups', '备份与恢复'],
    ]) {
      await page.goto(`/#${pathname}`);
      await expect(
        page.getByRole('heading', { name: heading }).first(),
      ).toBeVisible();
      await expect(page.locator('.page-loading')).toHaveCount(0);
      const layout = await page.evaluate(() => ({
        viewportWidth: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        bodyWidth: document.body.scrollWidth,
      }));
      expect(layout.documentWidth).toBeLessThanOrEqual(
        layout.viewportWidth + 1,
      );
      expect(layout.bodyWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
    }

    expect(pageErrors).toEqual([]);
  });

  test('RAG index history and citations stay inside a 390px viewport', async ({
    page,
  }) => {
    await loginAs(page);
    await page.goto('/#/ai/rag');
    await expect(
      page.getByRole('heading', { name: 'RAG 调优与召回测试' }).first(),
    ).toBeVisible();
    await page
      .locator('input[name="rag-scope"][value="knowledge_base"]')
      .check();
    await page.locator('.rag-select-field select').selectOption('kb-support');
    await expect(
      page.getByRole('heading', { name: '索引重建版本', exact: true }),
    ).toBeVisible();
    await page.getByLabel('测试问题').fill('企业版退款');
    await page
      .getByRole('button', { name: '运行召回测试', exact: true })
      .click();
    await expect(page.locator('.rag-citation-list')).toContainText('[1]');
    const layout = await page.evaluate(() => ({
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
    }));
    expect(layout.documentWidth).toBeLessThanOrEqual(
      layout.viewportWidth + 1,
    );
    expect(layout.bodyWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
  });

  test('batch knowledge upload drawer stays inside a 390px viewport', async ({
    page,
  }) => {
    await loginAs(page);
    await page.goto('/#/knowledge/files');
    await expect(
      page.getByRole('heading', { name: '知识资产与媒体治理', exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: '上传文件', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '上传知识文件' });
    await expect(dialog).toBeVisible();
    await dialog.locator('input[type="file"]').setInputFiles([
      {
        name: 'a-very-long-mobile-knowledge-file-name-without-spaces.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('mobile batch upload one'),
      },
      {
        name: 'second-mobile-file.json',
        mimeType: 'application/json',
        buffer: Buffer.from('{"mobile":true}'),
      },
    ]);
    await expect(dialog.locator('.knowledge-upload-item')).toHaveCount(2);
    const layout = await dialog.evaluate((element) => ({
      viewportWidth: window.innerWidth,
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
    }));
    expect(layout.clientWidth).toBeLessThanOrEqual(layout.viewportWidth);
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth + 1);
  });

  test('notification management views do not create page-level horizontal overflow', async ({
    page,
  }) => {
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await loginAs(page);
    await page.goto('/#/notifications/manage');
    await expect(
      page.getByRole('heading', { name: '公告管理', exact: true }),
    ).toBeVisible();
    await expect(page.locator('.page-loading')).toHaveCount(0);

    for (const [tabName, heading] of [
      ['邮件模板', '通知模板'],
      ['投递记录', '邮件投递记录'],
    ]) {
      await page.getByRole('tab', { name: tabName, exact: true }).click();
      await expect(
        page.getByRole('heading', { name: heading, exact: true }),
      ).toBeVisible();
      const layout = await page.evaluate(() => ({
        viewportWidth: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        bodyWidth: document.body.scrollWidth,
      }));
      expect(layout.documentWidth).toBeLessThanOrEqual(
        layout.viewportWidth + 1,
      );
      expect(layout.bodyWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
    }
    expect(pageErrors).toEqual([]);
  });
});
