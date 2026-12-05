import { betterAuth, APIError } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { getPrisma, isDatabaseConfigured } from "@/lib/db/prisma.js";
import {
  buildSyntheticPhoneEmail,
  isSyntheticEmail,
  normalizeEgyptianPhone,
} from "@/lib/auth/phone.js";
import { isProtectedSuperAdminEmail } from "@/lib/moderation/permissions.js";

const globalForAuth = globalThis;

function createAuthInstance(prisma, baseURL) {
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("BETTER_AUTH_SECRET must be set in production.");
    }
  }

  return betterAuth({
    database: prismaAdapter(prisma, {
      provider: "postgresql",
    }),
    secret: secret || "nosha-dev-only-fallback-secret-change-in-env",
    baseURL,
    trustedOrigins: [baseURL],
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // refresh daily
      cookieCache: {
        enabled: true,
        maxAge: 60, // 60s HMAC-signed cookie cache for fast RSC layout renders
      },
    },
    advanced: {
      useSecureCookies:
        process.env.NODE_ENV === "production" && baseURL.startsWith("https://"),
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      autoSignIn: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
    },
    user: {
      additionalFields: {
        hasRealEmail: {
          type: "boolean",
          required: false,
          defaultValue: true,
        },
        phone: {
          type: "string",
          required: false,
        },
        preferredLang: {
          type: "string",
          required: false,
          defaultValue: "ar",
        },
        preferredTheme: {
          type: "string",
          required: false,
          defaultValue: "system",
        },
        username: {
          type: "string",
          required: false,
        },
        bio: {
          type: "string",
          required: false,
        },
        role: {
          type: "string",
          required: false,
          defaultValue: "USER",
        },
        accountPrivacy: {
          type: "string",
          required: false,
          defaultValue: "SOLO",
        },
        followersCount: {
          type: "number",
          required: false,
          defaultValue: 0,
        },
        followingCount: {
          type: "number",
          required: false,
          defaultValue: 0,
        },
        publicPostsCount: {
          type: "number",
          required: false,
          defaultValue: 0,
        },
        profileViewsCount: {
          type: "number",
          required: false,
          defaultValue: 0,
        },
      },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 30,
      storage: "database",
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const email = (user.email || "").trim().toLowerCase();
            if (isSyntheticEmail(email)) {
              const normalizedPhone = normalizeEgyptianPhone(user.phone || "");
              if (
                user.hasRealEmail !== false ||
                !normalizedPhone ||
                email !== buildSyntheticPhoneEmail(normalizedPhone)
              ) {
                throw new APIError("BAD_REQUEST", {
                  message: "Invalid synthetic email or unnormalized Egyptian phone.",
                });
              }
              return {
                data: {
                  ...user,
                  email,
                  phone: normalizedPhone,
                  hasRealEmail: false,
                },
              };
            }
            return {
              data: {
                ...user,
                email,
                hasRealEmail: true,
                role: isProtectedSuperAdminEmail(email) ? "SUPER_ADMIN" : "USER",
              },
            };
          },
        },
      },
    },
    plugins: [nextCookies()],
  });
}

export function getAuth() {
  if (!isDatabaseConfigured()) {
    return null;
  }
  const prisma = getPrisma();
  const baseURL =
    process.env.BETTER_AUTH_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "http://localhost:3000";

  if (
    !globalForAuth.__noshaAuth ||
    globalForAuth.__noshaAuthPrisma !== prisma ||
    globalForAuth.__noshaAuthBaseUrl !== baseURL
  ) {
    globalForAuth.__noshaAuth = createAuthInstance(prisma, baseURL);
    globalForAuth.__noshaAuthPrisma = prisma;
    globalForAuth.__noshaAuthBaseUrl = baseURL;
  }
  return globalForAuth.__noshaAuth;
}
