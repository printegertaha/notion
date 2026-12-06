import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * GET /api/community/comments/[id]/history
 * Returns chronological edit history (previous versions) for an edited comment.
 */
export async function GET(request, context) {
  const { errorResponse } = await enforceMediaAccess(request, {
    requireUser: false,
    action: "VIEW_MEDIA",
    fresh: false,
  });
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json(
      { error: "COMMENT_ID_REQUIRED" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const prisma = getPrisma();
  const comment = await prisma.communityComment.findUnique({
    where: { id },
    select: {
      id: true,
      body: true,
      isEdited: true,
      editedAt: true,
      createdAt: true,
    },
  });

  if (!comment) {
    return NextResponse.json(
      { error: "COMMENT_NOT_FOUND" },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  const rows = await prisma.commentEditHistory.findMany({
    where: { commentId: comment.id },
    orderBy: [{ editedAt: "desc" }, { id: "desc" }],
    take: 50,
    include: {
      editor: {
        select: {
          id: true,
          name: true,
          username: true,
          image: true,
          accountPrivacy: true,
        },
      },
    },
  });

  const items = rows.map((row) => ({
    id: row.id,
    previousBody: row.previousBody,
    editedAt: row.editedAt,
    editor: row.editor ? sanitizeCommunityUser(row.editor) : null,
  }));

  return NextResponse.json(
    {
      commentId: comment.id,
      currentBody: comment.body,
      isEdited: Boolean(comment.isEdited),
      editedAt: comment.editedAt || null,
      createdAt: comment.createdAt,
      items,
    },
    { headers: NO_STORE_HEADERS },
  );
}
