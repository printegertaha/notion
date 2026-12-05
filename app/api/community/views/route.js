import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session.js";
import { getPrisma, isDatabaseConfigured } from "@/lib/db/prisma.js";
import { trackViewSchema } from "@/lib/community/validators.js";

function todayBucket() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * POST /api/community/views
 * Records a daily-deduplicated ViewEvent on a PROFILE, POST, or SHARE_LINK.
 * Never counts self-views.
 */
export async function POST(request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ recorded: false });
  }

  const body = await request.json().catch(() => null);
  const parsed = trackViewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  const { targetType, targetId } = parsed.data;
  const session = await getServerSession({ fresh: false }).catch(() => null);
  const viewerId = session?.user?.id || null;
  const prisma = getPrisma();

  let ownerId = null;
  let pageId = null;

  if (targetType === "PROFILE") {
    const u = await prisma.user.findUnique({
      where: { id: targetId },
      select: { id: true, accountPrivacy: true },
    });
    if (!u || u.accountPrivacy === "SOLO") {
      return NextResponse.json({ recorded: false });
    }
    ownerId = u.id;
  } else if (targetType === "POST") {
    const p = await prisma.communityPost.findUnique({
      where: { id: targetId },
      select: { id: true, authorId: true, pageId: true },
    });
    if (!p) return NextResponse.json({ recorded: false });
    ownerId = p.authorId;
    pageId = p.pageId;
  } else if (targetType === "SHARE_LINK") {
    const l = await prisma.shareLink.findUnique({
      where: { id: targetId },
      select: { id: true, ownerId: true, pageId: true },
    });
    if (!l) return NextResponse.json({ recorded: false });
    ownerId = l.ownerId;
    pageId = l.pageId;
  }

  if (!ownerId || (viewerId && viewerId === ownerId)) {
    return NextResponse.json({ recorded: false });
  }

  const dayBucket = todayBucket();

  if (viewerId) {
    const existing = await prisma.viewEvent.findUnique({
      where: {
        viewerId_targetType_targetId_dayBucket: {
          viewerId,
          targetType,
          targetId,
          dayBucket,
        },
      },
      select: { id: true },
    });
    if (existing) {
      return NextResponse.json({ recorded: false, deduplicated: true });
    }
  }

  try {
    await prisma.viewEvent.create({
      data: {
        viewerId,
        ownerId,
        targetType,
        targetId,
        dayBucket,
      },
    });
  } catch {
    // Unique constraint race -> already recorded today
    return NextResponse.json({ recorded: false, deduplicated: true });
  }

  if (targetType === "PROFILE") {
    await prisma.user
      .update({
        where: { id: ownerId },
        data: { profileViewsCount: { increment: 1 } },
      })
      .catch(() => {});
  } else if (targetType === "POST") {
    await prisma.communityPost
      .update({
        where: { id: targetId },
        data: { viewsCount: { increment: 1 } },
      })
      .catch(() => {});
  } else if (targetType === "SHARE_LINK") {
    await prisma.shareLink
      .update({
        where: { id: targetId },
        data: { viewsCount: { increment: 1 } },
      })
      .catch(() => {});
    if (pageId) {
      await prisma.page
        .update({
          where: { id: pageId },
          data: { viewsCount: { increment: 1 } },
        })
        .catch(() => {});
    }
  }

  return NextResponse.json({ recorded: true });
}
