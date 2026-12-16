import {
  BadRequestException,
  ForbiddenException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';

export const VERIFICATION_MATERIAL_MAX_BYTES = 10 * 1024 * 1024;
export const VERIFICATION_MATERIAL_MAX_COUNT = 10;

export const VERIFICATION_MATERIAL_CONTENT_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
] as const;

export type VerificationMaterialContentType =
  (typeof VERIFICATION_MATERIAL_CONTENT_TYPES)[number];

export type VerificationMaterialExtension = 'png' | 'jpg' | 'webp' | 'pdf';

export interface UploadedVerificationMaterialFile {
  originalname: string;
  mimetype: string;
  size?: number;
  buffer: Buffer;
}

export interface NormalizedVerificationMaterialUpload {
  fileName: string;
  extension: VerificationMaterialExtension;
  contentType: VerificationMaterialContentType;
  sizeBytes: number;
  buffer: Buffer;
  hash: string;
}

const TYPE_META: Record<
  VerificationMaterialContentType,
  {
    extension: VerificationMaterialExtension;
    allowedExtensions: readonly string[];
  }
> = {
  'image/png': { extension: 'png', allowedExtensions: ['.png'] },
  'image/jpeg': {
    extension: 'jpg',
    allowedExtensions: ['.jpg', '.jpeg'],
  },
  'image/webp': { extension: 'webp', allowedExtensions: ['.webp'] },
  'application/pdf': { extension: 'pdf', allowedExtensions: ['.pdf'] },
};

export function normalizeVerificationMaterialUpload(
  file: UploadedVerificationMaterialFile | undefined,
  options: { displayName?: string; maxBytes?: number } = {},
): NormalizedVerificationMaterialUpload {
  const maxBytes = options.maxBytes ?? VERIFICATION_MATERIAL_MAX_BYTES;
  if (!file?.buffer || !Buffer.isBuffer(file.buffer) || !file.buffer.byteLength) {
    throw new BadRequestException({
      code: 'VERIFICATION_MATERIAL_REQUIRED',
      message: 'A non-empty verification material file is required',
    });
  }
  if (
    (typeof file.size === 'number' && file.size > maxBytes) ||
    file.buffer.byteLength > maxBytes
  ) {
    throw new PayloadTooLargeException({
      code: 'VERIFICATION_MATERIAL_TOO_LARGE',
      message: `Verification materials must be at most ${maxBytes} bytes`,
      details: { maxBytes },
    });
  }

  const declaredMimeType = normalizeMimeType(file.mimetype);
  if (!isVerificationMaterialContentType(declaredMimeType)) {
    throw new BadRequestException({
      code: 'VERIFICATION_MATERIAL_TYPE_UNSUPPORTED',
      message: 'Only PNG, JPEG, WebP images and PDF files are supported',
    });
  }

  const detectedType = detectVerificationMaterialContentType(file.buffer);
  if (!detectedType || detectedType !== declaredMimeType) {
    throw new BadRequestException({
      code: 'VERIFICATION_MATERIAL_SIGNATURE_INVALID',
      message: 'The uploaded file content does not match its declared MIME type',
    });
  }

  const originalName = sanitizeMaterialName(file.originalname, {
    allowEmpty: true,
    fallback: '',
  });
  const extension = extensionOf(originalName);
  const meta = TYPE_META[detectedType];
  if (extension && !meta.allowedExtensions.includes(extension)) {
    throw new BadRequestException({
      code: 'VERIFICATION_MATERIAL_EXTENSION_MISMATCH',
      message: 'The uploaded file extension does not match its content type',
    });
  }

  const displayName = options.displayName?.trim()
    ? sanitizeMaterialName(options.displayName)
    : originalName || `verification-material.${meta.extension}`;

  return {
    fileName: displayName,
    extension: meta.extension,
    contentType: detectedType,
    sizeBytes: file.buffer.byteLength,
    buffer: file.buffer,
    hash: createHash('sha256').update(file.buffer).digest('hex'),
  };
}

export function detectVerificationMaterialContentType(
  buffer: Buffer | Uint8Array | undefined,
): VerificationMaterialContentType | null {
  if (!buffer || buffer.byteLength < 5) return null;
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    bytes.byteLength >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    bytes.byteLength >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (bytes.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  return null;
}

export function assertSafeMaterialObjectKey(objectKey: string) {
  const normalized = typeof objectKey === 'string' ? objectKey.trim() : '';
  const segments = normalized.split('/');
  if (
    !normalized ||
    normalized.length > 512 ||
    normalized.startsWith('/') ||
    normalized.includes('\\') ||
    segments.some(
      (segment) =>
        !segment ||
        segment === '.' ||
        segment === '..' ||
        containsControlCharacter(segment),
    )
  ) {
    throw new BadRequestException({
      code: 'VERIFICATION_MATERIAL_OBJECT_KEY_INVALID',
      message: 'Verification material object key is invalid',
    });
  }
  return normalized;
}

export function assertVerificationMaterialKeyScope(
  objectKey: string,
  scope: { appId: string; tenantId: string },
) {
  const normalized = assertSafeMaterialObjectKey(objectKey);
  const segments = normalized.split('/');
  const markerIndex = segments.lastIndexOf('verification');
  if (markerIndex < 0 || segments.length - markerIndex !== 4) {
    throw new BadRequestException({
      code: 'VERIFICATION_MATERIAL_OBJECT_KEY_INVALID',
      message:
        'Verification material object key must follow [prefix/]verification/{appId}/{tenantId}/{fileName}',
    });
  }
  const [, appId, tenantId] = segments.slice(markerIndex);
  if (appId !== scope.appId || tenantId !== scope.tenantId) {
    throw new ForbiddenException({
      code: 'VERIFICATION_MATERIAL_SCOPE_MISMATCH',
      message: 'Verification material belongs to another tenant',
    });
  }
  return normalized;
}

export function buildVerificationMaterialObjectKey(input: {
  prefix: string;
  appId: string;
  tenantId: string;
  extension: VerificationMaterialExtension;
  id: string;
}) {
  const prefix = input.prefix.trim().replace(/^\/+|\/+$/g, '');
  if (prefix) {
    assertSafeMaterialObjectKey(prefix);
  }
  const appId = assertSafeKeySegment(input.appId, 'appId');
  const tenantId = assertSafeKeySegment(input.tenantId, 'tenantId');
  const id = assertSafeKeySegment(input.id, 'id');
  return assertSafeMaterialObjectKey(
    [...(prefix ? prefix.split('/') : []), 'verification', appId, tenantId, `${id}.${input.extension}`].join(
      '/',
    ),
  );
}

export function buildVerificationMaterialDownloadName(
  name: string | undefined,
  contentType: VerificationMaterialContentType,
) {
  const extension = TYPE_META[contentType].extension;
  let normalized = replaceControlCharacters(name ?? '', ' ')
    .replace(/[\\/]+/g, '-')
    .trim();
  if (!normalized) normalized = `verification-material.${extension}`;
  normalized = truncateCharacters(normalized, 120);
  const lower = normalized.toLowerCase();
  const hasExtension =
    lower.endsWith(`.${extension}`) ||
    (extension === 'jpg' && lower.endsWith('.jpeg'));
  return hasExtension ? normalized : `${normalized}.${extension}`;
}

export function buildMaterialContentDisposition(
  disposition: 'inline' | 'attachment',
  fileName: string,
) {
  const sanitized =
    truncateCharacters(
      removeLoneSurrogates(
        replaceControlCharacters(fileName, ' ')
          .replace(/["\\]/g, '_')
          .trim(),
      ),
      120,
    ) || 'verification-material';
  const asciiFallback =
    sanitized.replace(/[^\x20-\x7e]/g, '_') || 'verification-material';
  const encoded = encodeURIComponent(sanitized).replace(
    /[!'()*]/g,
    (character) =>
      `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export function isVerificationMaterialContentType(
  value: string,
): value is VerificationMaterialContentType {
  return (VERIFICATION_MATERIAL_CONTENT_TYPES as readonly string[]).includes(
    value,
  );
}

function normalizeMimeType(value: string | undefined) {
  return (value ?? '').split(';', 1)[0].trim().toLowerCase();
}

function sanitizeMaterialName(
  value: string | undefined,
  options: { allowEmpty?: boolean; fallback?: string } = {},
) {
  const name = (value ?? '').trim();
  if (!name) {
    if (options.allowEmpty) return options.fallback ?? '';
    throw new BadRequestException({
      code: 'VERIFICATION_MATERIAL_NAME_INVALID',
      message: 'Verification material name is invalid',
    });
  }
  if (
    name.length > 120 ||
    name.includes('/') ||
    name.includes('\\') ||
    containsControlCharacter(name)
  ) {
    throw new BadRequestException({
      code: 'VERIFICATION_MATERIAL_NAME_INVALID',
      message: 'Verification material name is invalid',
    });
  }
  return name;
}

function extensionOf(fileName: string) {
  const dot = fileName.lastIndexOf('.');
  return dot <= 0 ? '' : fileName.slice(dot).toLowerCase();
}

function assertSafeKeySegment(value: string, field: string) {
  const segment = value.trim();
  if (
    !segment ||
    segment === '.' ||
    segment === '..' ||
    segment.includes('/') ||
    segment.includes('\\') ||
    containsControlCharacter(segment)
  ) {
    throw new BadRequestException({
      code: 'VERIFICATION_STORAGE_KEY_INVALID',
      message: `Verification storage ${field} is invalid`,
    });
  }
  return segment;
}

function containsControlCharacter(value: string) {
  return [...value].some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });
}

function replaceControlCharacters(value: string, replacement: string) {
  return [...value]
    .map((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127 ? replacement : character;
    })
    .join('');
}

function truncateCharacters(value: string, maxLength: number) {
  return [...value].slice(0, maxLength).join('');
}

function removeLoneSurrogates(value: string) {
  let result = '';
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        result += value[index] + value[index + 1];
        index += 1;
      } else {
        result += '_';
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      result += '_';
    } else {
      result += value[index];
    }
  }
  return result;
}
