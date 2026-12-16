export type Locale = 'zh-CN' | 'en-US';

interface LocalizedMessage {
  zh: string;
  en: string;
}

export const messages = {
  'common.retry': { zh: '重试', en: 'Retry' },
  'common.loading': { zh: '正在加载', en: 'Loading' },
  'common.admin': { zh: '管理员', en: 'Administrator' },
  'common.platform': { zh: '平台', en: 'Platform' },
  'common.tenant': { zh: '租户', en: 'Tenant' },
  'common.requestFailed': { zh: '请求失败', en: 'Request failed' },
  'common.jsonInvalid': {
    zh: 'JSON 格式不正确，请检查配置内容',
    en: 'Invalid JSON. Check the configuration content.',
  },

  'login.subtitle': { zh: '管理控制台', en: 'Admin Console' },
  'login.configLoadingTitle': {
    zh: '正在读取登录方式',
    en: 'Loading sign-in methods',
  },
  'login.configLoadingDescription': {
    zh: '正在从服务端加载当前可用的认证配置。',
    en: 'Loading the authentication methods currently available from the server.',
  },
  'login.configFailedTitle': {
    zh: '认证配置加载失败',
    en: 'Authentication configuration failed to load',
  },
  'login.configFailedDescription': {
    zh: '已回退到账号密码登录。若无法登录，请检查 API 或联系管理员。',
    en: 'Password sign-in is being used as a fallback. If sign-in still fails, check the API or contact an administrator.',
  },
  'login.passwordDisabledTitle': {
    zh: '账号密码登录已关闭',
    en: 'Password sign-in is disabled',
  },
  'login.passwordDisabledDescription': {
    zh: '管理员已要求使用其他认证方式。',
    en: 'An administrator requires another authentication method.',
  },
  'login.identifier': {
    zh: '邮箱或手机号',
    en: 'Email or phone number',
  },
  'login.email': { zh: '邮箱', en: 'Email' },
  'login.password': { zh: '密码', en: 'Password' },
  'login.showPassword': { zh: '显示密码', en: 'Show password' },
  'login.hidePassword': { zh: '隐藏密码', en: 'Hide password' },
  'login.rememberAccount': { zh: '记住账号', en: 'Remember account' },
  'login.rememberAccountHelp': {
    zh: '仅保存登录账号，不保存密码',
    en: 'Saves the account name only, never the password',
  },
  'login.passwordHint': {
    zh: '密码至少 {count} 个字符',
    en: 'Use at least {count} characters',
  },
  'login.loggingIn': { zh: '正在登录', en: 'Signing in' },
  'login.submit': { zh: '登录', en: 'Sign in' },
  'login.forgotPassword': { zh: '忘记密码？', en: 'Forgot password?' },
  'login.oauthDivider': {
    zh: '或使用 OAuth 登录',
    en: 'Or continue with OAuth',
  },
  'login.oauthVerified': {
    zh: '使用已验证邮箱登录',
    en: 'Sign in with a verified email',
  },
  'login.redirecting': { zh: '正在跳转', en: 'Redirecting' },
  'login.oauthNote': {
    zh: '登录会跳转到所选服务商。首次登录仅在开放注册开启时创建账号。',
    en: 'You will be redirected to the selected provider. A new account is created on first sign-in only when registration is enabled.',
  },
  'login.noMethodTitle': {
    zh: '当前没有可用登录方式',
    en: 'No sign-in method is available',
  },
  'login.noMethodDescription': {
    zh: '账号密码登录已关闭且没有启用的 OAuth 渠道，请联系平台管理员。',
    en: 'Password sign-in is disabled and no OAuth provider is enabled. Contact a platform administrator.',
  },

  'auth.forgotTitle': { zh: '找回密码', en: 'Reset your password' },
  'auth.forgotDescription': {
    zh: '输入账号邮箱，我们会发送一次性的密码重置链接。',
    en: 'Enter your account email and we will send a one-time password reset link.',
  },
  'auth.emailLabel': { zh: '邮箱', en: 'Email' },
  'auth.sendResetLink': { zh: '发送重置链接', en: 'Send reset link' },
  'auth.sendingResetLink': { zh: '正在发送…', en: 'Sending…' },
  'auth.forgotSuccessTitle': { zh: '请检查你的邮箱', en: 'Check your email' },
  'auth.forgotSuccessDescription': {
    zh: '如果该邮箱对应一个可用账号，我们已发送密码重置链接。请检查收件箱和垃圾邮件。',
    en: 'If the address belongs to an active account, we sent a password reset link. Check your inbox and spam folder.',
  },
  'auth.forgotUseDifferentEmail': {
    zh: '使用其他邮箱',
    en: 'Use another email',
  },
  'auth.resetTitle': { zh: '设置新密码', en: 'Set a new password' },
  'auth.resetDescription': {
    zh: '重置后，该账号的所有现有会话都会退出，需要使用新密码重新登录。',
    en: 'After resetting, all existing sessions for this account will be signed out. Sign in again with your new password.',
  },
  'auth.newPassword': { zh: '新密码', en: 'New password' },
  'auth.confirmPassword': { zh: '确认新密码', en: 'Confirm new password' },
  'auth.passwordHint': {
    zh: '至少 {count} 个字符，最多 72 个 UTF-8 字节',
    en: 'At least {count} characters, up to 72 UTF-8 bytes',
  },
  'auth.passwordMismatch': {
    zh: '两次输入的密码不一致',
    en: 'Passwords do not match',
  },
  'auth.resetSubmit': { zh: '重置密码', en: 'Reset password' },
  'auth.resetting': { zh: '正在重置…', en: 'Resetting…' },
  'auth.resetSuccessTitle': { zh: '密码已重置', en: 'Password reset' },
  'auth.resetSuccessLoginNotice': {
    zh: '密码已重置，旧会话已全部退出。请使用新密码重新登录。',
    en: 'Your password was reset and previous sessions were signed out. Sign in with your new password.',
  },
  'auth.invalidResetTitle': { zh: '重置链接不可用', en: 'Reset link unavailable' },
  'auth.invalidResetDescription': {
    zh: '链接缺失、已过期或已被使用。请重新申请密码重置。',
    en: 'The link is missing, expired, or already used. Request a new password reset.',
  },
  'auth.requestNewLink': { zh: '重新申请重置链接', en: 'Request a new link' },
  'auth.emailVerificationTitle': {
    zh: '邮箱验证',
    en: 'Email verification',
  },
  'auth.verifyingTitle': { zh: '正在验证邮箱', en: 'Verifying your email' },
  'auth.verifyingDescription': {
    zh: '请稍候，正在确认一次性验证链接。',
    en: 'Please wait while we confirm your one-time verification link.',
  },
  'auth.verifySuccessTitle': { zh: '邮箱验证成功', en: 'Email verified' },
  'auth.verifySuccessDescription': {
    zh: '该邮箱现已完成验证，可用于接收密码重置和账号通知。',
    en: 'This email is now verified and can receive password resets and account notices.',
  },
  'auth.verifyInvalidTitle': {
    zh: '验证链接不可用',
    en: 'Verification link unavailable',
  },
  'auth.verifyInvalidDescription': {
    zh: '链接缺失、已过期或已被使用。登录后可在个人安全页面重新发送验证邮件。',
    en: 'The link is missing, expired, or already used. Sign in to resend a verification email from Personal Security.',
  },
  'auth.resendVerification': {
    zh: '重新发送验证邮件',
    en: 'Resend verification email',
  },
  'auth.resendingVerification': { zh: '正在发送…', en: 'Sending…' },
  'auth.verificationSent': {
    zh: '验证邮件已发送，请查收收件箱。',
    en: 'Verification email sent. Check your inbox.',
  },
  'auth.verificationAlreadyVerified': {
    zh: '该邮箱已完成验证，无需重复发送。',
    en: 'This email is already verified.',
  },
  'auth.openSecurity': { zh: '前往个人安全', en: 'Open Personal Security' },
  'auth.goToConsole': { zh: '进入管理台', en: 'Open console' },
  'auth.returnLogin': { zh: '返回登录', en: 'Back to sign in' },
  'auth.emailVerified': { zh: '已验证', en: 'Verified' },
  'auth.emailUnverified': { zh: '未验证', en: 'Unverified' },

  'preferences.language': { zh: '语言', en: 'Language' },
  'preferences.controlsAria': {
    zh: '语言与主题偏好',
    en: 'Language and theme preferences',
  },
  'preferences.switchToEnglish': {
    zh: 'Switch to English',
    en: 'Switch to English',
  },
  'preferences.switchToChinese': {
    zh: '切换到简体中文',
    en: 'Switch to Simplified Chinese',
  },
  'preferences.theme': { zh: '主题', en: 'Theme' },
  'preferences.themeLight': { zh: '亮色', en: 'Light' },
  'preferences.themeDark': { zh: '暗色', en: 'Dark' },
  'preferences.themeSystem': { zh: '跟随系统', en: 'System' },
  'preferences.themeMode': {
    zh: '主题：{mode}。点击切换',
    en: 'Theme: {mode}. Click to change.',
  },

  'shell.controlPlane': { zh: '控制平面', en: 'Control Plane' },
  'shell.sidebarAria': {
    zh: '管理台导航',
    en: 'Administration navigation',
  },
  'shell.expandNavigation': { zh: '展开导航菜单', en: 'Open navigation' },
  'shell.collapseSidebar': { zh: '折叠侧边栏', en: 'Collapse sidebar' },
  'shell.expandSidebar': { zh: '展开侧边栏', en: 'Expand sidebar' },
  'shell.breadcrumbs': { zh: '面包屑导航', en: 'Breadcrumb navigation' },
  'shell.controlPanel': { zh: '控制台', en: 'Console' },
  'shell.currentWorkspace': { zh: '当前工作空间', en: 'Current workspace' },
  'shell.switchContext': { zh: '切换 App / Tenant', en: 'Switch App / Tenant' },
  'shell.adminFallback': { zh: '管理员', en: 'Administrator' },
  'shell.logout': { zh: '退出登录', en: 'Sign out' },
  'shell.personalSecurityAria': {
    zh: '{name} 的个人安全设置',
    en: 'Personal security settings for {name}',
  },
  'shell.restoreFailed': {
    zh: '无法恢复登录状态',
    en: 'Unable to restore the signed-in session',
  },
  'shell.returnToLogin': { zh: '返回登录', en: 'Return to sign-in' },
  'shell.loadingIdentity': {
    zh: '正在验证登录状态…',
    en: 'Verifying the signed-in session…',
  },
  'shell.menuLoadFailed': {
    zh: '无法加载当前菜单',
    en: 'Unable to load the current menu',
  },
  'shell.loadingPermissions': {
    zh: '正在加载当前权限…',
    en: 'Loading current permissions…',
  },
  'shell.workspaceLoadFailed': {
    zh: '工作空间列表加载失败，暂时无法切换 App / Tenant。',
    en: 'The workspace list failed to load, so App / Tenant switching is temporarily unavailable.',
  },
  'shell.workspaceSwitchFailed': {
    zh: '工作空间切换失败，当前仍处于原工作空间。',
    en: 'Workspace switching failed. The previous workspace remains active.',
  },
  'shell.loadingPage': { zh: '正在加载页面…', en: 'Loading page…' },
  'shell.noPagesTitle': { zh: '暂无可用页面', en: 'No pages available' },
  'shell.noPagesMessage': {
    zh: '当前工作区没有分配可访问的页面。请切换工作区或联系管理员。',
    en: 'No pages are assigned to this workspace. Switch workspaces or contact an administrator.',
  },
  'shell.noAccessTitle': { zh: '没有访问权限', en: 'Access denied' },
  'shell.noAccessMessage': {
    zh: '当前 App / Tenant 菜单未授予此页面权限，或该路由尚未实现。',
    en: 'The current App / Tenant menu does not grant access to this page, or the route is not implemented.',
  },

  'context.loading': {
    zh: '正在加载工作空间…',
    en: 'Loading workspaces…',
  },
  'context.switching': { zh: '正在切换…', en: 'Switching…' },
  'context.select': { zh: '选择工作空间', en: 'Select workspace' },
  'context.none': { zh: '无可用工作空间', en: 'No workspace available' },

  'notification.center': { zh: '通知中心', en: 'Notifications' },
  'notification.unreadAria': {
    zh: '通知中心，{count} 条未读',
    en: 'Notifications, {count} unread',
  },
  'notification.unreadTitle': {
    zh: '{count} 条未读通知',
    en: '{count} unread notifications',
  },

  'search.openAria': {
    zh: '打开全局命令搜索 (Ctrl+K)',
    en: 'Open global command search (Ctrl+K)',
  },
  'search.trigger': {
    zh: '搜索菜单或页面…',
    en: 'Search menus or pages…',
  },
  'search.dialogAria': { zh: '全局命令搜索', en: 'Global command search' },
  'search.inputAria': { zh: '搜索可用页面', en: 'Search available pages' },
  'search.placeholder': {
    zh: '输入页面名称、路径或功能关键字…',
    en: 'Enter a page name, path, or keyword…',
  },
  'search.pagesAria': { zh: '可用页面', en: 'Available pages' },
  'search.empty': {
    zh: '没有匹配的可用页面',
    en: 'No matching pages',
  },
  'search.footerKeyboard': {
    zh: '↑↓ 切换 · Enter 跳转 · Esc 关闭',
    en: '↑↓ Navigate · Enter Open · Esc Close',
  },
  'search.footerCount': {
    zh: '已按当前工作区权限过滤（{count} 项可用）',
    en: 'Filtered by current workspace permissions ({count} available)',
  },

  'overview.eyebrow': { zh: '工作台总览', en: 'Operations Overview' },
  'overview.titleAttention': {
    zh: '今日共有 {count} 项运营待办',
    en: '{count} operational items need attention today',
  },
  'overview.titleStable': {
    zh: '当前工作空间运行平稳',
    en: 'The current workspace is operating normally',
  },
  'overview.description': {
    zh: '聚合核心指标、今日待办、7 日趋势与运行时依赖健康状态，点击任意指标或待办可直接跳转处置。',
    en: 'Review core metrics, today’s work queue, seven-day trends, and dependency health. Open any metric or item to handle it directly.',
  },
  'overview.statusCritical': {
    zh: '存在异常待处理',
    en: 'Critical issues need attention',
  },
  'overview.statusAttention': {
    zh: '今日 {count} 项待关注',
    en: '{count} items need attention today',
  },
  'overview.statusStable': { zh: '运行平稳', en: 'Operating normally' },
  'overview.refresh': { zh: '刷新总览', en: 'Refresh overview' },
  'overview.manageTenants': { zh: '管理租户', en: 'Manage tenants' },
  'overview.todayRevenue': { zh: '今日实收', en: 'Revenue today' },
  'overview.paidOrders': { zh: '已支付订单', en: 'Paid orders' },
  'overview.tenants': { zh: '租户', en: 'Tenants' },
  'overview.orders': { zh: '订单', en: 'Orders' },
  'overview.tasks': { zh: '异步任务', en: 'Async tasks' },
  'overview.aiCalls': { zh: 'AI 调用', en: 'AI calls' },
  'overview.todayAiCost': { zh: '今日 AI 成本', en: 'AI cost today' },
  'overview.aiCostHint': {
    zh: '按调用账单归集',
    en: 'Aggregated from call billing',
  },
  'overview.workflowSuccess': {
    zh: 'Workflow 24h 成功率',
    en: 'Workflow 24h success rate',
  },
  'overview.testWindow': { zh: '测试执行窗口', en: 'Test execution window' },
  'overview.tenantsHint': {
    zh: '点击管理租户',
    en: 'Open tenant management',
  },
  'overview.ordersHint': {
    zh: '点击查看订单流水',
    en: 'Open order history',
  },
  'overview.tasksHint': {
    zh: '点击查看队列任务',
    en: 'Open queued tasks',
  },
  'overview.failedCount': {
    zh: '{count} 项失败',
    en: '{count} failed',
  },
  'overview.aiCallsHint': {
    zh: '点击进入 AI 中心',
    en: 'Open AI Center',
  },
  'overview.aiFailuresHint': {
    zh: '24h 异常 {count}',
    en: '{count} failures in 24h',
  },
  'overview.todayTodoAria': { zh: '今日待办', en: 'Today’s work queue' },
  'overview.pendingTasks': { zh: '待处理任务', en: 'Pending tasks' },
  'overview.asyncQueued': {
    zh: '异步队列等待执行',
    en: 'Waiting in the async queue',
  },
  'overview.failedTasks': { zh: '失败任务', en: 'Failed tasks' },
  'overview.manualInvestigation': {
    zh: '需人工排查或重试',
    en: 'Require investigation or retry',
  },
  'overview.aiFailures24h': { zh: '24h AI 失败', en: 'AI failures in 24h' },
  'overview.modelErrors': {
    zh: '模型调用错误/超时',
    en: 'Model errors or timeouts',
  },
  'overview.expiringSubscriptions': {
    zh: '7 日内到期订阅',
    en: 'Subscriptions expiring in 7 days',
  },
  'overview.renewalFollowUp': {
    zh: '建议及时跟进续费',
    en: 'Follow up on renewals',
  },
  'overview.failedWebhooks': { zh: '异常 Webhook', en: 'Failing webhooks' },
  'overview.deliveryFailures': {
    zh: '连续投递失败端点',
    en: 'Endpoints with repeated delivery failures',
  },
  'overview.trendTitle': { zh: '{days} 天趋势', en: '{days}-day trend' },
  'overview.trendRangeAria': { zh: '趋势周期', en: 'Trend period' },
  'overview.trendPanelAria': {
    zh: '{days} 天业务与异常趋势',
    en: '{days}-day business and exception trend',
  },
  'overview.days7': { zh: '7 天', en: '7 days' },
  'overview.days30': { zh: '30 天', en: '30 days' },
  'overview.trendAria': {
    zh: '{days} 天业务与异常趋势',
    en: '{days}-day business and exception trend',
  },
  'overview.ordersLegend': { zh: '订单数', en: 'Orders' },
  'overview.aiCallsLegend': { zh: 'AI 调用', en: 'AI calls' },
  'overview.failedTasksLegend': { zh: '失败任务', en: 'Failed tasks' },
  'overview.revenueSummary': {
    zh: '{days} 日营收：¥{amount}',
    en: '{days}-day revenue: ¥{amount}',
  },
  'overview.aiCostSummary': {
    zh: 'AI 成本：${amount}',
    en: 'AI cost: ${amount}',
  },
  'overview.noTrendData': {
    zh: '暂无近 {days} 天趋势数据',
    en: 'No trend data for the last {days} days',
  },
  'overview.recentExceptions': { zh: '近期异常', en: 'Recent exceptions' },
  'overview.exceptionsAria': {
    zh: '近期异常动态',
    en: 'Recent exception activity',
  },
  'overview.allTasks': { zh: '全部任务', en: 'All tasks' },
  'overview.noExceptions': {
    zh: '近期暂无任务或 AI 异常',
    en: 'No recent task or AI exceptions',
  },
  'overview.healthTitle': {
    zh: '运行依赖健康状态',
    en: 'Dependency health',
  },
  'overview.healthAria': {
    zh: '运行依赖健康状态',
    en: 'Runtime dependency health',
  },
  'overview.checking': { zh: '检查中', en: 'Checking' },
  'overview.refreshStatus': { zh: '刷新状态', en: 'Refresh status' },
  'overview.allDependenciesNormal': {
    zh: '所有依赖正常',
    en: 'All dependencies are healthy',
  },
  'overview.someServicesAbnormal': {
    zh: '部分服务异常',
    en: 'Some services are unhealthy',
  },
  'overview.lastChecked': { zh: '最近检查 {time}', en: 'Last checked {time}' },
  'overview.apiResponse': { zh: 'API 响应', en: 'API response' },
  'overview.normal': { zh: '正常', en: 'Healthy' },
  'overview.abnormal': { zh: '异常', en: 'Unhealthy' },
  'overview.unknownStatus': { zh: '状态未知', en: 'Unknown status' },
  'overview.checkingServices': {
    zh: '正在检查服务',
    en: 'Checking services',
  },
  'overview.retryStats': { zh: '重试统计', en: 'Retry metrics' },
  'overview.orderTooltip': {
    zh: '{date} 订单: {count}',
    en: '{date} orders: {count}',
  },
  'overview.aiCallTooltip': {
    zh: '{date} AI 调用: {count}',
    en: '{date} AI calls: {count}',
  },
  'overview.failedTaskTooltip': {
    zh: '{date} 失败任务: {count}',
    en: '{date} failed tasks: {count}',
  },

  'nav.dashboard': { zh: '总览', en: 'Overview' },
  'nav.apps': { zh: '应用管理', en: 'Applications' },
  'nav.notifications': { zh: '通知中心', en: 'Notifications' },
  'nav.announcements': { zh: '公告管理', en: 'Announcements' },
  'nav.tenants': { zh: '租户管理', en: 'Tenants' },
  'nav.tenantRecovery': { zh: '租户回收站', en: 'Tenant Recovery' },
  'nav.verifications': { zh: '资质认证', en: 'Verifications' },
  'nav.users': { zh: '用户管理', en: 'Users' },
  'nav.userRecovery': { zh: '用户回收站', en: 'User Recovery' },
  'nav.roles': { zh: '角色管理', en: 'Roles' },
  'nav.permissions': { zh: '权限目录', en: 'Permissions' },
  'nav.platformMembers': { zh: '平台成员', en: 'Platform Members' },
  'nav.finance': { zh: '财务总览', en: 'Finance Overview' },
  'nav.plans': { zh: '计费套餐', en: 'Plans' },
  'nav.pricing': { zh: '套餐与点数定价', en: 'Pricing Studio' },
  'nav.wallets': { zh: '租户钱包', en: 'Tenant Wallets' },
  'nav.orders': { zh: '订单管理', en: 'Orders' },
  'nav.subscriptions': { zh: '订阅管理', en: 'Subscriptions' },
  'nav.payments': { zh: '支付渠道', en: 'Payment Channels' },
  'nav.providerCosts': { zh: '供应商成本', en: 'Provider Costs' },
  'nav.aiCenter': { zh: 'AI 中心', en: 'AI Center' },
  'nav.prompts': { zh: 'Prompt 工作台', en: 'Prompt Studio' },
  'nav.scenarios': { zh: '场景与功能目录', en: 'Scenario Catalog' },
  'nav.workflows': { zh: 'Workflow Studio', en: 'Workflow Studio' },
  'nav.aiMonitor': { zh: 'AI 任务监控', en: 'AI Monitor' },
  'nav.knowledge': { zh: '知识库', en: 'Knowledge Bases' },
  'nav.rag': { zh: 'RAG 调优', en: 'RAG Tuning' },
  'nav.knowledgeUsage': { zh: '知识调用分析', en: 'Knowledge Usage' },
  'nav.knowledgeFiles': { zh: '文件与 Chunk', en: 'Files & Chunks' },
  'nav.publicKnowledge': { zh: '公共知识库', en: 'Public Knowledge' },
  'nav.developer': { zh: '开发者中心', en: 'Developer Center' },
  'nav.support': { zh: '工单支持', en: 'Support' },
  'nav.siteSettings': { zh: '系统设置', en: 'Site Settings' },
  'nav.dictionaries': { zh: '数据字典', en: 'Dictionaries' },
  'nav.authPolicy': { zh: '认证策略', en: 'Authentication Policy' },
  'nav.sessions': { zh: '会话管理', en: 'Sessions' },
  'nav.backups': { zh: '备份与恢复', en: 'Backups & Restore' },
  'nav.storage': { zh: '对象存储', en: 'Object Storage' },
  'nav.tasks': { zh: '异步任务', en: 'Async Tasks' },
  'nav.audit': { zh: '审计日志', en: 'Audit Logs' },
  'nav.security': { zh: '个人安全', en: 'Personal Security' },

  'developer.title': { zh: '开发者中心', en: 'Developer Center' },
  'developer.description': {
    zh: '管理租户级 API 密钥、Webhook 订阅与投递记录',
    en: 'Manage tenant-scoped API keys, webhook subscriptions, and deliveries',
  },
  'developer.apiKeys': { zh: 'API 密钥', en: 'API Keys' },
  'developer.webhooks': { zh: 'Webhooks', en: 'Webhooks' },
  'developer.deliveries': { zh: '投递记录', en: 'Deliveries' },
  'developer.noTenant': {
    zh: '当前是 App 级工作区。可查看 App 范围内的数据，创建、轮换、测试和重放等写操作需要切换到具体租户。',
    en: 'The current workspace is App-scoped. You can review App-level data, but create, rotate, test, and replay operations require a tenant workspace.',
  },

  'navGroup.workspace': { zh: '工作台', en: 'Workspace' },
  'navGroup.collaboration': { zh: '消息与协作', en: 'Messages & Collaboration' },
  'navGroup.organization': { zh: '组织与权限', en: 'Organization & Access' },
  'navGroup.commercialization': { zh: '商业化', en: 'Commercialization' },
  'navGroup.aiDeveloper': { zh: 'AI 与开发者', en: 'AI & Developer' },
  'navGroup.businessModules': { zh: '业务模块', en: 'Business Modules' },
  'navGroup.systemOps': { zh: '系统与运维', en: 'System & Operations' },
  'navGroup.extensions': { zh: '扩展模块', en: 'Extensions' },
} as const satisfies Record<string, LocalizedMessage>;

export type MessageKey = keyof typeof messages;
export type MessageVariables = Record<string, string | number>;

export function translate(
  locale: Locale,
  key: MessageKey,
  variables: MessageVariables = {},
) {
  const template = messages[key][locale === 'zh-CN' ? 'zh' : 'en'];
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = variables[name];
    return value === undefined ? match : String(value);
  });
}

const navigationKeys: Record<string, MessageKey> = {
  '/': 'nav.dashboard',
  '/apps': 'nav.apps',
  '/notifications': 'nav.notifications',
  '/notifications/manage': 'nav.announcements',
  '/tenants': 'nav.tenants',
  '/tenants/recovery': 'nav.tenantRecovery',
  '/verifications': 'nav.verifications',
  '/users': 'nav.users',
  '/users/recovery': 'nav.userRecovery',
  '/identity/roles': 'nav.roles',
  '/identity/permissions': 'nav.permissions',
  '/platform/members': 'nav.platformMembers',
  '/finance': 'nav.finance',
  '/billing': 'nav.plans',
  '/finance/pricing': 'nav.pricing',
  '/finance/wallets': 'nav.wallets',
  '/billing/orders': 'nav.orders',
  '/billing/subscriptions': 'nav.subscriptions',
  '/finance/payments': 'nav.payments',
  '/finance/provider-costs': 'nav.providerCosts',
  '/ai': 'nav.aiCenter',
  '/ai/prompts': 'nav.prompts',
  '/ai/scenarios': 'nav.scenarios',
  '/ai/workflows': 'nav.workflows',
  '/ai/monitor': 'nav.aiMonitor',
  '/knowledge': 'nav.knowledge',
  '/ai/rag': 'nav.rag',
  '/ai/knowledge-usage': 'nav.knowledgeUsage',
  '/knowledge/files': 'nav.knowledgeFiles',
  '/knowledge/public': 'nav.publicKnowledge',
  '/developer': 'nav.developer',
  '/support': 'nav.support',
  '/system': 'nav.siteSettings',
  '/system/dict': 'nav.dictionaries',
  '/system/auth-config': 'nav.authPolicy',
  '/system/sessions': 'nav.sessions',
  '/system/backups': 'nav.backups',
  '/system/storage': 'nav.storage',
  '/system/tasks': 'nav.tasks',
  '/audit': 'nav.audit',
  '/security': 'nav.security',
};

const navigationGroupKeys: Record<string, MessageKey> = {
  工作台: 'navGroup.workspace',
  消息与协作: 'navGroup.collaboration',
  组织与权限: 'navGroup.organization',
  商业化: 'navGroup.commercialization',
  'AI 与开发者': 'navGroup.aiDeveloper',
  业务模块: 'navGroup.businessModules',
  系统与运维: 'navGroup.systemOps',
  扩展模块: 'navGroup.extensions',
};

export function navigationMessageKey(path: string): MessageKey | undefined {
  return navigationKeys[path];
}

export function navigationGroupMessageKey(
  label: string,
): MessageKey | undefined {
  return navigationGroupKeys[label];
}
