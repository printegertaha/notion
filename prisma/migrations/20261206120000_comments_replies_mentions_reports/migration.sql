-- CreateEnum
CREATE TYPE "ReportTargetType" AS ENUM ('COMMENT', 'POST');

-- CreateEnum
CREATE TYPE "ReportReason" AS ENUM ('SPAM', 'ABUSE', 'HARASSMENT', 'MISINFORMATION', 'OTHER');

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('PENDING', 'REVIEWED', 'RESOLVED', 'DISMISSED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'COMMENT_REPLY';
ALTER TYPE "NotificationType" ADD VALUE 'COMMENT_MENTION';
ALTER TYPE "NotificationType" ADD VALUE 'CONTENT_REPORT';

-- AlterTable
ALTER TABLE "community_comment" ADD COLUMN     "editedAt" TIMESTAMP(3),
ADD COLUMN     "isEdited" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "parentId" TEXT;

-- CreateTable
CREATE TABLE "comment_edit_history" (
    "id" TEXT NOT NULL,
    "commentId" TEXT NOT NULL,
    "editorId" TEXT NOT NULL,
    "previousBody" VARCHAR(2000) NOT NULL,
    "editedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comment_edit_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_report" (
    "id" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "targetType" "ReportTargetType" NOT NULL,
    "commentId" TEXT,
    "postId" TEXT,
    "reason" "ReportReason" NOT NULL,
    "details" VARCHAR(1000),
    "status" "ReportStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "content_report_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "comment_edit_history_commentId_editedAt_idx" ON "comment_edit_history"("commentId", "editedAt" DESC);

-- CreateIndex
CREATE INDEX "comment_edit_history_editorId_idx" ON "comment_edit_history"("editorId");

-- CreateIndex
CREATE INDEX "content_report_status_createdAt_idx" ON "content_report"("status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "content_report_targetType_status_createdAt_idx" ON "content_report"("targetType", "status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "content_report_reporterId_commentId_status_idx" ON "content_report"("reporterId", "commentId", "status");

-- CreateIndex
CREATE INDEX "content_report_reporterId_postId_status_idx" ON "content_report"("reporterId", "postId", "status");

-- CreateIndex
CREATE INDEX "content_report_commentId_idx" ON "content_report"("commentId");

-- CreateIndex
CREATE INDEX "content_report_postId_idx" ON "content_report"("postId");

-- CreateIndex
CREATE INDEX "community_comment_parentId_createdAt_idx" ON "community_comment"("parentId", "createdAt" ASC);

-- AddForeignKey
ALTER TABLE "community_comment" ADD CONSTRAINT "community_comment_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "community_comment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comment_edit_history" ADD CONSTRAINT "comment_edit_history_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "community_comment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comment_edit_history" ADD CONSTRAINT "comment_edit_history_editorId_fkey" FOREIGN KEY ("editorId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_report" ADD CONSTRAINT "content_report_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_report" ADD CONSTRAINT "content_report_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_report" ADD CONSTRAINT "content_report_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "community_comment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_report" ADD CONSTRAINT "content_report_postId_fkey" FOREIGN KEY ("postId") REFERENCES "community_post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Defense-in-depth RLS on newly created tables
ALTER TABLE "comment_edit_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "content_report" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  t text;
BEGIN
  FOR t IN SELECT unnest(ARRAY['comment_edit_history','content_report'])
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS nosha_deny_public ON %I', t);
    EXECUTE format('CREATE POLICY nosha_deny_public ON %I FOR ALL TO PUBLIC USING (false) WITH CHECK (false)', t);
  END LOOP;
END $$;

