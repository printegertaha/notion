import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth/auth.js";
import { getPrisma, isDatabaseConfigured } from "@/lib/db/prisma.js";
import { resolveIdentifier, sanitizeUserForClient } from "@/lib/auth/phone.js";
import { loginSchema } from "@/lib/auth/schemas.js";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit.js";
import {
  attachDeviceCookieIfMissing,
  extractDeviceInfo,
  recordUserDevice,
} from "@/lib/moderation/device.js";
import { isProtectedSuperAdmin } from "@/lib/moderation/permissions.js";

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
    key: `auth:login:${ip}`,
    maxRequests: 25,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429 });
  }

  const body = await request.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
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
      { error: "INVALID_CREDENTIALS" },
      { status: 401 },
    );
  }

  const prisma = getPrisma();
  const auth = getAuth();

  let lookupEmail = null;
  if (resolved.type === "email") {
    lookupEmail = resolved.email;
  } else {
    const userByPhone = await prisma.user.findUnique({
      where: { phone: resolved.phone },
      select: { email: true },
    });
    lookupEmail = userByPhone?.email || resolved.syntheticEmail;
  }

  const authResponse = await auth.api.signInEmail({
    headers: request.headers,
    asResponse: true,
    body: {
      email: lookupEmail,
      password: parsed.data.password,
    },
  });

  const authJson = await authResponse.json().catch(() => ({}));
  if (!authResponse.ok) {
    // Unified error message to reduce account enumeration
    return NextResponse.json(
      { error: "INVALID_CREDENTIALS" },
      { status: 401 },
    );
  }

  let dbUser = authJson?.user?.id
    ? await prisma.user.findUnique({ where: { id: authJson.user.id } })
    : null;

  if (dbUser && isProtectedSuperAdmin(dbUser) && dbUser.role !== "SUPER_ADMIN") {
    dbUser = await prisma.user
      .update({ where: { id: dbUser.id }, data: { role: "SUPER_ADMIN" } })
      .catch(() => dbUser);
  }

  const deviceInfo = extractDeviceInfo(request);
  const response = NextResponse.json(
    {
      user: sanitizeUserForClient(dbUser || authJson.user),
    },
    { status: 200 },
  );
  copySetCookies(authResponse.headers, response);

  const effectiveDeviceKey = attachDeviceCookieIfMissing(response, deviceInfo);
  if (dbUser?.id) {
    await recordUserDevice(prisma, dbUser, request, {
      force: true,
      deviceInfoOverride: { ...deviceInfo, deviceKey: effectiveDeviceKey || deviceInfo.deviceKey },
    });
  }

  if (dbUser?.preferredLang) {
    response.cookies.set("nosha_lang", dbUser.preferredLang === "en" ? "en" : "ar", {
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      sameSite: "lax",
    });
  }
  if (dbUser?.preferredTheme) {
    response.cookies.set("nosha_theme", dbUser.preferredTheme, {
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      sameSite: "lax",
    });
  }

  return response;
}
