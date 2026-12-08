import { getPrisma, isDatabaseConfigured } from "@/lib/db/prisma.js";
import PublicShareViewer from "@/components/share/PublicShareViewer.jsx";

export async function generateMetadata({ params }) {
  const { token } = await params;
  if (!token || !isDatabaseConfigured()) {
    return { title: "مشاركة نوشا | Nosha" };
  }
  try {
    const prisma = getPrisma();
    const share = await prisma.shareLink.findUnique({
      where: { token },
      select: {
        isActive: true,
        privacy: true,
        titleOverride: true,
        page: { select: { title: true, deletedAt: true } },
      },
    });
    if (
      !share ||
      !share.isActive ||
      share.privacy === "PRIVATE" ||
      share.page?.deletedAt
    ) {
      return { title: "رابط غير متاح | نوشا" };
    }
    const title = share.titleOverride || share.page?.title || "ملاحظة مشتركة";
    return {
      title: `${title} — نوشا`,
      description: `اطّلع على "${title}" وانسخها إلى مساحتك في نوشا.`,
    };
  } catch {
    return { title: "مشاركة نوشا | Nosha" };
  }
}

export default async function SharedTokenPage({ params, searchParams }) {
  const { token } = await params;
  const resolvedSearch = (await searchParams) || {};
  const fromPath =
    typeof resolvedSearch.from === "string" ? resolvedSearch.from : null;
  return <PublicShareViewer token={token} fromPath={fromPath} />;
}
