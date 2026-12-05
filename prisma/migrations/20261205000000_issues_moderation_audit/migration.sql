-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('USER', 'MODERATOR', 'SUPER_ADMIN');

-- CreateEnum
CREATE TYPE "MediaRestrictionType" AS ENUM ('FULL_MEDIA_BAN', 'MEDIA_READ_ONLY', 'POST_BAN', 'ISSUE_BAN');

-- CreateEnum
CREATE TYPE "IssueStatus" AS ENUM ('OPEN', 'RESOLVED');

-- AlterTable
ALTER TABLE "community_post" ADD COLUMN     "commentsCount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "user" ADD COLUMN     "mediaDeletedAt" TIMESTAMP(3),
ADD COLUMN     "role" "UserRole" NOT NULL DEFAULT 'USER';

-- CreateTable
CREATE TABLE "issue_report" (
    "id" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "title" VARCHAR(180) NOT NULL,
    "description" VARCHAR(5000) NOT NULL,
    "status" "IssueStatus" NOT NULL DEFAULT 'OPEN',
    "resolutionNote" VARCHAR(1000),
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "commentsCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "issue_report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "issue_report_image" (
    "id" TEXT NOT NULL,
    "issueId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "issue_report_image_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "community_comment" (
    "id" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "postId" TEXT,
    "issueId" TEXT,
    "body" VARCHAR(2000) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "community_comment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_restriction" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "MediaRestrictionType" NOT NULL,
    "reason" VARCHAR(500),
    "expiresAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "revokedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "deviceSnapshot" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_restriction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_device" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "userEmailSnapshot" VARCHAR(200),
    "userNameSnapshot" VARCHAR(160),
    "usernameSnapshot" VARCHAR(80),
    "deviceKey" VARCHAR(120) NOT NULL,
    "deviceType" VARCHAR(40) NOT NULL DEFAULT 'Desktop',
    "deviceModel" VARCHAR(120) NOT NULL DEFAULT 'Unknown',
    "osName" VARCHAR(80) NOT NULL DEFAULT 'Unknown',
    "browserName" VARCHAR(80) NOT NULL DEFAULT 'Unknown',
    "deviceLabel" VARCHAR(200) NOT NULL DEFAULT 'Unknown Device',
    "userAgent" VARCHAR(400),
    "lastIp" VARCHAR(80),
    "hadPriorBan" BOOLEAN NOT NULL DEFAULT false,
    "banCount" INTEGER NOT NULL DEFAULT 0,
    "lastBannedAt" TIMESTAMP(3),
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_device_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "banned_device" (
    "id" TEXT NOT NULL,
    "deviceKey" VARCHAR(120) NOT NULL,
    "deviceLabel" VARCHAR(200) NOT NULL DEFAULT 'Unknown Device',
    "deviceType" VARCHAR(40),
    "osName" VARCHAR(80),
    "browserName" VARCHAR(80),
    "lastIp" VARCHAR(80),
    "sourceUserId" VARCHAR(120),
    "sourceName" VARCHAR(160),
    "sourceUsername" VARCHAR(80),
    "reason" VARCHAR(500),
    "expiresAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "revokedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "banned_device_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_audit_log" (
    "id" TEXT NOT NULL,
    "actorId" VARCHAR(120),
    "actorName" VARCHAR(160) NOT NULL,
    "actorUsername" VARCHAR(80),
    "actorEmail" VARCHAR(200),
    "actorRole" "UserRole" NOT NULL,
    "action" VARCHAR(60) NOT NULL,
    "targetType" VARCHAR(40) NOT NULL,
    "targetId" VARCHAR(120),
    "targetSummary" VARCHAR(500) NOT NULL,
    "targetUserId" VARCHAR(120),
    "targetUsername" VARCHAR(80),
    "detailsJson" JSONB NOT NULL DEFAULT '{}',
    "actorDeviceKey" VARCHAR(120),
    "actorDeviceLabel" VARCHAR(200) NOT NULL,
    "actorDeviceType" VARCHAR(40),
    "actorOs" VARCHAR(80),
    "actorBrowser" VARCHAR(80),
    "actorUserAgent" VARCHAR(400),
    "actorIp" VARCHAR(80),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "issue_report_status_createdAt_idx" ON "issue_report"("status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "issue_report_authorId_createdAt_idx" ON "issue_report"("authorId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "issue_report_createdAt_id_idx" ON "issue_report"("createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "issue_report_image_issueId_sortOrder_idx" ON "issue_report_image"("issueId", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "issue_report_image_issueId_assetId_key" ON "issue_report_image"("issueId", "assetId");

-- CreateIndex
CREATE INDEX "community_comment_postId_createdAt_idx" ON "community_comment"("postId", "createdAt" ASC);

-- CreateIndex
CREATE INDEX "community_comment_issueId_createdAt_idx" ON "community_comment"("issueId", "createdAt" ASC);

-- CreateIndex
CREATE INDEX "community_comment_authorId_createdAt_idx" ON "community_comment"("authorId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "media_restriction_userId_isActive_type_idx" ON "media_restriction"("userId", "isActive", "type");

-- CreateIndex
CREATE INDEX "media_restriction_isActive_expiresAt_idx" ON "media_restriction"("isActive", "expiresAt");

-- CreateIndex
CREATE INDEX "user_device_deviceKey_idx" ON "user_device"("deviceKey");

-- CreateIndex
CREATE INDEX "user_device_hadPriorBan_lastSeenAt_idx" ON "user_device"("hadPriorBan", "lastSeenAt" DESC);

-- CreateIndex
CREATE INDEX "user_device_userId_lastSeenAt_idx" ON "user_device"("userId", "lastSeenAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "user_device_userId_deviceKey_key" ON "user_device"("userId", "deviceKey");

-- CreateIndex
CREATE UNIQUE INDEX "banned_device_deviceKey_key" ON "banned_device"("deviceKey");

-- CreateIndex
CREATE INDEX "banned_device_isActive_expiresAt_idx" ON "banned_device"("isActive", "expiresAt");

-- CreateIndex
CREATE INDEX "admin_audit_log_createdAt_idx" ON "admin_audit_log"("createdAt" DESC);

-- CreateIndex
CREATE INDEX "admin_audit_log_actorId_createdAt_idx" ON "admin_audit_log"("actorId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "admin_audit_log_action_createdAt_idx" ON "admin_audit_log"("action", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "admin_audit_log_targetUserId_createdAt_idx" ON "admin_audit_log"("targetUserId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "user_role_idx" ON "user"("role");

-- AddForeignKey
ALTER TABLE "issue_report" ADD CONSTRAINT "issue_report_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_report" ADD CONSTRAINT "issue_report_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_report_image" ADD CONSTRAINT "issue_report_image_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "issue_report"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_comment" ADD CONSTRAINT "community_comment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_comment" ADD CONSTRAINT "community_comment_postId_fkey" FOREIGN KEY ("postId") REFERENCES "community_post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_comment" ADD CONSTRAINT "community_comment_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "issue_report"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_restriction" ADD CONSTRAINT "media_restriction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_restriction" ADD CONSTRAINT "media_restriction_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_restriction" ADD CONSTRAINT "media_restriction_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_device" ADD CONSTRAINT "user_device_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "banned_device" ADD CONSTRAINT "banned_device_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "banned_device" ADD CONSTRAINT "banned_device_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Ensure protected super admin email starts with SUPER_ADMIN role if already registered
UPDATE "user" SET "role" = 'SUPER_ADMIN' WHERE LOWER("email") = 'taha64686@gmail.com';

-- Defense-in-depth RLS on newly created tables
ALTER TABLE "issue_report" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "issue_report_image" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "community_comment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "media_restriction" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_device" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "banned_device" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "admin_audit_log" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  t text;
BEGIN
  FOR t IN SELECT unnest(ARRAY[
    'issue_report','issue_report_image','community_comment',
    'media_restriction','user_device','banned_device','admin_audit_log'
  ])
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS nosha_deny_public ON %I', t);
    EXECUTE format('CREATE POLICY nosha_deny_public ON %I FOR ALL TO PUBLIC USING (false) WITH CHECK (false)', t);
  END LOOP;
END $$;
