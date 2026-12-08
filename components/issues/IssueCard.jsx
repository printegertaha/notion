"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  MessageCircle,
  MoreHorizontal,
  RotateCcw,
  Shield,
  Trash2,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";
import { formatRelativeTimeAr } from "@/components/community/timeAgoAr.js";
import { useMediaStatus } from "@/components/community/MediaStatusContext.jsx";
import NativeDialog from "@/components/common/NativeDialog.jsx";
import CommentsDialog from "@/components/community/CommentsDialog.jsx";
import { SkeletonImage } from "@/components/common/Skeleton.jsx";

export default function IssueCard({
  issue,
  onOpenLightbox,
  onUpdated,
  onDeleted,
}) {
  const { user, lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);
  const { status: mediaStatus, openUserModeration } = useMediaStatus();

  const [menuOpen, setMenuOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsCount, setCommentsCount] = useState(issue.commentsCount || 0);

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteReason, setDeleteReason] = useState("");
  const [busy, setBusy] = useState(false);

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

  const canModerate = Boolean(issue.canModerate || mediaStatus?.canModerate);
  const isSuperAdmin = Boolean(mediaStatus?.isSuperAdmin);
  const isOwner = Boolean(
    issue.isOwner || (user?.id && user.id === issue.author?.id),
  );
  const showMenu = isOwner || canModerate;

  const isResolved = issue.status === "RESOLVED";
  const author = issue.author;
  const profileUrl =
    author?.username && author.accountPrivacy !== "SOLO"
      ? `/community/u/${encodeURIComponent(author.username)}`
      : null;

  async function handleStatusSubmit(nextStatus) {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/community/issues/${encodeURIComponent(issue.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: nextStatus,
          }),
        },
      );
      if (res.ok) {
        const json = await res.json();
        onUpdated?.(issue.id, json.issue);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDelete() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/community/issues/${encodeURIComponent(issue.id)}`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: deleteReason.trim() || undefined }),
        },
      );
      if (res.ok) {
        setDeleteDialogOpen(false);
        onDeleted?.(issue.id);
      }
    } finally {
      setBusy(false);
    }
  }

  const images = issue.images || [];

  return (
    <>
      <article
        className={`rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 space-y-3 transition hover:border-[var(--border-strong)] ${
          isResolved
            ? `border-s-4 border-s-emerald-500 hover:border-s-emerald-500 ${
                menuOpen
                  ? "opacity-100"
                  : "opacity-80 hover:opacity-100 focus-within:opacity-100"
              }`
            : ""
        }`}
      >
        {/* Top Row: Author + Status Badge + Subtle Action Menu */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <CommunityAvatar user={author} size={36} />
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
                  <span dir="ltr" className="text-xs text-[var(--text-subtle)]">
                    @{author.username}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-[var(--text-subtle)]">
                {formatRelativeTimeAr(issue.createdAt, lang)}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                isResolved
                  ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
                  : "bg-amber-500/12 text-amber-600 dark:text-amber-400"
              }`}
            >
              {isResolved ? (
                <>
                  <CheckCircle2 className="h-3 w-3" />
                  <span>{L("تم الحل", "Resolved")}</span>
                </>
              ) : (
                <>
                  <Clock className="h-3 w-3" />
                  <span>{L("لم تُحل بعد", "Open")}</span>
                </>
              )}
            </span>

            {showMenu && (
              <div ref={menuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-label={L("خيارات المشكلة", "Issue options")}
                  className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--text-subtle)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>

                {menuOpen && (
                  <div className="absolute end-0 top-8 z-30 w-52 rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-xl p-1 text-xs space-y-0.5">
                    {canModerate && !isResolved && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setMenuOpen(false);
                          void handleStatusSubmit("RESOLVED");
                        }}
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 disabled:opacity-50 cursor-pointer transition"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>
                          {L("تحديد كـ «تم الحل»", 'Mark as "Resolved"')}
                        </span>
                      </button>
                    )}

                    {canModerate && isResolved && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setMenuOpen(false);
                          void handleStatusSubmit("OPEN");
                        }}
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 disabled:opacity-50 cursor-pointer transition"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>
                          {L("إعادة فتح («لم تُحل»)", 'Reopen ("Open")')}
                        </span>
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
                          <span>
                            {L(
                              "إدارة حساب صاحب المشكلة…",
                              "Manage issue author account…",
                            )}
                          </span>
                        </button>
                      )}

                    {(isOwner || canModerate) && (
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
                        <span>{L("حذف المشكلة", "Delete issue")}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Title + Description */}
        <div className="space-y-1.5">
          <h2 className="text-[15px] font-bold leading-snug text-[var(--text)]">
            {issue.title}
          </h2>
          <p className="text-sm leading-relaxed text-[var(--text-muted)] whitespace-pre-line break-words">
            {issue.description}
          </p>
        </div>

        {/* Compact Screenshots Thumbnails (up to 5 images) */}
        {images.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {images.map((img, idx) => (
              <button
                key={img.id || img.assetId}
                type="button"
                onClick={() => onOpenLightbox?.(images, idx)}
                aria-label={
                  isAr
                    ? `معاينة صورة ${idx + 1} من ${images.length}`
                    : `Preview image ${idx + 1} of ${images.length}`
                }
                className="relative group h-20 w-28 sm:h-24 sm:w-32 shrink-0 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] hover:border-[var(--border-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] cursor-pointer touch-manipulation transition"
              >
                <SkeletonImage
                  src={img.url}
                  alt={
                    isAr
                      ? `صورة توضيحية ${idx + 1} للمشكلة ${issue.title}`
                      : `Screenshot ${idx + 1} for issue ${issue.title}`
                  }
                  loading="lazy"
                  wrapperClassName="w-full h-full"
                  className="w-full h-full object-cover group-hover:scale-[1.04] transition duration-200"
                />
              </button>
            ))}
          </div>
        )}

        {/* Footer Bar */}
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border)]/70">
          <button
            type="button"
            onClick={() => setCommentsOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer transition"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            <span>
              {commentsCount > 0
                ? isAr
                  ? `التعليقات (${commentsCount})`
                  : `Comments (${commentsCount})`
                : L("تعليق", "Comment")}
            </span>
          </button>

          {images.length > 0 && (
            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-subtle)] tabular-nums">
              <ImageIcon className="h-3.5 w-3.5" />
              <span>
                {isAr
                  ? `${images.length} صور مرفقة`
                  : `${images.length} ${images.length === 1 ? "image" : "images"} attached`}
              </span>
            </span>
          )}
        </div>
      </article>

      {/* Comments Popup */}
      <CommentsDialog
        open={commentsOpen}
        onClose={() => setCommentsOpen(false)}
        targetType="issue"
        targetId={issue.id}
        targetTitle={issue.title}
        onCountChange={(count) => setCommentsCount(count)}
      />

      {/* Delete Confirmation Dialog */}
      <NativeDialog
        open={deleteDialogOpen}
        onClose={() => !busy && setDeleteDialogOpen(false)}
        title={L("حذف المشكلة", "Delete issue")}
        subtitle={issue.title}
        maxWidthClass="max-w-md"
      >
        <div className="p-5 space-y-4">
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
            {L(
              "هل أنت متأكد من حذف هذه المشكلة نهائياً مع تعليقاتها؟ لا يمكن التراجع عن هذا الإجراء.",
              "Are you sure you want to permanently delete this issue and its comments? This action cannot be undone.",
            )}
          </p>
          {canModerate && !isOwner && (
            <div className="space-y-1">
              <label className="text-xs font-semibold block">
                {L(
                  "سبب الحذف (يُحفظ في سجل الإجراءات — اختياري)",
                  "Deletion reason (saved in moderation log — optional)",
                )}
              </label>
              <input
                type="text"
                maxLength={300}
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder={L(
                  "مثال: مكررة أو غير متعلقة بالموقع",
                  "e.g., Duplicate or unrelated to the site",
                )}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
              />
            </div>
          )}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              disabled={busy}
              onClick={() => setDeleteDialogOpen(false)}
              className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-medium hover:bg-[var(--surface-hover)] cursor-pointer"
            >
              {L("إلغاء", "Cancel")}
            </button>
            <button
              type="button"
              disabled={busy}
              aria-busy={busy || undefined}
              onClick={() => void handleConfirmDelete()}
              className="nosha-skeleton-btn rounded-xl bg-red-600 text-white px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {L("حذف نهائي", "Delete permanently")}
            </button>
          </div>
        </div>
      </NativeDialog>
    </>
  );
}
