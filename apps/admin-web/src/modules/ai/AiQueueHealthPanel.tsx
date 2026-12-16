import { useQuery } from '@tanstack/react-query';
import { Activity, AlertTriangle, CheckCircle2, Clock3, Users } from 'lucide-react';
import { useAuth } from '../../AuthContext';
import { getAiQueueHealth } from '../../api/modules/ai';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import './aiOperations.css';

function duration(value?: number | null) {
  if (value === undefined || value === null) return '—';
  if (value < 1000) return `${value} ms`;
  if (value < 60_000) return `${Math.round(value / 1000)} 秒`;
  if (value < 3_600_000) return `${Math.round(value / 60_000)} 分钟`;
  return `${(value / 3_600_000).toFixed(1)} 小时`;
}

export function AiQueueHealthPanel() {
  const auth = useAuth();
  const isSuperAdmin = auth.roles.some(
    (role) => role.roleKey === 'platform_super_admin',
  );
  const health = useQuery({
    queryKey: ['ai-workflow-queue-health', auth.activeContext],
    queryFn: () => getAiQueueHealth(auth.activeContext),
    enabled: isSuperAdmin,
    refetchInterval: 15_000,
    retry: 1,
  });

  if (!isSuperAdmin) return null;
  const data = health.data;
  const status = data?.status ?? 'degraded';

  return (
    <section className={`ai-queue-health is-${status}`}>
      <div className="ai-queue-health-heading">
        <div>
          <span className="ai-queue-health-kicker">Workflow Runtime</span>
          <h2>队列与 Worker 健康</h2>
        </div>
        <span className="ai-queue-health-status">
          {status === 'ok' ? (
            <CheckCircle2 size={16} />
          ) : (
            <AlertTriangle size={16} />
          )}
          {status === 'ok'
            ? '运行正常'
            : status === 'degraded'
              ? '需要关注'
              : '运行异常'}
        </span>
      </div>
      {health.error ? <ErrorBanner error={health.error} /> : null}
      {data?.queue?.error ? (
        <div className="ai-alert">Redis 队列不可用：{data.queue.error}</div>
      ) : null}
      <div className="ai-queue-health-grid">
        <div>
          <Activity size={16} />
          <span>Waiting / Active</span>
          <strong>
            {data?.queue?.waiting ?? '—'} / {data?.queue?.active ?? '—'}
          </strong>
        </div>
        <div>
          <Clock3 size={16} />
          <span>最老等待</span>
          <strong>{duration(data?.queue?.oldestWaitingAgeMs)}</strong>
        </div>
        <div>
          <Users size={16} />
          <span>在线 Worker</span>
          <strong>
            {data?.workers?.liveCount ?? '—'} / {data?.workers?.count ?? '—'}
          </strong>
        </div>
        <div>
          <AlertTriangle size={16} />
          <span>停滞运行</span>
          <strong>{data?.runs?.stale ?? '—'}</strong>
        </div>
      </div>
      <div className="ai-queue-health-footer">
        <span>Delayed {data?.queue?.delayed ?? '—'}</span>
        <span>Failed {data?.queue?.failed ?? '—'}</span>
        <span>
          最近心跳
          {data?.workers?.lastHeartbeatAt
            ? ` ${new Date(data.workers.lastHeartbeatAt).toLocaleTimeString('zh-CN')}`
            : ' —'}
        </span>
        <span>15 秒自动刷新</span>
      </div>
    </section>
  );
}
