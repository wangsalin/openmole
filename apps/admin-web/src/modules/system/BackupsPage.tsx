import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArchiveRestore,
  Clock3,
  Database,
  Download,
  FileArchive,
  HardDrive,
  History,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { ReactNode, useEffect, useMemo, useState } from 'react';
import {
  downloadBackupRun,
  getBackupPolicy,
  getBackupRun,
  listBackupDrills,
  listBackupRuns,
  listRunDrills,
  recordBackupDrill,
  triggerBackup,
  updateBackupPolicy,
  verifyBackupRun,
} from '../../api/modules/backup';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { DangerConfirmDialog } from '../../shared/ui/DangerConfirmDialog';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { ExplicitSaveSection } from '../../shared/ui/ExplicitSaveSection';
import { FilterBar } from '../../shared/ui/FilterBar';
import { Page } from '../../shared/ui/Page';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { StatusTabs } from '../../shared/ui/StatusTabs';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import {
  BackupDrill,
  BackupDrillStage,
  BackupDrillStageKey,
  BackupDrillStageStatus,
  BackupPolicy,
  BackupTargetMode,
  BackupRun,
  BackupRunStatus,
  RecordBackupDrillInput,
  UpdateBackupPolicyInput,
} from '../../types/backup';

const PAGE_SIZE = 20;
const DRILL_STAGES: Array<{
  key: BackupDrillStageKey;
  label: string;
  description: string;
}> = [
  {
    key: 'temporary_write',
    label: '临时写入',
    description: '验证恢复目标可写且容量可用',
  },
  {
    key: 'read_back',
    label: '读回校验',
    description: '从临时目标读取数据库与对象数据',
  },
  {
    key: 'checksum',
    label: '校验和',
    description: '比对归档、数据库与对象校验和',
  },
  {
    key: 'target_database',
    label: '目标数据库',
    description: '确认独立恢复数据库可连接',
  },
  {
    key: 'restore_data',
    label: '恢复数据',
    description: '完成数据恢复并验证关键记录',
  },
];

const runStatusMeta: Record<
  string,
  { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' }
> = {
  queued: { label: '排队中', tone: 'warning' },
  running: { label: '运行中', tone: 'warning' },
  succeeded: { label: '已完成', tone: 'success' },
  failed: { label: '失败', tone: 'danger' },
};

const verificationMeta: Record<
  string,
  { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' }
> = {
  pending: { label: '待校验', tone: 'neutral' },
  passed: { label: '校验通过', tone: 'success' },
  failed: { label: '校验失败', tone: 'danger' },
};

const remoteUploadMeta: Record<
  string,
  { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' }
> = {
  pending: { label: '待上传', tone: 'warning' },
  skipped: { label: '仅本地', tone: 'neutral' },
  succeeded: { label: '远程已校验', tone: 'success' },
  failed: { label: '远程失败', tone: 'danger' },
};

const drillStatusMeta: Record<
  string,
  { label: string; tone: 'success' | 'danger' }
> = {
  passed: { label: '演练通过', tone: 'success' },
  failed: { label: '演练失败', tone: 'danger' },
};

interface PolicyDraft {
  enabled: boolean;
  targetMode: BackupTargetMode;
  intervalHours: string;
  retentionCount: string;
  includeDatabase: boolean;
  includeObjects: boolean;
  objectPrefix: string;
}

function toPolicyDraft(policy: BackupPolicy): PolicyDraft {
  return {
    enabled: policy.enabled,
    targetMode:
      policy.targetMode === 'object-storage' ? 'object-storage' : 'local',
    intervalHours: String(policy.intervalHours),
    retentionCount: String(policy.retentionCount),
    includeDatabase: policy.includeDatabase,
    includeObjects: policy.includeObjects,
    objectPrefix: policy.objectPrefix ?? '',
  };
}

function policyPayload(draft: PolicyDraft): UpdateBackupPolicyInput {
  return {
    enabled: draft.enabled,
    targetMode: draft.targetMode,
    intervalHours: Number(draft.intervalHours),
    retentionCount: Number(draft.retentionCount),
    includeDatabase: draft.includeDatabase,
    includeObjects: draft.includeObjects,
    objectPrefix: draft.objectPrefix.trim(),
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

function formatBytes(value?: number | null) {
  if (value === null || value === undefined) return '—';
  if (value < 1024) return `${value} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let next = value / 1024;
  let unit = units[0];
  for (let index = 1; index < units.length && next >= 1024; index += 1) {
    next /= 1024;
    unit = units[index];
  }
  return `${next.toFixed(next >= 10 ? 1 : 2)} ${unit}`;
}

function formatDuration(value?: number | null) {
  if (value === null || value === undefined) return '—';
  if (value < 1000) return `${value} ms`;
  const seconds = value / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)} 秒`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} 分 ${Math.round(seconds % 60)} 秒`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function Badge({
  tone,
  children,
}: {
  tone: 'neutral' | 'success' | 'warning' | 'danger';
  children: ReactNode;
}) {
  return <span className={`status-badge badge-${tone}`}>{children}</span>;
}

function SourceBadges({ run }: { run: BackupRun }) {
  return (
    <div className="backup-source-badges">
      {run.includeDatabase ? <Badge tone="neutral">PostgreSQL</Badge> : null}
      {run.includeObjects ? <Badge tone="neutral">MinIO</Badge> : null}
      {run.target === 'object-storage' ? (
        <Badge tone="neutral">远程对象存储</Badge>
      ) : null}
      {!run.includeDatabase && !run.includeObjects ? <span>—</span> : null}
    </div>
  );
}

function TriggerBackupDialog({
  open,
  defaults,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  defaults: {
    includeDatabase: boolean;
    includeObjects: boolean;
    targetMode: BackupTargetMode;
  };
  pending: boolean;
  error?: unknown;
  onCancel(): void;
  onConfirm(input: { includeDatabase: boolean; includeObjects: boolean }): void;
}) {
  const [includeDatabase, setIncludeDatabase] = useState(defaults.includeDatabase);
  const [includeObjects, setIncludeObjects] = useState(defaults.includeObjects);

  useEffect(() => {
    if (!open) return;
    setIncludeDatabase(defaults.includeDatabase);
    setIncludeObjects(defaults.includeObjects);
  }, [defaults.includeDatabase, defaults.includeObjects, open]);

  if (!open) return null;
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="创建手动备份">
      <div className="modal-card backup-modal">
        <div className="modal-header">
          <div>
            <h3>创建手动备份</h3>
            <p>任务会进入后台队列，完成后可执行只读校验与恢复演练。</p>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭"
            disabled={pending}
            onClick={onCancel}
          >
            ×
          </button>
        </div>
        <div className="modal-body">
          {error ? <ErrorBanner error={error} /> : null}
          <div className="auth-read-only-note">
            本次归档目标：
            {defaults.targetMode === 'object-storage'
              ? '远程对象存储，上传后会执行远端 HEAD 校验；失败时保留本地归档并将任务标记为失败。'
              : '本地备份卷。'}
          </div>
          <label className="auth-toggle-card">
            <span>
              <strong>包含 PostgreSQL</strong>
              <small>生成 custom-format 数据库转储并记录 SHA-256。</small>
            </span>
            <input
              type="checkbox"
              checked={includeDatabase}
              disabled={pending}
              onChange={(event) => setIncludeDatabase(event.target.checked)}
            />
          </label>
          <label className="auth-toggle-card">
            <span>
              <strong>包含 MinIO 对象</strong>
              <small>按策略前缀归档对象并校验对象清单。</small>
            </span>
            <input
              type="checkbox"
              checked={includeObjects}
              disabled={pending}
              onChange={(event) => setIncludeObjects(event.target.checked)}
            />
          </label>
          {!includeDatabase && !includeObjects ? (
            <div className="auth-inline-error">至少选择一种备份源。</div>
          ) : null}
        </div>
        <div className="modal-footer">
          <button type="button" className="ghost-button" disabled={pending} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={pending || (!includeDatabase && !includeObjects)}
            onClick={() => onConfirm({ includeDatabase, includeObjects })}
          >
            {pending ? '提交中…' : '加入备份队列'}
          </button>
        </div>
      </div>
    </div>
  );
}

function localDateTime(date = new Date()) {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

function RecordDrillDialog({
  run,
  open,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  run: BackupRun;
  open: boolean;
  pending: boolean;
  error?: unknown;
  onCancel(): void;
  onConfirm(input: RecordBackupDrillInput): void;
}) {
  const [status, setStatus] = useState<'passed' | 'failed'>('passed');
  const [target, setTarget] = useState('isolated-restore');
  const [reportSha256, setReportSha256] = useState('');
  const [startedAt, setStartedAt] = useState(localDateTime(new Date(Date.now() - 60_000)));
  const [finishedAt, setFinishedAt] = useState(localDateTime());
  const [notes, setNotes] = useState('');
  const [stages, setStages] = useState<BackupDrillStage[]>(
    DRILL_STAGES.map(({ key }) => ({ key, status: 'passed' })),
  );

  useEffect(() => {
    if (!open) return;
    setStatus('passed');
    setTarget('isolated-restore');
    setReportSha256('');
    setStartedAt(localDateTime(new Date(Date.now() - 60_000)));
    setFinishedAt(localDateTime());
    setNotes('');
    setStages(DRILL_STAGES.map(({ key }) => ({ key, status: 'passed' })));
  }, [open, run.id]);

  if (!open) return null;
  const validSha = /^[a-f0-9]{64}$/i.test(reportSha256.trim());
  const validRange = Boolean(startedAt && finishedAt && startedAt <= finishedAt);
  const allStagesPassed = stages.every((stage) => stage.status === 'passed');
  const valid = Boolean(
    target.trim() &&
      validSha &&
      validRange &&
      (status !== 'passed' || allStagesPassed),
  );

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="记录恢复演练">
      <div className="modal-card backup-modal backup-drill-modal">
        <div className="modal-header">
          <div>
            <h3>记录恢复演练</h3>
            <p>关联备份 {run.id.slice(0, 10)}，报告哈希用于幂等去重。</p>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭"
            disabled={pending}
            onClick={onCancel}
          >
            ×
          </button>
        </div>
        <div className="modal-body">
          {error ? <ErrorBanner error={error} /> : null}
          <div className="backup-form-grid">
            <label className="modal-field">
              <span>演练结果 *</span>
              <select
                value={status}
                disabled={pending}
                onChange={(event) => setStatus(event.target.value as 'passed' | 'failed')}
              >
                <option value="passed">通过</option>
                <option value="failed">失败</option>
              </select>
            </label>
            <label className="modal-field">
              <span>恢复目标 *</span>
              <input
                value={target}
                disabled={pending}
                maxLength={120}
                onChange={(event) => setTarget(event.target.value)}
              />
            </label>
            <label className="modal-field">
              <span>开始时间 *</span>
              <input
                type="datetime-local"
                value={startedAt}
                disabled={pending}
                onChange={(event) => setStartedAt(event.target.value)}
              />
            </label>
            <label className="modal-field">
              <span>完成时间 *</span>
              <input
                type="datetime-local"
                value={finishedAt}
                disabled={pending}
                onChange={(event) => setFinishedAt(event.target.value)}
              />
            </label>
          </div>
          <label className="modal-field">
            <span>恢复报告 SHA-256 *</span>
            <input
              value={reportSha256}
              disabled={pending}
              placeholder="64 位十六进制摘要"
              onChange={(event) => setReportSha256(event.target.value)}
            />
            {reportSha256 && !validSha ? (
              <small className="field-help">请输入完整的 64 位十六进制 SHA-256。</small>
            ) : null}
          </label>
          <fieldset className="backup-drill-stages">
            <legend>恢复阶段</legend>
            {DRILL_STAGES.map((definition) => {
              const stage = stages.find((item) => item.key === definition.key)!;
              return (
                <label key={definition.key}>
                  <span>
                    <strong>{definition.label}</strong>
                    <small>{definition.description}</small>
                  </span>
                  <select
                    value={stage.status}
                    disabled={pending}
                    onChange={(event) =>
                      setStages((current) =>
                        current.map((item) =>
                          item.key === definition.key
                            ? {
                                ...item,
                                status: event.target.value as BackupDrillStageStatus,
                              }
                            : item,
                        ),
                      )
                    }
                  >
                    <option value="passed">通过</option>
                    <option value="failed">失败</option>
                    <option value="skipped">跳过</option>
                  </select>
                </label>
              );
            })}
          </fieldset>
          <label className="modal-field">
            <span>备注</span>
            <textarea
              rows={3}
              value={notes}
              maxLength={2000}
              disabled={pending}
              placeholder="记录恢复耗时、目标环境或异常说明"
              onChange={(event) => setNotes(event.target.value)}
            />
          </label>
          {!validRange ? <div className="auth-inline-error">完成时间不能早于开始时间。</div> : null}
          {status === 'passed' && !allStagesPassed ? (
            <div className="auth-inline-error">“通过”演练要求五个恢复阶段全部通过。</div>
          ) : null}
        </div>
        <div className="modal-footer">
          <button type="button" className="ghost-button" disabled={pending} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={pending || !valid}
            onClick={() =>
              onConfirm({
                status,
                target: target.trim(),
                reportSha256: reportSha256.trim().toLowerCase(),
                startedAt: new Date(startedAt).toISOString(),
                finishedAt: new Date(finishedAt).toISOString(),
                stages,
                notes: notes.trim() || undefined,
              })
            }
          >
            {pending ? '记录中…' : '保存演练记录'}
          </button>
        </div>
      </div>
    </div>
  );
}

function DrillList({
  drills,
  loading,
  emptyText = '暂无恢复演练记录。',
}: {
  drills: BackupDrill[];
  loading?: boolean;
  emptyText?: string;
}) {
  if (loading) return <div className="empty-state">正在加载恢复演练…</div>;
  if (!drills.length) return <div className="empty-state">{emptyText}</div>;
  return (
    <div className="backup-drill-list">
      {drills.map((drill) => {
        const meta = drillStatusMeta[drill.status] ?? {
          label: drill.status,
          tone: 'danger' as const,
        };
        return (
          <article key={drill.id}>
            <header>
              <div>
                <Badge tone={meta.tone}>{meta.label}</Badge>
                <strong>{drill.target}</strong>
              </div>
              <span>{formatDate(drill.createdAt)}</span>
            </header>
            <div className="backup-drill-stage-summary">
              {drill.stages.map((stage) => (
                <span
                  key={stage.key}
                  className={`backup-stage-chip is-${stage.status}`}
                  title={stage.message}
                >
                  {stage.key}
                </span>
              ))}
            </div>
            <dl>
              <dt>耗时</dt>
              <dd>{formatDuration(drill.durationMs)}</dd>
              <dt>报告 SHA-256</dt>
              <dd>
                <code>{drill.reportSha256.slice(0, 16)}…</code>
              </dd>
              <dt>备注</dt>
              <dd>{drill.notes || '—'}</dd>
            </dl>
          </article>
        );
      })}
    </div>
  );
}

function BackupRunDrawer({
  runId,
  onClose,
  canRun,
  onChanged,
}: {
  runId: string;
  onClose(): void;
  canRun: boolean;
  onChanged(message: string): void;
}) {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const [drillPage, setDrillPage] = useState(1);
  const [recordOpen, setRecordOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'verify' | 'download'>();
  const runQuery = useQuery({
    queryKey: [
      'backup-run',
      auth.activeContext?.appId,
      auth.activeContext?.tenantId,
      runId,
    ],
    queryFn: ({ signal }) => getBackupRun(runId, auth.activeContext, signal),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'queued' || status === 'running' ? 3_000 : false;
    },
  });
  const drillsQuery = useQuery({
    queryKey: ['backup-run-drills', runId, drillPage],
    queryFn: ({ signal }) =>
      listRunDrills(
        runId,
        { page: drillPage, pageSize: 10 },
        auth.activeContext,
        signal,
      ),
  });
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['backup-runs'] }),
      queryClient.invalidateQueries({ queryKey: ['backup-run', runId] }),
      queryClient.invalidateQueries({ queryKey: ['backup-drills'] }),
      queryClient.invalidateQueries({ queryKey: ['backup-run-drills', runId] }),
    ]);
  };
  const verify = useMutation({
    mutationFn: () => verifyBackupRun(runId, auth.activeContext),
    onSuccess: async () => {
      setConfirmAction(undefined);
      onChanged('备份归档校验通过');
      await refresh();
    },
  });
  const recordDrill = useMutation({
    mutationFn: (input: RecordBackupDrillInput) =>
      recordBackupDrill(runId, input, auth.activeContext),
    onSuccess: async () => {
      setRecordOpen(false);
      onChanged('恢复演练记录已保存');
      await refresh();
    },
  });
  const download = useMutation({
    mutationFn: () => downloadBackupRun(runId, auth.activeContext),
    onSuccess: ({ blob, filename }) => {
      downloadBlob(blob, filename);
      setConfirmAction(undefined);
      onChanged('备份归档已开始下载');
    },
  });

  const run = runQuery.data;
  const status = run ? runStatusMeta[run.status] : undefined;
  const verification = run ? verificationMeta[run.verificationStatus] : undefined;

  return (
    <>
      <DrawerFrame
        title="备份运行详情"
        subtitle={run?.archiveFileName ?? runId}
        onClose={onClose}
        panelClassName="drawer-panel backup-drawer"
      >
        {runQuery.error ? <ErrorBanner error={runQuery.error} /> : null}
        {!run && runQuery.isLoading ? (
          <div className="empty-state">正在加载备份详情…</div>
        ) : run ? (
          <div className="backup-drawer-body">
            <div className="backup-detail-hero">
              <FileArchive size={28} />
              <div>
                <strong>{run.archiveFileName || '归档尚未生成'}</strong>
                <span>
                  {status ? <Badge tone={status.tone}>{status.label}</Badge> : null}
                  {verification ? (
                    <Badge tone={verification.tone}>{verification.label}</Badge>
                  ) : null}
                </span>
              </div>
            </div>
            <dl className="backup-detail-grid">
              <div>
                <dt>运行 ID</dt>
                <dd>
                  <code>{run.id}</code>
                </dd>
              </div>
              <div>
                <dt>触发方式</dt>
                <dd>{run.trigger === 'manual' ? '手动' : '定时'}</dd>
              </div>
              <div>
                <dt>备份目标</dt>
                <dd>
                  {run.target === 'object-storage'
                    ? '远程对象存储'
                    : '本地备份卷'}
                </dd>
              </div>
              <div>
                <dt>远程上传</dt>
                <dd>
                  {remoteUploadMeta[run.remoteUploadStatus]?.label ??
                    run.remoteUploadStatus}
                </dd>
              </div>
              <div>
                <dt>对象前缀</dt>
                <dd>{run.objectPrefix || '全部对象'}</dd>
              </div>
              <div>
                <dt>创建时间</dt>
                <dd>{formatDate(run.createdAt)}</dd>
              </div>
              <div>
                <dt>完成时间</dt>
                <dd>{formatDate(run.finishedAt)}</dd>
              </div>
              <div>
                <dt>归档大小</dt>
                <dd>{formatBytes(run.sizeBytes)}</dd>
              </div>
              <div>
                <dt>对象数量</dt>
                <dd>{run.objectCount ?? '—'}</dd>
              </div>
              <div>
                <dt>运行耗时</dt>
                <dd>{formatDuration(run.durationMs)}</dd>
              </div>
              <div>
                <dt>保留至</dt>
                <dd>{formatDate(run.retentionExpiresAt)}</dd>
              </div>
              <div>
                <dt>远程上传时间</dt>
                <dd>{formatDate(run.remoteUploadedAt)}</dd>
              </div>
              {run.remoteObjectKey ? (
                <div className="backup-detail-wide">
                  <dt>远程对象键</dt>
                  <dd>
                    <code>{run.remoteObjectKey}</code>
                  </dd>
                </div>
              ) : null}
              <div className="backup-detail-wide">
                <dt>归档 SHA-256</dt>
                <dd>
                  <code>{run.sha256 || '—'}</code>
                </dd>
              </div>
              {run.verificationMessage ? (
                <div className="backup-detail-wide">
                  <dt>校验说明</dt>
                  <dd>{run.verificationMessage}</dd>
                </div>
              ) : null}
              {run.errorMessage ? (
                <div className="backup-detail-wide backup-detail-error">
                  <dt>失败原因</dt>
                  <dd>{run.errorMessage}</dd>
                </div>
              ) : null}
              {run.remoteUploadError ? (
                <div className="backup-detail-wide backup-detail-error">
                  <dt>远程上传失败原因</dt>
                  <dd>{run.remoteUploadError}</dd>
                </div>
              ) : null}
            </dl>

            <div className="backup-drawer-actions">
              <button
                type="button"
                className="primary-button"
                disabled={!canRun || !run.downloadAvailable || run.verificationStatus === 'passed'}
                onClick={() => {
                  verify.reset();
                  setConfirmAction('verify');
                }}
              >
                <ShieldCheck size={16} />
                只读校验
              </button>
              <button
                type="button"
                className="ghost-button"
                disabled={!canRun || !run.downloadAvailable}
                onClick={() => {
                  download.reset();
                  setConfirmAction('download');
                }}
              >
                <Download size={16} />
                下载归档
              </button>
              <button
                type="button"
                className="ghost-button"
                disabled={!canRun || run.status !== 'succeeded'}
                onClick={() => {
                  recordDrill.reset();
                  setRecordOpen(true);
                }}
              >
                <RotateCcw size={16} />
                记录恢复演练
              </button>
            </div>

            <section className="backup-drill-section">
              <header>
                <div>
                  <h3>关联恢复演练</h3>
                  <p>每个恢复报告 SHA-256 只能登记一次。</p>
                </div>
                <span>{drillsQuery.data?.total ?? 0} 条</span>
              </header>
              {drillsQuery.error ? <ErrorBanner error={drillsQuery.error} /> : null}
              <DrillList
                drills={drillsQuery.data?.items ?? []}
                loading={drillsQuery.isLoading}
              />
              {drillsQuery.data ? (
                <PaginationBar
                  page={drillsQuery.data.page}
                  pageSize={10}
                  itemCount={drillsQuery.data.items.length}
                  onPageChange={setDrillPage}
                  disablePrev={drillPage <= 1}
                  disableNext={!drillsQuery.data.hasMore}
                  showCount
                />
              ) : null}
            </section>
          </div>
        ) : null}
      </DrawerFrame>

      {run ? (
        <RecordDrillDialog
          run={run}
          open={recordOpen}
          pending={recordDrill.isPending}
          error={recordDrill.error}
          onCancel={() => setRecordOpen(false)}
          onConfirm={(input) => recordDrill.mutate(input)}
        />
      ) : null}
      <DangerConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction === 'download' ? '下载备份归档' : '执行只读校验'}
        description={
          confirmAction === 'download'
            ? '归档可能包含数据库与对象存储数据。请确认下载设备与保存位置符合数据保护要求。'
            : '校验会读取归档、数据库转储与对象清单并核对 SHA-256，不会覆盖当前生产数据。'
        }
        confirmLabel={confirmAction === 'download' ? '确认下载' : '开始校验'}
        tone="primary"
        pending={verify.isPending || download.isPending}
        error={verify.error ?? download.error}
        onCancel={() => {
          verify.reset();
          download.reset();
          setConfirmAction(undefined);
        }}
        onConfirm={() => {
          if (confirmAction === 'verify') verify.mutate();
          if (confirmAction === 'download') download.mutate();
        }}
      />
    </>
  );
}

export function BackupsPage() {
  const auth = useAuth();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const canRun = permissions.can('system.backup.run');
  const canUpdate = permissions.can('system.backup.update');
  const [draft, setDraft] = useState<PolicyDraft>();
  const [policySaved, setPolicySaved] = useState(false);
  const [runDraftFilters, setRunDraftFilters] = useState<Record<string, string>>({});
  const [runFilters, setRunFilters] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<BackupRunStatus | 'all'>('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [selectedRunId, setSelectedRunId] = useState<string>();
  const [triggerOpen, setTriggerOpen] = useState(false);
  const [toast, setToast] = useState<string>();
  const [drillStatus, setDrillStatus] = useState('');
  const [drillPage, setDrillPage] = useState(1);

  const policyQuery = useQuery({
    queryKey: ['backup-policy', auth.activeContext?.appId, auth.activeContext?.tenantId],
    queryFn: ({ signal }) => getBackupPolicy(auth.activeContext, signal),
  });
  const runsQuery = useQuery({
    queryKey: [
      'backup-runs',
      auth.activeContext?.appId,
      auth.activeContext?.tenantId,
      runFilters,
      status,
      page,
      pageSize,
    ],
    queryFn: ({ signal }) =>
      listBackupRuns(
        {
          ...runFilters,
          status: status === 'all' ? undefined : status,
          page,
          pageSize,
        },
        auth.activeContext,
        signal,
      ),
    refetchInterval: (query) =>
      query.state.data?.items.some(
        (run) => run.status === 'queued' || run.status === 'running',
      )
        ? 5_000
        : false,
  });
  const drillsQuery = useQuery({
    queryKey: [
      'backup-drills',
      auth.activeContext?.appId,
      auth.activeContext?.tenantId,
      drillStatus,
      drillPage,
    ],
    queryFn: ({ signal }) =>
      listBackupDrills(
        {
          status: drillStatus || undefined,
          page: drillPage,
          pageSize: 10,
        },
        auth.activeContext,
        signal,
      ),
  });

  useEffect(() => {
    if (policyQuery.data) setDraft(toPolicyDraft(policyQuery.data));
  }, [policyQuery.data]);

  const baseline = policyQuery.data ? toPolicyDraft(policyQuery.data) : undefined;
  const policyDirty = Boolean(
    draft && baseline && JSON.stringify(draft) !== JSON.stringify(baseline),
  );
  const interval = Number(draft?.intervalHours);
  const retention = Number(draft?.retentionCount);
  const policyInvalid = Boolean(
    draft &&
      (!Number.isInteger(interval) || interval < 1 || interval > 168 ||
        !Number.isInteger(retention) || retention < 1 || retention > 90 ||
        (!draft.includeDatabase && !draft.includeObjects) ||
        (draft.objectPrefix && !/^[A-Za-z0-9._/-]*$/.test(draft.objectPrefix))),
  );
  const policyDefaults = {
    includeDatabase: policyQuery.data?.includeDatabase ?? true,
    includeObjects: policyQuery.data?.includeObjects ?? true,
    targetMode:
      policyQuery.data?.targetMode === 'object-storage'
        ? ('object-storage' as const)
        : ('local' as const),
  };

  const savePolicy = useMutation({
    mutationFn: (input: UpdateBackupPolicyInput) =>
      updateBackupPolicy(input, auth.activeContext),
    onSuccess: (policy) => {
      queryClient.setQueryData(
        ['backup-policy', auth.activeContext?.appId, auth.activeContext?.tenantId],
        policy,
      );
      setDraft(toPolicyDraft(policy));
      setPolicySaved(true);
    },
  });
  const trigger = useMutation({
    mutationFn: (input: { includeDatabase: boolean; includeObjects: boolean }) =>
      triggerBackup(input, auth.activeContext),
    onSuccess: async (run) => {
      setTriggerOpen(false);
      setToast(`备份任务 ${run.id.slice(0, 10)} 已加入队列`);
      setSelectedRunId(run.id);
      await queryClient.invalidateQueries({ queryKey: ['backup-runs'] });
    },
  });

  const runRows = runsQuery.data?.items ?? [];
  const policyStatus = useMemo(() => {
    if (!policyQuery.data?.enabled) return { label: '定时备份未启用', tone: 'neutral' as const };
    if (policyQuery.data.nextRunAt && new Date(policyQuery.data.nextRunAt) < new Date()) {
      return { label: '计划待调度', tone: 'warning' as const };
    }
    return { label: '定时备份已启用', tone: 'success' as const };
  }, [policyQuery.data]);

  return (
    <Page
      title="备份与恢复"
      description="管理 PostgreSQL 与对象存储归档、完整性校验、保留策略及恢复演练记录。高风险操作需要对应权限。"
      right={
        <div className="page-action-row">
          <button
            type="button"
            className="ghost-button"
            disabled={runsQuery.isFetching || drillsQuery.isFetching}
            onClick={() => {
              void policyQuery.refetch();
              void runsQuery.refetch();
              void drillsQuery.refetch();
            }}
          >
            <RefreshCw size={16} />
            {runsQuery.isFetching ? '刷新中' : '刷新'}
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={!canRun}
            onClick={() => {
              trigger.reset();
              setTriggerOpen(true);
            }}
          >
            <Play size={16} />
            立即备份
          </button>
        </div>
      }
    >
      {toast ? <SuccessBanner message={toast} onClose={() => setToast(undefined)} /> : null}
      {!canRun || !canUpdate ? (
        <div className="auth-read-only-note">
          {!canRun && !canUpdate
            ? '当前账号可查看备份状态，但缺少运行备份、校验、下载、恢复演练及修改策略权限。'
            : !canRun
              ? '当前账号可查看备份与修改策略，但缺少运行备份、校验、下载和记录恢复演练权限。'
              : '当前账号可查看备份与运行操作，但缺少修改备份策略权限。'}
        </div>
      ) : null}

      <section className="backup-overview-grid" aria-label="备份概览">
        <article className="panel backup-overview-card">
          <span className="backup-overview-icon"><Clock3 size={18} /></span>
          <div>
            <span>调度状态</span>
            <strong>{policyStatus.label}</strong>
            <small>下次运行：{formatDate(policyQuery.data?.nextRunAt)}</small>
          </div>
        </article>
        <article className="panel backup-overview-card">
          <span className="backup-overview-icon"><HardDrive size={18} /></span>
          <div>
            <span>保留策略</span>
            <strong>{policyQuery.data?.retentionCount ?? '—'} 份归档</strong>
            <small>每 {policyQuery.data?.intervalHours ?? '—'} 小时创建</small>
          </div>
        </article>
        <article className="panel backup-overview-card">
          <span className="backup-overview-icon"><Database size={18} /></span>
          <div>
            <span>数据源</span>
            <strong>
              {[policyQuery.data?.includeDatabase && 'PostgreSQL', policyQuery.data?.includeObjects && 'MinIO']
                .filter(Boolean)
                .join(' + ') || '未选择'}
            </strong>
            <small>
              目标：
              {policyQuery.data?.targetMode === 'object-storage'
                ? '远程对象存储'
                : '本地备份卷'}
              {' · '}
              对象前缀：{policyQuery.data?.objectPrefix || '全部'}
            </small>
          </div>
        </article>
        <article className="panel backup-overview-card">
          <span className="backup-overview-icon"><ArchiveRestore size={18} /></span>
          <div>
            <span>恢复演练</span>
            <strong>{drillsQuery.data?.total ?? '—'} 条记录</strong>
            <small>通过演练需完成全部五个阶段</small>
          </div>
        </article>
      </section>

      {policyQuery.error ? <ErrorBanner error={policyQuery.error} /> : null}
      {draft && baseline ? (
        <ExplicitSaveSection
          title="备份策略"
          description="策略为平台全局配置。保存后会重新计算下次调度时间，现有归档不会被立即删除。"
          dirty={policyDirty}
          saving={savePolicy.isPending}
          disabled={!canUpdate || policyInvalid}
          saveLabel="保存策略"
          onSave={() => savePolicy.mutate(policyPayload(draft))}
          onReset={() => {
            setDraft(baseline);
            setPolicySaved(false);
          }}
          error={savePolicy.error}
          savedMessage={policySaved ? '备份策略已保存，调度时间已更新' : undefined}
          onClearSaved={() => setPolicySaved(false)}
        >
          <div className="backup-policy-form">
            <label className="auth-toggle-card">
              <span>
                <strong>启用定时备份</strong>
                <small>后台每分钟检查一次到期任务，不会并发执行多份备份。</small>
              </span>
              <input
                type="checkbox"
                checked={draft.enabled}
                disabled={!canUpdate}
                onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })}
              />
            </label>
            <label>
              <span>备份目标</span>
              <select
                value={draft.targetMode}
                disabled={!canUpdate}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    targetMode: event.target.value as BackupTargetMode,
                  })
                }
              >
                <option value="local">本地备份卷</option>
                <option value="object-storage">
                  远程对象存储（backup 用途）
                </option>
              </select>
              <small className="field-help">
                远程目标使用“系统设置 → 对象存储”中 backup 用途的已启用配置。
              </small>
            </label>
            <label>
              <span>运行间隔（小时）</span>
              <input
                type="number"
                min={1}
                max={168}
                value={draft.intervalHours}
                disabled={!canUpdate}
                onChange={(event) => setDraft({ ...draft, intervalHours: event.target.value })}
              />
              <small className="field-help">范围 1–168 小时。</small>
            </label>
            <label>
              <span>保留数量</span>
              <input
                type="number"
                min={1}
                max={90}
                value={draft.retentionCount}
                disabled={!canUpdate}
                onChange={(event) => setDraft({ ...draft, retentionCount: event.target.value })}
              />
              <small className="field-help">范围 1–90 份，超出后清理最旧归档。</small>
            </label>
            <label>
              <span>对象前缀</span>
              <input
                value={draft.objectPrefix}
                disabled={!canUpdate}
                placeholder="留空表示全部对象"
                onChange={(event) => setDraft({ ...draft, objectPrefix: event.target.value })}
              />
              <small className="field-help">仅允许字母、数字、点、下划线、斜杠和短横线。</small>
            </label>
            <div className="backup-policy-source-grid">
              <label className="auth-toggle-card">
                <span>
                  <strong>PostgreSQL</strong>
                  <small>生成 custom-format 转储。</small>
                </span>
                <input
                  type="checkbox"
                  checked={draft.includeDatabase}
                  disabled={!canUpdate}
                  onChange={(event) => setDraft({ ...draft, includeDatabase: event.target.checked })}
                />
              </label>
              <label className="auth-toggle-card">
                <span>
                  <strong>MinIO 对象</strong>
                  <small>归档对象与对象清单。</small>
                </span>
                <input
                  type="checkbox"
                  checked={draft.includeObjects}
                  disabled={!canUpdate}
                  onChange={(event) => setDraft({ ...draft, includeObjects: event.target.checked })}
                />
              </label>
            </div>
            {policyInvalid ? (
              <div className="auth-inline-error">
                请检查数值范围、对象前缀，并至少保留一种备份源。
              </div>
            ) : null}
          </div>
        </ExplicitSaveSection>
      ) : (
        <div className="empty-state">正在加载备份策略…</div>
      )}

      <section className="panel backup-runs-panel">
        <header className="backup-section-header">
          <div>
            <h2>备份运行记录</h2>
            <p>查看任务状态、归档完整性并进入恢复演练。</p>
          </div>
          <Badge tone={policyStatus.tone}>{policyStatus.label}</Badge>
        </header>
        <StatusTabs
          tabs={[
            { key: 'all', label: '全部' },
            { key: 'queued', label: '排队中', tone: 'warning' },
            { key: 'running', label: '运行中', tone: 'warning' },
            { key: 'succeeded', label: '已完成', tone: 'success' },
            { key: 'failed', label: '失败', tone: 'danger' },
          ]}
          activeKey={status}
          onChange={(next) => {
            setStatus(next as BackupRunStatus | 'all');
            setPage(1);
          }}
          ariaLabel="备份状态筛选"
        />
        <FilterBar
          fields={[
            {
              key: 'search',
              label: '搜索',
              placeholder: '运行 ID 或归档文件名',
            },
            {
              key: 'trigger',
              label: '触发方式',
              type: 'select',
              options: [
                { label: '手动', value: 'manual' },
                { label: '定时', value: 'schedule' },
              ],
            },
          ]}
          values={runDraftFilters}
          onChange={setRunDraftFilters}
          onApply={() => {
            setRunFilters(
              Object.fromEntries(
                Object.entries(runDraftFilters).filter(([, value]) => value.trim()),
              ),
            );
            setPage(1);
          }}
          onReset={() => {
            setRunDraftFilters({});
            setRunFilters({});
            setPage(1);
          }}
        />
        {runsQuery.error ? <ErrorBanner error={runsQuery.error} /> : null}
        {runsQuery.isLoading ? (
          <div className="empty-state">正在加载备份运行记录…</div>
        ) : runRows.length ? (
          <div className="table-wrap">
            <table className="backup-runs-table">
              <thead>
                <tr>
                  <th>运行</th>
                  <th>状态</th>
                  <th>数据源</th>
                  <th>目标</th>
                  <th>创建 / 完成</th>
                  <th>归档</th>
                  <th>校验</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {runRows.map((run) => {
                  const runMeta = runStatusMeta[run.status] ?? {
                    label: run.status,
                    tone: 'neutral' as const,
                  };
                  const verifyMeta = verificationMeta[run.verificationStatus] ?? {
                    label: run.verificationStatus,
                    tone: 'neutral' as const,
                  };
                  const remoteMeta = remoteUploadMeta[run.remoteUploadStatus] ?? {
                    label: run.remoteUploadStatus,
                    tone: 'neutral' as const,
                  };
                  return (
                    <tr key={run.id}>
                      <td data-label="运行">
                        <button
                          type="button"
                          className="backup-run-link"
                          onClick={() => setSelectedRunId(run.id)}
                        >
                          <strong>{run.id.slice(0, 12)}</strong>
                          <small>{run.trigger === 'manual' ? '手动触发' : '定时触发'}</small>
                        </button>
                      </td>
                      <td data-label="状态">
                        <Badge tone={runMeta.tone}>{runMeta.label}</Badge>
                      </td>
                      <td data-label="数据源"><SourceBadges run={run} /></td>
                      <td data-label="目标">
                        <Badge tone={remoteMeta.tone}>{remoteMeta.label}</Badge>
                        <small className="auth-cell-note">
                          {run.target === 'object-storage'
                            ? run.remoteObjectKey || '对象键待生成'
                            : '本地备份卷'}
                        </small>
                      </td>
                      <td data-label="创建 / 完成">
                        <span>{formatDate(run.createdAt)}</span>
                        <small className="auth-cell-note">完成 {formatDate(run.finishedAt)}</small>
                      </td>
                      <td data-label="归档">
                        <span>{formatBytes(run.sizeBytes)}</span>
                        <small className="auth-cell-note">
                          {run.objectCount === null || run.objectCount === undefined
                            ? '对象数 —'
                            : `${run.objectCount} 个对象`}
                        </small>
                      </td>
                      <td data-label="校验">
                        <Badge tone={verifyMeta.tone}>{verifyMeta.label}</Badge>
                      </td>
                      <td data-label="操作">
                        <div className="table-actions">
                          <button type="button" onClick={() => setSelectedRunId(run.id)}>
                            详情
                          </button>
                          {run.downloadAvailable ? (
                            <button
                              type="button"
                              onClick={() => setSelectedRunId(run.id)}
                            >
                              归档
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">当前筛选条件下没有备份运行记录。</div>
        )}
        <PaginationBar
          page={runsQuery.data?.page ?? page}
          pageSize={pageSize}
          pageSizeOptions={[10, 20, 50]}
          itemCount={runRows.length}
          showCount
          disablePrev={page <= 1}
          disableNext={runsQuery.data?.hasMore === false}
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next);
            setPage(1);
          }}
        />
      </section>

      <section className="panel backup-history-panel">
        <header className="backup-section-header">
          <div>
            <h2>恢复演练历史</h2>
            <p>独立恢复目标、报告哈希与五个恢复阶段共同构成可审计的演练证据。</p>
          </div>
          <div className="backup-history-filter">
            <History size={16} />
            <select
              value={drillStatus}
              onChange={(event) => {
                setDrillStatus(event.target.value);
                setDrillPage(1);
              }}
            >
              <option value="">全部结果</option>
              <option value="passed">通过</option>
              <option value="failed">失败</option>
            </select>
          </div>
        </header>
        {drillsQuery.error ? <ErrorBanner error={drillsQuery.error} /> : null}
        <DrillList
          drills={drillsQuery.data?.items ?? []}
          loading={drillsQuery.isLoading}
        />
        <PaginationBar
          page={drillsQuery.data?.page ?? drillPage}
          pageSize={10}
          itemCount={drillsQuery.data?.items.length}
          onPageChange={setDrillPage}
          disablePrev={drillPage <= 1}
          disableNext={drillsQuery.data?.hasMore === false}
          showCount
        />
      </section>

      <TriggerBackupDialog
        open={triggerOpen}
        defaults={policyDefaults}
        pending={trigger.isPending}
        error={trigger.error}
        onCancel={() => setTriggerOpen(false)}
        onConfirm={(input) => trigger.mutate(input)}
      />
      {selectedRunId ? (
        <BackupRunDrawer
          runId={selectedRunId}
          canRun={canRun}
          onChanged={setToast}
          onClose={() => setSelectedRunId(undefined)}
        />
      ) : null}
    </Page>
  );
}
