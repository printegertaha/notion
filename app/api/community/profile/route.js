import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeUserForClient } from "@/lib/auth/phone.js";
import { updateProfileSchema } from "@/lib/community/validators.js";
import { isValidUsername, normalizeUsername } from "@/lib/community/username.js";
import { parseAssetRef } from "@/lib/community/assetHelpers.js";
import { COMMUNITY_TAGS, invalidateCommunityTags } from "@/lib/community/cache.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";

/**
 * GET /api/community/profile?checkUsername=...
 * Checks live availability for a `@username`, or returns the current user's profile settings.
 */
export async function GET(request) {
  const { user, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "VIEW_MEDIA",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const checkRaw = searchParams.get("checkUsername");
  const prisma = getPrisma();

  if (checkRaw !== null) {
    const normalized = normalizeUsername(checkRaw);
    if (!isValidUsername(normalized)) {
      return NextResponse.json({
        username: normalized,
        available: false,
        reason: "INVALID_USERNAME",
      });
    }
    const existing = await prisma.user.findUnique({
      where: { username: normalized },
      select: { id: true },
    });
    const available = !existing || existing.id === user.id;
    return NextResponse.json({
      username: normalized,
      available,
      reason: available ? null : "USERNAME_TAKEN",
    });
  }

  return NextResponse.json(
    { user },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

/**
 * PATCH /api/community/profile
 * Updates name, @username, bio, image (asset:<uuid>), and accountPrivacy (SOLO / PRIVATE / PUBLIC).
 * When switching PRIVATE -> PUBLIC, automatically accepts all PENDING follow requests!
 */
export async function PATCH(request) {
  const { user, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "EDIT_PROFILE",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = updateProfileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const prisma = getPrisma();
  const data = {};

  if (input.name !== undefined) {
    data.name = input.name.trim();
  }

  if (input.bio !== undefined) {
    data.bio = input.bio ? input.bio.trim() : null;
  }

  if (input.username !== undefined) {
    const normalized = normalizeUsername(input.username);
    if (!isValidUsername(normalized)) {
      return NextResponse.json(
        { error: "INVALID_USERNAME", fieldErrors: { username: ["INVALID_USERNAME"] } },
        { status: 400 },
      );
    }
    const conflict = await prisma.user.findUnique({
      where: { username: normalized },
      select: { id: true },
    });
    if (conflict && conflict.id !== user.id) {
      return NextResponse.json(
        { error: "USERNAME_TAKEN", fieldErrors: { username: ["USERNAME_TAKEN"] } },
        { status: 409 },
      );
    }
    data.username = normalized;
  }

  if (input.image !== undefined) {
    if (!input.image) {
      data.image = null;
    } else {
      const assetId = parseAssetRef(input.image);
      if (!assetId) {
        return NextResponse.json({ error: "INVALID_IMAGE" }, { status: 400 });
      }
      const existingAsset = await prisma.asset.findUnique({
        where: { id: assetId },
        select: { ownerId: true, mimeType: true },
      });
      if (
        existingAsset &&
        (existingAsset.ownerId !== user.id ||
          !String(existingAsset.mimeType || "").toLowerCase().startsWith("image/"))
      ) {
        return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
      }
      data.image = `asset:${assetId}`;
    }
  }

  const prevPrivacy = user.accountPrivacy || "SOLO";
  const nextPrivacy = input.accountPrivacy || prevPrivacy;
  if (input.accountPrivacy !== undefined) {
    data.accountPrivacy = input.accountPrivacy;
  }

  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.user.update({
      where: { id: user.id },
      data,
    });

    // Switching PRIVATE -> PUBLIC auto-accepts all pending follow requests cleanly!
    if (prevPrivacy === "PRIVATE" && nextPrivacy === "PUBLIC") {
      const pending = await tx.follow.findMany({
        where: { followingId: user.id, status: "PENDING" },
        select: { id: true, followerId: true },
      });
      if (pending.length > 0) {
        await tx.follow.updateMany({
          where: { followingId: user.id, status: "PENDING" },
          data: { status: "ACCEPTED" },
        });
        await tx.user.update({
          where: { id: user.id },
          data: { followersCount: { increment: pending.length } },
        });
        await tx.user.updateMany({
          where: { id: { in: pending.map((p) => p.followerId) } },
          data: { followingCount: { increment: 1 } },
        });
        await tx.notification.createMany({
          data: pending.map((p) => ({
            recipientId: p.followerId,
            actorId: user.id,
            type: "FOLLOW_ACCEPTED",
            entityType: "USER",
            entityId: user.id,
            metadata: { username: u.username },
          })),
        });
        return tx.user.findUnique({ where: { id: user.id } });
      }
    }

    return u;
  });

  invalidateCommunityTags(
    [
      COMMUNITY_TAGS.feedLatest,
      COMMUNITY_TAGS.feedTop,
      user.username ? COMMUNITY_TAGS.profile(user.username) : null,
      updated?.username ? COMMUNITY_TAGS.profile(updated.username) : null,
    ].filter(Boolean),
    { immediate: nextPrivacy === "SOLO" || prevPrivacy !== nextPrivacy },
  );

  return NextResponse.json({ user: sanitizeUserForClient(updated) });
}
