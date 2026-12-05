import { NextResponse } from "next/server";
import { getMediaAccessContext } from "@/lib/moderation/guard.js";
import { attachDeviceCookieIfMissing } from "@/lib/moderation/device.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * GET /api/community/media-status
 * Lightweight check returning the viewer's current Media access status (restrictions, device ban, role).
 */
export async function GET(request) {
  const { user, access, deviceInfo, dbReady } = await getMediaAccessContext(request, {
    fresh: true,
  });

  if (!dbReady) {
    return NextResponse.json(
      { error: "DATABASE_NOT_CONFIGURED" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const res = NextResponse.json(
    {
      authenticated: Boolean(user?.id),
      role: access.role,
      isSuperAdmin: access.isSuperAdmin,
      isModerator: access.isModerator,
      canModerate: access.canModerate,
      blockedFromMedia: access.blockedFromMedia,
      readOnly: access.readOnly,
      canPost: access.canPost,
      canCreateIssue: access.canCreateIssue,
      canCommentOnPost: access.canCommentOnPost,
      canCommentOnIssue: access.canCommentOnIssue,
      canMessage: access.canMessage,
      canInteract: access.canInteract,
      canEditProfile: access.canEditProfile,
      mediaDeleted: access.mediaDeleted,
      activeRestrictions: access.activeRestrictions,
      restrictionsByType: access.restrictionsByType,
      deviceBan: access.deviceBan,
      primaryBlock: access.primaryBlock,
    },
    { headers: NO_STORE_HEADERS },
  );

  attachDeviceCookieIfMissing(res, deviceInfo);
  return res;
}
