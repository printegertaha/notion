"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Send, Shield, Trash2 } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";
import NativeDialog from "@/components/common/NativeDialog.jsx";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";
import { formatRelativeTimeAr } from "@/components/community/timeAgoAr.js";
import { useMediaStatus } from "@/components/community/MediaStatusContext.jsx";

export default function CommentsDialog({
  open,
  onClose,
  targetType, // "post" | "issue"
  targetId,
  targetTitle = "",
  onCountChange,
}) {
  const router = useRouter();
  const { user } = useApp();
  const { status: mediaStatus, openUserModeration } = useMediaStatus();
  const queryClient = useQueryClient();

  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [errorMsg, setErrorMsg] = useState("");

  const queryKey = communityQueryKeys.comments(targetType, targetId);

  const { data, isLoading, refetch } = useQuery({
    queryKey,
    enabled: Boolean(open && targetId),
    queryFn: async () => {
      const param =
        targetType === "post"
          ? `postId=${encodeURIComponent(targetId)}`
          : `issueId=${encodeURIComponent(targetId)}`;
      const res = await fetch(`/api/community/comments?${param}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("COMMENTS_LOAD_FAILED");
      return res.json();
    },
  });

  const comments = data?.items || [];

  const canComment =
    Boolean(user) &&
    (targetType === "post"
      ? mediaStatus?.canCommentOnPost !== false
      : mediaStatus?.canCommentOnIssue !== false);

  const restrictedHint = mediaStatus?.readOnly
    ? "حسابك في وضع التصفح فقط حالياً ولا يمكنك إضافة تعليقات."
    : targetType === "post" && mediaStatus?.canCommentOnPost === false
      ? "حسابك محظور مؤقتاً من التعليق والنشر في البوستات."
      : targetType === "issue" && mediaStatus?.canCommentOnIssue === false
        ? "حسابك محظور من المشاركة في صفحة المشاكل حالياً."
        : null;

  async function handleSubmit(e) {
    e.preventDefault();
    if (!body.trim() || submitting) return;
    if (!user) {
      router.push("/login?next=/community");
      return;
    }

    setErrorMsg("");
    setSubmitting(true);
    try {
      const payload =
        targetType === "post"
          ? { postId: targetId, body: body.trim() }
          : { issueId: targetId, body: body.trim() };

      const res = await fetch("/api/community/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.error === "MEDIA_READ_ONLY") {
          setErrorMsg("حسابك في وضع التصفح فقط في الميديا.");
        } else if (json.error === "POST_BANNED" || json.error === "ISSUE_BANNED") {
          setErrorMsg("أنت مقيد حالياً من التعليق هنا.");
        } else {
          setErrorMsg("تعذّر إضافة التعليق حالياً.");
        }
        return;
      }

      setBody("");
      queryClient.setQueryData(queryKey, (old) => ({
        items: [...(old?.items || []), json.comment],
      }));
      onCountChange?.(comments.length + 1);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(comment) {
    if (deletingId) return;
    setDeletingId(comment.id);
    try {
      const res = await fetch(
        `/api/community/comments/${encodeURIComponent(comment.id)}`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        },
      );
      if (res.ok) {
        const nextCount = Math.max(0, comments.length - 1);
        queryClient.setQueryData(queryKey, (old) => ({
          items: (old?.items || []).filter((c) => c.id !== comment.id),
        }));
        onCountChange?.(nextCount);
      } else {
        await refetch();
      }
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="التعليقات"
      subtitle={targetTitle ? targetTitle.slice(0, 90) : null}
      maxWidthClass="max-w-lg"
    >
      <div className="p-4 sm:p-5 space-y-4">
        {/* Comments List */}
        {isLoading ? (
          <div className="space-y-3 py-4 animate-pulse">
            {[1, 2].map((i) => (
              <div key={i} className="flex gap-2.5">
                <div className="h-8 w-8 rounded-full bg-[var(--surface-muted)]" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3 w-28 rounded bg-[var(--surface-muted)]" />
                  <div className="h-3 w-4/5 rounded bg-[var(--surface-muted)]" />
                </div>
              </div>
            ))}
          </div>
        ) : comments.length === 0 ? (
          <div className="py-10 text-center space-y-1.5 text-[var(--text-muted)]">
            <MessageCircle className="h-6 w-6 mx-auto opacity-50" />
            <p className="text-xs font-medium">لا توجد تعليقات بعد</p>
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[46dvh] overflow-y-auto pe-1">
            {comments.map((c) => {
              const profileUrl = c.author?.username
                ? `/community/u/${encodeURIComponent(c.author.username)}`
                : null;
              const canDelete = c.isOwner || c.canModerate || mediaStatus?.canModerate;
              const isSuperAdmin = mediaStatus?.isSuperAdmin;

              return (
                <div
                  key={c.id}
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-3 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <CommunityAvatar user={c.author} size={28} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {profileUrl ? (
                            <Link
                              href={profileUrl}
                              onClick={onClose}
                              className="text-xs font-semibold hover:underline truncate"
                            >
                              {c.author?.name || "مستخدم"}
                            </Link>
                          ) : (
                            <span className="text-xs font-semibold truncate">
                              {c.author?.name || "مستخدم"}
                            </span>
                          )}
                          {c.author?.username && (
                            <span dir="ltr" className="text-[11px] text-[var(--text-subtle)]">
                              @{c.author.username}
                            </span>
                          )}
                          <span className="text-[10px] text-[var(--text-subtle)]">
                            · {formatRelativeTimeAr(c.createdAt)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      {isSuperAdmin && c.author?.id && c.author.id !== user?.id && openUserModeration && (
                        <button
                          type="button"
                          onClick={() => openUserModeration(c.author.id)}
                          title="إدارة حساب صاحب التعليق"
                          className="h-6 w-6 rounded-lg flex items-center justify-center text-[var(--text-subtle)] hover:text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer transition"
                        >
                          <Shield className="h-3 w-3" />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          disabled={deletingId === c.id}
                          onClick={() => handleDelete(c)}
                          title="حذف التعليق"
                          className="h-6 w-6 rounded-lg flex items-center justify-center text-[var(--text-subtle)] hover:text-red-500 hover:bg-red-500/10 cursor-pointer transition"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="text-xs sm:text-[13px] leading-relaxed text-[var(--text)] whitespace-pre-line break-words">
                    {c.body}
                  </p>
                </div>
              );
            })}
          </div>
        )}

        {/* Composer */}
        {!user ? (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-center">
            <Link
              href="/login?next=/community"
              className="text-xs font-semibold text-[var(--accent)] hover:underline"
            >
              سجّل دخولك لإضافة تعليق
            </Link>
          </div>
        ) : !canComment ? (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-600 dark:text-amber-400">
            {restrictedHint || "غير مسموح بالتعليق حالياً."}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-2 pt-2 border-t border-[var(--border)]">
            {errorMsg && (
              <p className="text-xs text-red-500 font-medium">{errorMsg}</p>
            )}
            <div className="flex items-end gap-2">
              <textarea
                rows={2}
                maxLength={2000}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="اكتب تعليقاً…"
                className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs sm:text-sm outline-none focus:border-[var(--accent)] resize-none"
              />
              <button
                type="submit"
                disabled={submitting || !body.trim()}
                aria-label="إرسال التعليق"
                className="h-10 px-3.5 rounded-xl bg-[var(--accent)] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-40 cursor-pointer shrink-0 transition"
              >
                <Send className="h-3.5 w-3.5" />
                <span>إرسال</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </NativeDialog>
  );
}
