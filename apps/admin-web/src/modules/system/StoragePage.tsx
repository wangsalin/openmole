import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  HardDrive,
  History,
  KeyRound,
  LockKeyhole,
  RefreshCw,
  Server,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import {
  listObjectStorage,
  listObjectStorageHistory,
  testObjectStorage,
  upsertObjectStorage,
} from '../../api/modules/storage';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { ExplicitSaveSection } from '../../shared/ui/ExplicitSaveSection';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { Page } from '../../shared/ui/Page';
import { StatusTabs } from '../../shared/ui/StatusTabs';
import {
  ObjectStorageCheckResponse,
  ObjectStorageConfiguration,
  StoragePurpose,
  UpsertObjectStorageInput,
} from '../../types/storage';

const emptyConfiguration: UpsertObjectStorageInput = {
  provider: 's3',
  displayName: '',
  endpoint: '',
  region: 'us-east-1',
  bucket: '',
  prefix: '',
  useSsl: true,
  pathStyle: true,
  accessKeyRef: 'S3_ACCESS_KEY',
  secretKeyRef: 'S3_SECRET_KEY',
  allowPrivateNetwork: false,
  enabled: false,
};

const purposeMeta: Record<
  StoragePurpose,
  {
    label: string;
    description: string;
    icon: typeof Cloud;
    defaultDisplayName: string;
    defaultPrefix: string;
  }
> = {
  media: {
    label: '业务媒体存储',
    description: '知识文件、图片、音视频及业务附件的生产存储。',
    icon: Cloud,
    defaultDisplayName: 'Business Media Storage',
    defaultPrefix: 'media',
  },
  backup: {
    label: '备份专用存储',
    description: '数据库转储和对象归档的独立目标，避免与业务文件共用生命周期。',
    icon: HardDrive,
    defaultDisplayName: 'Backup Storage',
    defaultPrefix: 'backup',
  },
};

function toDraft(
  purpose: StoragePurpose,
  record?: ObjectStorageConfiguration,
): UpsertObjectStorageInput {
  if (!record) {
    return {
      ...emptyConfiguration,
      displayName: purposeMeta[purpose].defaultDisplayName,
      prefix: purposeMeta[purpose].defaultPrefix,
    };
  }
  return {
    provider: record.provider === 'minio' ? 'minio' : 's3',
    displayName: record.displayName,
    endpoint: record.endpoint,
    region: record.region,
    bucket: record.bucket,
    prefix: record.prefix,
    useSsl: record.useSsl,
    pathStyle: record.pathStyle,
    accessKeyRef: record.accessKeyRef,
    secretKeyRef: record.secretKeyRef,
    allowPrivateNetwork: record.allowPrivateNetwork,
    enabled: record.enabled,
  };
}

function formatDate(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

function statusTone(status?: string | null) {
  if (status === 'passed') return 'success';
  if (status === 'failed') return 'danger';
  return 'neutral';
}

function StatusBadge({
  status,
  children,
}: {
  status?: string | null;
  children?: ReactNode;
}) {
  return (
    <span className={`status-badge badge-${statusTone(status)}`}>
      {children ??
        (status === 'passed'
          ? '连通正常'
          : status === 'failed'
            ? '连通失败'
            : '尚未检测')}
    </span>
  );
}

function ConfigurationCard({
  purpose,
  record,
  onSelect,
}: {
  purpose: StoragePurpose;
  record?: ObjectStorageConfiguration;
  onSelect(): void;
}) {
  const meta = purposeMeta[purpose];
  const Icon = meta.icon;
  return (
    <button
      type="button"
      className="storage-summary-card"
      onClick={onSelect}
      aria-label={`配置${meta.label}`}
    >
      <span className="storage-summary-icon">
        <Icon size={20} />
      </span>
      <span className="storage-summary-copy">
        <strong>{meta.label}</strong>
        <small>{record ? `${record.bucket} · ${record.endpoint}` : '尚未配置'}</small>
      </span>
      <span className="storage-summary-state">
        <StatusBadge status={record?.lastCheckStatus} />
        {record?.enabled ? (
          <span className="status-badge badge-success">已启用</span>
        ) : (
          <span className="status-badge badge-neutral">未启用</span>
        )}
      </span>
    </button>
  );
}

function ToggleField({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange(checked: boolean): void;
}) {
  return (
    <label className={`storage-toggle${disabled ? ' disabled' : ''}`}>
      <span>
        <strong>{label}</strong>
        <small>{description}</small>
      </span>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

export function StoragePage() {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const canUpdate = permissions.can('system.storage.update');
  const canTest = permissions.can('system.storage.test');
  const [purpose, setPurpose] = useState<StoragePurpose>('media');
  const [draft, setDraft] = useState<UpsertObjectStorageInput>(
    toDraft('media'),
  );
  const [savedMessage, setSavedMessage] = useState<string>();
  const [checkResult, setCheckResult] =
    useState<ObjectStorageCheckResponse>();

  const storageQuery = useQuery({
    queryKey: ['object-storage', auth.activeContext?.appId, auth.activeContext?.tenantId],
    queryFn: ({ signal }) => listObjectStorage(auth.activeContext, signal),
  });
  const historyQuery = useQuery({
    queryKey: ['object-storage-history', purpose],
    queryFn: ({ signal }) =>
      listObjectStorageHistory(
        purpose,
        1,
        20,
        auth.activeContext,
        signal,
      ),
  });

  const records = useMemo(
    () =>
      new Map(
        (storageQuery.data?.items ?? []).map((record) => [
          record.purpose,
          record,
        ]),
      ),
    [storageQuery.data?.items],
  );
  const currentRecord = records.get(purpose);
  const initialDraft = useMemo(
    () => toDraft(purpose, currentRecord),
    [currentRecord, purpose],
  );
  const dirty = JSON.stringify(draft) !== JSON.stringify(initialDraft);

  useEffect(() => {
    setDraft(initialDraft);
    setCheckResult(undefined);
    setSavedMessage(undefined);
  }, [initialDraft]);

  const saveMutation = useMutation({
    mutationFn: () => upsertObjectStorage(purpose, draft, auth.activeContext),
    onSuccess: async (record) => {
      await queryClient.invalidateQueries({ queryKey: ['object-storage'] });
      await queryClient.invalidateQueries({ queryKey: ['object-storage-history'] });
      setDraft(toDraft(purpose, record));
      setSavedMessage(`${purposeMeta[purpose].label}已保存`);
      setCheckResult(undefined);
    },
  });
  const testMutation = useMutation({
    mutationFn: () => testObjectStorage(purpose, auth.activeContext),
    onSuccess: async (result) => {
      setCheckResult(result);
      await queryClient.invalidateQueries({ queryKey: ['object-storage'] });
      await queryClient.invalidateQueries({ queryKey: ['object-storage-history'] });
    },
  });

  function update<K extends keyof UpsertObjectStorageInput>(
    key: K,
    value: UpsertObjectStorageInput[K],
  ) {
    setDraft((current) => ({ ...current, [key]: value }));
    setSavedMessage(undefined);
    setCheckResult(undefined);
  }

  function selectPurpose(next: StoragePurpose) {
    setPurpose(next);
    setDraft(toDraft(next, records.get(next)));
    setSavedMessage(undefined);
    setCheckResult(undefined);
  }

  const testDisabled =
    !canTest ||
    !currentRecord ||
    dirty ||
    saveMutation.isPending ||
    testMutation.isPending;

  return (
    <Page
      title="对象存储"
      description="分别管理业务媒体与备份归档的 S3 兼容存储。凭据仅通过环境变量引用，页面不会读取或返回明文密钥。"
      right={
        <button
          type="button"
          className="ghost-button"
          disabled={storageQuery.isFetching}
          onClick={() => void storageQuery.refetch()}
        >
          <RefreshCw size={16} className={storageQuery.isFetching ? 'spin' : ''} />
          刷新
        </button>
      }
    >
      {storageQuery.error ? <ErrorBanner error={storageQuery.error} /> : null}
      {!canUpdate || !canTest ? (
        <div className="auth-read-only-note">
          {!canUpdate && !canTest
            ? '当前账号可查看对象存储配置，但缺少修改配置与连通性检测权限。'
            : !canUpdate
              ? '当前账号缺少修改对象存储配置权限，配置表单为只读。'
              : '当前账号缺少执行连通性检测权限。'}
        </div>
      ) : null}

      <div className="storage-summary-grid">
        <ConfigurationCard
          purpose="media"
          record={records.get('media')}
          onSelect={() => selectPurpose('media')}
        />
        <ConfigurationCard
          purpose="backup"
          record={records.get('backup')}
          onSelect={() => selectPurpose('backup')}
        />
      </div>

      <StatusTabs
        tabs={[
          { key: 'media', label: purposeMeta.media.label },
          { key: 'backup', label: purposeMeta.backup.label },
        ]}
        activeKey={purpose}
        onChange={(key) => selectPurpose(key as StoragePurpose)}
        ariaLabel="存储用途"
        right={
          <button
            type="button"
            className="secondary-button"
            disabled={testDisabled}
            onClick={() => {
              if (canTest) testMutation.mutate();
            }}
          >
            <ShieldCheck size={16} />
            {testMutation.isPending ? '检测中…' : '连通性检测'}
          </button>
        }
      />

      {testMutation.error ? <ErrorBanner error={testMutation.error} /> : null}
      {checkResult ? (
        <section
          className={`storage-check-result ${checkResult.ok ? 'is-success' : 'is-error'}`}
          aria-live="polite"
        >
          {checkResult.ok ? <CheckCircle2 size={20} /> : <XCircle size={20} />}
          <div>
            <strong>
              {checkResult.ok ? 'HeadBucket 检测通过' : 'HeadBucket 检测失败'}
            </strong>
            <p>
              {checkResult.message} · {checkResult.latencyMs} ms
              {checkResult.statusCode ? ` · HTTP ${checkResult.statusCode}` : ''}
            </p>
          </div>
        </section>
      ) : null}

      <ExplicitSaveSection
        title={`${purposeMeta[purpose].label}配置`}
        description={`${purposeMeta[purpose].description} 保存后如需修改，请显式再次保存。`}
        dirty={dirty}
        saving={saveMutation.isPending}
        disabled={!canUpdate}
        error={saveMutation.error}
        savedMessage={savedMessage}
        onClearSaved={() => setSavedMessage(undefined)}
        onSave={() => {
          if (canUpdate) saveMutation.mutate();
        }}
        onReset={() => setDraft(initialDraft)}
      >
        <div className="storage-form-grid">
          <label className="field">
            <span>配置名称</span>
            <input
              value={draft.displayName}
              maxLength={80}
              disabled={!canUpdate}
              onChange={(event) => update('displayName', event.target.value)}
            />
          </label>
          <label className="field">
            <span>兼容类型</span>
            <select
              value={draft.provider}
              disabled={!canUpdate}
              onChange={(event) =>
                update('provider', event.target.value as 's3' | 'minio')
              }
            >
              <option value="s3">S3 / S3-compatible</option>
              <option value="minio">MinIO</option>
            </select>
          </label>
          <label className="field storage-field-wide">
            <span>Endpoint</span>
            <input
              value={draft.endpoint}
              maxLength={255}
              disabled={!canUpdate}
              placeholder="minio:9000 或 s3.amazonaws.com"
              onChange={(event) => update('endpoint', event.target.value)}
            />
            <small>只填写主机名和可选端口，不包含协议、路径或凭据。</small>
          </label>
          <label className="field">
            <span>Region</span>
            <input
              value={draft.region}
              maxLength={64}
              disabled={!canUpdate}
              onChange={(event) => update('region', event.target.value)}
            />
          </label>
          <label className="field">
            <span>Bucket</span>
            <input
              value={draft.bucket}
              maxLength={63}
              disabled={!canUpdate}
              placeholder="openmole-media"
              onChange={(event) => update('bucket', event.target.value)}
            />
          </label>
          <label className="field storage-field-wide">
            <span>默认前缀</span>
            <input
              value={draft.prefix}
              maxLength={512}
              disabled={!canUpdate}
              placeholder="uploads"
              onChange={(event) => update('prefix', event.target.value)}
            />
            <small>不允许 `.`、`..`、反斜杠或控制字符。</small>
          </label>
        </div>

        <div className="storage-option-grid">
          <ToggleField
            label="TLS / HTTPS"
            description="通过 HTTPS 连接 Endpoint。"
            checked={draft.useSsl}
            disabled={!canUpdate}
            onChange={(checked) => update('useSsl', checked)}
          />
          <ToggleField
            label="Path-style 访问"
            description="MinIO 与多数私有 S3 端点通常需要开启。"
            checked={draft.pathStyle}
            disabled={!canUpdate}
            onChange={(checked) => update('pathStyle', checked)}
          />
          <ToggleField
            label="启用此配置"
            description="启用前要求两个凭据引用均已配置。"
            checked={draft.enabled}
            disabled={!canUpdate}
            onChange={(checked) => update('enabled', checked)}
          />
        </div>

        <section className="storage-credentials-panel">
          <div className="storage-section-title">
            <KeyRound size={18} />
            <div>
              <h3>凭据环境变量</h3>
              <p>仅接受 `MINIO_*`、`S3_*`、`AWS_*` 或 `STORAGE_*` 变量名。</p>
            </div>
          </div>
          <div className="storage-form-grid">
            <label className="field">
              <span>Access Key 引用</span>
              <input
                value={draft.accessKeyRef}
                disabled={!canUpdate}
                onChange={(event) =>
                  update('accessKeyRef', event.target.value.toUpperCase())
                }
              />
              <small>
                {currentRecord
                  ? currentRecord.accessKeyConfigured
                    ? '当前环境变量已配置'
                    : '当前环境变量未配置'
                  : '保存后可检查环境变量状态'}
              </small>
            </label>
            <label className="field">
              <span>Secret Key 引用</span>
              <input
                value={draft.secretKeyRef}
                disabled={!canUpdate}
                onChange={(event) =>
                  update('secretKeyRef', event.target.value.toUpperCase())
                }
              />
              <small>
                {currentRecord
                  ? currentRecord.secretKeyConfigured
                    ? '当前环境变量已配置'
                    : '当前环境变量未配置'
                  : '保存后可检查环境变量状态'}
              </small>
            </label>
          </div>
        </section>

        <ToggleField
          label="允许受信内网 Endpoint"
          description={`仅在 Endpoint 主机同时出现在服务端 STORAGE_ALLOWED_PRIVATE_HOSTS 白名单时生效。当前白名单：${
            storageQuery.data?.allowedPrivateHosts.join(', ') || '未配置'
          }`}
          checked={draft.allowPrivateNetwork}
          disabled={!canUpdate}
          onChange={(checked) => update('allowPrivateNetwork', checked)}
        />
        {draft.allowPrivateNetwork ? (
          <div className="inline-warning">
            <AlertTriangle size={17} />
            <span>
              私网探测不会因为本开关自动放行。云元数据、Link-local
              地址始终被拒绝，其他私网地址必须由服务端白名单显式批准。
            </span>
          </div>
        ) : null}
      </ExplicitSaveSection>

      <section className="panel storage-history-panel">
        <div className="panel-header">
          <div>
            <h2>
              <History size={18} /> 配置与检测历史
            </h2>
            <p>仅显示配置摘要与检测结果，不记录 Access Key 或 Secret Key 值。</p>
          </div>
          <StatusBadge
            status={currentRecord?.lastCheckStatus}
            children={
              currentRecord?.lastCheckedAt
                ? `最近检测 ${formatDate(currentRecord.lastCheckedAt)}`
                : '尚未检测'
            }
          />
        </div>
        {historyQuery.error ? <ErrorBanner error={historyQuery.error} /> : null}
        <div className="storage-history-list">
          {historyQuery.data?.items.length ? (
            historyQuery.data.items.map((entry) => (
              <article key={entry.id} className="storage-history-item">
                <span className="storage-history-icon">
                  {entry.action.endsWith('.connection.test') ? (
                    <ShieldCheck size={16} />
                  ) : (
                    <Server size={16} />
                  )}
                </span>
                <div>
                  <strong>
                    {entry.action === 'system.storage.config.update'
                      ? '保存存储配置'
                      : entry.action === 'system.storage.connection.test'
                        ? '执行连通性检测'
                        : entry.action}
                  </strong>
                  <p>
                    {entry.after?.endpoint
                      ? String(entry.after.endpoint)
                      : entry.after?.message
                        ? String(entry.after.message)
                        : '配置摘要已记录'}
                  </p>
                </div>
                <time>{formatDate(entry.createdAt)}</time>
              </article>
            ))
          ) : (
            <div className="empty-state compact">
              <LockKeyhole size={22} />
              <p>
                {historyQuery.isLoading
                  ? '正在加载审计摘要…'
                  : '当前用途还没有配置或检测记录。'}
              </p>
            </div>
          )}
        </div>
      </section>
    </Page>
  );
}
