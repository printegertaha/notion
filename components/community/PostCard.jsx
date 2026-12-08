"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bookmark,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Flag,
  Layers,
  Link2,
  MessageCircle,
  MoreHorizontal,
  Shield,
  Star,
  Trash2,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";
import { formatRelativeTimeAr } from "@/components/community/timeAgoAr.js";
import { buildAuthRedirectUrl } from "@/lib/community/pendingIntent.js";
import { importDuplicatedBundleToDexie } from "@/lib/local/shareImport.js";
import { useMediaStatus } from "@/components/community/MediaStatusContext.jsx";
import CommentsDialog from "@/components/community/CommentsDialog.jsx";
import NativeDialog from "@/components/common/NativeDialog.jsx";
import ReportContentDialog from "@/components/community/ReportContentDialog.jsx";
import { SkeletonImage } from "@/components/common/Skeleton.jsx";

export default function PostCard({ post, onMutatePost, onDeletePost }) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);
  const { status: mediaStatus, openUserModeration } = useMediaStatus();

  const [ratingOpen, setRatingOpen] = useState(false);
  const [hoverStar, setHoverStar] = useState(0);
  const [duplicating, setDuplicating] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteReason, setDeleteReason] = useState("");
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onOutside);
    return () => document.removeEventListener("pointerdown", onOutside);
  }, [menuOpen]);

  const author = post.author;
  const profileUrl = author?.username
    ? `/community/u/${encodeURIComponent(author.username)}`
    : null;

  const canModerate = Boolean(post.canModerate || mediaStatus?.canModerate);
  const isSuperAdmin = Boolean(mediaStatus?.isSuperAdmin);
  const canReport = Boolean(
    user && !mediaStatus?.readOnly && !mediaStatus?.blockedFromMedia,
  );
  const canDeletePost = Boolean(post.isOwner || canModerate);
  const showPostMenu = Boolean(
    canReport ||
    canDeletePost ||
    (isSuperAdmin &&
      author?.id &&
      author.id !== user?.id &&
      openUserModeration),
  );

  function flash(msg) {
    setFeedback(msg);
    setTimeout(() => setFeedback(""), 2200);
  }

  async function handleRate(stars) {
    if (!user) {
      router.push(buildAuthRedirectUrl({ next: "/community", intent: "rate" }));
      return;
    }
    setRatingOpen(false);
    const prev = {
      viewerRating: post.viewerRating,
      ratingAvg: post.ratingAvg,
      ratingCount: post.ratingCount,
    };
    // Optimistic in-place patch
    onMutatePost?.(post.id, { viewerRating: stars });
    try {
      const res = await fetch("/api/community/ratings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          postId: post.id,
          shareLinkId: post.shareLinkId || undefined,
          stars,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        onMutatePost?.(post.id, {
          viewerRating: stars,
          ratingAvg: json.ratingAvg,
          ratingCount: json.ratingCount,
        });
        flash(
          L(
            `تم تسجيل تقييمك (${stars}/5)`,
            `Your rating was saved (${stars}/5)`,
          ),
        );
      } else {
        onMutatePost?.(post.id, prev);
      }
    } catch {
      onMutatePost?.(post.id, prev);
    }
  }

  async function handleBookmark() {
    if (!user) {
      router.push(
        buildAuthRedirectUrl({ next: "/community", intent: "bookmark" }),
      );
      return;
    }
    const prev = Boolean(post.isBookmarked);
    onMutatePost?.(post.id, {
      isBookmarked: !prev,
      bookmarksCount: Math.max(0, (post.bookmarksCount || 0) + (prev ? -1 : 1)),
    });
    try {
      const res = await fetch("/api/community/bookmarks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          postId: post.id,
          shareLinkId: post.shareLinkId || undefined,
        }),
      });
      if (!res.ok) {
        onMutatePost?.(post.id, { isBookmarked: prev });
      }
    } catch {
      onMutatePost?.(post.id, { isBookmarked: prev });
    }
  }

  async function handleDuplicate() {
    if (!post.shareToken || duplicating) return;
    if (!user) {
      router.push(
        buildAuthRedirectUrl({
          next: `/s/${post.shareToken}`,
          intent: "duplicate",
          payload: { token: post.shareToken },
        }),
      );
      return;
    }
    setDuplicating(true);
    try {
      const res = await fetch(
        `/api/share/${encodeURIComponent(post.shareToken)}/duplicate`,
        { method: "POST" },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        flash(
          json.error === "DUPLICATE_DISABLED"
            ? L(
                "النسخ غير مفعل لهذا الملف",
                "Duplicating is disabled for this file",
              )
            : L("تعذّر النسخ حالياً", "Could not duplicate right now"),
        );
        return;
      }
      await importDuplicatedBundleToDexie(user.id, json);
      onMutatePost?.(post.id, { forksCount: (post.forksCount || 0) + 1 });
      flash(L("تم النسخ لمساحتك!", "Duplicated to your workspace!"));
      setTimeout(() => router.push(`/page/${json.clonedRootPageId}`), 400);
    } finally {
      setDuplicating(false);
    }
  }

  async function handleCopyLink() {
    if (!post.shareToken) return;
    const url = `${window.location.origin}/s/${post.shareToken}`;
    await navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1600);
  }

  async function handleDelete(reasonText = "") {
    if (deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(
        `/api/community/posts/${encodeURIComponent(post.id)}`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            reason: reasonText?.trim() || undefined,
          }),
        },
      );
      if (res.ok) {
        setDeleteDialogOpen(false);
        setDeleteReason("");
        onDeletePost?.(post.id);
      }
    } finally {
      setDeleting(false);
    }
  }

  return (
    <article className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 space-y-3 transition hover:border-[var(--border-strong)]">
      {/* Author Row */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          {profileUrl ? (
            <Link href={profileUrl} className="shrink-0">
              <CommunityAvatar user={author} size={38} />
            </Link>
          ) : (
            <CommunityAvatar user={author} size={38} />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              {profileUrl ? (
                <Link
                  href={profileUrl}
                  className="text-sm font-semibold hover:underline truncate"
                >
                  {author?.name || L("مستخدم نوشا", "Nosha User")}
                </Link>
              ) : (
                <span className="text-sm font-semibold truncate">
                  {author?.name || L("مستخدم نوشا", "Nosha User")}
                </span>
              )}
              {author?.username && (
                <span
                  dir="ltr"
                  className="inline-block text-xs text-[var(--text-subtle)]"
                >
                  @{author.username}
                </span>
              )}
            </div>
            <div className="text-[11px] text-[var(--text-subtle)]">
              {formatRelativeTimeAr(post.createdAt, lang)}
            </div>
          </div>
        </div>

        {showPostMenu && (
          <div ref={menuRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label={L("خيارات المنشور", "Post options")}
              className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--text-subtle)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {menuOpen && (
              <div className="absolute end-0 top-8 z-30 w-48 rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-xl p-1 text-xs space-y-0.5">
                {canReport && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setReportDialogOpen(true);
                    }}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition"
                  >
                    <Flag className="h-3.5 w-3.5 text-amber-500" />
                    <span>{L("إبلاغ عن المنشور", "Report post")}</span>
                  </button>
                )}
                {isSuperAdmin &&
                  author?.id &&
                  author.id !== user?.id &&
                  openUserModeration && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        openUserModeration(author.id);
                      }}
                      className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition"
                    >
                      <Shield className="h-3.5 w-3.5 text-[var(--accent)]" />
                      <span>{L("إدارة الحساب…", "Manage account…")}</span>
                    </button>
                  )}
                {canDeletePost && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setDeleteReason("");
                      setDeleteDialogOpen(true);
                    }}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-red-500 hover:bg-red-500/10 cursor-pointer transition"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{L("حذف المنشور", "Delete post")}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Caption */}
      {post.caption && (
        <p className="text-sm leading-relaxed text-[var(--text)] whitespace-pre-line">
          {post.caption}
        </p>
      )}

      {/* Embedded Shared File / Block Preview Card */}
      {(post.type === "SHARED_PAGE" || post.type === "SHARED_BLOCK") && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] overflow-hidden">
          {post.coverUrl && (
            <div className="h-40 w-full overflow-hidden border-b border-[var(--border)] bg-[var(--surface-muted)]">
              <SkeletonImage
                src={post.coverUrl}
                alt={post.title || ""}
                loading="lazy"
                wrapperClassName="w-full h-full"
                className="w-full h-full object-cover"
              />
            </div>
          )}
          <div className="p-3.5 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 space-y-1">
                <div className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] px-2 py-0.5 text-[10px] font-medium">
                  {post.type === "SHARED_BLOCK" ? (
                    <>
                      <Layers className="h-3 w-3" />
                      <span>{L("مقطع مستقل", "Standalone block")}</span>
                    </>
                  ) : (
                    <>
                      <FileText className="h-3 w-3" />
                      <span>{L("ملف نوشا", "Nosha file")}</span>
                    </>
                  )}
                </div>
                <h3 className="text-sm font-bold text-[var(--text)] leading-snug">
                  {post.title || L("بدون عنوان", "Untitled")}
                </h3>
              </div>

              {post.shareToken && (
                <Link
                  href={`/s/${post.shareToken}?from=${encodeURIComponent(pathname || "/community")}`}
                  className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] px-2.5 py-1.5 text-xs font-medium transition"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>{L("فتح", "Open")}</span>
                </Link>
              )}
            </div>

            {post.summarySnippet && (
              <p className="text-xs text-[var(--text-muted)] line-clamp-3 leading-relaxed">
                {post.summarySnippet}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Tags */}
      {Array.isArray(post.tags) && post.tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {post.tags.map((tg) => (
            <Link
              key={tg}
              href={`/community/search?q=${encodeURIComponent(tg)}`}
              className="rounded-full bg-[var(--surface-muted)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] px-2.5 py-0.5 text-[11px] text-[var(--text-muted)] transition"
            >
              #{tg}
            </Link>
          ))}
        </div>
      )}

      {/* Action Bar */}
      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border)]/70">
        <div className="flex items-center gap-1.5 flex-wrap">
          {/* Star Rating Picker */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setRatingOpen((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                post.viewerRating
                  ? "bg-amber-500/12 text-amber-600"
                  : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
              }`}
            >
              <Star
                className={`h-3.5 w-3.5 ${
                  post.viewerRating || post.ratingCount > 0
                    ? "fill-amber-400 text-amber-400"
                    : ""
                }`}
              />
              <span>
                {post.ratingCount > 0
                  ? Number(post.ratingAvg || 0).toFixed(1)
                  : L("قيّم", "Rate")}
              </span>
              {post.ratingCount > 0 && (
                <span className="text-[10px] opacity-75">
                  ({post.ratingCount})
                </span>
              )}
            </button>

            {ratingOpen && (
              <div
                onMouseLeave={() => setHoverStar(0)}
                className="absolute bottom-10 start-0 z-30 rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-xl p-2 flex items-center gap-0.5"
              >
                {[1, 2, 3, 4, 5].map((s) => (
                  <button
                    key={s}
                    type="button"
                    onMouseEnter={() => setHoverStar(s)}
                    onClick={() => handleRate(s)}
                    aria-label={L(`تقييم ${s}`, `Rate ${s}`)}
                    className="p-1 hover:scale-110 transition cursor-pointer"
                  >
                    <Star
                      className={`h-4 w-4 ${
                        s <= (hoverStar || post.viewerRating || 0)
                          ? "fill-amber-400 text-amber-400"
                          : "text-[var(--text-subtle)]"
                      }`}
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Comments Trigger */}
          <button
            type="button"
            onClick={() => setCommentsOpen(true)}
            className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer transition"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            <span>
              {post.commentsCount > 0
                ? post.commentsCount
                : L("تعليق", "Comment")}
            </span>
          </button>

          {/* Duplicate CTA */}
          {post.shareToken && (
            <button
              type="button"
              disabled={(!post.allowDuplicate && !post.isOwner) || duplicating}
              onClick={handleDuplicate}
              title={
                post.allowDuplicate || post.isOwner
                  ? L(
                      "نسخ الملف بالكامل إلى مساحتك",
                      "Duplicate the full file to your workspace",
                    )
                  : L(
                      "صاحب الملف لم يفعل خيار النسخ",
                      "The author has disabled duplicating",
                    )
              }
              aria-busy={duplicating || undefined}
              className={`nosha-skeleton-btn inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium transition ${
                post.allowDuplicate || post.isOwner
                  ? "text-[var(--text-muted)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] cursor-pointer"
                  : "text-[var(--text-subtle)] opacity-60 cursor-not-allowed"
              }`}
            >
              <Copy className="h-3.5 w-3.5" />
              <span>
                {post.forksCount > 0
                  ? L(
                      `نسخ (${post.forksCount})`,
                      `Duplicate (${post.forksCount})`,
                    )
                  : L("نسخ لمساحتي", "Duplicate")}
              </span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          {post.shareToken && (
            <button
              type="button"
              onClick={handleCopyLink}
              title={L("نسخ رابط المشاركة", "Copy share link")}
              className="h-8 w-8 rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer"
            >
              {copiedLink ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Link2 className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={handleBookmark}
            title={
              post.isBookmarked
                ? L("إزالة من المحفوظات", "Remove from bookmarks")
                : L("حفظ في المحفوظات", "Save to bookmarks")
            }
            className={`h-8 w-8 rounded-xl flex items-center justify-center transition cursor-pointer ${
              post.isBookmarked
                ? "text-[var(--accent)] bg-[var(--accent-soft)]"
                : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
            }`}
          >
            <Bookmark
              className={`h-3.5 w-3.5 ${post.isBookmarked ? "fill-current" : ""}`}
            />
          </button>
        </div>
      </div>

      {feedback && (
        <div className="text-[11px] font-medium text-emerald-600">
          {feedback}
        </div>
      )}

      <CommentsDialog
        open={commentsOpen}
        onClose={() => setCommentsOpen(false)}
        targetType="post"
        targetId={post.id}
        targetTitle={post.title || post.caption || L("منشور", "Post")}
        post={post}
        postActions={{
          onRate: handleRate,
          onBookmark: handleBookmark,
          onDuplicate: handleDuplicate,
          onCopyLink: handleCopyLink,
          duplicating,
          copiedLink,
          onOpenReport: canReport ? () => setReportDialogOpen(true) : null,
          onOpenDelete: canDeletePost
            ? () => {
                setDeleteReason("");
                setDeleteDialogOpen(true);
              }
            : null,
        }}
        onCountChange={(count) =>
          onMutatePost?.(post.id, { commentsCount: count })
        }
      />

      <ReportContentDialog
        open={reportDialogOpen}
        onClose={() => setReportDialogOpen(false)}
        targetType="POST"
        postId={post.id}
        targetPreview={
          post.title || post.caption || L("منشور في المجتمع", "Community post")
        }
      />

      <NativeDialog
        open={deleteDialogOpen}
        onClose={() => !deleting && setDeleteDialogOpen(false)}
        title={L("حذف المنشور", "Delete post")}
        subtitle={
          post.title ||
          post.caption?.slice(0, 80) ||
          L("منشور في المجتمع", "Community post")
        }
        maxWidthClass="max-w-md"
      >
        <div className="p-5 space-y-4">
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
            {L(
              "سيتم حذف المنشور من المجتمع نهائياً (ويظل ملف المذاكرة الأصلي محفوظاً في مساحة صاحبه).",
              "This post will be permanently deleted from the community (the original study file remains saved in its owner's workspace).",
            )}
          </p>
          {canModerate && !post.isOwner && (
            <div className="space-y-1">
              <label className="text-xs font-semibold block">
                {L(
                  "سبب الحذف (يُحفظ في سجل الإجراءات — اختياري)",
                  "Deletion reason (logged in audit trail — optional)",
                )}
              </label>
              <input
                type="text"
                maxLength={300}
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder={L(
                  "مثال: محتوى مخالف لقواعد المجتمع",
                  "e.g. Content violates community guidelines",
                )}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
              />
            </div>
          )}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              disabled={deleting}
              onClick={() => setDeleteDialogOpen(false)}
              className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-medium hover:bg-[var(--surface-hover)] cursor-pointer"
            >
              {L("إلغاء", "Cancel")}
            </button>
            <button
              type="button"
              disabled={deleting}
              aria-busy={deleting || undefined}
              onClick={() => void handleDelete(deleteReason)}
              className="nosha-skeleton-btn rounded-xl bg-red-600 text-white px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {L("تأكيد الحذف", "Confirm delete")}
            </button>
          </div>
        </div>
      </NativeDialog>
    </article>
  );
}
