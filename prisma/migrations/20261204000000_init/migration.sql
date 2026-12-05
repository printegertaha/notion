-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "user" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "hasRealEmail" BOOLEAN NOT NULL DEFAULT true,
    "phone" TEXT,
    "image" TEXT,
    "preferredLang" TEXT NOT NULL DEFAULT 'ar',
    "preferredTheme" TEXT NOT NULL DEFAULT 'system',
    "editorAppearance" JSONB NOT NULL DEFAULT '{"font":"default","smallText":false,"fullWidth":false}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session" (
    "id" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "token" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "userId" TEXT NOT NULL,

    CONSTRAINT "session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "idToken" TEXT,
    "accessTokenExpiresAt" TIMESTAMP(3),
    "refreshTokenExpiresAt" TIMESTAMP(3),
    "scope" TEXT,
    "password" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification" (
    "id" TEXT NOT NULL,
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "verification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rateLimit" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "lastRequest" BIGINT NOT NULL,

    CONSTRAINT "rateLimit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_limit_bucket" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "windowStart" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rate_limit_bucket_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "page" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "parentPageId" TEXT,
    "databaseId" TEXT,
    "title" TEXT NOT NULL DEFAULT '',
    "titleDirection" TEXT NOT NULL DEFAULT 'rtl',
    "titleAlignment" TEXT NOT NULL DEFAULT 'right',
    "icon" JSONB,
    "cover" JSONB,
    "sortKey" TEXT NOT NULL DEFAULT '000001',
    "appearance" JSONB NOT NULL DEFAULT '{"font":"default","smallText":false,"fullWidth":false}',
    "propertiesJson" JSONB NOT NULL DEFAULT '{}',
    "uniqueSeq" INTEGER,
    "isTemplate" BOOLEAN NOT NULL DEFAULT false,
    "trashGroupId" TEXT,
    "deletedParentId" TEXT,
    "deletedAt" TIMESTAMP(3),
    "serverVersion" INTEGER NOT NULL DEFAULT 1,
    "localRevision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "page_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "page_document" (
    "id" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "contentJson" JSONB NOT NULL,
    "searchText" TEXT NOT NULL DEFAULT '',
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "serverVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "page_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "popup_document" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "sourceDocumentId" TEXT NOT NULL,
    "sourceBlockId" TEXT NOT NULL,
    "parentPopupDocumentId" TEXT,
    "title" TEXT NOT NULL DEFAULT '',
    "contentJson" JSONB NOT NULL,
    "searchText" TEXT NOT NULL DEFAULT '',
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "serverVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "popup_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "database" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "parentPageId" TEXT,
    "inlineBlockId" TEXT,
    "title" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "icon" JSONB,
    "nextUniqueSeq" INTEGER NOT NULL DEFAULT 1,
    "trashGroupId" TEXT,
    "deletedAt" TIMESTAMP(3),
    "serverVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "database_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "database_property" (
    "id" TEXT NOT NULL,
    "databaseId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "config" JSONB NOT NULL DEFAULT '{}',
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "database_property_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "database_view" (
    "id" TEXT NOT NULL,
    "databaseId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "config" JSONB NOT NULL DEFAULT '{}',
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "database_view_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "database_relation_value" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "relationPropertyId" TEXT NOT NULL,
    "sourcePageId" TEXT NOT NULL,
    "targetPageId" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "database_relation_value_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "checksum" TEXT,
    "width" INTEGER,
    "height" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_reference" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "blockId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_reference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "page_link" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "sourcePageId" TEXT NOT NULL,
    "targetPageId" TEXT NOT NULL,
    "sourceBlockId" TEXT NOT NULL,
    "linkType" TEXT NOT NULL,
    "targetBlockId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "page_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "page_version" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "icon" JSONB,
    "cover" JSONB,
    "documentJson" JSONB NOT NULL,
    "popupsJson" JSONB NOT NULL DEFAULT '[]',
    "propertiesJson" JSONB NOT NULL DEFAULT '{}',
    "reason" TEXT NOT NULL DEFAULT 'interval',
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "revisionNumber" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "page_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_op_log" (
    "id" TEXT NOT NULL,
    "opId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "opType" TEXT NOT NULL,
    "resultJson" JSONB,
    "acknowledgedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_op_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_email_key" ON "user"("email");

-- CreateIndex
CREATE UNIQUE INDEX "user_phone_key" ON "user"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "session_token_key" ON "session"("token");

-- CreateIndex
CREATE INDEX "session_userId_idx" ON "session"("userId");

-- CreateIndex
CREATE INDEX "account_userId_idx" ON "account"("userId");

-- CreateIndex
CREATE INDEX "verification_identifier_idx" ON "verification"("identifier");

-- CreateIndex
CREATE UNIQUE INDEX "rateLimit_key_key" ON "rateLimit"("key");

-- CreateIndex
CREATE INDEX "page_ownerId_parentPageId_sortKey_idx" ON "page"("ownerId", "parentPageId", "sortKey");

-- CreateIndex
CREATE INDEX "page_ownerId_databaseId_idx" ON "page"("ownerId", "databaseId");

-- CreateIndex
CREATE INDEX "page_ownerId_deletedAt_idx" ON "page"("ownerId", "deletedAt");

-- CreateIndex
CREATE INDEX "page_ownerId_updatedAt_idx" ON "page"("ownerId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "page_databaseId_uniqueSeq_key" ON "page"("databaseId", "uniqueSeq");

-- CreateIndex
CREATE UNIQUE INDEX "page_document_pageId_key" ON "page_document"("pageId");

-- CreateIndex
CREATE INDEX "page_document_ownerId_updatedAt_idx" ON "page_document"("ownerId", "updatedAt");

-- CreateIndex
CREATE INDEX "popup_document_ownerId_sourceDocumentId_sourceBlockId_idx" ON "popup_document"("ownerId", "sourceDocumentId", "sourceBlockId");

-- CreateIndex
CREATE INDEX "popup_document_ownerId_parentPopupDocumentId_idx" ON "popup_document"("ownerId", "parentPopupDocumentId");

-- CreateIndex
CREATE INDEX "database_ownerId_deletedAt_idx" ON "database"("ownerId", "deletedAt");

-- CreateIndex
CREATE INDEX "database_ownerId_parentPageId_idx" ON "database"("ownerId", "parentPageId");

-- CreateIndex
CREATE INDEX "database_property_databaseId_order_idx" ON "database_property"("databaseId", "order");

-- CreateIndex
CREATE INDEX "database_property_ownerId_databaseId_idx" ON "database_property"("ownerId", "databaseId");

-- CreateIndex
CREATE INDEX "database_view_databaseId_order_idx" ON "database_view"("databaseId", "order");

-- CreateIndex
CREATE INDEX "database_view_ownerId_databaseId_idx" ON "database_view"("ownerId", "databaseId");

-- CreateIndex
CREATE INDEX "database_relation_value_ownerId_sourcePageId_idx" ON "database_relation_value"("ownerId", "sourcePageId");

-- CreateIndex
CREATE INDEX "database_relation_value_ownerId_targetPageId_idx" ON "database_relation_value"("ownerId", "targetPageId");

-- CreateIndex
CREATE UNIQUE INDEX "database_relation_value_relationPropertyId_sourcePageId_tar_key" ON "database_relation_value"("relationPropertyId", "sourcePageId", "targetPageId");

-- CreateIndex
CREATE UNIQUE INDEX "asset_storagePath_key" ON "asset"("storagePath");

-- CreateIndex
CREATE INDEX "asset_ownerId_status_idx" ON "asset"("ownerId", "status");

-- CreateIndex
CREATE INDEX "asset_reference_ownerId_assetId_idx" ON "asset_reference"("ownerId", "assetId");

-- CreateIndex
CREATE INDEX "asset_reference_ownerId_entityType_entityId_idx" ON "asset_reference"("ownerId", "entityType", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "asset_reference_assetId_entityType_entityId_blockId_key" ON "asset_reference"("assetId", "entityType", "entityId", "blockId");

-- CreateIndex
CREATE INDEX "page_link_ownerId_targetPageId_idx" ON "page_link"("ownerId", "targetPageId");

-- CreateIndex
CREATE INDEX "page_link_ownerId_sourcePageId_idx" ON "page_link"("ownerId", "sourcePageId");

-- CreateIndex
CREATE UNIQUE INDEX "page_link_sourcePageId_sourceBlockId_targetPageId_linkType_key" ON "page_link"("sourcePageId", "sourceBlockId", "targetPageId", "linkType");

-- CreateIndex
CREATE INDEX "page_version_ownerId_pageId_createdAt_idx" ON "page_version"("ownerId", "pageId", "createdAt");

-- CreateIndex
CREATE INDEX "sync_op_log_ownerId_acknowledgedAt_idx" ON "sync_op_log"("ownerId", "acknowledgedAt");

-- CreateIndex
CREATE UNIQUE INDEX "sync_op_log_ownerId_opId_key" ON "sync_op_log"("ownerId", "opId");

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account" ADD CONSTRAINT "account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page" ADD CONSTRAINT "page_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page" ADD CONSTRAINT "page_parentPageId_fkey" FOREIGN KEY ("parentPageId") REFERENCES "page"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page" ADD CONSTRAINT "page_databaseId_fkey" FOREIGN KEY ("databaseId") REFERENCES "database"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_document" ADD CONSTRAINT "page_document_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_document" ADD CONSTRAINT "page_document_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "popup_document" ADD CONSTRAINT "popup_document_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "popup_document" ADD CONSTRAINT "popup_document_parentPopupDocumentId_fkey" FOREIGN KEY ("parentPopupDocumentId") REFERENCES "popup_document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database" ADD CONSTRAINT "database_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_property" ADD CONSTRAINT "database_property_databaseId_fkey" FOREIGN KEY ("databaseId") REFERENCES "database"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_view" ADD CONSTRAINT "database_view_databaseId_fkey" FOREIGN KEY ("databaseId") REFERENCES "database"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_relation_value" ADD CONSTRAINT "database_relation_value_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_relation_value" ADD CONSTRAINT "database_relation_value_relationPropertyId_fkey" FOREIGN KEY ("relationPropertyId") REFERENCES "database_property"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_relation_value" ADD CONSTRAINT "database_relation_value_sourcePageId_fkey" FOREIGN KEY ("sourcePageId") REFERENCES "page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_relation_value" ADD CONSTRAINT "database_relation_value_targetPageId_fkey" FOREIGN KEY ("targetPageId") REFERENCES "page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset" ADD CONSTRAINT "asset_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_reference" ADD CONSTRAINT "asset_reference_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_reference" ADD CONSTRAINT "asset_reference_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "asset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_link" ADD CONSTRAINT "page_link_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_link" ADD CONSTRAINT "page_link_sourcePageId_fkey" FOREIGN KEY ("sourcePageId") REFERENCES "page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_link" ADD CONSTRAINT "page_link_targetPageId_fkey" FOREIGN KEY ("targetPageId") REFERENCES "page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_version" ADD CONSTRAINT "page_version_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_version" ADD CONSTRAINT "page_version_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_op_log" ADD CONSTRAINT "sync_op_log_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

