import {
  AppWindow,
  ArchiveRestore,
  BadgeCheck,
  Bell,
  Bot,
  Boxes,
  BrainCircuit,
  Building2,
  Calculator,
  ChartNoAxesCombined,
  ClipboardList,
  Code2,
  CreditCard,
  Database,
  FileStack,
  Globe2,
  HardDrive,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  Library,
  ListTree,
  LockKeyhole,
  MonitorSmartphone,
  Megaphone,
  ReceiptText,
  ScrollText,
  Settings,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Users,
  WalletCards,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { MenuItem } from '../../types';

export interface NavItem {
  path: string;
  aliases?: string[];
  menuKey: string;
  componentKey: string;
  label: string;
  icon: LucideIcon;
  endpoint?: string;
  keywords?: string[];
  permissionKeys?: string[];
  superAdminOnly?: boolean;
  moduleId?: string | null;
  sortOrder?: number;
  group?: string;
  localizationPath?: string;
}

export const navigationGroups = [
  { label: '工作台', prefixes: ['dashboard'] },
  { label: '消息与协作', prefixes: ['notification'] },
  { label: '组织与权限', prefixes: ['app-center', 'tenancy', 'identity', 'platform'] },
  { label: '商业化', prefixes: ['billing'] },
  { label: 'AI 与开发者', prefixes: ['ai-center', 'ai', 'knowledge', 'developer'] },
  { label: '业务模块', prefixes: ['support'] },
  { label: '系统与运维', prefixes: ['system'] },
];

export const fallbackNavigationGroup = '扩展模块';

export const navItems: NavItem[] = [
  {
    path: '/',
    aliases: ['/dashboard'],
    menuKey: 'dashboard',
    componentKey: 'overview',
    label: '总览',
    icon: LayoutDashboard,
    keywords: ['首页', '工作台', '待办', '趋势', '健康', 'overview', 'dashboard'],
  },
  {
    path: '/apps',
    menuKey: 'app-center',
    componentKey: 'apps',
    label: '应用管理',
    icon: AppWindow,
    endpoint: '/admin/v1/apps',
    keywords: ['应用', '模块', '开关', 'app', 'modules'],
  },
  {
    path: '/notifications',
    menuKey: 'notification.center',
    componentKey: 'notifications',
    label: '通知中心',
    icon: Bell,
    endpoint: '/admin/v1/notifications',
    keywords: ['通知', '公告', '未读', '消息', 'notification', 'announcement'],
    permissionKeys: ['notification.read'],
  },
  {
    path: '/notifications/manage',
    menuKey: 'notification.manage',
    componentKey: 'notifications-manage',
    label: '公告管理',
    icon: Megaphone,
    endpoint: '/admin/v1/announcements',
    keywords: [
      '公告',
      '发布',
      '归档',
      '草稿',
      '通知管理',
      '邮件模板',
      '投递记录',
      'announcement',
      'template',
      'delivery',
    ],
    permissionKeys: ['notification.manage'],
  },
  {
    path: '/tenants',
    aliases: ['/tenants/members'],
    menuKey: 'tenancy',
    componentKey: 'tenants',
    label: '租户管理',
    icon: Building2,
    endpoint: '/admin/v1/tenants',
    keywords: ['租户', '冻结', '恢复', '注销', '成员', 'tenant'],
  },
  {
    path: '/tenants/recovery',
    menuKey: 'tenancy.recovery',
    componentKey: 'tenant-recovery',
    label: '租户回收站',
    icon: ArchiveRestore,
    endpoint: '/admin/v1/tenants',
    keywords: ['租户', '归档', '恢复', '回收站', 'tenant', 'recovery'],
    permissionKeys: ['tenant.update'],
  },
  {
    path: '/verifications',
    menuKey: 'tenancy.verifications',
    componentKey: 'verifications',
    label: '资质认证',
    icon: BadgeCheck,
    endpoint: '/admin/v1/verifications',
    keywords: ['资质', '认证', '企业', '实名', '审核', 'verification'],
    permissionKeys: ['tenant.verification.read'],
  },
  {
    path: '/users',
    aliases: ['/identity/users'],
    menuKey: 'identity.users',
    componentKey: 'users',
    label: '用户管理',
    icon: Users,
    endpoint: '/admin/v1/users',
    keywords: ['账号', '用户', '成员', 'user'],
  },
  {
    path: '/users/recovery',
    menuKey: 'identity.users',
    componentKey: 'users-recovery',
    label: '用户回收站',
    icon: ArchiveRestore,
    endpoint: '/admin/v1/users',
    keywords: ['回收站', '恢复', '软删除', 'deleted', 'recovery', 'user'],
    permissionKeys: ['identity.user.read'],
  },
  {
    path: '/identity/roles',
    menuKey: 'identity.roles',
    componentKey: 'roles',
    label: '角色管理',
    icon: ShieldCheck,
    endpoint: '/admin/v1/permission/roles',
    keywords: ['角色', '权限分配', 'role'],
  },
  {
    path: '/identity/permissions',
    menuKey: 'identity.permissions',
    componentKey: 'permissions',
    label: '权限目录',
    icon: Shield,
    endpoint: '/admin/v1/permission/permissions',
    keywords: ['权限', '目录', 'permission'],
  },
  {
    path: '/platform/members',
    menuKey: 'platform.members',
    componentKey: 'platform-members',
    label: '平台成员',
    icon: ShieldCheck,
    endpoint: '/admin/v1/platform/members',
    keywords: ['平台员工', '运营', '财务', '超级管理员', 'staff', 'platform'],
    superAdminOnly: true,
  },
  {
    path: '/finance',
    menuKey: 'billing.finance',
    componentKey: 'finance-overview',
    label: '财务总览',
    icon: ChartNoAxesCombined,
    endpoint: '/admin/v1/billing/summary',
    keywords: ['财务', '收入', '实收', '退款', '毛利', '成本', 'finance'],
    permissionKeys: ['billing.finance.read', 'billing.order.read'],
  },
  {
    path: '/billing',
    menuKey: 'billing',
    componentKey: 'plans',
    label: '计费套餐',
    icon: CreditCard,
    endpoint: '/admin/v1/plans',
    keywords: ['套餐', '定价', '功能项', 'plan', 'billing'],
  },
  {
    path: '/finance/pricing',
    menuKey: 'billing.pricing',
    componentKey: 'pricing-studio',
    label: '套餐与点数定价',
    icon: Calculator,
    endpoint: '/admin/v1/pricing/features',
    keywords: ['套餐', '定价', '扣点', '点数', '充值包', 'pricing', 'credits'],
    permissionKeys: ['finance.pricing.read'],
  },
  {
    path: '/finance/wallets',
    menuKey: 'billing.wallets',
    componentKey: 'wallets',
    label: '租户钱包',
    icon: WalletCards,
    endpoint: '/admin/v1/wallets',
    keywords: ['钱包', '余额', '点数', '流水', '调账', 'wallet', 'credits'],
    permissionKeys: ['finance.wallet.read'],
  },
  {
    path: '/billing/orders',
    menuKey: 'billing.orders',
    componentKey: 'orders',
    label: '订单管理',
    icon: ReceiptText,
    endpoint: '/admin/v1/orders',
    keywords: ['订单', '流水', '支付', '导出', 'order'],
    permissionKeys: ['billing.order.read'],
  },
  {
    path: '/billing/subscriptions',
    menuKey: 'billing.subscriptions',
    componentKey: 'subscriptions',
    label: '订阅管理',
    icon: CreditCard,
    endpoint: '/admin/v1/subscriptions',
    keywords: ['订阅', '续费', 'subscription'],
  },
  {
    path: '/finance/payments',
    menuKey: 'billing.payments',
    componentKey: 'payment-channels',
    label: '支付渠道',
    icon: WalletCards,
    endpoint: '/admin/v1/payment-channels',
    keywords: ['支付', '渠道', 'stripe', '微信支付', '支付宝', 'webhook', 'payment'],
    permissionKeys: ['billing.payment.read'],
  },
  {
    path: '/finance/provider-costs',
    menuKey: 'billing.providerCosts',
    componentKey: 'provider-costs',
    label: '供应商成本',
    icon: ChartNoAxesCombined,
    endpoint: '/admin/v1/finance/provider-costs/summary',
    keywords: ['FinOps', 'AI 成本', '供应商', '模型单价', '沉没成本', '毛利', 'provider cost'],
    permissionKeys: ['billing.provider_cost.read'],
  },
  {
    path: '/ai',
    menuKey: 'ai-center',
    componentKey: 'ai-center',
    label: 'AI 中心',
    icon: BrainCircuit,
    endpoint: '/admin/v1/ai/providers',
    keywords: ['服务商', '模型', '路由', 'ai', 'provider', 'model'],
  },
  {
    path: '/ai/prompts',
    menuKey: 'ai.prompts',
    componentKey: 'prompts',
    label: 'Prompt 工作台',
    icon: BrainCircuit,
    endpoint: '/admin/v1/prompts',
    keywords: ['prompt', '提示词', '版本', '模板'],
    permissionKeys: ['ai.prompt.read'],
  },
  {
    path: '/ai/scenarios',
    menuKey: 'ai.scenarios',
    componentKey: 'scenarios',
    label: '场景与功能目录',
    icon: Sparkles,
    endpoint: '/admin/v1/ai/scenarios',
    keywords: ['场景', '功能入口', '目录', 'catalog', 'scenario', 'workflow', 'prompt'],
    permissionKeys: ['ai.scenario.read'],
  },
  {
    path: '/ai/workflows',
    menuKey: 'ai.workflows',
    componentKey: 'workflow-studio',
    label: 'Workflow Studio',
    icon: Workflow,
    endpoint: '/admin/v1/ai/workflows',
    keywords: ['工作流', '编排', 'DAG', '节点', '发布', 'workflow', 'studio'],
    permissionKeys: ['ai.workflow.read'],
  },
  {
    path: '/ai/monitor',
    menuKey: 'ai.monitor',
    componentKey: 'ai-monitor',
    label: 'AI 任务监控',
    icon: ChartNoAxesCombined,
    endpoint: '/admin/v1/ai/calls',
    keywords: ['调用', '监控', 'token', '成本', 'ai call'],
    permissionKeys: ['ai.call.read'],
  },
  {
    path: '/knowledge',
    menuKey: 'knowledge',
    componentKey: 'knowledge-bases',
    label: '知识库',
    icon: Database,
    endpoint: '/admin/v1/knowledge-bases',
    keywords: ['知识库', '文档', 'rag', 'knowledge'],
  },
  {
    path: '/ai/rag',
    menuKey: 'knowledge.rag',
    componentKey: 'rag-config',
    label: 'RAG 调优',
    icon: SlidersHorizontal,
    endpoint: '/admin/v1/ai/rag/config',
    keywords: ['rag', '召回', 'chunk', 'top k', 'rerank', '调优', '测试'],
    permissionKeys: ['knowledge.config.read', 'knowledge.rag.test'],
  },
  {
    path: '/ai/knowledge-usage',
    menuKey: 'knowledge.usage',
    componentKey: 'knowledge-usage',
    label: '知识调用分析',
    icon: ChartNoAxesCombined,
    endpoint: '/admin/v1/ai/knowledge-usage',
    keywords: ['知识', '命中率', 'p95', '冷文件', '未命中', 'analytics'],
    permissionKeys: ['knowledge.analytics.read'],
  },
  {
    path: '/knowledge/files',
    menuKey: 'knowledge.files',
    componentKey: 'knowledge-files',
    label: '文件与 Chunk',
    icon: FileStack,
    endpoint: '/admin/v1/knowledge-files',
    keywords: ['知识文件', 'chunk', '解析', '完整性', '对象存储'],
    permissionKeys: ['knowledge.file.read'],
  },
  {
    path: '/knowledge/public',
    menuKey: 'knowledge.public',
    componentKey: 'public-knowledge',
    label: '公共知识库',
    icon: Globe2,
    endpoint: '/admin/v1/knowledge/public-bases',
    keywords: ['公共', '共享', '知识库', 'public'],
    permissionKeys: ['knowledge.public.read'],
  },
  {
    path: '/developer',
    menuKey: 'developer',
    componentKey: 'developer',
    label: '开发者中心',
    icon: KeyRound,
    endpoint: '/admin/v1/developer/api-keys',
    keywords: ['密钥', 'api key', 'webhook', 'developer'],
  },
  {
    path: '/support',
    menuKey: 'support',
    componentKey: 'support',
    label: '工单支持',
    icon: LifeBuoy,
    endpoint: '/admin/v1/support/tickets',
    keywords: ['工单', '客服', '支持', 'ticket', 'support'],
  },
  {
    path: '/system',
    aliases: ['/system/settings'],
    menuKey: 'system.settings',
    componentKey: 'site-settings',
    label: '系统设置',
    icon: Settings,
    endpoint: '/admin/v1/system/site-settings',
    keywords: ['设置', '配置', 'settings'],
  },
  {
    path: '/system/dict',
    menuKey: 'system.dict',
    componentKey: 'dictionary',
    label: '数据字典',
    icon: ListTree,
    endpoint: '/admin/v1/system/dict-items',
    keywords: ['字典', 'dict'],
  },
  {
    path: '/system/auth-config',
    menuKey: 'system.auth',
    componentKey: 'auth-policy',
    label: '认证策略',
    icon: LockKeyhole,
    endpoint: '/admin/v1/system/auth-policy',
    keywords: ['登录', '认证', 'oauth', '密码', '锁定', '会话', 'auth'],
    permissionKeys: ['auth.policy.read'],
  },
  {
    path: '/system/sessions',
    menuKey: 'system.sessions',
    componentKey: 'sessions',
    label: '会话管理',
    icon: MonitorSmartphone,
    endpoint: '/admin/v1/system/sessions',
    keywords: ['会话', '登录设备', '撤销', 'session'],
    permissionKeys: ['auth.session.read'],
  },
  {
    path: '/system/backups',
    menuKey: 'system.backups',
    componentKey: 'backups',
    label: '备份与恢复',
    icon: ArchiveRestore,
    endpoint: '/admin/v1/system/backups',
    keywords: ['备份', '恢复', '归档', 'postgresql', 'minio', '演练', 'backup', 'restore'],
    permissionKeys: ['system.backup.read'],
  },
  {
    path: '/system/storage',
    menuKey: 'system.storage',
    componentKey: 'storage',
    label: '对象存储',
    icon: HardDrive,
    endpoint: '/admin/v1/system/storage',
    keywords: ['对象存储', 's3', 'minio', 'bucket', '媒体存储', '备份存储', 'storage'],
    permissionKeys: ['system.storage.read'],
    superAdminOnly: true,
  },
  {
    path: '/system/tasks',
    menuKey: 'system.tasks',
    componentKey: 'tasks',
    label: '异步任务',
    icon: ClipboardList,
    endpoint: '/admin/v1/tasks',
    keywords: ['任务', '队列', '失败', 'task'],
  },
  {
    path: '/audit',
    aliases: ['/system/audit-logs'],
    menuKey: 'system.audit',
    componentKey: 'audit',
    label: '审计日志',
    icon: ScrollText,
    endpoint: '/admin/v1/audit-logs',
    keywords: ['审计', '操作日志', 'audit'],
  },
];

const serverIconAliases: Record<string, LucideIcon> = {
  LayoutDashboard,
  Boxes,
  Building2,
  ShieldCheck,
  CreditCard,
  Bot,
  Code2,
  Library,
  LifeBuoy,
  Bell,
  Megaphone,
  Settings,
};

const builtInServerTitles: Record<string, string> = {
  dashboard: 'Dashboard',
  'app-center': 'App Center',
  'notification.center': 'Notifications',
  'notification.manage': 'Announcement Management',
  tenancy: 'Tenants',
  'tenancy.members': 'Tenant Members',
  'tenancy.recovery': 'Tenant Recovery',
  'tenancy.verifications': 'Tenant Verifications',
  'identity.users': 'Users',
  'identity.roles': 'Roles',
  'identity.permissions': 'Permissions',
  'platform.members': 'Platform Members',
  'billing.finance': 'Finance Overview',
  billing: 'Billing',
  'billing.pricing': 'Pricing Studio',
  'billing.wallets': 'Wallet Balances',
  'billing.orders': 'Orders',
  'billing.subscriptions': 'Subscriptions',
  'billing.payments': 'Payment Channels',
  'billing.providerCosts': 'Provider Costs',
  'ai-center': 'AI Center',
  'ai.prompts': 'Prompts',
  'ai.scenarios': 'AI Scenarios',
  'ai.workflows': 'Workflow Studio',
  'ai.monitor': 'AI Monitor',
  knowledge: 'Knowledge',
  'knowledge.rag': 'RAG Tuning',
  'knowledge.usage': 'Knowledge Usage',
  'knowledge.files': 'Knowledge Files',
  'knowledge.public': 'Public Knowledge',
  developer: 'Developer',
  support: 'Support',
  'system.settings': 'Settings',
  'system.dict': 'Dictionaries',
  'system.auth': 'Authentication',
  'system.sessions': 'Sessions',
  'system.backups': 'Backups',
  'system.storage': 'Object Storage',
  'system.audit': 'Audit Logs',
  'system.tasks': 'Tasks',
};

export function resolveNavigationIcon(
  iconName?: string | null,
): LucideIcon | undefined {
  const normalized = iconName?.trim();
  if (!normalized || !Object.hasOwn(serverIconAliases, normalized)) {
    return undefined;
  }
  return serverIconAliases[normalized];
}

export function findNavGroup(menuKey: string): string | undefined {
  const prefix = menuKey.split('.')[0];
  return navigationGroups.find((group) => group.prefixes.includes(prefix))?.label;
}

export function findNavItemByPath(pathname: string, items: NavItem[] = navItems): NavItem | undefined {
  return items.find(
    (item) => item.path === pathname || (item.aliases ?? []).includes(pathname),
  );
}

export function normalizeNavigationPath(value?: string | null): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return undefined;
  }
  if (/[:*?#\\]/.test(trimmed)) {
    return undefined;
  }
  if (trimmed === '/') return '/';
  return trimmed.replace(/\/+$/, '') || '/';
}

function flattenMenus(menus: MenuItem[]): MenuItem[] {
  return menus.flatMap((menu) => [
    menu,
    ...flattenMenus(menu.children ?? []),
  ]);
}

function staticItemMatchesPath(item: NavItem, path: string) {
  return item.path === path || (item.aliases ?? []).includes(path);
}

function uniqueNavigationPaths(
  canonicalPath: string,
  paths: Array<string | null | undefined>,
) {
  return [...new Set(paths)]
    .map(normalizeNavigationPath)
    .filter((path): path is string => Boolean(path && path !== canonicalPath));
}

export function mergeServerMenusWithNavigation(
  serverMenus: MenuItem[],
  allowedPermissionKeys: Set<string>,
  isPlatformSuperAdmin: boolean,
  staticItems: NavItem[] = navItems,
): NavItem[] {
  const allowedMenuKeys = collectMenuKeys(serverMenus);
  const flattened = flattenMenus(serverMenus);
  const representedMenuKeys = new Set<string>();
  const representedPaths = new Set<string>();
  const result: NavItem[] = [];

  const appendItem = (item: NavItem) => {
    if (representedPaths.has(item.path)) return;
    result.push(item);
    representedPaths.add(item.path);
    for (const alias of item.aliases ?? []) representedPaths.add(alias);
  };

  for (const menu of flattened) {
    const menuKey = menu.menuKey?.trim();
    if (!menuKey) continue;

    const exactMetadata = staticItems.find((item) => item.menuKey === menuKey);
    const serverPath = normalizeNavigationPath(menu.path);
    const pathMetadata = serverPath
      ? staticItems.find((item) => staticItemMatchesPath(item, serverPath))
      : undefined;
    const metadata = exactMetadata ?? pathMetadata;
    const path =
      serverPath ??
      normalizeNavigationPath(metadata?.path);
    const componentKey =
      menu.componentKey?.trim() || metadata?.componentKey;
    if (!path || !componentKey) continue;
    if (metadata?.superAdminOnly && !isPlatformSuperAdmin) continue;

    if (
      pathMetadata &&
      representedMenuKeys.has(pathMetadata.menuKey) &&
      pathMetadata.menuKey !== menuKey
    ) {
      const existing = result.find(
        (item) => item.menuKey === pathMetadata.menuKey,
      );
      if (existing && !staticItemMatchesPath(existing, path)) {
        existing.aliases = [...(existing.aliases ?? []), path];
      }
      representedPaths.add(path);
      continue;
    }

    const serverLabel = menu.title?.trim() || menu.name?.trim();
    const label =
      metadata &&
      (!serverLabel ||
        serverLabel === menuKey ||
        serverLabel === builtInServerTitles[menuKey])
        ? metadata.label
        : serverLabel || metadata?.label || menuKey;

    const item: NavItem = {
      path,
      aliases: uniqueNavigationPaths(path, [
        metadata?.path,
        ...(metadata?.aliases ?? []),
        serverPath,
      ]),
      menuKey,
      componentKey,
      label,
      icon:
        resolveNavigationIcon(menu.icon) ??
        metadata?.icon ??
        Boxes,
      endpoint: metadata?.endpoint,
      keywords: metadata?.keywords,
      permissionKeys: metadata?.permissionKeys,
      superAdminOnly: metadata?.superAdminOnly,
      moduleId: menu.moduleId ?? null,
      sortOrder: menu.sortOrder,
      group: findNavGroup(menuKey),
      localizationPath: metadata?.path,
    };
    appendItem(item);
    representedMenuKeys.add(menuKey);

    for (const supplemental of staticItems.filter(
      (candidate) => candidate.menuKey === menuKey,
    )) {
      if (
        staticItemMatchesPath(item, supplemental.path) ||
        representedPaths.has(supplemental.path) ||
        !isNavItemVisible(
          supplemental,
          allowedMenuKeys,
          allowedPermissionKeys,
          isPlatformSuperAdmin,
        )
      ) {
        continue;
      }
      appendItem({
        ...supplemental,
        moduleId: menu.moduleId ?? null,
        sortOrder: menu.sortOrder,
        group: findNavGroup(supplemental.menuKey),
      });
    }
  }

  return result;
}

export function collectMenuKeys(menus: MenuItem[]) {
  const keys = new Set<string>();
  const visit = (items: MenuItem[]) => {
    for (const item of items) {
      if (item.menuKey) keys.add(item.menuKey);
      if (item.children?.length) visit(item.children);
    }
  };
  visit(menus);
  return keys;
}

export function collectMenuPermissions(menus: MenuItem[]) {
  const permissions = new Set<string>();
  const visit = (items: MenuItem[]) => {
    for (const item of items) {
      if (item.permissionKey) permissions.add(item.permissionKey);
      if (item.children?.length) visit(item.children);
    }
  };
  visit(menus);
  return permissions;
}

export function isNavItemVisible(
  item: NavItem,
  allowedMenuKeys: Set<string>,
  allowedPermissionKeys: Set<string>,
  isPlatformSuperAdmin: boolean,
) {
  if (item.superAdminOnly && !isPlatformSuperAdmin) return false;
  if (isPlatformSuperAdmin) return allowedMenuKeys.has(item.menuKey);
  if (item.permissionKeys?.length) {
    return item.permissionKeys.some((key) => allowedPermissionKeys.has(key));
  }
  return allowedMenuKeys.has(item.menuKey);
}
