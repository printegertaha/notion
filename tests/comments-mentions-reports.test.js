import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCommentThreads,
  extractMentionUsernames,
  isMentionEligibleUser,
  parseCommentBodySegments,
} from "../lib/community/comments.js";
import {
  renderNotificationText,
  resolveNotificationHref,
} from "../lib/community/notificationsFormat.js";
import { formatAuditLogSentenceAr } from "../lib/moderation/audit.js";
import {
  createCommentSchema,
  createContentReportSchema,
  updateCommentSchema,
  updateContentReportSchema,
} from "../lib/moderation/validators.js";

test("extractMentionUsernames extracts unique valid handles and ignores emails", () => {
  const input =
    "أهلاً @Ahmed_1 و @sara_dev! تواصل عبر mail@example.com أو (@AHMED_1) و @x_y";
  const result = extractMentionUsernames(input);
  assert.deepEqual(result, ["ahmed_1", "sara_dev", "x_y"]);

  // Respects maxCount cap
  const many = Array.from({ length: 15 }, (_, i) => `@user_${i + 100}`).join(" ");
  assert.equal(extractMentionUsernames(many, 5).length, 5);
});

test("isMentionEligibleUser allows PUBLIC/PRIVATE Media users and strictly excludes SOLO or banned users", () => {
  const now = new Date("2026-12-06T06:00:00Z");
  const future = new Date("2026-12-08T06:00:00Z");
  const past = new Date("2026-12-05T06:00:00Z");

  assert.equal(
    isMentionEligibleUser({
      id: "u1",
      username: "taha_dev",
      accountPrivacy: "PUBLIC",
      mediaDeletedAt: null,
    }),
    true,
  );
  assert.equal(
    isMentionEligibleUser({
      id: "u2",
      username: "omar_study",
      accountPrivacy: "PRIVATE",
      mediaDeletedAt: null,
    }),
    true,
  );

  // SOLO (study-only) accounts must NOT be eligible for mentions
  assert.equal(
    isMentionEligibleUser({
      id: "u3",
      username: "solo_user",
      accountPrivacy: "SOLO",
      mediaDeletedAt: null,
    }),
    false,
  );

  // Media deleted or active FULL_MEDIA_BAN are excluded
  assert.equal(
    isMentionEligibleUser({
      id: "u4",
      username: "deleted_user",
      accountPrivacy: "PUBLIC",
      mediaDeletedAt: past,
    }),
    false,
  );
  assert.equal(
    isMentionEligibleUser(
      { id: "u5", username: "banned_user", accountPrivacy: "PUBLIC" },
      [{ type: "FULL_MEDIA_BAN", isActive: true, expiresAt: future }],
      now,
    ),
    false,
  );

  // Expired ban is allowed again
  assert.equal(
    isMentionEligibleUser(
      { id: "u6", username: "unbanned_user", accountPrivacy: "PUBLIC" },
      [{ type: "FULL_MEDIA_BAN", isActive: true, expiresAt: past }],
      now,
    ),
    true,
  );
});

test("buildCommentThreads groups replies under parents and keeps orphaned comments at top level", () => {
  const flat = [
    { id: "c1", parentId: null, body: "Root 1" },
    { id: "c2", parentId: "c1", body: "Reply 1.1" },
    { id: "c3", parentId: null, body: "Root 2" },
    { id: "c4", parentId: "missing_parent", body: "Orphan fallback" },
    { id: "c5", parentId: "c1", body: "Reply 1.2" },
  ];

  const threads = buildCommentThreads(flat);
  assert.equal(threads.length, 3);
  assert.equal(threads[0].id, "c1");
  assert.deepEqual(
    threads[0].replies.map((r) => r.id),
    ["c2", "c5"],
  );
  assert.equal(threads[1].id, "c3");
  assert.equal(threads[1].replies.length, 0);
  assert.equal(threads[2].id, "c4");
});

test("parseCommentBodySegments splits text and mentions without touching emails", () => {
  const segments = parseCommentBodySegments("مرحباً @ali_99 راسلني على test@site.com");
  assert.deepEqual(segments, [
    { type: "text", value: "مرحباً " },
    { type: "mention", value: "@ali_99", username: "ali_99" },
    { type: "text", value: " راسلني على test@site.com" },
  ]);
});

test("Comment & ContentReport Zod schemas enforce valid payloads", () => {
  assert.equal(
    createCommentSchema.safeParse({ postId: "p1", parentId: "c1", body: "رد جميل" })
      .success,
    true,
  );
  assert.equal(updateCommentSchema.safeParse({ body: "   " }).success, false);
  assert.equal(updateCommentSchema.safeParse({ body: "نص معدل" }).success, true);

  assert.equal(
    createContentReportSchema.safeParse({
      targetType: "COMMENT",
      commentId: "c1",
      reason: "SPAM",
      details: "إعلان متكرر",
    }).success,
    true,
  );
  // Mismatched targetType and ID must fail
  assert.equal(
    createContentReportSchema.safeParse({
      targetType: "COMMENT",
      postId: "p1",
      reason: "ABUSE",
    }).success,
    false,
  );
  assert.equal(
    updateContentReportSchema.safeParse({
      status: "RESOLVED",
      reviewNote: "تم حذف التعليق",
    }).success,
    true,
  );
});

test("Audit log formatter & notification formatter handle replies, mentions, and reports", () => {
  const auditSentence = formatAuditLogSentenceAr({
    actorRole: "USER",
    actorName: "أحمد",
    actorUsername: "ahmed_1",
    action: "CONTENT_REPORT_SUBMITTED",
    targetSummary: "تعليق مخالف",
    detailsJson: { reportTargetType: "COMMENT", reason: "SPAM" },
    actorDeviceLabel: "Chrome on Linux",
    createdAt: "2026-12-06T06:00:00Z",
  });
  assert.ok(auditSentence.includes("المستخدم أحمد (@ahmed_1)"));
  assert.ok(auditSentence.includes("أبلغ عن تعليق"));

  const replyNotif = {
    type: "COMMENT_REPLY",
    actor: { name: "سارة" },
    metadata: { preview: "شكراً لك", shareToken: "tok_1" },
  };
  assert.ok(renderNotificationText(replyNotif).includes("ردّ على تعليقك"));
  assert.equal(resolveNotificationHref(replyNotif), "/s/tok_1");

  const mentionNotif = {
    type: "COMMENT_MENTION",
    actor: { name: "خالد" },
    metadata: { preview: "راجع هذا @taha", issueId: "iss_1" },
  };
  assert.ok(renderNotificationText(mentionNotif).includes("أشار إليك في تعليق"));
  assert.equal(resolveNotificationHref(mentionNotif), "/community/issues");

  const reportNotif = {
    type: "CONTENT_REPORT",
    actor: { name: "كريم" },
    metadata: { targetType: "POST", reason: "ABUSE", reporterName: "كريم" },
  };
  assert.ok(renderNotificationText(reportNotif).includes("بلاغ جديد على منشور"));
  assert.equal(resolveNotificationHref(reportNotif), "/community/admin?tab=reports");
});
