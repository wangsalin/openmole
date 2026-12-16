import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  FileUp,
  LoaderCircle,
  RefreshCw,
  Trash2,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import {
  DragEvent,
  FormEvent,
  useRef,
  useState,
} from 'react';
import { ApiError } from '../../api';
import { uploadKnowledgeFilesBatch } from '../../api/modules/rag';
import { useAuth } from '../../AuthContext';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { formatError } from '../../shared/utils/format';
import type { KnowledgeBaseSummary } from '../../types/rag';
import {
  KNOWLEDGE_UPLOAD_ACCEPTED_EXTENSIONS,
  applyKnowledgeUploadResponse,
  createKnowledgeUploadItems,
  describeKnowledgeUploadReason,
  knowledgeUploadUnfinishedCount,
  markKnowledgeUploadItems,
  pendingKnowledgeUploadItems,
  retryableKnowledgeUploadItems,
  validateKnowledgeUploadSelection,
  type KnowledgeUploadQueueItem,
} from './knowledgeUploadModel';
import './knowledge-upload.css';
import './knowledge-ios.css';

const ACCEPTED_TYPES = KNOWLEDGE_UPLOAD_ACCEPTED_EXTENSIONS.join(',');

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function uploadStatusLabel(item: KnowledgeUploadQueueItem) {
  switch (item.status) {
    case 'queued':
      return '等待上传';
    case 'uploading':
      return '正在上传';
    case 'created':
      return '已创建并进入解析队列';
    case 'rejected':
      return '未通过校验';
    case 'failed':
      return '上传失败';
    case 'cancelled':
      return '已取消';
  }
}

function UploadStatusIcon({
  status,
}: {
  status: KnowledgeUploadQueueItem['status'];
}) {
  if (status === 'created') return <CheckCircle2 size={17} />;
  if (status === 'uploading') {
    return <LoaderCircle size={17} className="spin-icon" />;
  }
  if (status === 'queued') return <Clock3 size={17} />;
  if (status === 'failed') return <AlertCircle size={17} />;
  return <XCircle size={17} />;
}

function uploadRequestError(error: unknown) {
  if (error instanceof ApiError) {
    const knownMessage = describeKnowledgeUploadReason(
      error.body?.code,
      '',
    );
    return knownMessage || formatError(error);
  }
  return '上传请求失败，请检查网络连接后重试。';
}

function isValidationApiError(error: unknown) {
  return (
    error instanceof ApiError &&
    [400, 413, 415, 422].includes(error.status)
  );
}

export function KnowledgeUploadDrawer({
  bases,
  defaultKnowledgeBaseId,
  onClose,
  onUploaded,
}: {
  bases: KnowledgeBaseSummary[];
  defaultKnowledgeBaseId?: string;
  onClose(): void;
  onUploaded(): void;
}) {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const [knowledgeBaseId, setKnowledgeBaseId] = useState(
    defaultKnowledgeBaseId || bases[0]?.id || '',
  );
  const [items, setItems] = useState<KnowledgeUploadQueueItem[]>([]);
  const [notes, setNotes] = useState('');
  const [validationError, setValidationError] = useState<string>();
  const [requestError, setRequestError] = useState<string>();
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const uploadControllerRef = useRef<AbortController | undefined>(undefined);
  const sequenceRef = useRef(0);

  const queuedItems = pendingKnowledgeUploadItems(items);
  const retryableItems = retryableKnowledgeUploadItems(items);
  const uploadingCount = items.filter(
    (item) => item.status === 'uploading',
  ).length;
  const createdCount = items.filter(
    (item) => item.status === 'created',
  ).length;
  const unfinishedCount = knowledgeUploadUnfinishedCount(items);
  const hasPartialResult = createdCount > 0 && unfinishedCount > 0;

  function nextItemId() {
    sequenceRef.current += 1;
    return `knowledge-upload-${Date.now()}-${sequenceRef.current}`;
  }

  function addFiles(nextFiles: File[]) {
    if (!nextFiles.length || isUploading) return;
    setValidationError(undefined);
    setRequestError(undefined);
    const selectionError = validateKnowledgeUploadSelection(
      nextFiles,
      items,
    );
    if (selectionError) {
      setValidationError(selectionError);
      return;
    }
    setItems((current) => [
      ...current,
      ...createKnowledgeUploadItems(nextFiles, nextItemId),
    ]);
  }

  function handleFileInput(files: FileList | null) {
    addFiles(Array.from(files ?? []));
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setIsDragging(false);
    if (isUploading) return;
    addFiles(Array.from(event.dataTransfer.files));
  }

  function removeItem(id: string) {
    if (isUploading) return;
    setValidationError(undefined);
    setRequestError(undefined);
    setItems((current) => current.filter((item) => item.id !== id));
  }

  async function runUpload(targets: KnowledgeUploadQueueItem[]) {
    if (!targets.length || isUploading) return;
    if (!knowledgeBaseId) {
      setValidationError('请选择知识库。');
      return;
    }

    const snapshot = items;
    const targetIds = targets.map((item) => item.id);
    const controller = new AbortController();
    uploadControllerRef.current = controller;
    setIsUploading(true);
    setValidationError(undefined);
    setRequestError(undefined);
    setItems(
      markKnowledgeUploadItems(snapshot, targetIds, {
        status: 'uploading',
        reason: null,
        retryable: false,
      }),
    );

    let uploadedAccepted = 0;
    let uploadedUnfinished = 0;
    try {
      const response = await uploadKnowledgeFilesBatch(
        knowledgeBaseId,
        targets.map((item) => item.file),
        auth.activeContext,
        notes,
        controller.signal,
      );
      const nextItems = applyKnowledgeUploadResponse(
        snapshot,
        targetIds,
        response,
      );
      setItems(nextItems);
      uploadedAccepted = response.totals.accepted;
      uploadedUnfinished = knowledgeUploadUnfinishedCount(nextItems);
      if (uploadedAccepted > 0) {
        await Promise.allSettled([
          queryClient.invalidateQueries({ queryKey: ['knowledge-files'] }),
          queryClient.invalidateQueries({
            queryKey: ['knowledge-file-bases'],
          }),
        ]);
      }
    } catch (error) {
      if (
        controller.signal.aborted ||
        (error instanceof DOMException && error.name === 'AbortError')
      ) {
        setItems(
          markKnowledgeUploadItems(snapshot, targetIds, {
            status: 'cancelled',
            reason: '上传已取消，可重试未完成文件。',
            retryable: true,
          }),
        );
        setRequestError('上传已取消，可重试未完成文件。');
      } else {
        const rejected = isValidationApiError(error);
        const message = uploadRequestError(error);
        setItems(
          markKnowledgeUploadItems(snapshot, targetIds, {
            status: rejected ? 'rejected' : 'failed',
            reason: message,
            retryable: !rejected,
          }),
        );
        setRequestError(message);
      }
    } finally {
      if (uploadControllerRef.current === controller) {
        uploadControllerRef.current = undefined;
      }
      setIsUploading(false);
    }

    if (uploadedAccepted > 0 && uploadedUnfinished === 0) {
      onUploaded();
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setValidationError(undefined);
    if (!knowledgeBaseId) {
      setValidationError('请选择知识库。');
      return;
    }
    const targets = queuedItems.length ? queuedItems : retryableItems;
    if (!targets.length) {
      setValidationError('请选择要上传的文件。');
      return;
    }
    void runUpload(targets);
  }

  return (
    <DrawerFrame
      title="上传知识文件"
      subtitle="可批量上传文件，系统会逐个校验并交给后台队列解析、切片和建立索引"
      panelClassName="drawer-panel knowledge-upload-drawer"
      role="dialog"
      ariaModal
      ariaLabel="上传知识文件"
      closeAriaLabel="关闭上传知识文件"
      closeDisabled={isUploading}
      closeAutoFocus
      onEscape={isUploading ? undefined : onClose}
      onClose={isUploading ? () => undefined : onClose}
    >
      <form className="knowledge-upload-form" onSubmit={submit}>
        <label>
          目标知识库
          <select
            value={knowledgeBaseId}
            disabled={isUploading || !bases.length || items.length > 0}
            onChange={(event) => setKnowledgeBaseId(event.target.value)}
          >
            {bases.length ? null : (
              <option value="">没有可上传的知识库</option>
            )}
            {bases.map((base) => (
              <option key={base.id} value={base.id}>
                {base.name}
              </option>
            ))}
          </select>
          {items.length > 0 ? (
            <span className="knowledge-upload-field-hint">
              更改知识库前请先移除当前文件列表。
            </span>
          ) : null}
        </label>

        <label
          className={`knowledge-file-picker${
            items.length ? ' has-files' : ''
          }${isDragging ? ' is-dragging' : ''}${
            isUploading ? ' is-disabled' : ''
          }`}
          aria-disabled={isUploading}
          onDragEnter={(event) => {
            event.preventDefault();
            if (!isUploading) setIsDragging(true);
          }}
          onDragOver={(event) => event.preventDefault()}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
        >
          <UploadCloud size={26} />
          <strong>
            {items.length
              ? '继续添加或拖入文件'
              : '选择或拖拽知识文件到此处'}
          </strong>
          <span>
            支持 PDF、DOCX、TXT、Markdown、JSON；最多 10 个，单个
            20 MB，总计 100 MB
          </span>
          <input
            type="file"
            accept={ACCEPTED_TYPES}
            multiple
            disabled={isUploading}
            aria-label="选择知识文件"
            onChange={(event) => {
              handleFileInput(event.target.files);
              event.target.value = '';
            }}
          />
        </label>

        {items.length > 0 ? (
          <section className="knowledge-upload-queue" aria-label="上传文件列表">
            <div className="knowledge-upload-summary" aria-live="polite">
              <div>
                <strong>
                  {isUploading
                    ? `正在上传 ${uploadingCount} 个文件`
                    : `已选择 ${items.length} 个文件`}
                </strong>
                <span>
                  已创建 {createdCount} 个
                  {unfinishedCount > 0
                    ? `，未完成 ${unfinishedCount} 个`
                    : ''}
                </span>
              </div>
              {hasPartialResult && !isUploading ? (
                <span className="knowledge-upload-summary-note">
                  部分成功的文件已进入解析队列
                </span>
              ) : null}
            </div>
            <ul className="knowledge-upload-list">
              {items.map((item) => (
                <li
                  key={item.id}
                  className={`knowledge-upload-item status-${item.status}`}
                >
                  <span className="knowledge-upload-item-icon" aria-hidden>
                    <UploadStatusIcon status={item.status} />
                  </span>
                  <div className="knowledge-upload-item-main">
                    <strong title={item.file.name}>{item.file.name}</strong>
                    <span>
                      {formatFileSize(item.file.size)} ·{' '}
                      {uploadStatusLabel(item)}
                    </span>
                    {item.reason ? (
                      <p
                        role={
                          item.status === 'rejected' ? 'alert' : undefined
                        }
                      >
                        {item.reason}
                      </p>
                    ) : null}
                  </div>
                  {!isUploading ? (
                    <div className="knowledge-upload-item-actions">
                      {item.retryable ? (
                        <button
                          type="button"
                          className="ghost-button"
                          aria-label={`重试 ${item.file.name}`}
                          onClick={() => void runUpload([item])}
                        >
                          <RefreshCw size={14} />
                          重试
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`移除 ${item.file.name}`}
                        title="移除文件"
                        onClick={() => removeItem(item.id)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <label>
          备注
          <textarea
            rows={3}
            maxLength={1000}
            value={notes}
            disabled={isUploading}
            placeholder="可选，将随文件元数据保存并写入审计摘要"
            onChange={(event) => setNotes(event.target.value)}
          />
        </label>

        {validationError ? (
          <p className="form-error" role="alert">
            {validationError}
          </p>
        ) : null}
        {requestError ? (
          <p className="form-error" role="alert">
            {requestError}
          </p>
        ) : null}

        <div className="knowledge-upload-actions">
          <button
            type="button"
            className="ghost-button"
            onClick={
              isUploading
                ? () => uploadControllerRef.current?.abort()
                : onClose
            }
          >
            {isUploading ? '取消上传' : '关闭'}
          </button>
          <button
            type="submit"
            className="primary-button"
            disabled={
              isUploading ||
              !knowledgeBaseId ||
              (!queuedItems.length && !retryableItems.length)
            }
          >
            {isUploading ? (
              <LoaderCircle size={16} className="spin-icon" />
            ) : queuedItems.length ? (
              <FileUp size={16} />
            ) : (
              <RefreshCw size={16} />
            )}
            {isUploading
              ? '正在上传并排队…'
              : queuedItems.length
                ? '上传并解析'
                : retryableItems.length
                  ? '重试未成功项'
                  : '上传并解析'}
          </button>
        </div>
      </form>
    </DrawerFrame>
  );
}
