import {
  BadRequestException,
  HttpException,
  PayloadTooLargeException,
} from "@nestjs/common";
import { createHash } from "node:crypto";

export const KNOWLEDGE_UPLOAD_MAX_FILES = 10;
export const KNOWLEDGE_UPLOAD_MAX_FILE_BYTES = 20 * 1024 * 1024;
export const KNOWLEDGE_UPLOAD_MAX_TOTAL_BYTES = 100 * 1024 * 1024;
export const KNOWLEDGE_UPLOAD_ACCEPTED_EXTENSIONS = [
  ".pdf",
  ".docx",
  ".txt",
  ".md",
  ".markdown",
  ".json",
] as const;

export interface UploadedKnowledgeFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
  oversized?: boolean;
}

export interface NormalizedKnowledgeUpload {
  fileName: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  buffer: Buffer;
  hash: string;
}

export interface KnowledgeUploadReason {
  code: string;
  message: string;
}

export type KnowledgeBatchUploadStatus = "created" | "rejected" | "failed";

export interface KnowledgeBatchUploadItem {
  fileName: string;
  status: KnowledgeBatchUploadStatus;
  fileId: string | null;
  reason: KnowledgeUploadReason | null;
}

export interface KnowledgeBatchUploadResult {
  items: KnowledgeBatchUploadItem[];
  totals: {
    accepted: number;
    rejected: number;
    failed: number;
  };
}

export interface KnowledgeBatchUploadStorage {
  _handleFile(
    request: object,
    file: { stream: NodeJS.ReadableStream },
    callback: (
      error?: unknown,
      info?: { buffer?: Buffer; size?: number; oversized?: boolean },
    ) => void,
  ): void;
  _removeFile(
    request: object,
    file: { buffer?: Buffer },
    callback: (error?: unknown) => void,
  ): void;
}

const uploadTypes = [
  {
    extensions: [".pdf"],
    mimeTypes: ["application/pdf"],
    canonicalMimeType: "application/pdf",
  },
  {
    extensions: [".docx"],
    mimeTypes: [
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/zip",
      "application/octet-stream",
    ],
    canonicalMimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
  {
    extensions: [".txt"],
    mimeTypes: ["text/plain", "application/octet-stream"],
    canonicalMimeType: "text/plain",
  },
  {
    extensions: [".md", ".markdown"],
    mimeTypes: ["text/markdown", "text/plain", "application/octet-stream"],
    canonicalMimeType: "text/markdown",
  },
  {
    extensions: [".json"],
    mimeTypes: ["application/json", "text/json", "text/plain"],
    canonicalMimeType: "application/json",
  },
] as const;

const SAFE_REASONS: Record<string, string> = {
  KNOWLEDGE_FILE_REQUIRED: "A non-empty file is required",
  KNOWLEDGE_FILE_TYPE_UNSUPPORTED:
    "Supported file types are PDF, DOCX, TXT, Markdown, and JSON",
  KNOWLEDGE_FILE_MIME_MISMATCH:
    "The uploaded file MIME type does not match its extension",
  KNOWLEDGE_FILE_TOO_LARGE:
    "The file exceeds the maximum allowed upload size",
  KNOWLEDGE_FILE_NAME_INVALID: "Knowledge file name is invalid",
  KNOWLEDGE_FILE_SIGNATURE_INVALID:
    "The uploaded file content does not match its declared type",
  KNOWLEDGE_JSON_INVALID: "The uploaded JSON file is invalid",
  KNOWLEDGE_FILE_DUPLICATE:
    "An identical file already exists in this knowledge base",
  KNOWLEDGE_FILE_INVALID: "The file could not be validated",
  KNOWLEDGE_STORAGE_UNAVAILABLE: "Knowledge object storage is unavailable",
  KNOWLEDGE_STORAGE_WRITE_FAILED:
    "Object storage could not accept the file",
  KNOWLEDGE_FILE_PERSIST_FAILED: "The file metadata could not be saved",
  KNOWLEDGE_PARSE_QUEUE_UNAVAILABLE:
    "Knowledge parse job could not be queued",
  KNOWLEDGE_UPLOAD_FILES_REQUIRED: "At least one file is required",
  KNOWLEDGE_UPLOAD_TOO_MANY_FILES:
    "At most 10 files can be uploaded at once",
  KNOWLEDGE_UPLOAD_TOTAL_SIZE_EXCEEDED:
    "Total upload size must not exceed 100 MiB",
  KNOWLEDGE_UPLOAD_MULTIPART_INVALID: "Malformed multipart upload",
  KNOWLEDGE_UPLOAD_FIELD_INVALID: "Upload files using the files field",
  KNOWLEDGE_FILE_UPLOAD_FAILED: "The file could not be uploaded",
};

export function knowledgeUploadReason(code: string): KnowledgeUploadReason {
  const safeCode = Object.hasOwn(SAFE_REASONS, code)
    ? code
    : "KNOWLEDGE_FILE_UPLOAD_FAILED";
  return {
    code: safeCode,
    message: SAFE_REASONS[safeCode],
  };
}

export function safeKnowledgeUploadReason(
  error: unknown,
  fallbackCode = "KNOWLEDGE_FILE_UPLOAD_FAILED",
): KnowledgeUploadReason {
  const rawCode = extractKnowledgeErrorCode(error);
  if (!rawCode) return knowledgeUploadReason(fallbackCode);
  const normalizedCode =
    rawCode.startsWith("KNOWLEDGE_STORAGE_") &&
    rawCode !== "KNOWLEDGE_STORAGE_WRITE_FAILED"
      ? "KNOWLEDGE_STORAGE_UNAVAILABLE"
      : rawCode;
  return knowledgeUploadReason(
    Object.hasOwn(SAFE_REASONS, normalizedCode)
      ? normalizedCode
      : fallbackCode,
  );
}

export function safeKnowledgeUploadFileName(value: unknown, index = 0) {
  const raw = typeof value === "string" ? value : "";
  const baseName = raw.split(/[\\/]/).pop() ?? "";
  const cleaned = [...baseName]
    .filter((character) => character.charCodeAt(0) >= 32)
    .join("")
    .trim()
    .slice(0, 120);
  return cleaned || `file-${index + 1}`;
}

export function normalizeKnowledgeUpload(
  file: UploadedKnowledgeFile | undefined,
  maxBytes: number,
): NormalizedKnowledgeUpload {
  if (
    file?.oversized ||
    (file && Number.isFinite(file.size) && file.size > maxBytes) ||
    (file?.buffer && file.buffer.byteLength > maxBytes)
  ) {
    throw new BadRequestException(
      knowledgeUploadReason("KNOWLEDGE_FILE_TOO_LARGE"),
    );
  }
  if (!file?.buffer?.byteLength) {
    throw new BadRequestException(
      knowledgeUploadReason("KNOWLEDGE_FILE_REQUIRED"),
    );
  }
  const fileName = sanitizeFileName(file.originalname);
  const extension = extensionOf(fileName);
  const type = uploadTypes.find((candidate) =>
    candidate.extensions.includes(extension as never),
  );
  if (!type) {
    throw new BadRequestException(
      knowledgeUploadReason("KNOWLEDGE_FILE_TYPE_UNSUPPORTED"),
    );
  }
  const declaredMimeType = (file.mimetype || "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (
    declaredMimeType &&
    !type.mimeTypes.includes(declaredMimeType as never)
  ) {
    throw new BadRequestException(
      knowledgeUploadReason("KNOWLEDGE_FILE_MIME_MISMATCH"),
    );
  }
  assertFileSignature(extension, file.buffer);
  return {
    fileName,
    extension,
    mimeType: type.canonicalMimeType,
    sizeBytes: file.buffer.byteLength,
    buffer: file.buffer,
    hash: createHash("sha256").update(file.buffer).digest("hex"),
  };
}

export function createKnowledgeBatchUploadStorage(
  options: { maxFileBytes?: number; maxTotalBytes?: number } = {},
): KnowledgeBatchUploadStorage {
  const maxFileBytes =
    options.maxFileBytes ?? KNOWLEDGE_UPLOAD_MAX_FILE_BYTES;
  const maxTotalBytes =
    options.maxTotalBytes ?? KNOWLEDGE_UPLOAD_MAX_TOTAL_BYTES;
  const requestTotals = new WeakMap<object, number>();

  return {
    _handleFile(request, file, callback) {
      const chunks: Buffer[] = [];
      const requestKey =
        request && typeof request === "object" ? request : {};
      let size = 0;
      let oversized = false;
      let settled = false;

      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        chunks.length = 0;
        callback(error);
      };

      file.stream.on("data", (chunk: Buffer | Uint8Array | string) => {
        if (settled) return;
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.byteLength;
        const total = (requestTotals.get(requestKey) ?? 0) + buffer.byteLength;
        requestTotals.set(requestKey, total);
        if (total > maxTotalBytes) {
          fail(
            new PayloadTooLargeException(
              knowledgeUploadReason("KNOWLEDGE_UPLOAD_TOTAL_SIZE_EXCEEDED"),
            ),
          );
          return;
        }
        if (oversized) return;
        if (size > maxFileBytes) {
          oversized = true;
          chunks.length = 0;
          return;
        }
        chunks.push(buffer);
      });
      file.stream.once("end", () => {
        if (settled) return;
        settled = true;
        callback(undefined, {
          buffer: oversized ? Buffer.alloc(0) : Buffer.concat(chunks),
          size,
          oversized,
        });
      });
      file.stream.once("error", (error: unknown) => fail(error));
    },
    _removeFile(_request, file, callback) {
      delete file.buffer;
      callback();
    },
  };
}

export function normalizeKnowledgeUploadTransportError(error: unknown) {
  if (error instanceof HttpException) {
    const response = error.getResponse();
    if (
      response &&
      typeof response === "object" &&
      "code" in response &&
      typeof response.code === "string"
    ) {
      return error;
    }
    const mapped = transportExceptionFor(
      error.getStatus(),
      uploadErrorMessage(error),
    );
    return mapped ?? error;
  }
  if (error instanceof Error) {
    return transportExceptionFor(400, error.message) ?? error;
  }
  return error;
}

function transportExceptionFor(status: number, message: string) {
  const normalized = message.toLowerCase();
  if (status === 413 || normalized.includes("file too large")) {
    return new PayloadTooLargeException(
      knowledgeUploadReason("KNOWLEDGE_FILE_TOO_LARGE"),
    );
  }
  if (
    normalized.includes("too many files") ||
    /unexpected (?:file )?field\s*[-:]\s*files\b/.test(normalized)
  ) {
    return new BadRequestException(
      knowledgeUploadReason("KNOWLEDGE_UPLOAD_TOO_MANY_FILES"),
    );
  }
  if (/unexpected (?:file )?field/.test(normalized)) {
    return new BadRequestException(
      knowledgeUploadReason("KNOWLEDGE_UPLOAD_FIELD_INVALID"),
    );
  }
  if (
    /multipart|boundary|malformed|unexpected end|too many parts|too many fields|field name|invalid field|field nesting|field array/.test(
      normalized,
    )
  ) {
    return new BadRequestException(
      knowledgeUploadReason("KNOWLEDGE_UPLOAD_MULTIPART_INVALID"),
    );
  }
  return undefined;
}

function uploadErrorMessage(error: HttpException) {
  const response = error.getResponse();
  if (typeof response === "string") return response;
  if (response && typeof response === "object") {
    const message = (response as { message?: unknown }).message;
    if (typeof message === "string") return message;
    if (Array.isArray(message)) return message.join(" ");
  }
  return error.message;
}

function extractKnowledgeErrorCode(error: unknown) {
  if (!error || typeof error !== "object") return undefined;
  const direct = (error as { code?: unknown }).code;
  if (typeof direct === "string" && direct) return direct;
  const getResponse = (error as { getResponse?: () => unknown }).getResponse;
  if (typeof getResponse !== "function") return undefined;
  try {
    const response = getResponse.call(error);
    if (response && typeof response === "object" && "code" in response) {
      const code = (response as { code?: unknown }).code;
      return typeof code === "string" && code ? code : undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function sanitizeFileName(value: string) {
  const name = value.trim();
  if (
    !name ||
    name.length > 200 ||
    name.includes("/") ||
    name.includes("\\") ||
    [...name].some((character) => character.charCodeAt(0) < 32)
  ) {
    throw new BadRequestException(
      knowledgeUploadReason("KNOWLEDGE_FILE_NAME_INVALID"),
    );
  }
  return name;
}

function extensionOf(fileName: string) {
  const dot = fileName.lastIndexOf(".");
  return dot <= 0 ? "" : fileName.slice(dot).toLowerCase();
}

function assertFileSignature(extension: string, buffer: Buffer) {
  if (extension === ".pdf") {
    if (buffer.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw invalidSignature();
    }
    return;
  }
  if (extension === ".docx") {
    const signature = buffer.subarray(0, 4);
    if (
      signature[0] !== 0x50 ||
      signature[1] !== 0x4b ||
      ![0x03, 0x05, 0x07].includes(signature[2]) ||
      ![0x04, 0x06, 0x08].includes(signature[3])
    ) {
      throw invalidSignature();
    }
    return;
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    throw invalidSignature();
  }
  if (text.includes("\u0000")) throw invalidSignature();
  if (extension === ".json") {
    try {
      JSON.parse(text);
    } catch {
      throw new BadRequestException(
        knowledgeUploadReason("KNOWLEDGE_JSON_INVALID"),
      );
    }
  }
}

function invalidSignature() {
  return new BadRequestException(
    knowledgeUploadReason("KNOWLEDGE_FILE_SIGNATURE_INVALID"),
  );
}
