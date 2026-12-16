import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BadgeCheck,
  Building2,
  Check,
  Download,
  Eye,
  FileCheck2,
  FileText,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ShieldAlert,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ChangeEvent,
  FormEvent,
  ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ApiError, OPENMOLE_MOCK_MODE } from '../../api';
import {
  approveTenantVerification,
  getTenantVerification,
  getVerificationMaterialContent,
  listTenantVerifications,
  rejectTenantVerification,
  submitTenantVerification,
  updateTenantVerification,
  uploadVerificationMaterial,
  withdrawTenantVerification,
} from '../../api/modules/verifications';
import { useAuth } from '../../AuthContext';
import { usePermissions } from '../../shared/permissions/PermissionContext';
import { DrawerFrame } from '../../shared/ui/DrawerFrame';
import { ErrorBanner } from '../../shared/ui/ErrorBanner';
import { FilterBar } from '../../shared/ui/FilterBar';
import { Page } from '../../shared/ui/Page';
import { PaginationBar } from '../../shared/ui/PaginationBar';
import { StatusTabs } from '../../shared/ui/StatusTabs';
import { SuccessBanner } from '../../shared/ui/SuccessBanner';
import {
  SubmitTenantVerificationInput,
  TenantVerification,
  VerificationContext,
  VerificationMaterial,
  VerificationStatus,
  VerificationType,
} from '../../types/verification';
import './verification-materials.css';
import './verification-ios.css';

const PAGE_SIZE = 20;
const MAX_MATERIAL_COUNT = 10;
const MAX_MATERIAL_BYTES = 10 * 1024 * 1024;
const ALLOWED_MATERIAL_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);
const REJECTION_TEMPLATES = [
  {
    label: '主体信息不一致',
    reason:
      '主体名称、登记编号或联系人信息与证明材料不一致，请核对后重新提交。',
  },
  {
    label: '证件图片不清晰',
    reason:
      '证明材料图片模糊、反光、遮挡或内容不完整，请上传清晰完整的原件照片或扫描件。',
  },
  {
    label: '材料缺失或过期',
    reason:
      '提交的证明材料不完整或已超过有效期，请补充有效期内且与认证主体一致的材料。',
  },
  {
    label: '证件类型不符',
    reason:
      '上传的材料类型不符合当前认证主体要求，请上传对应的营业执照或有效身份证明。',
  },
] as const;
const statusMeta: Record<
  VerificationStatus,
  { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' }
> = {
  pending: { label: '待审核', tone: 'warning' },
  approved: { label: '已通过', tone: 'success' },
  rejected: { label: '已驳回', tone: 'danger' },
  withdrawn: { label: '已撤回', tone: 'neutral' },
};
const typeLabels: Record<VerificationType, string> = {
  company: '企业主体',
  individual: '个人主体',
  other: '其他主体',
};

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
  }).format(date);
}

function formatBytes(value?: number | null) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return '—';
  }
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(value < 10 * 1024 ? 1 : 0)} KB`;
  }
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function materialKind(
  material: VerificationMaterial,
): 'image' | 'pdf' | 'unknown' {
  const contentType = (material.contentType ?? '')
    .split(';', 1)[0]
    .trim()
    .toLowerCase();
  if (contentType === 'application/pdf') return 'pdf';
  if (contentType.startsWith('image/')) return 'image';
  const key = material.objectKey.toLowerCase();
  if (key.endsWith('.pdf')) return 'pdf';
  if (/\.(png|jpe?g|webp)$/.test(key)) return 'image';
  return 'unknown';
}

function ensureMaterialDownloadName(material: VerificationMaterial) {
  const base =
    (material.name || 'verification-material').trim() ||
    'verification-material';
  const kind = materialKind(material);
  const contentType = (material.contentType ?? '')
    .split(';', 1)[0]
    .trim()
    .toLowerCase();
  let extension = '';
  if (kind === 'pdf') {
    extension = '.pdf';
  } else if (kind === 'image') {
    if (contentType === 'image/png') extension = '.png';
    else if (contentType === 'image/jpeg') extension = '.jpg';
    else if (contentType === 'image/webp') extension = '.webp';
    else if (/\.png$/i.test(material.objectKey)) extension = '.png';
    else if (/\.jpe?g$/i.test(material.objectKey)) extension = '.jpg';
    else if (/\.webp$/i.test(material.objectKey)) extension = '.webp';
  }
  const lower = base.toLowerCase();
  if (
    !extension ||
    lower.endsWith(extension) ||
    (extension === '.jpg' && lower.endsWith('.jpeg'))
  ) {
    return base;
  }
  return `${base}${extension}`;
}

type EditableVerificationMaterial = VerificationMaterial & {
  entryMode: 'upload' | 'manual';
};

function editableMaterials(
  materials: VerificationMaterial[] | undefined,
): EditableVerificationMaterial[] {
  return (materials ?? []).map((material) => ({
    ...material,
    entryMode:
      material.contentType ||
      typeof material.sizeBytes === 'number' ||
      material.hash
        ? 'upload'
        : 'manual',
  }));
}

function toSubmissionMaterials(
  materials: EditableVerificationMaterial[],
): VerificationMaterial[] {
  return materials.map(
    ({ id, name, objectKey, contentType, sizeBytes, hash }) => ({
      ...(id ? { id } : {}),
      name: name.trim(),
      objectKey: objectKey.trim(),
      ...(contentType ? { contentType } : {}),
      ...(typeof sizeBytes === 'number' ? { sizeBytes } : {}),
      ...(hash ? { hash } : {}),
    }),
  );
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

function CreateVerificationDialog({
  open,
  tenantId,
  record,
  pending,
  error,
  onCancel,
  onSubmit,
  onUpload,
}: {
  open: boolean;
  tenantId?: string;
  record?: TenantVerification | null;
  pending: boolean;
  error?: unknown;
  onCancel(): void;
  onSubmit(input: SubmitTenantVerificationInput): void;
  onUpload?: (file: File, tenantId: string) => Promise<VerificationMaterial>;
}) {
  const [verificationType, setVerificationType] =
    useState<VerificationType>(record?.verificationType ?? 'company');
  const [targetTenantId, setTargetTenantId] = useState(
    record?.tenantId ?? tenantId ?? '',
  );
  const [legalName, setLegalName] = useState(record?.legalName ?? '');
  const [registrationNo, setRegistrationNo] = useState(
    record?.registrationNo ?? '',
  );
  const [contactName, setContactName] = useState(record?.contactName ?? '');
  const [contactPhone, setContactPhone] = useState(record?.contactPhone ?? '');
  const [contactEmail, setContactEmail] = useState(record?.contactEmail ?? '');
  const [materials, setMaterials] = useState<EditableVerificationMaterial[]>(
    () => editableMaterials(record?.materials),
  );
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<unknown>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const busy = pending || uploading;
  const updateMaterial = (index: number, patch: Partial<VerificationMaterial>) => {
    setMaterials((current) =>
      current.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item,
      ),
    );
  };
  const removeMaterial = (index: number) => {
    setMaterials((current) =>
      current.filter((_, itemIndex) => itemIndex !== index),
    );
  };
  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length || busy) return;
    setUploadError(null);
    if (!targetTenantId.trim()) {
      setUploadError(
        new ApiError(0, {
          message: '请先填写租户 ID，再上传证明材料。',
        }),
      );
      return;
    }
    const remaining = MAX_MATERIAL_COUNT - materials.length;
    if (files.length > remaining) {
      setUploadError(
        new ApiError(0, {
          message: `最多添加 ${MAX_MATERIAL_COUNT} 份材料，当前还可上传 ${remaining} 份。`,
        }),
      );
      return;
    }
    for (const file of files) {
      if (!ALLOWED_MATERIAL_MIME_TYPES.has(file.type)) {
        setUploadError(
          new ApiError(0, {
            message: `不支持的文件类型：${file.name}。仅支持 PNG、JPEG、WebP 或 PDF。`,
          }),
        );
        return;
      }
      if (file.size <= 0) {
        setUploadError(
          new ApiError(0, { message: `文件内容为空：${file.name}。` }),
        );
        return;
      }
      if (file.size > MAX_MATERIAL_BYTES) {
        setUploadError(
          new ApiError(0, {
            message: `文件过大：${file.name}。单个文件不能超过 10 MB。`,
          }),
        );
        return;
      }
    }
    if (!onUpload) {
      setUploadError(
        new ApiError(0, {
          message: '当前环境不支持上传材料，请使用手动对象键。',
        }),
      );
      return;
    }
    setUploading(true);
    try {
      let next = [...materials];
      for (const file of files) {
        const uploaded = await onUpload(file, targetTenantId.trim());
        next = [...next, { ...uploaded, entryMode: 'upload' as const }];
        setMaterials(next);
      }
    } catch (uploadFailure) {
      setUploadError(uploadFailure);
    } finally {
      setUploading(false);
    }
  };
  const canSave =
    !busy &&
    Boolean(targetTenantId.trim()) &&
    legalName.trim().length >= 2 &&
    materials.every(
      (material) => material.name.trim() && material.objectKey.trim(),
    );

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="提交资质认证">
      <form
        className="modal-card verification-create-modal"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (!canSave) return;
          onSubmit({
            tenantId: targetTenantId.trim(),
            verificationType,
            legalName: legalName.trim(),
            registrationNo: registrationNo.trim() || undefined,
            contactName: contactName.trim() || undefined,
            contactPhone: contactPhone.trim() || undefined,
            contactEmail: contactEmail.trim() || undefined,
            materials: toSubmissionMaterials(materials),
          });
        }}
      >
        <div className="modal-header">
          <div>
            <h3>{record ? '补充资质材料' : '提交租户资质'}</h3>
            <p>
              {record
                ? '待审核记录可继续补充主体信息与证明材料。'
                : '提交后进入待审核状态；附件保存至媒体对象存储并通过受保护接口读取。'}
            </p>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭"
            disabled={busy}
            onClick={onCancel}
          >
            ×
          </button>
        </div>
        <div className="modal-body verification-form-grid">
          {error ? <ErrorBanner error={error} /> : null}
          <label className="modal-field">
            <span>租户 ID *</span>
            <input
              value={targetTenantId}
              disabled={Boolean(tenantId || record) || busy}
              onChange={(event) => setTargetTenantId(event.target.value)}
            />
          </label>
          <label className="modal-field">
            <span>认证主体</span>
            <select
              value={verificationType}
              disabled={busy}
              onChange={(event) =>
                setVerificationType(event.target.value as VerificationType)
              }
            >
              {Object.entries(typeLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="modal-field verification-form-wide">
            <span>主体名称 *</span>
            <input
              value={legalName}
              disabled={busy}
              onChange={(event) => setLegalName(event.target.value)}
              placeholder="营业执照或有效证件上的名称"
            />
          </label>
          <label className="modal-field">
            <span>登记 / 证件编号</span>
            <input
              value={registrationNo}
              disabled={busy}
              onChange={(event) => setRegistrationNo(event.target.value)}
            />
          </label>
          <label className="modal-field">
            <span>联系人</span>
            <input
              value={contactName}
              disabled={busy}
              onChange={(event) => setContactName(event.target.value)}
            />
          </label>
          <label className="modal-field">
            <span>联系电话</span>
            <input
              value={contactPhone}
              disabled={busy}
              onChange={(event) => setContactPhone(event.target.value)}
            />
          </label>
          <label className="modal-field">
            <span>联系邮箱</span>
            <input
              type="email"
              value={contactEmail}
              disabled={busy}
              onChange={(event) => setContactEmail(event.target.value)}
            />
          </label>
          <div className="verification-material-editor verification-form-wide">
            <div className="verification-material-toolbar">
              <div className="verification-material-toolbar-copy">
                <strong>证明材料</strong>
                <p>
                  支持 PNG、JPEG、WebP、PDF，单个文件不超过 10 MB，最多{' '}
                  {MAX_MATERIAL_COUNT} 份。
                </p>
              </div>
              <div className="verification-material-toolbar-actions">
                <input
                  ref={fileInputRef}
                  className="verification-file-input"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,application/pdf"
                  multiple
                  onChange={(event) => void handleFileChange(event)}
                />
                <button
                  type="button"
                  className="primary-button verification-small-button"
                  disabled={
                    busy ||
                    materials.length >= MAX_MATERIAL_COUNT ||
                    !targetTenantId.trim()
                  }
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={14} />
                  {uploading ? '上传中…' : '上传文件'}
                </button>
              </div>
            </div>
            {!targetTenantId.trim() ? (
              <p className="verification-upload-hint">
                填写租户 ID 后可上传证明材料。
              </p>
            ) : null}
            {uploading ? (
              <div className="verification-upload-progress" role="status">
                正在上传材料，请稍候…
              </div>
            ) : null}
            {uploadError ? <ErrorBanner error={uploadError} /> : null}
            {materials.map((material, index) => (
              <div
                className={`verification-material-row ${
                  material.entryMode === 'manual' ? 'is-manual' : 'is-uploaded'
                }`}
                key={index}
              >
                <input
                  aria-label={`材料 ${index + 1} 名称`}
                  value={material.name}
                  placeholder="材料名称"
                  disabled={busy}
                  onChange={(event) =>
                    updateMaterial(index, { name: event.target.value })
                  }
                />
                {material.entryMode === 'manual' ? (
                  <input
                    aria-label={`材料 ${index + 1} 对象键`}
                    value={material.objectKey}
                    placeholder="verification/<appId>/<tenantId>/<文件名>"
                    disabled={busy}
                    onChange={(event) =>
                      updateMaterial(index, {
                        objectKey: event.target.value,
                      })
                    }
                  />
                ) : (
                  <div
                    className="verification-uploaded-key"
                    title={material.objectKey}
                  >
                    <span className="verification-file-chip">
                      {material.contentType === 'application/pdf'
                        ? 'PDF'
                        : '图片'}
                    </span>
                    <code>{material.objectKey}</code>
                    {typeof material.sizeBytes === 'number' ? (
                      <small>{formatBytes(material.sizeBytes)}</small>
                    ) : null}
                  </div>
                )}
                <button
                  type="button"
                  className="icon-button"
                  aria-label="移除材料"
                  disabled={busy}
                  onClick={() => removeMaterial(index)}
                >
                  <X size={15} />
                </button>
              </div>
            ))}
            {!materials.length ? (
              <p>尚未添加材料，可上传文件或提交主体信息后补充。</p>
            ) : null}
            <details className="verification-manual-entry">
              <summary>高级：手动填写对象键</summary>
              <p>
                仅接受
                {' <可选前缀>/verification/<appId>/<tenantId>/<文件名> '}
                格式，且对象必须属于当前应用和租户。
              </p>
              <button
                type="button"
                className="ghost-button verification-small-button"
                disabled={busy || materials.length >= MAX_MATERIAL_COUNT}
                onClick={() =>
                  setMaterials((current) => [
                    ...current,
                    { name: '', objectKey: '', entryMode: 'manual' },
                  ])
                }
              >
                <Plus size={14} />
                添加手动材料
              </button>
            </details>
          </div>
        </div>
        <div className="modal-footer">
          <button
            type="button"
            className="ghost-button"
            disabled={busy}
            onClick={onCancel}
          >
            取消
          </button>
          <button type="submit" className="primary-button" disabled={!canSave}>
            {pending
              ? '提交中…'
              : uploading
                ? '上传中…'
                : record
                  ? '保存修改'
                  : '提交审核'}
          </button>
        </div>
      </form>
    </div>
  );
}

function MaterialPreviewModal({
  verificationId,
  materialIndex,
  material,
  context,
  onClose,
}: {
  verificationId: string;
  materialIndex: number;
  material: VerificationMaterial;
  context?: VerificationContext;
  onClose(): void;
}) {
  const [scale, setScale] = useState(1);
  const [rotation, setRotation] = useState(0);
  const preview = useQuery({
    queryKey: [
      'tenant-verification-material-content',
      verificationId,
      materialIndex,
      context,
    ],
    queryFn: ({ signal }) => {
      if (OPENMOLE_MOCK_MODE) {
        return Promise.reject(
          new ApiError(0, {
            message: 'Mock 模式不支持读取对象存储材料，请连接真实 API。',
          }),
        );
      }
      return getVerificationMaterialContent(verificationId, materialIndex, {
        context,
        signal,
      });
    },
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  const blob = preview.data?.blob;
  const objectUrl = useMemo(
    () => (blob ? URL.createObjectURL(blob) : undefined),
    [blob],
  );
  useEffect(
    () => () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    },
    [objectUrl],
  );
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const changeScale = (delta: number) => {
    setScale((current) =>
      Math.min(3, Math.max(0.5, Number((current + delta).toFixed(2)))),
    );
  };
  const isImage = Boolean(blob?.type.startsWith('image/'));

  return (
    <div
      className="verification-preview-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`材料预览：${material.name}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="verification-preview-dialog">
        <div className="verification-preview-header">
          <div>
            <strong>{material.name}</strong>
            <span>受保护材料预览</span>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭材料预览"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div
          className="verification-preview-toolbar"
          role="toolbar"
          aria-label="图片预览工具"
        >
          <button
            type="button"
            aria-label="放大图片"
            title="放大"
            onClick={() => changeScale(0.25)}
          >
            <ZoomIn size={16} />
          </button>
          <span className="verification-preview-readout">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            aria-label="缩小图片"
            title="缩小"
            onClick={() => changeScale(-0.25)}
          >
            <ZoomOut size={16} />
          </button>
          <button
            type="button"
            aria-label="向左旋转"
            title="向左旋转"
            onClick={() => setRotation((current) => current - 90)}
          >
            <RotateCcw size={16} />
          </button>
          <span className="verification-preview-angle">{rotation}°</span>
          <button
            type="button"
            aria-label="向右旋转"
            title="向右旋转"
            onClick={() => setRotation((current) => current + 90)}
          >
            <RotateCw size={16} />
          </button>
          <button
            type="button"
            aria-label="重置预览"
            title="重置"
            onClick={() => {
              setScale(1);
              setRotation(0);
            }}
          >
            <RefreshCw size={16} />
          </button>
        </div>
        <div className="verification-preview-stage">
          {preview.isLoading ? (
            <div className="empty-state">
              正在通过受保护接口读取材料…
            </div>
          ) : null}
          {preview.error ? <ErrorBanner error={preview.error} /> : null}
          {objectUrl && isImage ? (
            <img
              src={objectUrl}
              alt={material.name}
              style={{
                transform: `scale(${scale}) rotate(${rotation}deg)`,
              }}
            />
          ) : null}
          {preview.isSuccess && !isImage ? (
            <div className="empty-state">
              当前材料不是可预览的图片。
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function VerificationReviewDialog({
  open,
  action,
  record,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  action: 'approve' | 'reject';
  record: TenantVerification | null;
  pending: boolean;
  error?: unknown;
  onCancel(): void;
  onConfirm(note: string): void;
}) {
  const [note, setNote] = useState('');

  useEffect(() => {
    if (open) setNote('');
  }, [action, open, record?.id]);

  if (!open || !record) return null;

  const isReject = action === 'reject';
  const trimmed = note.trim();
  const canConfirm = !pending && (!isReject || trimmed.length >= 2);
  const title = isReject ? '驳回资质认证' : '通过资质认证';
  const description = isReject
    ? '请填写明确驳回原因，租户可据此修改后重新提交。'
    : '确认主体信息和材料已核验，通过结果会写入审计日志。';

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !pending) onCancel();
      }}
    >
      <div className="modal-card verification-review-modal">
        <div className="modal-header">
          <div className="verification-review-title">
            {isReject ? (
              <ShieldAlert size={18} className="is-danger" />
            ) : (
              <Check size={18} className="is-success" />
            )}
            <h3>{title}</h3>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭审核弹窗"
            disabled={pending}
            onClick={onCancel}
          >
            ×
          </button>
        </div>
        <div className="modal-body verification-review-body">
          <p className="danger-confirm-desc">{description}</p>
          {error ? <ErrorBanner error={error} /> : null}
          {isReject ? (
            <div className="verification-reject-templates">
              <div className="verification-reject-templates-head">
                <span>快捷驳回模板</span>
                <small>点击填入后可继续编辑</small>
              </div>
              <div className="verification-reject-template-list">
                {REJECTION_TEMPLATES.map((template) => (
                  <button
                    key={template.label}
                    type="button"
                    className={`verification-template-chip ${
                      trimmed === template.reason ? 'is-active' : ''
                    }`}
                    disabled={pending}
                    onClick={() => setNote(template.reason)}
                  >
                    {template.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <label className="modal-field">
            <span>{isReject ? '驳回原因 *' : '审核说明（可选）'}</span>
            <textarea
              rows={isReject ? 4 : 3}
              value={note}
              disabled={pending}
              autoFocus={isReject}
              placeholder={
                isReject
                  ? '请填写明确驳回原因，或选择上方模板后继续编辑'
                  : '可选：填写审核说明'
              }
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          {isReject ? (
            <small className="verification-review-hint">
              快捷模板仅用于填入，最终以输入框中的可编辑原因提交。
            </small>
          ) : null}
        </div>
        <div className="modal-footer">
          <button
            type="button"
            className="ghost-button"
            disabled={pending}
            onClick={onCancel}
          >
            取消
          </button>
          <button
            type="button"
            className={isReject ? 'danger-button' : 'primary-button'}
            disabled={!canConfirm}
            onClick={() => onConfirm(trimmed)}
          >
            {pending
              ? '提交中…'
              : isReject
                ? '确认驳回'
                : '确认通过'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function VerificationsPage() {
  const auth = useAuth();
  const permissions = usePermissions();
  const canSubmitVerification = permissions.can(
    'tenant.verification.submit',
  );
  const canReviewVerification = permissions.can(
    'tenant.verification.review',
  );
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<VerificationStatus | ''>('pending');
  const [verificationType, setVerificationType] = useState<VerificationType | ''>('');
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<TenantVerification | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reviewAction, setReviewAction] = useState<'approve' | 'reject' | null>(null);
  const [previewTarget, setPreviewTarget] = useState<{
    index: number;
    material: VerificationMaterial;
  } | null>(null);
  const [downloadingIndex, setDownloadingIndex] = useState<number | null>(null);
  const [materialError, setMaterialError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    setPreviewTarget(null);
    setDownloadingIndex(null);
    setMaterialError(null);
  }, [selectedId]);
  const filters = {
    page,
    pageSize: PAGE_SIZE,
    status,
    verificationType,
    search,
  };
  const list = useQuery({
    queryKey: ['tenant-verifications', auth.activeContext, filters],
    queryFn: ({ signal }) =>
      listTenantVerifications(filters, auth.activeContext, signal),
  });
  const detail = useQuery({
    queryKey: ['tenant-verification', selectedId, auth.activeContext],
    queryFn: ({ signal }) =>
      getTenantVerification(selectedId!, auth.activeContext, signal),
    enabled: Boolean(selectedId),
  });
  const create = useMutation({
    mutationFn: (input: SubmitTenantVerificationInput) =>
      submitTenantVerification(input, auth.activeContext),
    onSuccess: async (record) => {
      setCreateOpen(false);
      setNotice(`「${record.legalName}」资质认证已提交审核。`);
      await queryClient.invalidateQueries({ queryKey: ['tenant-verifications'] });
    },
  });
  const edit = useMutation({
    mutationFn: ({
      record,
      input,
    }: {
      record: TenantVerification;
      input: SubmitTenantVerificationInput;
    }) =>
      updateTenantVerification(
        record.id,
        {
          verificationType: input.verificationType,
          legalName: input.legalName,
          registrationNo: input.registrationNo,
          contactName: input.contactName,
          contactPhone: input.contactPhone,
          contactEmail: input.contactEmail,
          materials: input.materials,
        },
        auth.activeContext,
      ),
    onSuccess: async (record) => {
      setEditTarget(null);
      setNotice(`「${record.legalName}」资质材料已更新。`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['tenant-verifications'] }),
        queryClient.invalidateQueries({
          queryKey: ['tenant-verification', record.id],
        }),
      ]);
    },
  });
  const review = useMutation({
    mutationFn: ({
      record,
      action,
      note,
    }: {
      record: TenantVerification;
      action: 'approve' | 'reject';
      note: string;
    }) =>
      action === 'approve'
        ? approveTenantVerification(
            record.id,
            { note: note || undefined },
            auth.activeContext,
          )
        : rejectTenantVerification(
            record.id,
            { note },
            auth.activeContext,
          ),
    onSuccess: async (record) => {
      setReviewAction(null);
      setNotice(
        `「${record.legalName}」资质认证已${record.status === 'approved' ? '通过' : '驳回'}。`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['tenant-verifications'] }),
        queryClient.invalidateQueries({
          queryKey: ['tenant-verification', record.id],
        }),
      ]);
    },
  });
  const uploadMaterial = useMutation({
    mutationFn: ({ file, tenantId }: { file: File; tenantId: string }) =>
      uploadVerificationMaterial(file, {
        tenantId,
        context: auth.activeContext,
      }),
  });
  const withdraw = useMutation({
    mutationFn: (record: TenantVerification) =>
      withdrawTenantVerification(record.id, auth.activeContext),
    onSuccess: async (record) => {
      setNotice(`「${record.legalName}」资质认证已撤回。`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['tenant-verifications'] }),
        queryClient.invalidateQueries({
          queryKey: ['tenant-verification', record.id],
        }),
      ]);
    },
  });
  const items = list.data?.items ?? [];
  const current = detail.data ?? items.find(({ id }) => id === selectedId) ?? null;
  const tabs = [
    { key: '', label: '全部', count: list.data?.counts?.all },
    { key: 'pending', label: '待审核', count: list.data?.counts?.pending, tone: 'warning' as const },
    { key: 'approved', label: '已通过', count: list.data?.counts?.approved, tone: 'success' as const },
    { key: 'rejected', label: '已驳回', count: list.data?.counts?.rejected, tone: 'danger' as const },
    { key: 'withdrawn', label: '已撤回', count: list.data?.counts?.withdrawn },
  ];
  const handleUploadMaterial = async (file: File, tenantId: string) => {
    if (!canSubmitVerification) {
      throw new ApiError(0, {
        message: '当前账号没有提交资质材料的权限。',
      });
    }
    if (OPENMOLE_MOCK_MODE) {
      throw new ApiError(0, {
        message:
          'Mock 模式不支持上传对象存储材料，请连接真实 API 或使用手动对象键。',
      });
    }
    return uploadMaterial.mutateAsync({ file, tenantId });
  };
  const handleDownloadMaterial = async (
    index: number,
    material: VerificationMaterial,
  ) => {
    if (!current) return;
    setMaterialError(null);
    if (OPENMOLE_MOCK_MODE) {
      setMaterialError(
        new ApiError(0, {
          message: 'Mock 模式不支持读取对象存储材料，请连接真实 API。',
        }),
      );
      return;
    }
    setDownloadingIndex(index);
    try {
      const result = await getVerificationMaterialContent(
        current.id,
        index,
        {
          download: true,
          context: auth.activeContext,
        },
      );
      const url = URL.createObjectURL(result.blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = ensureMaterialDownloadName(material);
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setMaterialError(error);
    } finally {
      setDownloadingIndex(null);
    }
  };

  return (
    <div className="verification-page verification-ios">
      <Page
        title="租户资质认证"
        description="集中提交、审核企业或个人主体材料，并保留认证与审计历史。"
        right={
          <div className="row-actions">
            <button
              type="button"
              className="ghost-button"
              disabled={list.isFetching}
              onClick={() => void list.refetch()}
            >
              <RefreshCw size={15} />
              刷新
            </button>
            {canSubmitVerification ? (
              <button
                type="button"
                className="primary-button"
                onClick={() => {
                  create.reset();
                  setEditTarget(null);
                  setCreateOpen(true);
                }}
              >
                <Plus size={15} />
                提交认证
              </button>
            ) : null}
          </div>
        }
      >
      {notice ? <SuccessBanner message={notice} /> : null}
      {list.isError ? <ErrorBanner error={list.error} /> : null}
      <section className="verification-overview-grid">
        <article>
          <ShieldAlert size={20} />
          <strong>{list.data?.counts?.pending ?? '—'}</strong>
          <span>待审核</span>
        </article>
        <article>
          <BadgeCheck size={20} />
          <strong>{list.data?.counts?.approved ?? '—'}</strong>
          <span>累计通过</span>
        </article>
        <article>
          <Building2 size={20} />
          <strong>{list.data?.counts?.all ?? '—'}</strong>
          <span>认证记录</span>
        </article>
      </section>
      <StatusTabs
        tabs={tabs}
        activeKey={status}
        onChange={(next) => {
          setStatus(next as VerificationStatus | '');
          setPage(1);
        }}
      />
      <FilterBar
        fields={[
          {
            key: 'search',
            label: '主体 / 编号',
            type: 'text',
            placeholder: '主体名称、登记编号、联系人',
          },
          {
            key: 'verificationType',
            label: '认证主体',
            type: 'select',
            options: Object.entries(typeLabels).map(([value, label]) => ({
              value,
              label,
            })),
          },
        ]}
        values={{ search: searchDraft, verificationType }}
        onChange={(next) => {
          setSearchDraft(next.search ?? '');
          setVerificationType((next.verificationType ?? '') as VerificationType | '');
        }}
        onApply={() => {
          setSearch(searchDraft.trim());
          setPage(1);
        }}
        onReset={() => {
          setSearchDraft('');
          setSearch('');
          setVerificationType('');
          setPage(1);
        }}
      />
      <section className="panel table-shell">
        <div className="table-header">
          <div>
            <h2>认证记录</h2>
            <p>共 {list.data?.total ?? items.length} 条</p>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>主体</th>
                <th>租户</th>
                <th>类型</th>
                <th>状态</th>
                <th>提交时间</th>
                <th>审核时间</th>
              </tr>
            </thead>
            <tbody>
              {items.map((record) => {
                const meta = statusMeta[record.status];
                return (
                  <tr key={record.id}>
                    <td>
                      <button
                        type="button"
                        className="table-link"
                        onClick={() => setSelectedId(record.id)}
                      >
                        {record.legalName}
                      </button>
                      <small className="table-subline">
                        {record.registrationNo || '未填写登记编号'}
                      </small>
                    </td>
                    <td>
                      <span>{record.tenant?.name ?? record.tenantId}</span>
                      <small className="table-subline">
                        {record.tenant?.status ?? record.tenantId}
                      </small>
                    </td>
                    <td>{typeLabels[record.verificationType]}</td>
                    <td>
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                    </td>
                    <td>{formatDate(record.submittedAt)}</td>
                    <td>{formatDate(record.reviewedAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!list.isPending && !items.length ? (
          <div className="empty-state">
            <FileCheck2 size={24} />
            <strong>暂无认证记录</strong>
            <span>当前筛选条件下没有租户资质认证。</span>
          </div>
        ) : null}
        <PaginationBar
          page={page}
          itemCount={items.length}
          pageSize={PAGE_SIZE}
          pageSizeOptions={[PAGE_SIZE]}
          onPageChange={setPage}
          onPageSizeChange={() => undefined}
          disablePrev={page <= 1}
          disableNext={!list.data?.hasMore}
          showCount
        />
      </section>

      <CreateVerificationDialog
        key={`${createOpen}:${editTarget?.id ?? ''}:${auth.activeContext?.tenantId ?? ''}`}
        open={canSubmitVerification && (createOpen || Boolean(editTarget))}
        tenantId={auth.activeContext?.tenantId ?? undefined}
        record={editTarget}
        pending={create.isPending || edit.isPending || uploadMaterial.isPending}
        error={editTarget ? edit.error : create.error}
        onUpload={handleUploadMaterial}
        onCancel={() => {
          setCreateOpen(false);
          setEditTarget(null);
        }}
        onSubmit={(input) => {
          if (editTarget) {
            edit.mutate({ record: editTarget, input });
          } else {
            create.mutate(input);
          }
        }}
      />

      {selectedId && current ? (
        <DrawerFrame
          title={current.legalName}
          subtitle="租户资质审核详情"
          panelClassName="drawer-panel wide-drawer"
          role="dialog"
          ariaModal
          ariaLabel="租户资质审核详情"
          onClose={() => setSelectedId(null)}
        >
          <div className="detail-drawer-body">
            {detail.isError ? <ErrorBanner error={detail.error} /> : null}
            <div className="verification-detail-hero">
              <div>
                <Badge tone={statusMeta[current.status].tone}>
                  {statusMeta[current.status].label}
                </Badge>
                <h3>{current.legalName}</h3>
                <p>{typeLabels[current.verificationType]}</p>
              </div>
              <FileCheck2 size={34} />
            </div>
            <dl className="detail-grid">
              <div>
                <dt>租户</dt>
                <dd>{current.tenant?.name ?? current.tenantId}</dd>
              </div>
              <div>
                <dt>登记 / 证件编号</dt>
                <dd>{current.registrationNo || '—'}</dd>
              </div>
              <div>
                <dt>联系人</dt>
                <dd>{current.contactName || '—'}</dd>
              </div>
              <div>
                <dt>联系电话</dt>
                <dd>{current.contactPhone || '—'}</dd>
              </div>
              <div>
                <dt>联系邮箱</dt>
                <dd>{current.contactEmail || '—'}</dd>
              </div>
              <div>
                <dt>提交时间</dt>
                <dd>{formatDate(current.submittedAt)}</dd>
              </div>
              <div>
                <dt>审核时间</dt>
                <dd>{formatDate(current.reviewedAt)}</dd>
              </div>
              <div>
                <dt>审核说明</dt>
                <dd>{current.reviewNote || '—'}</dd>
              </div>
            </dl>
            <section className="verification-materials">
              <div className="verification-materials-heading">
                <h3>证明材料</h3>
                <span>{current.materials.length} 份</span>
              </div>
              {materialError ? <ErrorBanner error={materialError} /> : null}
              {current.materials.length ? (
                <div className="verification-material-list">
                  {current.materials.map((material, index) => {
                    const kind = materialKind(material);
                    const downloading = downloadingIndex === index;
                    return (
                      <article
                        className="verification-material-card"
                        key={`${material.objectKey}-${index}`}
                      >
                        <div className="verification-material-icon">
                          {kind === 'pdf' ? (
                            <FileText size={18} />
                          ) : kind === 'image' ? (
                            <ImageIcon size={18} />
                          ) : (
                            <FileCheck2 size={18} />
                          )}
                        </div>
                        <div className="verification-material-copy">
                          <strong>
                            {material.name || `材料 ${index + 1}`}
                          </strong>
                          <div className="verification-material-meta">
                            <span>
                              {kind === 'pdf'
                                ? 'PDF 文档'
                                : kind === 'image'
                                  ? '图片'
                                  : '文件'}
                            </span>
                            {material.contentType ? (
                              <span>{material.contentType}</span>
                            ) : null}
                            {typeof material.sizeBytes === 'number' ? (
                              <span>{formatBytes(material.sizeBytes)}</span>
                            ) : null}
                          </div>
                          <details className="verification-material-key">
                            <summary>对象键</summary>
                            <code>{material.objectKey}</code>
                          </details>
                        </div>
                        <div className="verification-material-actions">
                          {kind === 'image' ? (
                            <button
                              type="button"
                              className="ghost-button verification-small-button"
                              onClick={() =>
                                setPreviewTarget({ index, material })
                              }
                            >
                              <Eye size={14} />
                              预览
                            </button>
                          ) : null}
                          {kind === 'image' || kind === 'pdf' ? (
                            <button
                              type="button"
                              className="ghost-button verification-small-button"
                              disabled={downloading}
                              onClick={() =>
                                void handleDownloadMaterial(index, material)
                              }
                            >
                              <Download size={14} />
                              {downloading
                                ? '下载中…'
                                : kind === 'pdf'
                                  ? '下载 PDF'
                                  : '下载'}
                            </button>
                          ) : (
                            <span className="verification-material-unavailable">
                              仅支持图片或 PDF
                            </span>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <p className="verification-empty-materials">
                  未提交附件材料。
                </p>
              )}
            </section>
            <div className="drawer-actions verification-review-actions">
              {current.status === 'pending' &&
              current.canReview &&
              canReviewVerification ? (
                <>
                  <button
                    type="button"
                    className="danger-button"
                    onClick={() => {
                      if (!canReviewVerification) return;
                      review.reset();
                      setReviewAction('reject');
                    }}
                  >
                    <X size={15} />
                    驳回
                  </button>
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => {
                      if (!canReviewVerification) return;
                      review.reset();
                      setReviewAction('approve');
                    }}
                  >
                    <Check size={15} />
                    审核通过
                  </button>
                </>
              ) : null}
              {current.status === 'pending' &&
              current.canEdit &&
              !current.canReview &&
              canSubmitVerification ? (
                <>
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={withdraw.isPending}
                    onClick={() => {
                      if (!canSubmitVerification) return;
                      withdraw.mutate(current);
                    }}
                  >
                    撤回认证
                  </button>
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => {
                      if (!canSubmitVerification) return;
                      edit.reset();
                      setEditTarget(current);
                    }}
                  >
                    编辑材料
                  </button>
                </>
              ) : null}
            </div>
          </div>
        </DrawerFrame>
      ) : null}

      {selectedId && current && previewTarget ? (
        <MaterialPreviewModal
          verificationId={current.id}
          materialIndex={previewTarget.index}
          material={previewTarget.material}
          context={auth.activeContext}
          onClose={() => setPreviewTarget(null)}
        />
      ) : null}

      <VerificationReviewDialog
        open={Boolean(reviewAction && current)}
        action={reviewAction ?? 'approve'}
        record={current}
        pending={review.isPending}
        error={review.error}
        onCancel={() => setReviewAction(null)}
        onConfirm={(note) => {
          if (!current || !reviewAction || !canReviewVerification) return;
          review.mutate({
            record: current,
            action: reviewAction,
            note,
          });
        }}
      />
      </Page>
    </div>
  );
}
