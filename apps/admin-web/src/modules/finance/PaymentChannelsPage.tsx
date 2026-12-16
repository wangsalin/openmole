import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clipboard,
  CreditCard,
  FlaskConical,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
  WalletCards,
} from 'lucide-react';
import { useState } from 'react';
import { ApiError } from '../../api';
import {
  checkPaymentChannel,
  createPaymentChannel,
  listPaymentChannels,
  updatePaymentChannel,
} from '../../api/modules/billing-operations';
import { useAuth } from '../../AuthContext';
import { FieldConfig } from '../../shared/config/resources';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { AccessState } from '../../shared/ui/AccessState';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { FilterBar } from '../../shared/ui/FilterBar';
import { Page } from '../../shared/ui/Page';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import { PaymentChannel } from '../../types/payment-operations';
import {
  PaymentChannelDrawer,
  PaymentChannelDrawerSubmit,
} from './PaymentChannelDrawer';
import './finance-ios.css';

const PAGE_SIZE = 20;
const providerLabels: Record<string, string> = {
  stripe: 'Stripe',
  wechat: '微信支付',
  alipay: '支付宝',
  offline: '线下转账',
  custom: '自定义渠道',
};
const missingFieldLabels: Record<string, string> = {
  webhookPath: 'Webhook 路径',
  secretRef: '密钥环境变量引用',
  secretRefValue: '密钥引用对应的环境变量值',
  'config.publishableKey': 'Stripe Publishable Key',
  'config.merchantId': '商户号',
  'config.appId': '应用 ID',
  'config.accountName': '收款账户名称',
};
const filterFields: FieldConfig[] = [
  {
    key: 'provider',
    label: '支付提供商',
    type: 'select',
    options: Object.entries(providerLabels).map(([value, label]) => ({ value, label })),
  },
  {
    key: 'mode',
    label: '运行模式',
    type: 'select',
    options: [
      { value: 'sandbox', label: '沙箱' },
      { value: 'live', label: '生产' },
    ],
  },
  {
    key: 'enabled',
    label: '启用状态',
    type: 'select',
    options: [
      { value: 'true', label: '已启用' },
      { value: 'false', label: '未启用' },
    ],
  },
];

function formatDate(value?: string | null) {
  if (!value) return '尚未检查';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('zh-CN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(date);
}

function channelWebhookUrl(path: string) {
  return `${window.location.origin}${path}`;
}

function ChannelCard({
  channel,
  checking,
  onCheck,
  onCopy,
  onEdit,
  canUpdate,
}: {
  channel: PaymentChannel;
  checking: boolean;
  onCheck(): void;
  onCopy(): void;
  onEdit(): void;
  canUpdate: boolean;
}) {
  const complete = channel.completeness?.complete;
  return (
    <article className={`payment-channel-card${channel.enabled ? ' is-enabled' : ''}`}>
      <header>
        <div className="payment-channel-icon">
          {channel.provider === 'stripe' ? (
            <CreditCard size={21} />
          ) : channel.provider === 'offline' ? (
            <ShieldCheck size={21} />
          ) : (
            <WalletCards size={21} />
          )}
        </div>
        <div className="payment-channel-title">
          <strong>{channel.displayName}</strong>
          <span>
            {providerLabels[channel.provider] ?? channel.provider} ·{' '}
            {channel.mode === 'live' ? '生产' : '沙箱'}
          </span>
        </div>
        <span className={`status-badge badge-${channel.enabled ? 'success' : 'neutral'}`}>
          {channel.enabled ? '已启用' : '未启用'}
        </span>
      </header>

      <div className="payment-channel-status-row">
        <span className={complete ? 'payment-status-good' : 'payment-status-warn'}>
          {complete ? <CheckCircle2 size={15} /> : <TriangleAlert size={15} />}
          {complete ? '配置完整' : `缺少 ${channel.completeness?.missingFields?.length ?? 0} 项`}
        </span>
        <span className={channel.secretConfigured ? 'payment-status-good' : 'payment-status-warn'}>
          <ShieldCheck size={15} />
          {channel.secretConfigured ? '密钥引用已配置' : '密钥引用未配置'}
        </span>
      </div>

      {!complete && channel.completeness?.missingFields?.length ? (
        <div className="payment-missing-list">
          缺少：
          {channel.completeness.missingFields
            .map((field) => missingFieldLabels[field] ?? field)
            .join('、')}
        </div>
      ) : null}

      <div className="payment-webhook-box">
        <code>{channelWebhookUrl(channel.webhookPath)}</code>
        <button type="button" className="icon-button" onClick={onCopy} aria-label="复制 Webhook 地址">
          <Clipboard size={15} />
        </button>
      </div>

      <div className="payment-check-result">
        <span>最近自检</span>
        <strong>{formatDate(channel.lastCheckedAt)}</strong>
        <small>{channel.lastCheckMessage ?? '尚未执行配置自检'}</small>
      </div>

      {canUpdate ? (
        <footer>
          <button
            type="button"
            className="ghost-button"
            onClick={onCheck}
            disabled={checking}
          >
            <FlaskConical size={15} />
            {checking ? '检查中…' : '配置自检'}
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={onEdit}
          >
            编辑配置
          </button>
        </footer>
      ) : null}
    </article>
  );
}

export function PaymentChannelsPage() {
  const { activeContext } = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const canUpdate = permissions.can('billing.payment.update');
  const [provider, setProvider] = useState('');
  const [mode, setMode] = useState('');
  const [enabled, setEnabled] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<PaymentChannel | 'new'>();
  const [notice, setNotice] = useState<string>();
  const query = useQuery({
    queryKey: ['billing', 'payment-channels', activeContext, provider, mode, enabled, page],
    queryFn: ({ signal }) =>
      listPaymentChannels(
        {
          page,
          pageSize: PAGE_SIZE,
          provider: provider || undefined,
          mode: mode || undefined,
          enabled: enabled ? enabled === 'true' : undefined,
        },
        activeContext,
        signal,
      ),
    staleTime: 30_000,
  });

  const save = useMutation({
    mutationFn: async (submission: PaymentChannelDrawerSubmit) => {
      if (submission.channel) {
        return updatePaymentChannel(
          submission.channel.id,
          {
            displayName: submission.input.displayName,
            enabled: submission.input.enabled,
            mode: submission.input.mode,
            config: submission.input.config,
            webhookPath: submission.input.webhookPath,
            secretRef: submission.clearSecretRef
              ? ''
              : submission.input.secretRef,
          },
          activeContext,
        );
      }
      if (!activeContext?.appId) throw new Error('请先选择具体 App 工作空间。');
      return createPaymentChannel(
        {
          ...submission.input,
          appId: activeContext.appId,
        },
        activeContext,
      );
    },
    onSuccess: (channel) => {
      setEditing(undefined);
      setNotice(`${channel.displayName} 配置已保存。`);
      void queryClient.invalidateQueries({ queryKey: ['billing', 'payment-channels'] });
    },
  });
  const check = useMutation({
    mutationFn: (channel: PaymentChannel) => checkPaymentChannel(channel.id, activeContext),
    onSuccess: (channel) => {
      setNotice(
        channel.completeness.complete
          ? `${channel.displayName} 配置自检通过。`
          : `${channel.displayName} 自检发现缺失项：${channel.completeness.missingFields
              .map((field) => missingFieldLabels[field] ?? field)
              .join('、')}`,
      );
      void queryClient.invalidateQueries({ queryKey: ['billing', 'payment-channels'] });
    },
  });

  async function copyWebhook(channel: PaymentChannel) {
    const value = channelWebhookUrl(channel.webhookPath);
    try {
      await navigator.clipboard.writeText(value);
      setNotice(`Webhook 地址已复制：${value}`);
    } catch {
      setNotice(`无法自动复制，请手动选择：${value}`);
    }
  }

  if (query.error instanceof ApiError && query.error.status === 403) {
    return (
      <AccessState
        title="无权管理支付渠道"
        message="当前角色缺少 billing.payment.read 权限。"
      />
    );
  }

  const rows = query.data?.items ?? [];
  return (
    <div className="finance-page finance-ios payment-channels-page">
      <Page
      title="支付渠道"
      description="管理支付接入、运行模式、Webhook 与非敏感商户配置"
      right={
        <div className="page-actions">
          <button
            type="button"
            className="ghost-button"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            <RefreshCw size={15} />
            刷新
          </button>
          {canUpdate ? (
            <button
              type="button"
              className="primary-button"
              onClick={() => setEditing('new')}
            >
              <WalletCards size={15} />
              接入渠道
            </button>
          ) : null}
        </div>
      }
    >
      {notice ? <SuccessBanner message={notice} onClose={() => setNotice(undefined)} /> : null}
      {check.error ? <ErrorBanner error={check.error} /> : null}
      {!canUpdate ? (
        <div className="auth-read-only-note">
          当前账号可查看支付渠道，但缺少 billing.payment.update 权限，无法编辑渠道或执行配置自检。
        </div>
      ) : null}
      <section className="panel payment-channel-workbench">
        <FilterBar
          fields={filterFields}
          values={{ provider, mode, enabled }}
          onChange={(values) => {
            setProvider(values.provider ?? '');
            setMode(values.mode ?? '');
            setEnabled(values.enabled ?? '');
            setPage(1);
          }}
          onReset={() => {
            setProvider('');
            setMode('');
            setEnabled('');
            setPage(1);
          }}
        />
        {query.error ? (
          <div className="query-error">
            <ErrorBanner error={query.error} />
            <button type="button" className="ghost-button" onClick={() => void query.refetch()}>
              重试
            </button>
          </div>
        ) : null}
        {query.isPending ? (
          <div className="payment-channel-grid" aria-busy="true">
            {Array.from({ length: 3 }, (_, index) => (
              <div className="payment-channel-card finance-skeleton" key={index} />
            ))}
          </div>
        ) : rows.length ? (
          <div className="payment-channel-grid">
            {rows.map((channel) => (
              <ChannelCard
                key={channel.id}
                channel={channel}
                checking={check.isPending && check.variables?.id === channel.id}
                onCheck={() => check.mutate(channel)}
                onCopy={() => void copyWebhook(channel)}
                onEdit={() => setEditing(channel)}
                canUpdate={canUpdate}
              />
            ))}
          </div>
        ) : (
          <div className="empty-state payment-channel-empty">
            <WalletCards size={25} />
            <strong>尚未配置支付渠道</strong>
            <span>接入 Stripe、微信、支付宝、线下转账或自定义渠道后，可执行配置自检。</span>
          </div>
        )}
        <PaginationBar
          page={page}
          pageSize={PAGE_SIZE}
          itemCount={rows.length}
          showCount={query.isSuccess}
          onPageChange={setPage}
          disablePrev={page === 1 || query.isFetching}
          disableNext={query.isFetching || !query.data?.hasMore}
          ariaLabel="支付渠道分页"
        />
      </section>
      {editing && canUpdate ? (
        <PaymentChannelDrawer
          channel={editing === 'new' ? undefined : editing}
          busy={save.isPending}
          error={save.error}
          onClose={() => {
            if (!save.isPending) {
              setEditing(undefined);
              save.reset();
            }
          }}
          onSave={(submission) => save.mutate(submission)}
        />
      ) : null}
      </Page>
    </div>
  );
}
