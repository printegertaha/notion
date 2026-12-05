import test from "node:test";
import assert from "node:assert/strict";
import {
  assertCanManageTarget,
  computeRestrictionExpiry,
  evaluateMediaAccess,
  isModeratorOrAbove,
  isProtectedSuperAdmin,
  isSuperAdmin,
  resolveEffectiveRole,
} from "../lib/moderation/permissions.js";
import { parseUserAgent } from "../lib/moderation/device.js";
import { formatAuditLogSentenceAr } from "../lib/moderation/audit.js";
import {
  createCommentSchema,
  createIssueSchema,
  createRestrictionSchema,
  setUserRoleSchema,
} from "../lib/moderation/validators.js";
import { sanitizeUserForClient } from "../lib/auth/phone.js";

test("Protected super admin email taha64686@gmail.com has immutable SUPER_ADMIN role and ban immunity", () => {
  const superAdmin = {
    id: "u_super",
    name: "Taha",
    email: "TAHA64686@GMAIL.COM",
    role: "USER", // even if DB wasn't updated yet
    mediaDeletedAt: new Date(),
  };

  assert.equal(isProtectedSuperAdmin(superAdmin), true);
  assert.equal(resolveEffectiveRole(superAdmin), "SUPER_ADMIN");
  assert.equal(isSuperAdmin(superAdmin), true);
  assert.equal(isModeratorOrAbove(superAdmin), true);

  // Even if someone tried passing restrictions or a device ban, protected Super Admin stays unblocked
  const access = evaluateMediaAccess({
    user: superAdmin,
    restrictions: [
      { id: "r1", type: "FULL_MEDIA_BAN", isActive: true, expiresAt: null },
      { id: "r2", type: "ISSUE_BAN", isActive: true, expiresAt: null },
    ],
    deviceBan: {
      id: "db1",
      deviceKey: "dev_123456789012",
      deviceLabel: "PC",
      isActive: true,
      expiresAt: null,
    },
  });
  assert.equal(access.blockedFromMedia, false);
  assert.equal(access.canPost, true);
  assert.equal(access.canCreateIssue, true);
  assert.equal(access.isSuperAdmin, true);

  // Nobody can sanction, delete, or demote taha64686@gmail.com
  const otherAdmin = { id: "u_other_admin", email: "other@example.com", role: "SUPER_ADMIN" };
  const check = assertCanManageTarget({ actor: otherAdmin, targetUser: superAdmin });
  assert.equal(check.ok, false);
  assert.equal(check.error, "PROTECTED_SUPER_ADMIN");

  // sanitizeUserForClient exposes SUPER_ADMIN flags cleanly
  const safe = sanitizeUserForClient(superAdmin);
  assert.equal(safe.role, "SUPER_ADMIN");
  assert.equal(safe.isSuperAdmin, true);
  assert.equal(safe.canModerate, true);
});

test("Granular media restrictions are independent and expire automatically", () => {
  const now = new Date("2026-12-05T18:00:00Z");
  const future = new Date("2026-12-06T18:00:00Z");
  const past = new Date("2026-12-04T18:00:00Z");
  const user = { id: "u_1", email: "student@example.com", role: "USER" };

  // 1) ISSUE_BAN only blocks issues, NOT community posts
  const issueBanned = evaluateMediaAccess({
    user,
    now,
    restrictions: [{ id: "r1", type: "ISSUE_BAN", isActive: true, expiresAt: future }],
  });
  assert.equal(issueBanned.blockedFromMedia, false);
  assert.equal(issueBanned.readOnly, false);
  assert.equal(issueBanned.canCreateIssue, false);
  assert.equal(issueBanned.canCommentOnIssue, false);
  assert.equal(issueBanned.canPost, true);
  assert.equal(issueBanned.canMessage, true);

  // 2) POST_BAN only blocks posts, NOT issues
  const postBanned = evaluateMediaAccess({
    user,
    now,
    restrictions: [{ id: "r2", type: "POST_BAN", isActive: true, expiresAt: future }],
  });
  assert.equal(postBanned.blockedFromMedia, false);
  assert.equal(postBanned.canPost, false);
  assert.equal(postBanned.canCommentOnPost, false);
  assert.equal(postBanned.canCreateIssue, true);
  assert.equal(postBanned.canCommentOnIssue, true);

  // 3) MEDIA_READ_ONLY allows viewing media but blocks all writes/interactions
  const readOnly = evaluateMediaAccess({
    user,
    now,
    restrictions: [{ id: "r3", type: "MEDIA_READ_ONLY", isActive: true, expiresAt: future }],
  });
  assert.equal(readOnly.blockedFromMedia, false);
  assert.equal(readOnly.readOnly, true);
  assert.equal(readOnly.canPost, false);
  assert.equal(readOnly.canCreateIssue, false);
  assert.equal(readOnly.canMessage, false);
  assert.equal(readOnly.canInteract, false);

  // 4) FULL_MEDIA_BAN blocks media completely
  const fullBan = evaluateMediaAccess({
    user,
    now,
    restrictions: [
      { id: "r4", type: "FULL_MEDIA_BAN", isActive: true, expiresAt: future, reason: "مخالفة" },
    ],
  });
  assert.equal(fullBan.blockedFromMedia, true);
  assert.equal(fullBan.primaryBlock.kind, "FULL_MEDIA_BAN");

  // 5) Expired restriction no longer blocks
  const expired = evaluateMediaAccess({
    user,
    now,
    restrictions: [{ id: "r5", type: "FULL_MEDIA_BAN", isActive: true, expiresAt: past }],
  });
  assert.equal(expired.blockedFromMedia, false);
  assert.equal(expired.canPost, true);
  assert.equal(expired.canCreateIssue, true);

  // 6) Device ban blocks even unauthenticated or brand-new accounts
  const devBanned = evaluateMediaAccess({
    user,
    now,
    deviceBan: {
      id: "db1",
      deviceKey: "dev_xyz",
      deviceLabel: "Android • Chrome (هاتف)",
      isActive: true,
      expiresAt: null,
      reason: "جهاز محظور",
    },
  });
  assert.equal(devBanned.blockedFromMedia, true);
  assert.equal(devBanned.primaryBlock.kind, "DEVICE_BAN");
});

test("Duration calculator supports presets, custom days/hours, custom dates, and permanent", () => {
  const now = new Date("2026-12-05T12:00:00Z");

  const perm = computeRestrictionExpiry({ durationKey: "permanent", now });
  assert.equal(perm.ok, true);
  assert.equal(perm.expiresAt, null);

  const day1 = computeRestrictionExpiry({ durationKey: "24h", now });
  assert.equal(day1.ok, true);
  assert.equal(day1.expiresAt.toISOString(), "2026-12-06T12:00:00.000Z");

  const customDur = computeRestrictionExpiry({
    durationKey: "custom",
    customDays: 2,
    customHours: 6,
    now,
  });
  assert.equal(customDur.ok, true);
  assert.equal(customDur.expiresAt.toISOString(), "2026-12-07T18:00:00.000Z");

  const invalidPast = computeRestrictionExpiry({
    durationKey: "custom",
    customExpiresAt: "2026-12-01T00:00:00Z",
    now,
  });
  assert.equal(invalidPast.ok, false);
});

test("Device User-Agent parser identifies mobile, tablet, desktop, OS, and browser cleanly", () => {
  const android = parseUserAgent(
    "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  );
  assert.equal(android.deviceType, "Mobile");
  assert.equal(android.osName, "Android 14");
  assert.equal(android.browserName, "Chrome");
  assert.ok(android.deviceModel.includes("SM-S918B"));

  const iphone = parseUserAgent(
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  );
  assert.equal(iphone.deviceType, "Mobile");
  assert.equal(iphone.deviceModel, "iPhone");
  assert.equal(iphone.browserName, "Safari");

  const winEdge = parseUserAgent(
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  );
  assert.equal(winEdge.deviceType, "Desktop");
  assert.equal(winEdge.osName, "Windows 10/11");
  assert.equal(winEdge.browserName, "Edge");
});

test("Issue & moderation Zod schemas enforce max 5 images and valid payloads", () => {
  const uuids = [
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222",
    "33333333-3333-4333-8333-333333333333",
    "44444444-4444-4444-8444-444444444444",
    "55555555-5555-4555-8555-555555555555",
    "66666666-6666-4666-8666-666666666666",
  ];

  assert.equal(
    createIssueSchema.safeParse({
      title: "مشكلة في المحرر",
      description: "عند الضغط على زر التصدير لا يتم تحميل الملف.",
      assetIds: uuids.slice(0, 5),
    }).success,
    true,
  );

  // 6 screenshots MUST be rejected
  assert.equal(
    createIssueSchema.safeParse({
      title: "مشكلة في المحرر",
      description: "وصف طويل كفاية للمشكلة.",
      assetIds: uuids,
    }).success,
    false,
  );

  // Comment must specify either postId OR issueId, never both or neither
  assert.equal(
    createCommentSchema.safeParse({ postId: "p1", body: "شكراً" }).success,
    true,
  );
  assert.equal(
    createCommentSchema.safeParse({ postId: "p1", issueId: "i1", body: "خطأ" }).success,
    false,
  );

  // Role setter only allows USER or MODERATOR
  assert.equal(setUserRoleSchema.safeParse({ role: "MODERATOR" }).success, true);
  assert.equal(setUserRoleSchema.safeParse({ role: "SUPER_ADMIN" }).success, false);

  assert.equal(
    createRestrictionSchema.safeParse({
      type: "ISSUE_BAN",
      durationKey: "3d",
      reason: "بلاغات عشوائية",
    }).success,
    true,
  );
});

test("Audit log Arabic formatter includes actor, @username, target, device, date, and clock time", () => {
  const sentence = formatAuditLogSentenceAr({
    actorName: "سعيد",
    actorUsername: "sa3ed.xyz",
    actorRole: "MODERATOR",
    action: "DELETE_POST",
    targetSummary: "ملخص الفيزياء الحديثة",
    actorDeviceLabel: "Samsung (SM-S918B) • Android 14 • Chrome (هاتف)",
    createdAt: new Date("2026-12-05T16:30:00Z"),
  });

  assert.ok(sentence.includes("سعيد"));
  assert.ok(sentence.includes("@sa3ed.xyz"));
  assert.ok(sentence.includes("ملخص الفيزياء الحديثة"));
  assert.ok(sentence.includes("Samsung (SM-S918B)"));
  assert.ok(sentence.includes("بتاريخ"));
  assert.ok(sentence.includes("الساعة"));
});
