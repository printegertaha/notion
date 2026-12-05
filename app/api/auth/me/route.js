import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session.js";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeUserForClient } from "@/lib/auth/phone.js";
import { userPreferencesSchema } from "@/lib/auth/schemas.js";
import { isValidUuid } from "@/lib/storage/validation.js";
import {
  attachDeviceCookieIfMissing,
  extractDeviceInfo,
  recordUserDevice,
} from "@/lib/moderation/device.js";

export async function GET(request) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;
  const prisma = getPrisma();
  const deviceInfo = extractDeviceInfo(request);
  const res = NextResponse.json(
    { user },
    { headers: { "Cache-Control": "private, no-store" } },
  );
  const effectiveDeviceKey = attachDeviceCookieIfMissing(res, deviceInfo);
  void recordUserDevice(prisma, user, request, {
    deviceInfoOverride: { ...deviceInfo, deviceKey: effectiveDeviceKey || deviceInfo.deviceKey },
  });
  return res;
}

export async function PATCH(request) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = userPreferencesSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const prisma = getPrisma();
  const data = {};
  if (parsed.data.name !== undefined) data.name = parsed.data.name;
  if (parsed.data.image !== undefined) {
    if (parsed.data.image === null || parsed.data.image === "") {
      data.image = null;
    } else if (parsed.data.image.startsWith("asset:")) {
      const assetId = parsed.data.image.slice(6);
      if (!isValidUuid(assetId)) {
        return NextResponse.json(
          { error: "VALIDATION_ERROR" },
          { status: 400 },
        );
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
        return NextResponse.json(
          { error: "FORBIDDEN" },
          { status: 403 },
        );
      }
      data.image = `asset:${assetId}`;
    } else {
      return NextResponse.json(
        { error: "VALIDATION_ERROR" },
        { status: 400 },
      );
    }
  }
  if (parsed.data.preferredLang !== undefined) {
    data.preferredLang = parsed.data.preferredLang;
  }
  if (parsed.data.preferredTheme !== undefined) {
    data.preferredTheme = parsed.data.preferredTheme;
  }
  if (parsed.data.editorAppearance !== undefined) {
    data.editorAppearance = {
      ...(user.editorAppearance || {}),
      ...parsed.data.editorAppearance,
    };
  }

  const updated = await prisma.user.update({
    where: { id: user.id },
    data,
  });

  const res = NextResponse.json({ user: sanitizeUserForClient(updated) });
  if (parsed.data.preferredLang) {
    res.cookies.set("nosha_lang", parsed.data.preferredLang, {
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      sameSite: "lax",
    });
  }
  if (parsed.data.preferredTheme) {
    res.cookies.set("nosha_theme", parsed.data.preferredTheme, {
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      sameSite: "lax",
    });
  }
  return res;
}
