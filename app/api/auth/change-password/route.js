import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth/auth.js";
import { requireAuth } from "@/lib/auth/session.js";
import { changePasswordSchema } from "@/lib/auth/schemas.js";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function POST(request) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const rl = await checkRateLimit({
    key: `change-pw:${user.id}:${getClientIp(request)}`,
    maxRequests: 10,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: NO_STORE_HEADERS },
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = changePasswordSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const auth = getAuth();
  try {
    const authRes = await auth.api.changePassword({
      headers: request.headers,
      asResponse: true,
      body: {
        currentPassword: parsed.data.currentPassword,
        newPassword: parsed.data.newPassword,
        revokeOtherSessions: true,
      },
    });

    if (!authRes.ok) {
      return NextResponse.json(
        { error: "CURRENT_PASSWORD_INVALID" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const res = NextResponse.json(
      { ok: true, userId: user.id },
      { headers: NO_STORE_HEADERS },
    );
    const cookies =
      typeof authRes.headers.getSetCookie === "function"
        ? authRes.headers.getSetCookie()
        : [];
    for (const c of cookies) {
      res.headers.append("set-cookie", c);
    }
    return res;
  } catch {
    return NextResponse.json(
      { error: "CURRENT_PASSWORD_INVALID" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
}
