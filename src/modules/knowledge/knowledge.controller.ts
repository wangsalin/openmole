import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { RateLimit } from "../../common/decorators/rate-limit.decorator";
import { CurrentTenantContext } from "../../common/decorators/tenant-context.decorator";
import { RequirePermissions } from "../../common/decorators/require-permissions.decorator";
import { PermissionGuard } from "../../common/guards/permission.guard";
import { ModuleEnabledGuard } from "../../common/modules/module-enabled.guard";
import { RequireModule } from "../../common/modules/require-module.decorator";
import {
  AuthenticatedRequest,
  TenantContext,
} from "../../common/types/authenticated-request";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import {
  AddKnowledgeFileDto,
  CreatePublicKnowledgeBaseDto,
  CreatePublicKnowledgeDocumentDto,
  CreateKnowledgeBaseDto,
  DeleteKnowledgeFileDto,
  KnowledgeIntegrityQueryDto,
  KnowledgeUsageSummaryDto,
  ListKnowledgeChunksDto,
  ListKnowledgeBasesDto,
  ListKnowledgeFilesDto,
  ListKnowledgeIndexVersionsDto,
  ListPublicKnowledgeDocumentsDto,
  ListMediaAssetsDto,
  OpenRagQueryDto,
  PublicKnowledgeUsageQueryDto,
  RagDebugQueryDto,
  RagScopeQueryDto,
  RetryKnowledgeFileDto,
  SaveRagConfigDto,
  UploadKnowledgeFileDto,
  UploadKnowledgeFilesBatchDto,
  UpdatePublicKnowledgeBaseDto,
  UpdatePublicKnowledgeDocumentDto,
} from "./dto/knowledge.dto";
import { KnowledgeBatchUploadInterceptor } from "./knowledge-batch-upload.interceptor";
import { KnowledgeService } from "./knowledge.service";
import {
  KNOWLEDGE_UPLOAD_MAX_FILE_BYTES,
  UploadedKnowledgeFile,
} from "./knowledge-upload";

@RequireModule("knowledge")
@Controller()
export class KnowledgeController {
  constructor(private readonly knowledge: KnowledgeService) {}

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get("admin/v1/knowledge-bases")
  @RequirePermissions("knowledge.base.read")
  bases(
    @Query() query: ListKnowledgeBasesDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.bases(query, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Post("admin/v1/knowledge-bases")
  @RequirePermissions("knowledge.base.create")
  createBase(
    @Body() body: CreateKnowledgeBaseDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.createBase(body, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Post("admin/v1/knowledge-bases/:id/files")
  @RequirePermissions("knowledge.file.upload")
  addFile(
    @Param("id") knowledgeBaseId: string,
    @Body() body: AddKnowledgeFileDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.addFile(knowledgeBaseId, body, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @UseInterceptors(
    FileInterceptor("file", {
      limits: {
        files: 1,
        fileSize: KNOWLEDGE_UPLOAD_MAX_FILE_BYTES,
        fields: 2,
        fieldSize: 4096,
        parts: 3,
      },
    }),
  )
  @Post("admin/v1/knowledge-bases/:id/files/upload")
  @RequirePermissions("knowledge.file.upload")
  uploadFile(
    @Param("id") knowledgeBaseId: string,
    @UploadedFile() file: UploadedKnowledgeFile | undefined,
    @Body() body: UploadKnowledgeFileDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.knowledge.uploadFile(
      knowledgeBaseId,
      file,
      body,
      tenantContext,
      request,
    );
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @UseInterceptors(KnowledgeBatchUploadInterceptor)
  @HttpCode(HttpStatus.OK)
  @Post("admin/v1/knowledge-bases/:id/files/batch")
  @RequirePermissions("knowledge.file.upload")
  uploadFilesBatch(
    @Param("id") knowledgeBaseId: string,
    @UploadedFiles() files: UploadedKnowledgeFile[] | undefined,
    @Body() body: UploadKnowledgeFilesBatchDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.knowledge.uploadFilesBatch(
      knowledgeBaseId,
      files,
      body,
      tenantContext,
      request,
    );
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Post("admin/v1/knowledge-bases/:id/rebuild-index")
  @RequirePermissions("knowledge.index.rebuild")
  rebuild(
    @Param("id") knowledgeBaseId: string,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.knowledge.enqueueRebuild(
      knowledgeBaseId,
      tenantContext,
      request,
    );
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get("admin/v1/knowledge-bases/:id/index-versions")
  @RequirePermissions("knowledge.config.read")
  indexVersions(
    @Param("id") knowledgeBaseId: string,
    @Query() query: ListKnowledgeIndexVersionsDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.indexVersions(knowledgeBaseId, query, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get("admin/v1/ai/rag/config")
  @RequirePermissions("knowledge.config.read")
  ragConfig(
    @Query() query: RagScopeQueryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.ragConfig(query, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Patch("admin/v1/ai/rag/config")
  @RequirePermissions("knowledge.config.update")
  saveRagConfig(
    @Body() body: SaveRagConfigDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.saveRagConfig(body, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Post("admin/v1/ai/rag/debug-query")
  @RequirePermissions("knowledge.rag.test")
  debugRagQuery(
    @Body() body: RagDebugQueryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.debugRagQuery(body, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get("admin/v1/knowledge-files")
  @RequirePermissions("knowledge.file.read")
  files(
    @Query() query: ListKnowledgeFilesDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.knowledgeFiles(query, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get("admin/v1/knowledge-files/:id")
  @RequirePermissions("knowledge.file.read")
  fileDetail(
    @Param("id") id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.knowledgeFileDetail(id, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get("admin/v1/knowledge/media-assets")
  @RequirePermissions("knowledge.file.read")
  mediaAssets(
    @Query() query: ListMediaAssetsDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.mediaAssets(query, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get("admin/v1/knowledge/media-assets/:id/content")
  @RequirePermissions("knowledge.file.read")
  async mediaAssetContent(
    @Param("id") id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    const content = await this.knowledge.mediaAssetContent(id, tenantContext);
    return new StreamableFile(content.body, {
      type: content.contentType,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(content.fileName)}`,
    });
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Post("admin/v1/knowledge-files/:id/retry")
  @RequirePermissions("knowledge.file.retry")
  retryFile(
    @Param("id") id: string,
    @Body() body: RetryKnowledgeFileDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.knowledge.retryFile(id, body, tenantContext, request);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Delete("admin/v1/knowledge-files/:id")
  @RequirePermissions("knowledge.file.delete")
  deleteFile(
    @Param("id") id: string,
    @Body() body: DeleteKnowledgeFileDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.knowledge.deleteFile(id, body, tenantContext, request);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get("admin/v1/knowledge-chunks")
  @RequirePermissions("knowledge.chunk.read")
  chunks(
    @Query() query: ListKnowledgeChunksDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.knowledgeChunks(query, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get("admin/v1/knowledge/integrity")
  @RequirePermissions("knowledge.integrity.read")
  integrity(
    @Query() query: KnowledgeIntegrityQueryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.knowledgeIntegrity(query, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get("admin/v1/ai/knowledge-usage")
  @RequirePermissions("knowledge.analytics.read")
  usageSummary(
    @Query() query: KnowledgeUsageSummaryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.usageSummary(query, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get("admin/v1/knowledge/public-bases")
  @RequirePermissions("knowledge.public.read")
  publicBases(
    @Query() query: RagScopeQueryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.publicBases(query, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Post("admin/v1/knowledge/public-bases")
  @RequirePermissions("knowledge.public.update")
  createPublicBase(
    @Body() body: CreatePublicKnowledgeBaseDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.createPublicBase(body, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Patch("admin/v1/knowledge/public-bases/:id")
  @RequirePermissions("knowledge.public.update")
  updatePublicBase(
    @Param("id") id: string,
    @Body() body: UpdatePublicKnowledgeBaseDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.updatePublicBase(id, body, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get("admin/v1/knowledge/public-bases/:id/documents")
  @RequirePermissions("knowledge.public.read")
  publicDocuments(
    @Param("id") knowledgeBaseId: string,
    @Query() query: ListPublicKnowledgeDocumentsDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.publicDocuments(
      knowledgeBaseId,
      query,
      tenantContext,
    );
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Post("admin/v1/knowledge/public-bases/:id/documents")
  @RequirePermissions("knowledge.public.update")
  createPublicDocument(
    @Param("id") knowledgeBaseId: string,
    @Body() body: CreatePublicKnowledgeDocumentDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.createPublicDocument(
      knowledgeBaseId,
      body,
      tenantContext,
    );
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get("admin/v1/knowledge/public-documents/:id")
  @RequirePermissions("knowledge.public.read")
  publicDocument(
    @Param("id") id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.publicDocument(id, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Patch("admin/v1/knowledge/public-documents/:id")
  @RequirePermissions("knowledge.public.update")
  updatePublicDocument(
    @Param("id") id: string,
    @Body() body: UpdatePublicKnowledgeDocumentDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.updatePublicDocument(id, body, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Delete("admin/v1/knowledge/public-documents/:id")
  @RequirePermissions("knowledge.public.update")
  deletePublicDocument(
    @Param("id") id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.deletePublicDocument(id, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Post("admin/v1/knowledge/public-documents/:id/publish")
  @RequirePermissions("knowledge.public.publish")
  publishPublicDocument(
    @Param("id") id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.publishPublicDocument(id, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Post("admin/v1/knowledge/public-documents/:id/archive")
  @RequirePermissions("knowledge.public.update")
  archivePublicDocument(
    @Param("id") id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.archivePublicDocument(id, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get("admin/v1/knowledge/public-documents/:id/versions")
  @RequirePermissions("knowledge.public.update")
  publicDocumentVersions(
    @Param("id") id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.publicDocumentVersions(id, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Post(
    "admin/v1/knowledge/public-documents/:id/versions/:version/restore",
  )
  @RequirePermissions("knowledge.public.update")
  restorePublicDocumentVersion(
    @Param("id") id: string,
    @Param("version", ParseIntPipe) version: number,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.restorePublicDocumentVersion(
      id,
      version,
      tenantContext,
    );
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get("admin/v1/knowledge/public-bases/:id/documents/usage")
  @RequirePermissions("knowledge.public.analytics.read")
  publicDocumentUsage(
    @Param("id") knowledgeBaseId: string,
    @Query() query: PublicKnowledgeUsageQueryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.knowledge.publicDocumentUsage(
      knowledgeBaseId,
      query,
      tenantContext,
    );
  }

  @RateLimit({ name: "open.rag.query", limit: 60, windowSec: 60 })
  @Post("open/v1/rag/query")
  ragQuery(
    @Body() body: OpenRagQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.knowledge.ragQuery(body, request, "rag:query");
  }

  @RateLimit({ name: "open.knowledge.query", limit: 60, windowSec: 60 })
  @Post("open/v1/knowledge-bases/:id/query")
  queryBase(
    @Param("id") knowledgeBaseId: string,
    @Body() body: OpenRagQueryDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.knowledge.ragQuery(
      { ...body, knowledgeBaseId },
      request,
      "knowledge:query",
    );
  }
}
