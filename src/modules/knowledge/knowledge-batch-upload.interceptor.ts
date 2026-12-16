import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import { FilesInterceptor } from "@nestjs/platform-express";
import {
  createKnowledgeBatchUploadStorage,
  KNOWLEDGE_UPLOAD_MAX_FILES,
  KNOWLEDGE_UPLOAD_MAX_TOTAL_BYTES,
  normalizeKnowledgeUploadTransportError,
} from "./knowledge-upload";

const DelegateFilesInterceptor = FilesInterceptor(
  "files",
  KNOWLEDGE_UPLOAD_MAX_FILES,
  {
    storage: createKnowledgeBatchUploadStorage(),
    limits: {
      files: KNOWLEDGE_UPLOAD_MAX_FILES,
      fileSize: KNOWLEDGE_UPLOAD_MAX_TOTAL_BYTES,
      fields: 4,
      fieldSize: 4096,
      parts: KNOWLEDGE_UPLOAD_MAX_FILES + 4,
    },
  },
);

@Injectable()
export class KnowledgeBatchUploadInterceptor implements NestInterceptor {
  private readonly delegate = new DelegateFilesInterceptor();

  async intercept(context: ExecutionContext, next: CallHandler) {
    try {
      return await this.delegate.intercept(context, next);
    } catch (error) {
      throw normalizeKnowledgeUploadTransportError(error);
    }
  }
}
