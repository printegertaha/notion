import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  deleteNotificationsSchema,
  markNotificationsReadSchema,
} from "@/lib/community/validators.js";
import {
  renderNotificationText,
  resolveNotificationHref,
} from "@/lib/community/notificationsFormat.js";

test("markNotificationsReadSchema supports markAll, scope, includeMessages, and per-item isRead toggle", () => {
  assert.equal(markNotificationsReadSchema.safeParse({ markAll: true }).success, true);
  assert.equal(
    markNotificationsReadSchema.safeParse({ markAll: true, scope: "all" }).success,
    true,
  );
  assert.equal(
    markNotificationsReadSchema.safeParse({ markAll: true, scope: "messages" }).success,
    true,
  );
  assert.equal(
    markNotificationsReadSchema.safeParse({ markAll: true, includeMessages: true }).success,
    true,
  );
  assert.equal(
    markNotificationsReadSchema.safeParse({ ids: ["notif_1"], isRead: false }).success,
    true,
  );
  assert.equal(
    markNotificationsReadSchema.safeParse({ scope: "invalid_scope" }).success,
    false,
  );
});

test("deleteNotificationsSchema validates single id, multiple ids, or clearRead", () => {
  assert.equal(deleteNotificationsSchema.safeParse({}).success, false);
  assert.equal(deleteNotificationsSchema.safeParse({ id: "notif_1" }).success, true);
  assert.equal(
    deleteNotificationsSchema.safeParse({ ids: ["n1", "n2"] }).success,
    true,
  );
  assert.equal(deleteNotificationsSchema.safeParse({ clearRead: true }).success, true);
});

test("renderNotificationText supports both Arabic (default) and English translations", () => {
  const followReq = {
    type: "FOLLOW_REQUEST",
    entityId: "f1",
    actor: { name: "سارة", username: "sara" },
    metadata: {},
  };
  assert.equal(renderNotificationText(followReq), "سارة يطلب متابعة حسابك");
  assert.equal(renderNotificationText(followReq, "en"), "سارة requested to follow you");

  const shareMsg = {
    type: "NEW_MESSAGE",
    entityId: "conv_1",
    actor: { name: "Omar" },
    metadata: { shareTitle: "Physics Notes", shareToken: "tok_99" },
  };
  assert.ok(renderNotificationText(shareMsg, "ar").includes("أرسل لك ملفاً"));
  assert.ok(renderNotificationText(shareMsg, "en").includes("shared a file with you"));
  assert.equal(resolveNotificationHref(shareMsg), "/community/messages?c=conv_1");

  const ratingNotif = {
    type: "NEW_RATING",
    actor: { name: "Ali" },
    metadata: { title: "Calculus", stars: 5 },
  };
  assert.ok(renderNotificationText(ratingNotif, "en").includes("rated “Calculus” 5 stars"));
});

test("WorkspaceInboxDrawer is wired to shells, slides out beside Sidebar in Top Layer, and provides CheckCheck + item actions", () => {
  const drawerSrc = fs.readFileSync(
    path.join(process.cwd(), "components/community/WorkspaceInboxDrawer.jsx"),
    "utf8",
  );
  const bellSrc = fs.readFileSync(
    path.join(process.cwd(), "components/community/WorkspaceInboxBell.jsx"),
    "utf8",
  );
  const hostSrc = fs.readFileSync(
    path.join(process.cwd(), "components/shell/WorkspaceShellHost.jsx"),
    "utf8",
  );
  const appShellSrc = fs.readFileSync(
    path.join(process.cwd(), "components/shell/AppShell.jsx"),
    "utf8",
  );
  const cssSrc = fs.readFileSync(path.join(process.cwd(), "app/globals.css"), "utf8");

  // Top-layer slide-out drawer emerging from under the sidebar
  assert.ok(drawerSrc.includes('popover: "manual"'));
  assert.ok(drawerSrc.includes("showPopover"));
  assert.ok(drawerSrc.includes("nosha-inbox-layer"));
  assert.ok(drawerSrc.includes("data-sidebar-open"));
  assert.ok(cssSrc.includes(".nosha-inbox-layer"));
  assert.ok(cssSrc.includes("--inbox-sidebar-offset: 240px"));
  assert.ok(cssSrc.includes(".nosha-inbox-panel"));

  // Double-checkmark mark all as read + core actions
  assert.ok(drawerSrc.includes("CheckCheck"));
  assert.ok(drawerSrc.includes("handleMarkAllRead"));
  assert.ok(drawerSrc.includes("handleToggleNotificationRead"));
  assert.ok(drawerSrc.includes("handleDeleteNotification"));
  assert.ok(drawerSrc.includes("handleConversationAction"));
  assert.ok(drawerSrc.includes("handleQuickReplySubmit"));
  assert.ok(drawerSrc.includes("handleDeleteConversation"));
  assert.ok(drawerSrc.includes("handleCopyShareLink"));
  assert.ok(drawerSrc.includes("handleClearReadNotifications"));

  // Trigger & persistent shell integration
  assert.ok(bellSrc.includes('data-inbox-trigger="true"'));
  assert.ok(bellSrc.includes("aria-expanded={inboxOpen}"));
  assert.ok(hostSrc.includes("<WorkspaceInboxDrawer />"));
  assert.ok(appShellSrc.includes("<WorkspaceInboxDrawer />"));
});
