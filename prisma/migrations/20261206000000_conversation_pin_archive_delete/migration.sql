-- AlterTable
ALTER TABLE "conversation" ADD COLUMN     "userAArchivedAt" TIMESTAMP(3),
ADD COLUMN     "userADeletedAt" TIMESTAMP(3),
ADD COLUMN     "userAPinnedAt" TIMESTAMP(3),
ADD COLUMN     "userBArchivedAt" TIMESTAMP(3),
ADD COLUMN     "userBDeletedAt" TIMESTAMP(3),
ADD COLUMN     "userBPinnedAt" TIMESTAMP(3);

