import { useState } from 'react';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { formatCell } from '../../shared/utils/format';
import {
  PublicKnowledgeDocument,
  PublicKnowledgeDocumentInput,
  PublicKnowledgeDocumentUpdateInput,
} from '../../types/rag';

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,99}$/;

const documentStatusLabels: Record<string, string> = {
  draft: '草稿',
  published: '已发布',
  archived: '已归档',
};

function documentStatusTone(status?: string) {
  if (status === 'published') return 'badge-success';
  if (status === 'draft') return 'badge-warning';
  return 'badge-neutral';
}

export function PublicKnowledgeDocumentDrawer({
  baseName,
  item,
  readOnly,
  saving,
  error,
  onClose,
  onCreate,
  onUpdate,
}: {
  baseName: string;
  item?: PublicKnowledgeDocument;
  readOnly: boolean;
  saving: boolean;
  error: unknown;
  onClose(): void;
  onCreate(input: PublicKnowledgeDocumentInput): void;
  onUpdate(input: PublicKnowledgeDocumentUpdateInput): void;
}) {
  const [title, setTitle] = useState(item?.title ?? '');
  const [slug, setSlug] = useState(item?.slug ?? '');
  const [summary, setSummary] = useState(item?.summary ?? '');
  const [content, setContent] = useState(item?.content ?? '');
  const [touched, setTouched] = useState(false);

  const titleError =
    title.trim().length === 0 || title.trim().length > 200
      ? '标题需为 1 至 200 个字符。'
      : undefined;
  const normalizedSlug = slug.trim().toLowerCase();
  const slugError =
    normalizedSlug && !SLUG_PATTERN.test(normalizedSlug)
      ? 'Slug 需以小写字母或数字开头，仅包含小写字母、数字和连字符，最长 100 个字符。'
      : undefined;
  const summaryError =
    summary.trim().length > 1000 ? '摘要不能超过 1000 个字符。' : undefined;
  const contentError =
    content.trim().length === 0
      ? '正文不能为空。'
      : content.trim().length > 200_000
        ? '正文不能超过 200,000 个字符。'
        : undefined;

  const updateInput: PublicKnowledgeDocumentUpdateInput = {};
  if (item) {
    if (title.trim() !== item.title) updateInput.title = title.trim();
    if ((normalizedSlug || null) !== (item.slug ?? null)) {
      updateInput.slug = normalizedSlug || null;
    }
    if (summary.trim() !== (item.summary ?? '')) {
      updateInput.summary = summary.trim();
    }
    if (content.trim() !== item.content) {
      updateInput.content = content.trim();
    }
  }
  const hasChanges = !item || Object.keys(updateInput).length > 0;
  const hasValidationError = Boolean(
    titleError || slugError || summaryError || contentError,
  );

  const drawerTitle = readOnly
    ? '查看公共文档'
    : item
      ? '编辑公共文档'
      : '新建公共文档';

  return (
    <DrawerFrame
      title={drawerTitle}
      subtitle={`所属公共知识库：${baseName}`}
      panelClassName="drawer-panel wide-drawer public-document-drawer"
      role="dialog"
      ariaModal
      ariaLabel={drawerTitle}
      closeAriaLabel="关闭公共文档编辑"
      closeDisabled={saving}
      closeAutoFocus
      onEscape={saving ? undefined : onClose}
      onClose={onClose}
    >
      {readOnly ? (
        <div className="knowledge-detail-body public-document-view">
          <div className="public-document-meta">
            <div>
              <span>状态</span>
              <strong>
                <span
                  className={`status-badge ${documentStatusTone(item?.status)}`}
                >
                  {documentStatusLabels[item?.status ?? ''] ??
                    item?.status ??
                    '—'}
                </span>
              </strong>
            </div>
            <div>
              <span>版本</span>
              <strong>
                {item?.version ? `v${item.version}` : '尚未发布'}
              </strong>
            </div>
            <div>
              <span>Slug</span>
              <strong>{item?.slug || '未设置'}</strong>
            </div>
            <div>
              <span>发布时间</span>
              <strong>{formatCell(item?.publishedAt)}</strong>
            </div>
            <div>
              <span>更新时间</span>
              <strong>{formatCell(item?.updatedAt)}</strong>
            </div>
          </div>
          <section>
            <h3>{item?.title ?? '未命名文档'}</h3>
            <p className="public-document-summary">
              {item?.summary || '该文档没有填写摘要。'}
            </p>
          </section>
          <section>
            <h3>正文内容</h3>
            <pre className="public-doc-content-preview">
              {item?.content ?? ''}
            </pre>
          </section>
          <div className="drawer-actions">
            <button
              type="button"
              className="ghost-button"
              onClick={onClose}
            >
              关闭
            </button>
          </div>
        </div>
      ) : (
        <form
          className="resource-form public-document-form"
          onSubmit={(event) => {
            event.preventDefault();
            setTouched(true);
            if (hasValidationError) return;
            if (item) {
              if (!hasChanges) return;
              onUpdate(updateInput);
              return;
            }
            onCreate({
              title: title.trim(),
              slug: normalizedSlug || undefined,
              summary: summary.trim() || undefined,
              content: content.trim(),
            });
          }}
        >
          {item ? (
            <div className="public-document-meta">
              <div>
                <span>当前状态</span>
                <strong>
                  <span
                    className={`status-badge ${documentStatusTone(item.status)}`}
                  >
                    {documentStatusLabels[item.status] ?? item.status}
                  </span>
                </strong>
              </div>
              <div>
                <span>当前版本</span>
                <strong>
                  {item.version ? `v${item.version}` : '尚未发布'}
                </strong>
              </div>
              <div>
                <span>最近更新</span>
                <strong>{formatCell(item.updatedAt ?? item.createdAt)}</strong>
              </div>
            </div>
          ) : (
            <div className="public-document-note">
              新建文档默认保存为草稿；发布后会生成版本快照并重建公共召回索引。
            </div>
          )}
          {item?.status === 'published' ? (
            <div className="public-document-warning" role="note">
              修改已发布文档的内容或元信息后，状态会回到草稿并移除旧索引，保存后需重新发布才会生效。
            </div>
          ) : null}
          <label>
            标题 *
            <input
              value={title}
              maxLength={200}
              disabled={saving}
              placeholder="例如：退款处理规范"
              onChange={(event) => setTitle(event.target.value)}
              onBlur={() => setTouched(true)}
            />
            {touched && titleError ? (
              <span className="field-error">{titleError}</span>
            ) : null}
          </label>
          <label>
            Slug
            <input
              value={slug}
              maxLength={100}
              disabled={saving}
              placeholder="例如：refund-policy"
              onChange={(event) =>
                setSlug(event.target.value.toLowerCase())
              }
              onBlur={() => setTouched(true)}
            />
            <span className="field-help">
              可选。仅支持小写字母、数字和连字符（-），需以字母或数字开头；留空表示不设置。
            </span>
            {touched && slugError ? (
              <span className="field-error">{slugError}</span>
            ) : null}
          </label>
          <label>
            摘要
            <textarea
              rows={3}
              value={summary}
              maxLength={1000}
              disabled={saving}
              placeholder="简要说明文档适用范围和关键结论"
              onChange={(event) => setSummary(event.target.value)}
              onBlur={() => setTouched(true)}
            />
            <span className="field-help">
              {summary.length}/1000 个字符
              {touched && summaryError ? ` · ${summaryError}` : ''}
            </span>
          </label>
          <label>
            正文内容 *
            <textarea
              className="public-document-content-input"
              rows={16}
              value={content}
              maxLength={200_000}
              disabled={saving}
              placeholder="输入文档正文，支持 Markdown 或纯文本。发布后将按当前知识库的 RAG 参数切分并建立召回索引。"
              onChange={(event) => setContent(event.target.value)}
              onBlur={() => setTouched(true)}
            />
            <span className="field-help">
              {content.length.toLocaleString('zh-CN')}/200,000 个字符
              {touched && contentError ? ` · ${contentError}` : ''}
            </span>
          </label>
          {error ? <ErrorBanner error={error} /> : null}
          {item && !hasChanges ? (
            <span className="field-help">当前没有待保存的修改。</span>
          ) : null}
          <div className="drawer-actions">
            <button
              type="submit"
              className="primary-button"
              disabled={saving || !hasChanges || hasValidationError}
            >
              {saving
                ? '保存中…'
                : item
                  ? '保存修改'
                  : '创建文档'}
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={saving}
              onClick={onClose}
            >
              取消
            </button>
          </div>
        </form>
      )}
    </DrawerFrame>
  );
}
