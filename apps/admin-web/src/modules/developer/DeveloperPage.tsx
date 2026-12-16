import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Archive,
  Ban,
  Eye,
  FlaskConical,
  KeyRound,
  ListChecks,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import {
  archiveDeveloperWebhook,
  createDeveloperApiKey,
  createDeveloperWebhook,
  disableDeveloperApiKey,
  getDeveloperCatalog,
  listDeveloperApiKeys,
  listDeveloperWebhookDeliveries,
  listDeveloperWebhooks,
  retryDeveloperWebhookDelivery,
  rotateDeveloperApiKey,
  rotateDeveloperWebhookSecret,
  testDeveloperWebhook,
  updateDeveloperWebhook,
} from '../../api/modules/developer';
import { useAuth } from '../../AuthContext';
import { FieldConfig } from '../../shared/config/resources';
import { useI18n } from '../../shared/i18n/I18nContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { DangerConfirmDialog } from '../../shared/ui/DangerConfirmDialog';
import { DataTable } from '../../shared/ui/DataTable';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { FilterBar } from '../../shared/ui/FilterBar';
import { Page } from '../../shared/ui/Page';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import { formatCell } from '../../shared/utils/format';
import {
  CreatedDeveloperApiKey,
  DeveloperApiKey,
  DeveloperWebhook,
  WebhookDelivery,
} from '../../types/developer';
import {
  ApiKeyDrawer,
  ApiKeyFormSubmission,
} from './ApiKeyDrawer';
import { DeliveryDetailDrawer } from './DeliveryDetailDrawer';
import {
  OneTimeSecret,
  SecretRevealDrawer,
} from './SecretRevealDrawer';
import {
  WebhookDrawer,
  WebhookFormSubmission,
} from './WebhookDrawer';
import { WebhookSecretDrawer } from './WebhookSecretDrawer';
import './developer-ios.css';

const PAGE_SIZE = 20;
const statusLabels: Record<string, string> = {
  active: '启用',
  inactive: '未启用',
  disabled: '已停用',
  archived: '已归档',
  pending: '待处理',
  succeeded: '成功',
  failed: '失败',
};
const apiKeyFilterFields: FieldConfig[] = [
  {
    key: 'status',
    label: '状态',
    type: 'select',
    options: [
      { value: 'active', label: '启用' },
      { value: 'disabled', label: '已停用' },
      { value: 'inactive', label: '未启用' },
    ],
  },
];
const webhookFilterFields: FieldConfig[] = [
  {
    key: 'status',
    label: '状态',
    type: 'select',
    options: [
      { value: 'active', label: '启用' },
      { value: 'disabled', label: '已停用' },
      { value: 'archived', label: '已归档' },
    ],
  },
];
const deliveryStatusFields: FieldConfig[] = [
  {
    key: 'status',
    label: '投递状态',
    type: 'select',
    options: [
      { value: 'pending', label: '待处理' },
      { value: 'succeeded', label: '成功' },
      { value: 'failed', label: '失败' },
    ],
  },
];

type DeveloperTab = 'api-keys' | 'webhooks' | 'deliveries';
type ApiKeyDrawerState =
  | { mode: 'create' }
  | { mode: 'rotate'; apiKey: DeveloperApiKey };
type WebhookDrawerState =
  | { mode: 'create' }
  | { mode: 'edit'; webhook: DeveloperWebhook };

function statusBadge(status: string) {
  const tone =
    status === 'active' || status === 'succeeded'
      ? 'success'
      : status === 'disabled' || status === 'failed'
        ? 'danger'
        : status === 'pending'
          ? 'warning'
          : 'neutral';
  return (
    <span className={`status-badge badge-${tone}`}>
      {statusLabels[status] ?? status}
    </span>
  );
}

function scopeBadges(scopes: unknown) {
  if (!Array.isArray(scopes) || !scopes.length) return '—';
  return (
    <div className="developer-chip-list">
      {scopes.slice(0, 4).map((scope) => (
        <code className="developer-chip" key={String(scope)}>
          {String(scope)}
        </code>
      ))}
      {scopes.length > 4 ? (
        <span className="developer-chip">+{scopes.length - 4}</span>
      ) : null}
    </div>
  );
}

function eventBadges(events: unknown) {
  if (!Array.isArray(events) || !events.length) return '—';
  return (
    <div className="developer-chip-list">
      {events.slice(0, 3).map((eventType) => (
        <code className="developer-chip" key={String(eventType)}>
          {String(eventType)}
        </code>
      ))}
      {events.length > 3 ? (
        <span className="developer-chip">+{events.length - 3}</span>
      ) : null}
    </div>
  );
}

function actionGroup(children: ReactNode) {
  return <div className="developer-row-actions">{children}</div>;
}

export function DeveloperPage() {
  const auth = useAuth();
  const permissions = usePermissions();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const context = auth.activeContext;
  const hasTenant = Boolean(context?.appId && context.tenantId);
  const canReadApiKeys = permissions.can('developer.api_key.read');
  const canReadWebhooks = permissions.can('developer.webhook.read');
  const canReadDeliveries = permissions.can(
    'developer.webhook.delivery.read',
  );
  const canCreateApiKey = permissions.can('developer.api_key.create');
  const canRotateApiKey = permissions.can('developer.api_key.rotate');
  const canDisableApiKey = permissions.can('developer.api_key.disable');
  const canCreateWebhook = permissions.can('developer.webhook.create');
  const canUpdateWebhook = permissions.can('developer.webhook.update');
  const canTestWebhook = permissions.can('developer.webhook.test');
  const canRotateWebhookSecret = permissions.can(
    'developer.webhook.secret.rotate',
  );
  const canArchiveWebhook = permissions.can('developer.webhook.delete');
  const canRetryDelivery = permissions.can(
    'developer.webhook.delivery.retry',
  );
  const availableTabs: DeveloperTab[] = [
    ...(canReadApiKeys ? (['api-keys'] as const) : []),
    ...(canReadWebhooks ? (['webhooks'] as const) : []),
    ...(canReadDeliveries ? (['deliveries'] as const) : []),
  ];
  const [tab, setTab] = useState<DeveloperTab>('api-keys');
  const [notice, setNotice] = useState<string>();
  const [apiKeyStatus, setApiKeyStatus] = useState('');
  const [apiKeyPage, setApiKeyPage] = useState(1);
  const [apiKeyDrawer, setApiKeyDrawer] = useState<ApiKeyDrawerState>();
  const [oneTimeSecret, setOneTimeSecret] = useState<OneTimeSecret>();
  const [disableTarget, setDisableTarget] = useState<DeveloperApiKey>();
  const [webhookStatus, setWebhookStatus] = useState('');
  const [webhookPage, setWebhookPage] = useState(1);
  const [webhookDrawer, setWebhookDrawer] = useState<WebhookDrawerState>();
  const [secretRotationTarget, setSecretRotationTarget] =
    useState<DeveloperWebhook>();
  const [archiveTarget, setArchiveTarget] = useState<DeveloperWebhook>();
  const [selectedWebhookId, setSelectedWebhookId] = useState('');
  const [deliveryStatus, setDeliveryStatus] = useState('');
  const [deliveryEventType, setDeliveryEventType] = useState('');
  const [deliveryPage, setDeliveryPage] = useState(1);
  const [selectedDelivery, setSelectedDelivery] = useState<WebhookDelivery>();

  const catalog = useQuery({
    queryKey: ['developer', 'catalog', context],
    queryFn: () => getDeveloperCatalog(context),
    enabled: canReadApiKeys || canReadWebhooks,
  });
  const apiKeys = useQuery({
    queryKey: [
      'developer',
      'api-keys',
      context,
      apiKeyStatus,
      apiKeyPage,
    ],
    queryFn: () =>
      listDeveloperApiKeys(context, {
        status: apiKeyStatus || undefined,
        page: apiKeyPage,
        pageSize: PAGE_SIZE,
      }),
    enabled: tab === 'api-keys' && canReadApiKeys,
  });
  const webhooks = useQuery({
    queryKey: [
      'developer',
      'webhooks',
      context,
      webhookStatus,
      webhookPage,
    ],
    queryFn: () =>
      listDeveloperWebhooks(context, {
        status: webhookStatus || undefined,
        page: webhookPage,
        pageSize: PAGE_SIZE,
      }),
    enabled: tab === 'webhooks' && canReadWebhooks,
  });
  const webhookOptions = useQuery({
    queryKey: ['developer', 'webhook-options', context],
    queryFn: () =>
      listDeveloperWebhooks(context, {
        page: 1,
        pageSize: 100,
      }),
    enabled: tab === 'deliveries' && canReadDeliveries,
  });
  const deliveries = useQuery({
    queryKey: [
      'developer',
      'deliveries',
      context,
      selectedWebhookId,
      deliveryStatus,
      deliveryEventType,
      deliveryPage,
    ],
    queryFn: () =>
      listDeveloperWebhookDeliveries(selectedWebhookId, context, {
        status: deliveryStatus || undefined,
        eventType: deliveryEventType || undefined,
        page: deliveryPage,
        pageSize: PAGE_SIZE,
      }),
    enabled:
      tab === 'deliveries' &&
      canReadDeliveries &&
      Boolean(selectedWebhookId),
  });

  useEffect(() => {
    if (!availableTabs.includes(tab) && availableTabs.length) {
      setTab(availableTabs[0]);
    }
  }, [availableTabs, tab]);

  useEffect(() => {
    if (
      tab === 'deliveries' &&
      canReadDeliveries &&
      !selectedWebhookId &&
      webhookOptions.data?.items[0]
    ) {
      setSelectedWebhookId(webhookOptions.data.items[0].id);
    }
  }, [
    canReadDeliveries,
    selectedWebhookId,
    tab,
    webhookOptions.data?.items,
  ]);

  const createApiKey = useMutation({
    mutationFn: (input: ApiKeyFormSubmission) => {
      if (!context?.appId || !context.tenantId) {
        throw new Error('请先切换到具体租户工作区。');
      }
      return createDeveloperApiKey(
        {
          appId: context.appId,
          tenantId: context.tenantId,
          name: input.name,
          scopes: input.scopes,
          expiresAt: input.expiresAt,
        },
        context,
      );
    },
    onSuccess: (created: CreatedDeveloperApiKey) => {
      setApiKeyDrawer(undefined);
      setOneTimeSecret({
        title: 'API 密钥已创建',
        description:
          '这是完整密钥唯一一次展示。请立即写入服务端密钥管理系统，不要发送到浏览器、日志或工单中。',
        value: created.apiKey,
      });
      setNotice(`API 密钥“${created.name}”已创建。`);
      void queryClient.invalidateQueries({
        queryKey: ['developer', 'api-keys'],
      });
    },
  });
  const rotateApiKey = useMutation({
    mutationFn: (input: ApiKeyFormSubmission) => {
      if (!apiKeyDrawer || apiKeyDrawer.mode !== 'rotate') {
        throw new Error('缺少待轮换的 API 密钥。');
      }
      return rotateDeveloperApiKey(
        apiKeyDrawer.apiKey.id,
        {
          name: input.name,
          scopes: input.scopes,
          expiresAt: input.expiresAt,
          overlapSeconds: input.overlapSeconds,
        },
        context,
      );
    },
    onSuccess: (rotated) => {
      setApiKeyDrawer(undefined);
      setOneTimeSecret({
        title: 'API 密钥已轮换',
        description:
          '新密钥只展示一次。旧密钥会按所选重叠窗口自动过期，请在窗口结束前完成客户端切换。',
        value: rotated.apiKey,
      });
      setNotice(
        `新密钥 ${rotated.key.keyPrefix} 已生成，旧密钥保留至 ${formatCell(
          rotated.previous.expiresAt,
        )}。`,
      );
      void queryClient.invalidateQueries({
        queryKey: ['developer', 'api-keys'],
      });
    },
  });
  const disableApiKey = useMutation({
    mutationFn: (apiKey: DeveloperApiKey) =>
      disableDeveloperApiKey(apiKey.id, context),
    onSuccess: (disabled) => {
      setDisableTarget(undefined);
      setNotice(`API 密钥“${disabled.name}”已停用。`);
      void queryClient.invalidateQueries({
        queryKey: ['developer', 'api-keys'],
      });
    },
  });

  const saveWebhook = useMutation({
    mutationFn: (input: WebhookFormSubmission) => {
      if (webhookDrawer?.mode === 'edit') {
        return updateDeveloperWebhook(
          webhookDrawer.webhook.id,
          {
            name: input.name,
            url: input.url,
            events: input.events,
            status: input.status,
            ...(input.secretRef !== undefined
              ? { secretRef: input.secretRef }
              : {}),
          },
          context,
        );
      }
      if (!context?.appId || !context.tenantId) {
        throw new Error('请先切换到具体租户工作区。');
      }
      return createDeveloperWebhook(
        {
          appId: context.appId,
          tenantId: context.tenantId,
          name: input.name,
          url: input.url,
          events: input.events,
          ...(input.secretRef ? { secretRef: input.secretRef } : {}),
        },
        context,
      );
    },
    onSuccess: (webhook) => {
      const created = webhookDrawer?.mode === 'create';
      setWebhookDrawer(undefined);
      setNotice(
        created
          ? `Webhook“${webhook.name}”已创建。`
          : `Webhook“${webhook.name}”已更新。`,
      );
      void queryClient.invalidateQueries({
        queryKey: ['developer', 'webhooks'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['developer', 'webhook-options'],
      });
    },
  });
  const testWebhook = useMutation({
    mutationFn: (webhook: DeveloperWebhook) =>
      testDeveloperWebhook(webhook.id, context),
    onSuccess: (delivery) => {
      setNotice(
        delivery.status === 'succeeded'
          ? `测试投递成功，HTTP ${delivery.responseStatus ?? 200}。`
          : `测试投递已记录为失败，HTTP ${
              delivery.responseStatus ?? '无响应'
            }。可在投递记录中查看详情。`,
      );
      void queryClient.invalidateQueries({
        queryKey: ['developer', 'deliveries'],
      });
    },
  });
  const rotateWebhookSecret = useMutation({
    mutationFn: (input: {
      secretRef: string;
      overlapSeconds: number;
    }) => {
      if (!secretRotationTarget) {
        throw new Error('缺少待轮换的 Webhook。');
      }
      return rotateDeveloperWebhookSecret(
        secretRotationTarget.id,
        input,
        context,
      );
    },
    onSuccess: (webhook) => {
      setSecretRotationTarget(undefined);
      setNotice(
        `Webhook“${webhook.name}”签名密钥已轮换，旧签名保留至 ${formatCell(
          webhook.previousSecretExpiresAt,
        )}。`,
      );
      void queryClient.invalidateQueries({
        queryKey: ['developer', 'webhooks'],
      });
    },
  });
  const archiveWebhook = useMutation({
    mutationFn: (input: { webhook: DeveloperWebhook; reason: string }) =>
      archiveDeveloperWebhook(
        input.webhook.id,
        input.reason,
        context,
      ),
    onSuccess: (result) => {
      setArchiveTarget(undefined);
      setNotice(
        result.idempotent
          ? `Webhook“${result.webhook.name}”此前已归档。`
          : `Webhook“${result.webhook.name}”已归档，后续不再投递。`,
      );
      void queryClient.invalidateQueries({
        queryKey: ['developer', 'webhooks'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['developer', 'webhook-options'],
      });
    },
  });
  const retryDelivery = useMutation({
    mutationFn: (delivery: WebhookDelivery) =>
      retryDeveloperWebhookDelivery(
        delivery.webhookId,
        delivery.id,
        context,
      ),
    onSuccess: (delivery) => {
      setSelectedDelivery(delivery);
      setNotice(
        delivery.status === 'succeeded'
          ? `投递 ${delivery.id} 重放成功。`
          : `投递 ${delivery.id} 重放后仍失败，请检查接收端与响应摘要。`,
      );
      void queryClient.invalidateQueries({
        queryKey: ['developer', 'deliveries'],
      });
      void queryClient.invalidateQueries({
        queryKey: ['developer', 'delivery'],
      });
    },
  });

  if (!context?.appId) {
    return (
      <AccessState
        title="需要选择 App 工作区"
        message="请先选择一个 App，再查看开发者资源。"
      />
    );
  }

  if (!availableTabs.length) {
    return (
      <AccessState
        title="无权访问开发者中心"
        message="当前角色缺少 API 密钥、Webhook 或投递记录读取权限。"
      />
    );
  }

  const apiKeyRows = (apiKeys.data?.items ?? []).map((apiKey) => ({
    ...apiKey,
    rowActions: apiKey.id,
  })) as Record<string, unknown>[];
  const webhookRows = (webhooks.data?.items ?? []).map((webhook) => ({
    ...webhook,
    rowActions: webhook.id,
  })) as Record<string, unknown>[];
  const deliveryRows = (deliveries.data?.items ?? []).map((delivery) => ({
    ...delivery,
    rowActions: delivery.id,
  })) as Record<string, unknown>[];
  const selectedWebhook =
    webhookOptions.data?.items.find(
      (webhook) => webhook.id === selectedWebhookId,
    ) ??
    webhooks.data?.items.find(
      (webhook) => webhook.id === selectedWebhookId,
    );
  const eventOptions =
    catalog.data?.events.map((event) => ({
      value: event.eventType,
      label: `${event.label} · ${event.eventType}`,
    })) ?? [];

  return (
    <Page
      title={t('developer.title')}
      description={t('developer.description')}
      right={
        <div className="page-actions">
          <button
            type="button"
            className="ghost-button"
            onClick={() => {
              if (tab === 'api-keys') void apiKeys.refetch();
              if (tab === 'webhooks') void webhooks.refetch();
              if (tab === 'deliveries') {
                void webhookOptions.refetch();
                void deliveries.refetch();
              }
            }}
          >
            <RefreshCw size={15} />
            刷新
          </button>
          {tab === 'api-keys' && canCreateApiKey ? (
            <button
              type="button"
              className="primary-button"
              disabled={!hasTenant}
              title={hasTenant ? undefined : '请切换到具体租户工作区'}
              onClick={() => setApiKeyDrawer({ mode: 'create' })}
            >
              <Plus size={16} />
              创建 API 密钥
            </button>
          ) : null}
          {tab === 'webhooks' && canCreateWebhook ? (
            <button
              type="button"
              className="primary-button"
              disabled={!hasTenant}
              title={hasTenant ? undefined : '请切换到具体租户工作区'}
              onClick={() => setWebhookDrawer({ mode: 'create' })}
            >
              <Plus size={16} />
              创建 Webhook
            </button>
          ) : null}
        </div>
      }
    >
      {notice ? (
        <SuccessBanner message={notice} onClose={() => setNotice(undefined)} />
      ) : null}
      {!hasTenant ? (
        <div className="developer-context-notice">
          <ShieldCheck size={18} />
          <span>{t('developer.noTenant')}</span>
        </div>
      ) : null}
      {(canReadApiKeys || canReadWebhooks) && catalog.error ? (
        <ErrorBanner error={catalog.error} />
      ) : null}
      <nav className="developer-tabs" aria-label="开发者中心视图">
        {canReadApiKeys ? (
          <button
            type="button"
            className={tab === 'api-keys' ? 'active' : ''}
            aria-current={tab === 'api-keys' ? 'page' : undefined}
            onClick={() => setTab('api-keys')}
          >
            <KeyRound size={17} />
            {t('developer.apiKeys')}
          </button>
        ) : null}
        {canReadWebhooks ? (
          <button
            type="button"
            className={tab === 'webhooks' ? 'active' : ''}
            aria-current={tab === 'webhooks' ? 'page' : undefined}
            onClick={() => setTab('webhooks')}
          >
            <Activity size={17} />
            {t('developer.webhooks')}
          </button>
        ) : null}
        {canReadDeliveries ? (
          <button
            type="button"
            className={tab === 'deliveries' ? 'active' : ''}
            aria-current={tab === 'deliveries' ? 'page' : undefined}
            onClick={() => setTab('deliveries')}
          >
            <ListChecks size={17} />
            {t('developer.deliveries')}
          </button>
        ) : null}
      </nav>

      {tab === 'api-keys' ? (
        <section className="panel developer-workbench">
          <div className="panel-heading">
            <div>
              <h2>API 密钥</h2>
              <p>
                密钥按当前 App 与租户隔离，明文仅在创建或轮换后展示一次。
              </p>
            </div>
          </div>
          <FilterBar
            fields={apiKeyFilterFields}
            values={{ status: apiKeyStatus }}
            onChange={(values) => {
              setApiKeyStatus(values.status ?? '');
              setApiKeyPage(1);
            }}
            onReset={() => {
              setApiKeyStatus('');
              setApiKeyPage(1);
            }}
          />
          {createApiKey.error && !apiKeyDrawer ? (
            <ErrorBanner error={createApiKey.error} />
          ) : null}
          {rotateApiKey.error && !apiKeyDrawer ? (
            <ErrorBanner error={rotateApiKey.error} />
          ) : null}
          {disableApiKey.error ? (
            <ErrorBanner error={disableApiKey.error} />
          ) : null}
          {apiKeys.error ? <ErrorBanner error={apiKeys.error} /> : null}
          <DataTable
            tableId="developer-api-keys"
            rows={apiKeyRows}
            loading={apiKeys.isPending}
            preferredColumns={[
              'name',
              'keyPrefix',
              'scopes',
              'status',
              'expiresAt',
              'lastUsedAt',
              'rowActions',
            ]}
            statusLabels={statusLabels}
            exportFilename="openmole-api-keys"
            filterSnapshot={{ status: apiKeyStatus }}
            renderCell={(column, row) => {
              if (column === 'status') return statusBadge(String(row.status));
              if (column === 'scopes') return scopeBadges(row.scopes);
              if (column === 'rowActions') {
                const apiKey = apiKeys.data?.items.find(
                  (item) => item.id === row.id,
                );
                if (!apiKey || apiKey.status !== 'active') return '—';
                if (!canRotateApiKey && !canDisableApiKey) return '—';
                return actionGroup(
                  <>
                    {canRotateApiKey ? (
                      <button
                        type="button"
                        className="ghost-button developer-row-button"
                        disabled={!hasTenant}
                        onClick={() =>
                          setApiKeyDrawer({ mode: 'rotate', apiKey })
                        }
                      >
                        <RotateCcw size={14} />
                        轮换
                      </button>
                    ) : null}
                    {canDisableApiKey ? (
                      <button
                        type="button"
                        className="ghost-button developer-row-button danger-text"
                        disabled={!hasTenant}
                        onClick={() => setDisableTarget(apiKey)}
                      >
                        <Ban size={14} />
                        停用
                      </button>
                    ) : null}
                  </>,
                );
              }
              return undefined;
            }}
          />
          <PaginationBar
            page={apiKeyPage}
            itemCount={apiKeyRows.length}
            pageSize={PAGE_SIZE}
            pageSizeOptions={[PAGE_SIZE]}
            onPageChange={setApiKeyPage}
            onPageSizeChange={() => undefined}
            disablePrev={apiKeyPage <= 1}
            disableNext={!apiKeys.data?.hasMore}
            showCount
          />
        </section>
      ) : null}

      {tab === 'webhooks' ? (
        <section className="panel developer-workbench">
          <div className="panel-heading">
            <div>
              <h2>Webhook 订阅</h2>
              <p>
                回调地址在保存时校验公网可达性，签名密钥只保存环境变量引用。
              </p>
            </div>
          </div>
          <FilterBar
            fields={webhookFilterFields}
            values={{ status: webhookStatus }}
            onChange={(values) => {
              setWebhookStatus(values.status ?? '');
              setWebhookPage(1);
            }}
            onReset={() => {
              setWebhookStatus('');
              setWebhookPage(1);
            }}
          />
          {saveWebhook.error && !webhookDrawer ? (
            <ErrorBanner error={saveWebhook.error} />
          ) : null}
          {testWebhook.error ? <ErrorBanner error={testWebhook.error} /> : null}
          {archiveWebhook.error && !archiveTarget ? (
            <ErrorBanner error={archiveWebhook.error} />
          ) : null}
          {webhooks.error ? <ErrorBanner error={webhooks.error} /> : null}
          <DataTable
            tableId="developer-webhooks"
            rows={webhookRows}
            loading={webhooks.isPending}
            preferredColumns={[
              'name',
              'url',
              'events',
              'secretConfigured',
              'previousSecretConfigured',
              'status',
              'updatedAt',
              'rowActions',
            ]}
            statusLabels={statusLabels}
            exportFilename="openmole-webhooks"
            filterSnapshot={{ status: webhookStatus }}
            renderCell={(column, row) => {
              if (column === 'status') return statusBadge(String(row.status));
              if (column === 'events') return eventBadges(row.events);
              if (
                column === 'secretConfigured' ||
                column === 'previousSecretConfigured'
              ) {
                return row[column] ? (
                  <span className="status-badge badge-success">已配置</span>
                ) : (
                  <span className="status-badge badge-neutral">未配置</span>
                );
              }
              if (column === 'rowActions') {
                const webhook = webhooks.data?.items.find(
                  (item) => item.id === row.id,
                );
                if (!webhook) return '—';
                const archived = webhook.status === 'archived';
                if (
                  !canUpdateWebhook &&
                  !canTestWebhook &&
                  !canRotateWebhookSecret &&
                  !canArchiveWebhook
                ) {
                  return '—';
                }
                return actionGroup(
                  <>
                    {!archived && canUpdateWebhook ? (
                      <button
                        type="button"
                        className="ghost-button developer-row-button"
                        disabled={!hasTenant}
                        onClick={() =>
                          setWebhookDrawer({ mode: 'edit', webhook })
                        }
                      >
                        <Pencil size={14} />
                        编辑
                      </button>
                    ) : null}
                    {!archived && canTestWebhook ? (
                      <button
                        type="button"
                        className="ghost-button developer-row-button"
                        disabled={!hasTenant || testWebhook.isPending}
                        onClick={() => testWebhook.mutate(webhook)}
                      >
                        <FlaskConical size={14} />
                        测试
                      </button>
                    ) : null}
                    {!archived &&
                    webhook.secretConfigured &&
                    canRotateWebhookSecret ? (
                      <button
                        type="button"
                        className="ghost-button developer-row-button"
                        disabled={!hasTenant}
                        onClick={() => setSecretRotationTarget(webhook)}
                      >
                        <RotateCcw size={14} />
                        轮换签名
                      </button>
                    ) : null}
                    {!archived && canArchiveWebhook ? (
                      <button
                        type="button"
                        className="ghost-button developer-row-button danger-text"
                        disabled={!hasTenant}
                        onClick={() => setArchiveTarget(webhook)}
                      >
                        <Archive size={14} />
                        归档
                      </button>
                    ) : null}
                  </>,
                );
              }
              return undefined;
            }}
          />
          <PaginationBar
            page={webhookPage}
            itemCount={webhookRows.length}
            pageSize={PAGE_SIZE}
            pageSizeOptions={[PAGE_SIZE]}
            onPageChange={setWebhookPage}
            onPageSizeChange={() => undefined}
            disablePrev={webhookPage <= 1}
            disableNext={!webhooks.data?.hasMore}
            showCount
          />
        </section>
      ) : null}

      {tab === 'deliveries' ? (
        <section className="panel developer-workbench">
          <div className="panel-heading">
            <div>
              <h2>Webhook 投递记录</h2>
              <p>按 Webhook、投递状态与事件类型筛选，支持查看详情和手动重放。</p>
            </div>
          </div>
          <div className="developer-delivery-toolbar">
            <label className="field">
              <span>Webhook</span>
              <select
                value={selectedWebhookId}
                onChange={(event) => {
                  setSelectedWebhookId(event.target.value);
                  setDeliveryPage(1);
                  setDeliveryStatus('');
                  setDeliveryEventType('');
                }}
              >
                <option value="">请选择 Webhook</option>
                {(webhookOptions.data?.items ?? []).map((webhook) => (
                  <option key={webhook.id} value={webhook.id}>
                    {webhook.name} · {webhook.url}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <FilterBar
            fields={[
              ...deliveryStatusFields,
              {
                key: 'eventType',
                label: '事件类型',
                type: 'select',
                options: eventOptions,
              },
            ]}
            values={{
              status: deliveryStatus,
              eventType: deliveryEventType,
            }}
            onChange={(values) => {
              setDeliveryStatus(values.status ?? '');
              setDeliveryEventType(values.eventType ?? '');
              setDeliveryPage(1);
            }}
            onReset={() => {
              setDeliveryStatus('');
              setDeliveryEventType('');
              setDeliveryPage(1);
            }}
          />
          {webhookOptions.error ? (
            <ErrorBanner error={webhookOptions.error} />
          ) : null}
          {deliveries.error ? <ErrorBanner error={deliveries.error} /> : null}
          {retryDelivery.error && !selectedDelivery ? (
            <ErrorBanner error={retryDelivery.error} />
          ) : null}
          {!webhookOptions.isPending && !webhookOptions.data?.items.length ? (
            <div className="empty-state">
              当前范围内还没有 Webhook，创建并完成一次投递后可在此查看记录。
            </div>
          ) : null}
          {selectedWebhookId ? (
            <>
              <DataTable
                tableId="developer-webhook-deliveries"
                rows={deliveryRows}
                loading={deliveries.isPending}
                preferredColumns={[
                  'eventType',
                  'status',
                  'attemptCount',
                  'responseStatus',
                  'createdAt',
                  'nextRetryAt',
                  'rowActions',
                ]}
                statusLabels={statusLabels}
                exportFilename="openmole-webhook-deliveries"
                filterSnapshot={{
                  webhookId: selectedWebhookId,
                  status: deliveryStatus,
                  eventType: deliveryEventType,
                }}
                renderCell={(column, row) => {
                  if (column === 'status') {
                    return statusBadge(String(row.status));
                  }
                  if (column === 'rowActions') {
                    const delivery = deliveries.data?.items.find(
                      (item) => item.id === row.id,
                    );
                    if (!delivery) return '—';
                    return actionGroup(
                      <>
                        <button
                          type="button"
                          className="ghost-button developer-row-button"
                          onClick={() => setSelectedDelivery(delivery)}
                        >
                          <Eye size={14} />
                          详情
                        </button>
                        {canRetryDelivery ? (
                          <button
                            type="button"
                            className="ghost-button developer-row-button"
                            disabled={
                              !hasTenant || retryDelivery.isPending
                            }
                            onClick={() => retryDelivery.mutate(delivery)}
                          >
                            <RotateCcw size={14} />
                            重放
                          </button>
                        ) : null}
                      </>,
                    );
                  }
                  return undefined;
                }}
              />
              <PaginationBar
                page={deliveryPage}
                itemCount={deliveryRows.length}
                pageSize={PAGE_SIZE}
                pageSizeOptions={[PAGE_SIZE]}
                onPageChange={setDeliveryPage}
                onPageSizeChange={() => undefined}
                disablePrev={deliveryPage <= 1}
                disableNext={!deliveries.data?.hasMore}
                showCount
              />
            </>
          ) : null}
        </section>
      ) : null}

      {apiKeyDrawer ? (
        <ApiKeyDrawer
          mode={apiKeyDrawer.mode}
          apiKey={
            apiKeyDrawer.mode === 'rotate' ? apiKeyDrawer.apiKey : undefined
          }
          scopes={catalog.data?.apiKeyScopes ?? []}
          pending={
            apiKeyDrawer.mode === 'create'
              ? createApiKey.isPending
              : rotateApiKey.isPending
          }
          error={
            apiKeyDrawer.mode === 'create'
              ? createApiKey.error
              : rotateApiKey.error
          }
          onClose={() => {
            setApiKeyDrawer(undefined);
            createApiKey.reset();
            rotateApiKey.reset();
          }}
          onSubmit={(input) => {
            if (apiKeyDrawer.mode === 'create') createApiKey.mutate(input);
            else rotateApiKey.mutate(input);
          }}
        />
      ) : null}
      {oneTimeSecret ? (
        <SecretRevealDrawer
          secret={oneTimeSecret}
          onClose={() => setOneTimeSecret(undefined)}
        />
      ) : null}
      {webhookDrawer ? (
        <WebhookDrawer
          webhook={
            webhookDrawer.mode === 'edit'
              ? webhookDrawer.webhook
              : undefined
          }
          catalog={catalog.data?.events ?? []}
          pending={saveWebhook.isPending}
          error={saveWebhook.error}
          onClose={() => {
            setWebhookDrawer(undefined);
            saveWebhook.reset();
          }}
          onSubmit={(input) => saveWebhook.mutate(input)}
        />
      ) : null}
      {secretRotationTarget ? (
        <WebhookSecretDrawer
          webhook={secretRotationTarget}
          pending={rotateWebhookSecret.isPending}
          error={rotateWebhookSecret.error}
          onClose={() => {
            setSecretRotationTarget(undefined);
            rotateWebhookSecret.reset();
          }}
          onSubmit={(input) => rotateWebhookSecret.mutate(input)}
        />
      ) : null}
      {selectedDelivery ? (
        <DeliveryDetailDrawer
          webhookId={selectedDelivery.webhookId}
          webhookName={selectedWebhook?.name ?? 'Webhook'}
          delivery={selectedDelivery}
          context={context}
          canReplay={hasTenant && canRetryDelivery}
          replayPending={retryDelivery.isPending}
          replayError={retryDelivery.error}
          onReplay={(delivery) => retryDelivery.mutate(delivery)}
          onClose={() => {
            setSelectedDelivery(undefined);
            retryDelivery.reset();
          }}
        />
      ) : null}
      <DangerConfirmDialog
        open={Boolean(disableTarget)}
        title="停用 API 密钥"
        description={`停用“${disableTarget?.name ?? ''}”后，所有使用该密钥的请求会立即被拒绝。`}
        confirmLabel="确认停用"
        pending={disableApiKey.isPending}
        error={disableApiKey.error}
        onCancel={() => {
          setDisableTarget(undefined);
          disableApiKey.reset();
        }}
        onConfirm={() => {
          if (disableTarget) disableApiKey.mutate(disableTarget);
        }}
      />
      <DangerConfirmDialog
        open={Boolean(archiveTarget)}
        title="归档 Webhook"
        description={`归档“${archiveTarget?.name ?? ''}”后会停止后续投递，并清除旧签名重叠配置。历史投递记录仍会保留。`}
        confirmLabel="确认归档"
        requireReason
        pending={archiveWebhook.isPending}
        error={archiveWebhook.error}
        onCancel={() => {
          setArchiveTarget(undefined);
          archiveWebhook.reset();
        }}
        onConfirm={(reason) => {
          if (archiveTarget && reason) {
            archiveWebhook.mutate({ webhook: archiveTarget, reason });
          }
        }}
      />
    </Page>
  );
}
