import React, { lazy, type ReactNode } from 'react';
import type { ActiveContext } from '../../types';
import type { FinanceQuickLink } from '../../modules/finance/FinanceOverviewPage';
import { UnregisteredComponentPage } from '../../modules/system/UnregisteredComponentPage';
import type { NavItem } from './navigation';
import {
  isRegisteredComponentKey,
  type RegisteredComponentKey,
} from './componentKeys';
import { PermissionProvider } from '../permissions/PermissionContext';

const AiCenterPage = lazy(() =>
  import('../../modules/ai/AiCenterPage').then((module) => ({
    default: module.AiCenterPage,
  })),
);
const AiPromptsPage = lazy(() =>
  import('../../modules/ai/AiPromptsPage').then((module) => ({
    default: module.AiPromptsPage,
  })),
);
const AiMonitorPage = lazy(() =>
  import('../../modules/ai/AiMonitorPage').then((module) => ({
    default: module.AiMonitorPage,
  })),
);
const AiScenariosPage = lazy(() =>
  import('../../modules/ai/AiScenariosPage').then((module) => ({
    default: module.AiScenariosPage,
  })),
);
const WorkflowStudioPage = lazy(() =>
  import('../../modules/ai/WorkflowStudioPage').then((module) => ({
    default: module.WorkflowStudioPage,
  })),
);
const AuthPolicyPage = lazy(() =>
  import('../../modules/auth/AuthPolicyPage').then((module) => ({
    default: module.AuthPolicyPage,
  })),
);
const SessionsPage = lazy(() =>
  import('../../modules/auth/SessionsPage').then((module) => ({
    default: module.SessionsPage,
  })),
);
const UserSecurityPage = lazy(() =>
  import('../../modules/auth/UserSecurityPage').then((module) => ({
    default: module.UserSecurityPage,
  })),
);
const OrdersPage = lazy(() =>
  import('../../modules/billing/OrdersPage').then((module) => ({
    default: module.OrdersPage,
  })),
);
const FinanceOverviewPage = lazy(() =>
  import('../../modules/finance/FinanceOverviewPage').then((module) => ({
    default: module.FinanceOverviewPage,
  })),
);
const PricingStudioPage = lazy(() =>
  import('../../modules/finance/PricingStudioPage').then((module) => ({
    default: module.PricingStudioPage,
  })),
);
const WalletsPage = lazy(() =>
  import('../../modules/finance/WalletsPage').then((module) => ({
    default: module.WalletsPage,
  })),
);
const PaymentChannelsPage = lazy(() =>
  import('../../modules/finance/PaymentChannelsPage').then((module) => ({
    default: module.PaymentChannelsPage,
  })),
);
const ProviderCostsPage = lazy(() =>
  import('../../modules/finance/ProviderCostsPage').then((module) => ({
    default: module.ProviderCostsPage,
  })),
);
const SubscriptionsPage = lazy(() =>
  import('../../modules/finance/SubscriptionsPage').then((module) => ({
    default: module.SubscriptionsPage,
  })),
);
const KnowledgeFilesPage = lazy(() =>
  import('../../modules/knowledge/KnowledgeFilesPage').then((module) => ({
    default: module.KnowledgeFilesPage,
  })),
);
const KnowledgeUsagePage = lazy(() =>
  import('../../modules/knowledge/KnowledgeUsagePage').then((module) => ({
    default: module.KnowledgeUsagePage,
  })),
);
const PublicKnowledgePage = lazy(() =>
  import('../../modules/knowledge/PublicKnowledgePage').then((module) => ({
    default: module.PublicKnowledgePage,
  })),
);
const RagConfigPage = lazy(() =>
  import('../../modules/knowledge/RagConfigPage').then((module) => ({
    default: module.RagConfigPage,
  })),
);
const NotificationsPage = lazy(() =>
  import('../../modules/notifications/NotificationsPage').then((module) => ({
    default: module.NotificationsPage,
  })),
);
const DeveloperPage = lazy(() =>
  import('../../modules/developer/DeveloperPage').then((module) => ({
    default: module.DeveloperPage,
  })),
);
const OperationsPage = lazy(() =>
  import('../../modules/operations/OperationsPage').then((module) => ({
    default: module.OperationsPage,
  })),
);
const OverviewPage = lazy(() =>
  import('../../modules/overview/OverviewPage').then((module) => ({
    default: module.OverviewPage,
  })),
);
const PlatformMembersPage = lazy(() =>
  import('../../modules/platform/PlatformMembersPage').then((module) => ({
    default: module.PlatformMembersPage,
  })),
);
const ResourcePage = lazy(() =>
  import('../../modules/resources/ResourcePage').then((module) => ({
    default: module.ResourcePage,
  })),
);
const RoleManagementPage = lazy(() =>
  import('../../modules/roles/RoleManagementPage').then((module) => ({
    default: module.RoleManagementPage,
  })),
);
const SupportPage = lazy(() =>
  import('../../modules/support/SupportPage').then((module) => ({
    default: module.SupportPage,
  })),
);
const BackupsPage = lazy(() =>
  import('../../modules/system/BackupsPage').then((module) => ({
    default: module.BackupsPage,
  })),
);
const StoragePage = lazy(() =>
  import('../../modules/system/StoragePage').then((module) => ({
    default: module.StoragePage,
  })),
);
const SiteSettingsPage = lazy(() =>
  import('../../modules/system/SiteSettingsPage').then((module) => ({
    default: module.SiteSettingsPage,
  })),
);
const TenantsPage = lazy(() =>
  import('../../modules/tenancy/TenantsPage').then((module) => ({
    default: module.TenantsPage,
  })),
);
const TenantRecoveryPage = lazy(() =>
  import('../../modules/tenancy/TenantRecoveryPage').then((module) => ({
    default: module.TenantRecoveryPage,
  })),
);
const UsersPage = lazy(() =>
  import('../../modules/users/UsersPage').then((module) => ({
    default: module.UsersPage,
  })),
);
const VerificationsPage = lazy(() =>
  import('../../modules/verification/VerificationsPage').then((module) => ({
    default: module.VerificationsPage,
  })),
);

export interface PageRenderContext {
  item: NavItem;
  activeContext?: ActiveContext;
  allowedMenuKeys: Set<string>;
  allowedPermissionKeys: Set<string>;
  operationPermissionKeys?: ReadonlySet<string>;
  permissionSetProvided?: boolean;
  visiblePaths: Set<string>;
  isPlatformSuperAdmin: boolean;
  isFinanceOperator: boolean;
  financeQuickLinks: FinanceQuickLink[];
  locale: 'zh-CN' | 'en-US';
}

interface ComponentRegistration {
  render(context: PageRenderContext): ReactNode;
}

function hasOperationPermission(
  context: Pick<
    PageRenderContext,
    | 'allowedPermissionKeys'
    | 'operationPermissionKeys'
    | 'permissionSetProvided'
    | 'isPlatformSuperAdmin'
  >,
  permissionKey: string,
) {
  if (context.isPlatformSuperAdmin) return true;
  if (context.permissionSetProvided === false) return true;
  const keys =
    context.operationPermissionKeys ?? context.allowedPermissionKeys;
  return keys.has(permissionKey);
}

function resourcePage(
  fallbackEndpoint: string,
  recovery = false,
): ComponentRegistration {
  return {
    render: ({ item }) =>
      recovery ? (
        <UsersPage recovery />
      ) : (
        <ResourcePage
          title={item.label}
          endpoint={item.endpoint ?? fallbackEndpoint}
        />
      ),
  };
}

const componentRegistry = new Map<
  RegisteredComponentKey,
  ComponentRegistration
>([
  [
    'overview',
    {
      render: ({ allowedMenuKeys, visiblePaths }) => (
        <OverviewPage
          showAiMetric={allowedMenuKeys.has('ai-center')}
          visiblePaths={visiblePaths}
        />
      ),
    },
  ],
  ['apps', resourcePage('/admin/v1/apps')],
  [
    'notifications',
    {
      render: ({ item }) => <NotificationsPage title={item.label} />,
    },
  ],
  [
    'notifications-manage',
    {
      render: ({ item, isPlatformSuperAdmin }) => (
        <NotificationsPage
          title={item.label}
          management
          isPlatformSuperAdmin={isPlatformSuperAdmin}
        />
      ),
    },
  ],
  [
    'tenants',
    {
      render: (context) => (
        <TenantsPage
          title={context.item.label}
          canViewWallet={
            context.isFinanceOperator ||
            hasOperationPermission(context, 'finance.wallet.read')
          }
          canAdjustWallet={
            context.isFinanceOperator ||
            hasOperationPermission(context, 'finance.wallet.adjust')
          }
        />
      ),
    },
  ],
  [
    'tenant-recovery',
    { render: () => <TenantRecoveryPage /> },
  ],
  ['verifications', { render: () => <VerificationsPage /> }],
  ['users', { render: () => <UsersPage /> }],
  ['users-recovery', { render: () => <UsersPage recovery /> }],
  [
    'roles',
    {
      render: ({ activeContext }) => (
        <RoleManagementPage context={activeContext} />
      ),
    },
  ],
  ['permissions', resourcePage('/admin/v1/permission/permissions')],
  [
    'platform-members',
    { render: () => <PlatformMembersPage /> },
  ],
  [
    'finance-overview',
    {
      render: ({ item, financeQuickLinks }) => (
        <FinanceOverviewPage
          title={item.label}
          quickLinks={financeQuickLinks}
        />
      ),
    },
  ],
  ['plans', resourcePage('/admin/v1/plans')],
  [
    'pricing-studio',
    {
      render: (context) => (
        <PricingStudioPage
          canUpdatePricing={
            context.isFinanceOperator ||
            hasOperationPermission(context, 'finance.pricing.update')
          }
          canUpdateRecharge={
            context.isFinanceOperator ||
            hasOperationPermission(context, 'finance.recharge.update')
          }
        />
      ),
    },
  ],
  [
    'wallets',
    {
      render: (context) => (
        <WalletsPage
          canAdjust={
            context.isFinanceOperator ||
            hasOperationPermission(context, 'finance.wallet.adjust')
          }
        />
      ),
    },
  ],
  [
    'orders',
    {
      render: (context) => (
        <OrdersPage
          title={context.item.label}
          canCreateRecharge={
            hasOperationPermission(context, 'billing.order.create') &&
            hasOperationPermission(context, 'billing.order.pay')
          }
        />
      ),
    },
  ],
  ['subscriptions', { render: () => <SubscriptionsPage /> }],
  [
    'payment-channels',
    { render: () => <PaymentChannelsPage /> },
  ],
  [
    'provider-costs',
    {
      render: ({ item }) => <ProviderCostsPage title={item.label} />,
    },
  ],
  [
    'ai-center',
    {
      render: ({ item }) => <AiCenterPage title={item.label} />,
    },
  ],
  ['prompts', { render: () => <AiPromptsPage /> }],
  ['scenarios', { render: () => <AiScenariosPage /> }],
  ['workflow-studio', { render: () => <WorkflowStudioPage /> }],
  ['ai-monitor', { render: () => <AiMonitorPage /> }],
  ['knowledge-bases', resourcePage('/admin/v1/knowledge-bases')],
  ['rag-config', { render: () => <RagConfigPage /> }],
  ['knowledge-usage', { render: () => <KnowledgeUsagePage /> }],
  ['knowledge-files', { render: () => <KnowledgeFilesPage /> }],
  ['public-knowledge', { render: () => <PublicKnowledgePage /> }],
  ['developer', { render: () => <DeveloperPage /> }],
  [
    'support',
    {
      render: ({ item }) => <SupportPage title={item.label} />,
    },
  ],
  ['site-settings', { render: () => <SiteSettingsPage /> }],
  ['dictionary', resourcePage('/admin/v1/system/dict-items')],
  ['auth-policy', { render: () => <AuthPolicyPage /> }],
  ['sessions', { render: () => <SessionsPage /> }],
  ['backups', { render: () => <BackupsPage /> }],
  ['storage', { render: () => <StoragePage /> }],
  [
    'tasks',
    {
      render: ({ item }) => (
        <OperationsPage
          title={item.label}
          endpoint={item.endpoint ?? '/admin/v1/tasks'}
        />
      ),
    },
  ],
  [
    'audit',
    {
      render: ({ item }) => (
        <OperationsPage
          title={item.label}
          endpoint={item.endpoint ?? '/admin/v1/audit-logs'}
        />
      ),
    },
  ],
  ['security', { render: () => <UserSecurityPage /> }],
]);

export function renderRegisteredPage(
  item: NavItem,
  context: Omit<PageRenderContext, 'item'>,
): ReactNode {
  const registration = isRegisteredComponentKey(item.componentKey)
    ? componentRegistry.get(item.componentKey)
    : undefined;
  if (!registration) {
    return (
      <UnregisteredComponentPage
        item={item}
        isPlatformSuperAdmin={context.isPlatformSuperAdmin}
        locale={context.locale}
      />
    );
  }

  const page = registration.render({
    ...context,
    item,
  });
  return (
    <PermissionProvider
      permissionKeys={context.operationPermissionKeys}
      permissionSetProvided={context.permissionSetProvided}
      isPlatformSuperAdmin={context.isPlatformSuperAdmin}
    >
      {page}
    </PermissionProvider>
  );
}
