CREATE TYPE "PublicKnowledgeDocumentStatus" AS ENUM (
  'draft',
  'published',
  'archived'
);

ALTER TABLE "knowledge_chunks"
ADD COLUMN "public_document_id" TEXT;

CREATE INDEX "knowledge_chunks_public_document_id_idx"
ON "knowledge_chunks"("public_document_id");

CREATE TABLE "public_knowledge_documents" (
  "id" TEXT NOT NULL,
  "app_id" TEXT NOT NULL,
  "knowledge_base_id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "slug" TEXT,
  "summary" TEXT,
  "content" TEXT NOT NULL,
  "status" "PublicKnowledgeDocumentStatus" NOT NULL DEFAULT 'draft',
  "version" INTEGER NOT NULL DEFAULT 0,
  "published_at" TIMESTAMP(3),
  "created_by" TEXT,
  "updated_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "deleted_at" TIMESTAMP(3),
  CONSTRAINT "public_knowledge_documents_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "public_knowledge_documents_knowledge_base_id_slug_key"
ON "public_knowledge_documents"("knowledge_base_id", "slug");

CREATE INDEX "public_knowledge_documents_app_id_knowledge_base_id_status_updated_at_idx"
ON "public_knowledge_documents"("app_id", "knowledge_base_id", "status", "updated_at");

CREATE TABLE "public_knowledge_document_versions" (
  "id" TEXT NOT NULL,
  "document_id" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "summary" TEXT,
  "content" TEXT NOT NULL,
  "created_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "public_knowledge_document_versions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "public_knowledge_document_versions_document_id_version_key"
ON "public_knowledge_document_versions"("document_id", "version");

CREATE INDEX "public_knowledge_document_versions_document_id_created_at_idx"
ON "public_knowledge_document_versions"("document_id", "created_at");
