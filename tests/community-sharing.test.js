import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  canAppearInSearch,
  canDuplicateShareLink,
  canMessageUser,
  canPublishToCommunity,
  canViewPost,
  canViewProfile,
  canViewShareLink,
  resolveFollowAction,
} from "@/lib/community/permissions.js";
import {
  extractAssetIdsFromJson,
  extractSummarySnippetFromDoc,
  parseAssetRef,
  remapAssetIdsInJson,
  remapDocIdsInJson,
} from "@/lib/community/assetHelpers.js";
import { extractBlockSubtree } from "@/lib/community/blockExtractor.js";
import {
  isValidUsername,
  normalizeUsername,
} from "@/lib/community/username.js";
import { decodeCursor, encodeCursor } from "@/lib/community/cursor.js";
import {
  createOrUpdateShareSchema,
  createPostSchema,
  rateSchema,
  sendMessageSchema,
} from "@/lib/community/validators.js";
import {
  sanitizeCommunityUser,
  sanitizeUserForClient,
} from "@/lib/auth/phone.js";
import {
  isModifiedClickEvent,
  scrollMediaPageToTop,
} from "@/lib/community/scrollTop.js";

test("Account Privacy Matrix (SOLO / PRIVATE / PUBLIC)", () => {
  const soloUser = { id: "u1", accountPrivacy: "SOLO" };
  const privateUser = { id: "u2", accountPrivacy: "PRIVATE" };
  const publicUser = { id: "u3", accountPrivacy: "PUBLIC" };

  assert.equal(canAppearInSearch(soloUser), false);
  assert.equal(canAppearInSearch(privateUser), true);
  assert.equal(canAppearInSearch(publicUser), true);

  // SOLO profile is 404 to strangers, visible to owner
  assert.equal(
    canViewProfile({ targetUser: soloUser, viewerId: "other" }).allowed,
    false,
  );
  assert.equal(
    canViewProfile({ targetUser: soloUser, viewerId: "u1" }).allowed,
    true,
  );

  // PRIVATE profile is locked unless ACCEPTED follower or owner
  const lockedRes = canViewProfile({
    targetUser: privateUser,
    viewerId: "other",
    followStatus: "PENDING",
  });
  assert.equal(lockedRes.allowed, true);
  assert.equal(lockedRes.locked, true);

  const unlockedRes = canViewProfile({
    targetUser: privateUser,
    viewerId: "other",
    followStatus: "ACCEPTED",
  });
  assert.equal(unlockedRes.allowed, true);
  assert.equal(unlockedRes.locked, false);

  // PUBLIC profile is unlocked to guests too
  const pubRes = canViewProfile({ targetUser: publicUser, viewerId: null });
  assert.equal(pubRes.allowed, true);
  assert.equal(pubRes.locked, false);

  // Publishing to Community rejected for SOLO
  assert.equal(canPublishToCommunity(soloUser).allowed, false);
  assert.equal(canPublishToCommunity(soloUser).reason, "ACCOUNT_IS_SOLO");
  assert.equal(canPublishToCommunity(privateUser).allowed, true);
  assert.equal(canPublishToCommunity(publicUser).allowed, true);

  // Follow actions
  assert.equal(
    resolveFollowAction({ targetUser: soloUser, viewerId: "other" }).allowed,
    false,
  );
  assert.equal(
    resolveFollowAction({ targetUser: privateUser, viewerId: "other" }).status,
    "PENDING",
  );
  assert.equal(
    resolveFollowAction({ targetUser: publicUser, viewerId: "other" }).status,
    "ACCEPTED",
  );

  // Messaging permissions
  assert.equal(
    canMessageUser({ senderId: "other", recipientUser: soloUser }).allowed,
    false,
  );
  assert.equal(
    canMessageUser({
      senderId: "other",
      recipientUser: privateUser,
      hasAcceptedFollow: false,
    }).allowed,
    false,
  );
  assert.equal(
    canMessageUser({
      senderId: "other",
      recipientUser: privateUser,
      hasAcceptedFollow: true,
    }).allowed,
    true,
  );
  assert.equal(
    canMessageUser({ senderId: "other", recipientUser: publicUser }).allowed,
    true,
  );

  // Post visibility
  const post = { authorId: "u2", privacy: "PUBLIC" };
  assert.equal(
    canViewPost({
      post,
      author: privateUser,
      viewerId: "other",
      followStatus: null,
    }),
    false,
  );
  assert.equal(
    canViewPost({
      post,
      author: privateUser,
      viewerId: "other",
      followStatus: "ACCEPTED",
    }),
    true,
  );
  assert.equal(
    canViewPost({
      post: { authorId: "u1", privacy: "PUBLIC" },
      author: soloUser,
      viewerId: "other",
    }),
    false,
  );
});

test("ShareLink visibility & Allow Duplicate rules", () => {
  const activePage = { id: "p1", deletedAt: null };
  const activeLink = {
    id: "s1",
    ownerId: "u1",
    privacy: "UNLISTED_LINK",
    isActive: true,
    allowDuplicate: false,
  };

  assert.equal(
    canViewShareLink({
      shareLink: activeLink,
      page: activePage,
      viewerId: null,
    }).allowed,
    true,
  );
  assert.equal(
    canDuplicateShareLink({
      shareLink: activeLink,
      page: activePage,
      viewerId: "u2",
    }).allowed,
    false,
  );
  assert.equal(
    canDuplicateShareLink({
      shareLink: activeLink,
      page: activePage,
      viewerId: "u2",
    }).reason,
    "DUPLICATE_DISABLED",
  );
  assert.equal(
    canDuplicateShareLink({
      shareLink: activeLink,
      page: activePage,
      viewerId: "u1",
    }).allowed,
    true,
  );

  const revokedLink = { ...activeLink, isActive: false };
  assert.equal(
    canViewShareLink({
      shareLink: revokedLink,
      page: activePage,
      viewerId: "u2",
    }).reason,
    "REVOKED",
  );
});

test("Standalone Block extraction leaks ZERO sibling blocks, popups, or assets", () => {
  const secretAssetId = "11111111-1111-4111-8111-111111111111";
  const sharedAssetId = "22222222-2222-4222-8222-222222222222";
  const popupAssetId = "33333333-3333-4333-8333-333333333333";

  const contentJson = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        attrs: { id: "blk-secret" },
        content: [{ type: "text", text: "SECRET SIBLING DATA" }],
      },
      {
        type: "imageBlock",
        attrs: { id: "blk-secret-img", assetId: secretAssetId },
      },
      {
        type: "toggle",
        attrs: { id: "blk-target" },
        content: [
          {
            type: "paragraph",
            attrs: { id: "blk-child-1" },
            content: [{ type: "text", text: "ملخص قوانين الفيزياء" }],
          },
          {
            type: "imageBlock",
            attrs: { id: "blk-child-img", assetId: sharedAssetId },
          },
        ],
      },
    ],
  };

  const popups = [
    {
      id: "pop-secret",
      sourceBlockId: "blk-secret",
      parentPopupDocumentId: null,
      title: "Secret Popup",
      contentJson: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Do not leak" }],
          },
        ],
      },
    },
    {
      id: "pop-target",
      sourceBlockId: "blk-child-1",
      parentPopupDocumentId: null,
      title: "شرح القانون",
      contentJson: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "تفصيل مهم" }] },
        ],
      },
    },
    {
      id: "pop-nested",
      sourceBlockId: "blk-child-1",
      parentPopupDocumentId: "pop-target",
      title: "مثال إضافي",
      contentJson: {
        type: "doc",
        content: [{ type: "imageBlock", attrs: { assetId: popupAssetId } }],
      },
    },
  ];

  const extracted = extractBlockSubtree({
    contentJson,
    blockId: "blk-target",
    popups,
  });

  assert.ok(extracted);
  assert.equal(
    JSON.stringify(extracted.doc).includes("SECRET SIBLING DATA"),
    false,
  );
  assert.equal(extracted.assetIds.includes(secretAssetId), false);
  assert.equal(extracted.assetIds.includes(sharedAssetId), true);
  assert.equal(extracted.assetIds.includes(popupAssetId), true);
  assert.deepEqual(extracted.popups.map((p) => p.id).sort(), [
    "pop-nested",
    "pop-target",
  ]);
});

test("Asset extraction & deep remapping handle both asset:<uuid> and { assetId } forms", () => {
  const oldA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const oldB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const newA = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const newB = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

  assert.equal(parseAssetRef(`asset:${oldA}`), oldA);
  assert.equal(parseAssetRef("not-an-asset"), null);

  const sample = {
    icon: { type: "asset", assetId: oldA },
    avatar: `asset:${oldB}`,
    doc: {
      type: "doc",
      content: [
        {
          type: "fileBlock",
          attrs: { files: [{ assetId: oldB, fileName: "notes.pdf" }] },
        },
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "مرحبا بكم في نوشا",
              marks: [{ type: "link", attrs: { href: "/page/old-page-1" } }],
            },
          ],
        },
      ],
    },
  };

  const ids = Array.from(extractAssetIdsFromJson(sample));
  assert.equal(ids.includes(oldA), true);
  assert.equal(ids.includes(oldB), true);

  const map = new Map([
    [oldA, newA],
    [oldB, newB],
  ]);
  const remapped = remapAssetIdsInJson(sample, map);
  assert.equal(remapped.icon.assetId, newA);
  assert.equal(remapped.avatar, `asset:${newB}`);
  assert.equal(remapped.doc.content[0].attrs.files[0].assetId, newB);

  const docRemapped = remapDocIdsInJson(remapped.doc, {
    pageIdMap: new Map([["old-page-1", "new-page-9"]]),
  });
  assert.equal(
    docRemapped.content[1].content[0].marks[0].attrs.href,
    "/page/new-page-9",
  );
  assert.equal(
    extractSummarySnippetFromDoc(docRemapped, 100),
    "مرحبا بكم في نوشا",
  );
});

test("sanitizeCommunityUser strips synthetic .invalid emails and private fields", () => {
  const rawUser = {
    id: "usr-123",
    name: "أحمد",
    username: "ahmed_1",
    bio: "طالب هندسة",
    image: "asset:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    accountPrivacy: "PUBLIC",
    email: "phone.201012345678@phone.nosha.invalid",
    hasRealEmail: false,
    phone: "+201012345678",
    followersCount: 12,
    followingCount: 4,
    publicPostsCount: 3,
  };

  const clientSafe = sanitizeUserForClient(rawUser);
  assert.equal(clientSafe.email, null);
  assert.equal(clientSafe.accountPrivacy, "PUBLIC");

  const commSafe = sanitizeCommunityUser(rawUser);
  assert.equal("email" in commSafe, false);
  assert.equal("phone" in commSafe, false);
  assert.equal(commSafe.avatarUrl, "/api/community/avatar/usr-123");
});

test("Username validation, cursor round-trip, Zod validators & zero idb-keyval", () => {
  assert.equal(normalizeUsername("@Taha_Dev "), "taha_dev");
  assert.equal(isValidUsername("taha_dev"), true);
  assert.equal(isValidUsername("admin"), false);
  assert.equal(isValidUsername("ab"), false);

  const encoded = encodeCursor({
    id: "p1",
    createdAt: "2026-12-05T00:00:00.000Z",
  });
  assert.deepEqual(decodeCursor(encoded), {
    id: "p1",
    createdAt: "2026-12-05T00:00:00.000Z",
  });

  assert.equal(
    createPostSchema.safeParse({ type: "TEXT_POST", caption: "" }).success,
    false,
  );
  assert.equal(
    createPostSchema.safeParse({ type: "TEXT_POST", caption: "ملخص رائع" })
      .success,
    true,
  );
  assert.equal(
    createOrUpdateShareSchema.safeParse({
      pageId: "p1",
      privacy: "UNLISTED_LINK",
    }).success,
    true,
  );
  assert.equal(
    rateSchema.safeParse({ postId: "post1", stars: 6 }).success,
    false,
  );
  assert.equal(
    rateSchema.safeParse({ postId: "post1", stars: 5 }).success,
    true,
  );
  assert.equal(
    sendMessageSchema.safeParse({ recipientId: "u2", body: "" }).success,
    false,
  );
  assert.equal(
    sendMessageSchema.safeParse({ recipientId: "u2", shareLinkId: "s1" })
      .success,
    true,
  );

  const pkg = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"),
  );
  assert.equal(Boolean(pkg.dependencies?.["idb-keyval"]), false);
  assert.equal(Boolean(pkg.dependencies?.["@tanstack/react-query"]), true);
});

test("Media Home sidebar icon & top-center header button scroll vertically to 0", () => {
  assert.equal(isModifiedClickEvent({ button: 0 }), false);
  assert.equal(isModifiedClickEvent({ button: 1 }), true);
  assert.equal(isModifiedClickEvent({ button: 0, ctrlKey: true }), true);
  assert.equal(isModifiedClickEvent({ button: 0, metaKey: true }), true);

  const calls = [];
  const fakeDoc = {
    scrollingElement: { scrollTop: 840 },
    documentElement: { scrollTop: 840 },
    body: { scrollTop: 840 },
  };
  const fakeWin = {
    matchMedia: () => ({ matches: false }),
    scrollTo: (opts) => calls.push(opts),
  };

  // Smooth scroll when user clicks Home / الرئيسية while motion is allowed
  scrollMediaPageToTop({ smooth: true, win: fakeWin, doc: fakeDoc });
  assert.deepEqual(calls.at(-1), { top: 0, left: 0, behavior: "smooth" });

  // Instant scroll (and direct scrollTop = 0) on route change or prefers-reduced-motion
  const reducedMotionWin = {
    matchMedia: () => ({ matches: true }),
    scrollTo: (opts) => calls.push(opts),
  };
  scrollMediaPageToTop({ smooth: true, win: reducedMotionWin, doc: fakeDoc });
  assert.deepEqual(calls.at(-1), { top: 0, left: 0, behavior: "auto" });
  assert.equal(fakeDoc.scrollingElement.scrollTop, 0);
  assert.equal(fakeDoc.documentElement.scrollTop, 0);
  assert.equal(fakeDoc.body.scrollTop, 0);

  const shellSrc = fs.readFileSync(
    path.join(process.cwd(), "components/community/CommunityShell.jsx"),
    "utf8",
  );
  assert.equal(shellSrc.includes("handleHomeNavClick"), true);
  assert.equal(shellSrc.includes("handleHeaderTitleClick"), true);
});
