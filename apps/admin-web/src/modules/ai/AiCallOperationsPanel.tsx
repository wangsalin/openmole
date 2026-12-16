import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  CheckCircle2,
  CircleDollarSign,
  MessageSquareText,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../../AuthContext';
import {
  getAiCallOperations,
  noteAiCall,
  refundAiCall,
  retryAiCall,
  reviewAiCall,
  writeOffAiCall,
} from '../../api/modules/ai';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { AiCall, AiCallOperation } from '../../types/ai';
import './aiOperations.css';

type ReviewStatus = 'open' | 'investigating' | 'resolved' | 'ignored';

interface ActionInput {
  kind: 'retry' | 'refund' | 'writeOff' | 'review' | 'note';
  idempotencyKey: string;
  note: string;
  points: number;
  reviewStatus: ReviewStatus;
}

const operationLabels: Record<string, string> = {
  retry: '人工重试',
  refund: '点数退款',
  write_off: '异常写平',
  review: '人工标记',
  note: '处理备注',
};

const reviewLabels: Record<string, string> = {
  open: '待处理',
  investigating: '处理中',
  resolved: '已解决',
  ignored: '已忽略',
};

function idempotencyKey() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `ai-call-action:${crypto.randomUUID()}`;
  }
  return `ai-call-action:${Date.now()}:${Math.random().toString(36).slice(2)}`;
}

function timeText(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
}

function OperationRow({ operation }: { operation: AiCallOperation }) {
  return (
    <li className={`ai-operation-item is-${operation.status}`}>
      <div className="ai-operation-marker" aria-hidden="true" />
      <div>
        <div className="ai-operation-heading">
          <strong>{operationLabels[operation.type] ?? operation.type}</strong>
          <span>{timeText(operation.createdAt)}</span>
        </div>
        <div className="ai-operation-meta">
          <span className={`ai-badge ${operation.status === 'failed' ? 'danger' : ''}`}>
            {operation.status === 'succeeded'
              ? '已完成'
              : operation.status === 'failed'
                ? '失败'
                : '处理中'}
          </span>
          {operation.reviewStatus ? (
            <span className="ai-operation-review">
              {reviewLabels[operation.reviewStatus] ?? operation.reviewStatus}
            </span>
          ) : null}
          {operation.points ? <span>退款 {operation.points} 点</span> : null}
        </div>
        {operation.note ? <p>{operation.note}</p> : null}
        {operation.errorMessage ? (
          <p className="ai-error">{operation.errorMessage}</p>
        ) : null}
        {operation.workflowRunId ? (
          <small>新运行：{operation.workflowRunId}</small>
        ) : null}
        {operation.walletTransactionId ? (
          <small>钱包流水：{operation.walletTransactionId}</small>
        ) : null}
      </div>
    </li>
  );
}

export function AiCallOperationsPanel({
  call,
  onChanged,
}: {
  call: AiCall;
  onChanged(): void;
}) {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const [actionKey, setActionKey] = useState(idempotencyKey);
  const [note, setNote] = useState('');
  const [points, setPoints] = useState(1);
  const [reviewStatus, setReviewStatus] = useState<ReviewStatus>('investigating');
  const operations = useQuery({
    queryKey: ['ai-call-operations', auth.activeContext, call.id],
    queryFn: () => getAiCallOperations(call.id, auth.activeContext),
  });
  const action = useMutation({
    mutationFn: async (input: ActionInput) => {
      if (input.kind === 'retry') {
        return retryAiCall(
          call.id,
          { idempotencyKey: input.idempotencyKey, note: input.note || undefined },
          auth.activeContext,
        );
      }
      if (input.kind === 'refund') {
        return refundAiCall(
          call.id,
          {
            idempotencyKey: input.idempotencyKey,
            points: input.points,
            note: input.note,
          },
          auth.activeContext,
        );
      }
      if (input.kind === 'writeOff') {
        return writeOffAiCall(
          call.id,
          { idempotencyKey: input.idempotencyKey, note: input.note },
          auth.activeContext,
        );
      }
      if (input.kind === 'review') {
        return reviewAiCall(
          call.id,
          {
            idempotencyKey: input.idempotencyKey,
            status: input.reviewStatus,
            note: input.note || undefined,
          },
          auth.activeContext,
        );
      }
      return noteAiCall(
        call.id,
        { idempotencyKey: input.idempotencyKey, note: input.note },
        auth.activeContext,
      );
    },
    onSuccess: async () => {
      setActionKey(idempotencyKey());
      setNote('');
      await queryClient.invalidateQueries({
        queryKey: ['ai-call-operations', auth.activeContext, call.id],
      });
      await queryClient.invalidateQueries({
        queryKey: ['ai-call', call.id],
      });
      onChanged();
    },
  });

  const submit = (
    kind: ActionInput['kind'],
    options?: { requireNote?: boolean },
  ) => {
    if (options?.requireNote && note.trim().length < 2) return;
    action.mutate({
      kind,
      idempotencyKey: actionKey,
      note: note.trim(),
      points,
      reviewStatus,
    });
  };

  return (
    <section className="ai-operations-panel">
      <div className="ai-operations-title">
        <div>
          <h3>运营处置</h3>
          <p>重试、退款、写平与人工结论均写入不可变处置流水。</p>
        </div>
        {operations.data ? (
          <span className={`ai-review-state is-${operations.data.disposition.status}`}>
            {reviewLabels[operations.data.disposition.status] ??
              operations.data.disposition.status}
          </span>
        ) : null}
      </div>

      {operations.error ? <ErrorBanner error={operations.error} /> : null}
      {action.error ? <ErrorBanner error={action.error} /> : null}

      <div className="ai-operation-actions">
        {operations.data?.retryable ? (
          <button
            type="button"
            className="ghost-button"
            disabled={action.isPending}
            onClick={() => submit('retry')}
          >
            <RotateCcw size={15} />
            重试原工作流
          </button>
        ) : null}
        <button
          type="button"
          className="ghost-button"
          disabled={action.isPending}
          onClick={() => submit('writeOff', { requireNote: true })}
        >
          <ShieldCheck size={15} />
          写平异常
        </button>
        <button
          type="button"
          className="ghost-button"
          disabled={action.isPending || note.trim().length < 2}
          onClick={() => submit('note')}
        >
          <MessageSquareText size={15} />
          添加备注
        </button>
      </div>

      <div className="ai-operation-grid">
        <label>
          人工状态
          <select
            value={reviewStatus}
            onChange={(event) => setReviewStatus(event.target.value as ReviewStatus)}
          >
            <option value="open">待处理</option>
            <option value="investigating">处理中</option>
            <option value="resolved">已解决</option>
            <option value="ignored">已忽略</option>
          </select>
        </label>
        <button
          type="button"
          className="ghost-button"
          disabled={action.isPending}
          onClick={() => submit('review')}
        >
          <CheckCircle2 size={15} />
          保存标记
        </button>
        <label>
          退款点数
          <input
            type="number"
            min={1}
            max={1_000_000_000}
            value={points}
            onChange={(event) => setPoints(Math.max(1, Number(event.target.value)))}
          />
        </label>
        <button
          type="button"
          className="ghost-button"
          disabled={action.isPending || note.trim().length < 2 || !call.tenantId}
          onClick={() => submit('refund', { requireNote: true })}
        >
          <CircleDollarSign size={15} />
          退款到租户钱包
        </button>
      </div>
      <label className="ai-operation-note">
        处理说明
        <textarea
          rows={3}
          maxLength={1000}
          value={note}
          placeholder="退款与写平必须填写原因，备注内容会写入审计。"
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      {!call.tenantId ? (
        <p className="ai-operation-hint">
          <Ban size={14} />
          应用级调用没有租户钱包，不能执行点数退款。
        </p>
      ) : null}

      <div className="ai-operation-timeline">
        <h4>处置时间线</h4>
        {operations.isLoading ? (
          <p>正在读取处置记录…</p>
        ) : operations.data?.items.length ? (
          <ol>
            {operations.data.items.map((operation) => (
              <OperationRow key={operation.id} operation={operation} />
            ))}
          </ol>
        ) : (
          <p>尚无人工处置记录。</p>
        )}
      </div>
    </section>
  );
}
