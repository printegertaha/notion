import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth/auth.js";
import { getPrisma, isDatabaseConfigured } from "@/lib/db/prisma.js";
import { sanitizeUserForClient } from "@/lib/auth/phone.js";

/**
 * Retrieves the authenticated session strictly from Better Auth cookies/headers.
 * Never trusts any client-provided userId.
 *
 * When `fresh` is false (default, used in RootLayout SSR), uses Better Auth's
 * signed cookieCache and skips redundant DB lookups. When `fresh` is true (used
 * in `requireAuth()`), bypasses cookieCache and verifies live user state in DB.
 */
export async function getServerSession({ fresh = false } = {}) {
  if (!isDatabaseConfigured()) return null;

  try {
    const reqHeaders = await headers();
    const cookieHeader = reqHeaders.get("cookie") || "";
    if (!cookieHeader.includes("better-auth.session_token")) {
      return null;
    }

    const auth = getAuth();
    if (!auth) return null;

    const sessionData = await auth.api.getSession({
      headers: reqHeaders,
      ...(fresh ? { query: { disableCookieCache: true } } : {}),
    });
    if (!sessionData?.user?.id) return null;

    if (!fresh) {
      return {
        session: sessionData.session,
        user: sanitizeUserForClient(sessionData.user),
      };
    }

    const prisma = getPrisma();
    const dbUser = await prisma.user.findUnique({
      where: { id: sessionData.user.id },
      select: {
        id: true,
        name: true,
        image: true,
        username: true,
        bio: true,
        role: true,
        mediaDeletedAt: true,
        accountPrivacy: true,
        followersCount: true,
        followingCount: true,
        publicPostsCount: true,
        profileViewsCount: true,
        email: true,
        hasRealEmail: true,
        phone: true,
        preferredLang: true,
        preferredTheme: true,
        editorAppearance: true,
      },
    });
    if (!dbUser) return null;

    return {
      session: sessionData.session,
      user: sanitizeUserForClient(dbUser),
    };
  } catch {
    return null;
  }
}

/**
 * Enforces an authenticated Better Auth session in Route Handlers.
 * Returns { session, user, errorResponse }.
 */
export async function requireAuth() {
  if (!isDatabaseConfigured()) {
    return {
      session: null,
      user: null,
      errorResponse: NextResponse.json(
        { error: "DATABASE_NOT_CONFIGURED" },
        { status: 503 },
      ),
    };
  }

  const authResult = await getServerSession({ fresh: true });
  if (!authResult) {
    return {
      session: null,
      user: null,
      errorResponse: NextResponse.json(
        { error: "UNAUTHORIZED" },
        { status: 401 },
      ),
    };
  }

  return {
    session: authResult.session,
    user: authResult.user,
    errorResponse: null,
  };
}
