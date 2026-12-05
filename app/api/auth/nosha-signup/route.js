import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth/auth.js";
import { getPrisma, isDatabaseConfigured } from "@/lib/db/prisma.js";
import { resolveIdentifier, sanitizeUserForClient } from "@/lib/auth/phone.js";
import { ensureUniqueUsername } from "@/lib/community/username.js";
import { signupSchema } from "@/lib/auth/schemas.js";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit.js";
import {
  attachDeviceCookieIfMissing,
  extractDeviceInfo,
  recordUserDevice,
} from "@/lib/moderation/device.js";

function copySetCookies(fromHeaders, toResponse) {
  const cookies =
    typeof fromHeaders.getSetCookie === "function"
      ? fromHeaders.getSetCookie()
      : [];
  if (cookies.length > 0) {
    for (const c of cookies) {
      toResponse.headers.append("set-cookie", c);
    }
  } else {
    const single = fromHeaders.get("set-cookie");
    if (single) toResponse.headers.set("set-cookie", single);
  }
}

export async function POST(request) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "DATABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const ip = getClientIp(request);
  const rl = await checkRateLimit({
    key: `auth:signup:${ip}`,
    maxRequests: 15,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429 });
  }

  const body = await request.json().catch(() => null);
  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 },
    );
  }

  const resolved = resolveIdentifier(parsed.data.identifier);
  if (resolved.type === "invalid") {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        fieldErrors: { identifier: ["INVALID_EMAIL_OR_EGYPTIAN_PHONE"] },
      },
      { status: 400 },
    );
  }

  const prisma = getPrisma();
  const auth = getAuth();

  if (resolved.type === "email") {
    const existing = await prisma.user.findUnique({
      where: { email: resolved.email },
      select: { id: true },
    });
    if (existing) {
      return NextResponse.json(
        {
          error: "IDENTIFIER_TAKEN",
          fieldErrors: { identifier: ["IDENTIFIER_ALREADY_REGISTERED"] },
        },
        { status: 409 },
      );
    }
  } else {
    const existing = await prisma.user.findFirst({
      where: {
        OR: [{ phone: resolved.phone }, { email: resolved.syntheticEmail }],
      },
      select: { id: true },
    });
    if (existing) {
      return NextResponse.json(
        {
          error: "IDENTIFIER_TAKEN",
          fieldErrors: { identifier: ["IDENTIFIER_ALREADY_REGISTERED"] },
        },
        { status: 409 },
      );
    }
  }

  const authResponse = await auth.api.signUpEmail({
    headers: request.headers,
    asResponse: true,
    body: {
      name: parsed.data.name,
      email: resolved.type === "email" ? resolved.email : resolved.syntheticEmail,
      password: parsed.data.password,
      hasRealEmail: resolved.type === "email",
      phone: resolved.type === "phone" ? resolved.phone : undefined,
      preferredLang: "ar",
      preferredTheme: "system",
    },
  });

  const authJson = await authResponse.json().catch(() => ({}));
  if (!authResponse.ok) {
    return NextResponse.json(
      { error: authJson?.message || "SIGNUP_FAILED" },
      { status: authResponse.status || 400 },
    );
  }

  let dbUser = authJson?.user?.id
    ? await prisma.user.findUnique({ where: { id: authJson.user.id } })
    : null;

  if (dbUser && !dbUser.username) {
    try {
      const autoUsername = await ensureUniqueUsername(prisma, dbUser.name, dbUser.id);
      dbUser = await prisma.user.update({
        where: { id: dbUser.id },
        data: { username: autoUsername },
      });
    } catch {
      // Non-fatal; user can still set username later in community settings
    }
  }

  const deviceInfo = extractDeviceInfo(request);
  const response = NextResponse.json(
    {
      user: sanitizeUserForClient(dbUser || authJson.user),
    },
    { status: 201 },
  );
  copySetCookies(authResponse.headers, response);

  const effectiveDeviceKey = attachDeviceCookieIfMissing(response, deviceInfo);
  if (dbUser?.id) {
    await recordUserDevice(prisma, dbUser, request, {
      force: true,
      deviceInfoOverride: { ...deviceInfo, deviceKey: effectiveDeviceKey || deviceInfo.deviceKey },
    });
  }
  return response;
}
