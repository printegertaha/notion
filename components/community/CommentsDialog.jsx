"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  CornerDownLeft,
  Flag,
  History,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Send,
  Shield,
  Trash2,
  X,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";
import {
  buildCommentThreads,
  parseCommentBodySegments,
} from "@/lib/community/comments.js";
import NativeDialog from "@/components/common/NativeDialog.jsx";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";
import { formatRelativeTimeAr } from "@/components/community/timeAgoAr.js";
import { useMediaStatus } from "@/components/community/MediaStatusContext.jsx";
import MentionTextarea from "@/components/community/MentionTextarea.jsx";
import ReportContentDialog from "@/components/community/ReportContentDialog.jsx";
import CommentEditHistoryDialog from "@/components/community/CommentEditHistoryDialog.jsx";

function CommentBodyText({ body, onLinkClick }) {
  const segments = parseCommentBodySegments(body);
  return (
    <p className="text-xs sm:text-[13px] leading-relaxed text-[var(--text)] whitespace-pre-line break-words">
      {segments.map((seg, idx) =>
        seg.type === "mention" ? (
          <Link
            key={`${seg.username}-${idx}`}
            href={`/community/u/${encodeURIComponent(seg.username)}`}
            dir="ltr"
            onClick={onLinkClick}
            className="inline-block font-semibold text-[var(--accent)] hover:underline"
          >
            {seg.value}
          </Link>
        ) : (
          <span key={idx}>{seg.value}</span>
        ),
      )}
    </p>
  );
}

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
  const [errorMsg, setErrorMsg] = useState("");

  // 3-dot dropdown menu per comment
  const [openMenuId, setOpenMenuId] = useState(null);
  const menuContainerRef = useRef(null);

  // Reply state
  const [replyingTo, setReplyingTo] = useState(null); // { id, threadRootId, authorName }
  const [replyBody, setReplyBody] = useState("");
  const [replySubmitting, setReplySubmitting] = useState(false);
  const [replyError, setReplyError] = useState("");

  // Edit state
  const [editingId, setEditingId] = useState(null);
  const [editBody, setEditBody] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState("");

  // Modals: Edit history, Report, Delete confirmation
  const [historyCommentId, setHistoryCommentId] = useState(null);
  const [reportTarget, setReportTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleting, setDeleting] = useState(false);

  const queryKey = communityQueryKeys.comments(targetType, targetId);

  useEffect(() => {
    if (!openMenuId) return undefined;
    const onOutside = (e) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target)) {
        setOpenMenuId(null);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") setOpenMenuId(null);
    };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenuId]);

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

  const comments = useMemo(() => data?.items || [], [data]);
  const threads = useMemo(() => buildCommentThreads(comments), [comments]);

  const canComment =
    Boolean(user) &&
    (targetType === "post"
      ? mediaStatus?.canCommentOnPost !== false
      : mediaStatus?.canCommentOnIssue !== false);

  const canReport = Boolean(user) && !mediaStatus?.readOnly && !mediaStatus?.blockedFromMedia;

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
      const nextCount = comments.length + 1;
      queryClient.setQueryData(queryKey, (old) => ({
        items: [...(old?.items || []), json.comment],
      }));
      onCountChange?.(nextCount);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitReply(e) {
    e.preventDefault();
    if (!replyingTo || !replyBody.trim() || replySubmitting) return;
    if (!user) {
      router.push("/login?next=/community");
      return;
    }

    setReplyError("");
    setReplySubmitting(true);
    try {
      const payload =
        targetType === "post"
          ? { postId: targetId, parentId: replyingTo.id, body: replyBody.trim() }
          : { issueId: targetId, parentId: replyingTo.id, body: replyBody.trim() };

      const res = await fetch("/api/community/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.error === "MEDIA_READ_ONLY") {
          setReplyError("حسابك في وضع التصفح فقط في الميديا.");
        } else if (json.error === "POST_BANNED" || json.error === "ISSUE_BANNED") {
          setReplyError("أنت مقيد حالياً من التعليق هنا.");
        } else {
          setReplyError("تعذّر إرسال الرد حالياً.");
        }
        return;
      }

      setReplyBody("");
      setReplyingTo(null);
      const nextCount = comments.length + 1;
      queryClient.setQueryData(queryKey, (old) => ({
        items: [...(old?.items || []), json.comment],
      }));
      onCountChange?.(nextCount);
    } finally {
      setReplySubmitting(false);
    }
  }

  async function handleSaveEdit(commentId) {
    if (!editBody.trim() || editSaving) return;
    setEditError("");
    setEditSaving(true);
    try {
      const res = await fetch(`/api/community/comments/${encodeURIComponent(commentId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: editBody.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setEditError("تعذّر حفظ التعديل حالياً.");
        return;
      }

      queryClient.setQueryData(queryKey, (old) => ({
        items: (old?.items || []).map((item) =>
          item.id === commentId ? json.comment : item,
        ),
      }));
      queryClient.invalidateQueries({
        queryKey: communityQueryKeys.commentHistory(commentId),
      });
      setEditingId(null);
      setEditBody("");
    } finally {
      setEditSaving(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(
        `/api/community/comments/${encodeURIComponent(deleteTarget.id)}`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            reason: deleteReason.trim() || undefined,
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        const removedSet = new Set(json.deletedIds || [deleteTarget.id]);
        const remaining = comments.filter((c) => !removedSet.has(c.id));
        queryClient.setQueryData(queryKey, { items: remaining });
        onCountChange?.(remaining.length);
        setDeleteTarget(null);
        setDeleteReason("");
      } else {
        await refetch();
      }
    } finally {
      setDeleting(false);
    }
  }

  function startReply(comment, threadRootId) {
    if (!user) {
      router.push("/login?next=/community");
      return;
    }
    setOpenMenuId(null);
    setReplyError("");
    const mentionPrefix =
      comment.author?.username && comment.author.id !== user.id
        ? `@${comment.author.username} `
        : "";
    setReplyingTo({
      id: comment.id,
      threadRootId: threadRootId || comment.id,
      authorName: comment.author?.name || "مستخدم",
    });
    setReplyBody(mentionPrefix);
  }

  function renderCommentItem(c, { isReply = false, threadRootId = c.id } = {}) {
    const profileUrl = c.author?.username
      ? `/community/u/${encodeURIComponent(c.author.username)}`
      : null;
    const canDelete = Boolean(c.isOwner || c.canModerate || mediaStatus?.canModerate);
    const canEdit = Boolean(c.isOwner && canComment);
    const hasEditHistory = Boolean(c.isEdited || (c.editHistoryCount || 0) > 0);
    const isSuperAdmin = Boolean(mediaStatus?.isSuperAdmin);
    const menuOpen = openMenuId === c.id;
    const isEditing = editingId === c.id;

    const showAnyMenuItem = Boolean(
      canEdit || hasEditHistory || canReport || canDelete || (isSuperAdmin && c.author?.id && c.author.id !== user?.id),
    );

    return (
      <div
        key={c.id}
        className={`rounded-xl border border-[var(--border)] ${
          isReply ? "bg-[var(--surface)]/70 p-2.5" : "bg-[var(--bg)]/60 p-3"
        } space-y-1.5`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <CommunityAvatar user={c.author} size={isReply ? 24 : 28} />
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
                {c.isEdited && (
                  <button
                    type="button"
                    onClick={() => setHistoryCommentId(c.id)}
                    title="عرض سجل التعديلات السابقة"
                    className="inline-flex items-center gap-0.5 rounded-full bg-[var(--surface-muted)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer transition"
                  >
                    <span>معدل</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {showAnyMenuItem && (
            <div
              ref={menuOpen ? menuContainerRef : undefined}
              className="relative shrink-0"
            >
              <button
                type="button"
                onClick={() => setOpenMenuId(menuOpen ? null : c.id)}
                aria-label="خيارات التعليق"
                aria-expanded={menuOpen}
                className="h-6 w-6 rounded-lg flex items-center justify-center text-[var(--text-subtle)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>

              {menuOpen && (
                <div className="absolute end-0 top-7 z-30 w-48 rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-xl p-1 text-xs space-y-0.5">
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuId(null);
                        setEditError("");
                        setEditingId(c.id);
                        setEditBody(c.body);
                      }}
                      className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition"
                    >
                      <Pencil className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                      <span>تعديل</span>
                    </button>
                  )}

                  {hasEditHistory && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuId(null);
                        setHistoryCommentId(c.id);
                      }}
                      className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition"
                    >
                      <History className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                      <span>عرض التعديلات السابقة</span>
                    </button>
                  )}

                  {canReport && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuId(null);
                        setReportTarget({
                          id: c.id,
                          preview: c.body,
                        });
                      }}
                      className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition"
                    >
                      <Flag className="h-3.5 w-3.5 text-amber-500" />
                      <span>إبلاغ</span>
                    </button>
                  )}

                  {isSuperAdmin &&
                    c.author?.id &&
                    c.author.id !== user?.id &&
                    openUserModeration && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuId(null);
                          openUserModeration(c.author.id);
                        }}
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition"
                      >
                        <Shield className="h-3.5 w-3.5 text-[var(--accent)]" />
                        <span>إدارة حساب المعلق</span>
                      </button>
                    )}

                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuId(null);
                        setDeleteReason("");
                        setDeleteTarget(c);
                      }}
                      className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-red-500 hover:bg-red-500/10 cursor-pointer transition"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>حذف</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {isEditing ? (
          <div className="space-y-2 pt-1">
            {editError && (
              <p className="text-[11px] text-red-500 font-medium">{editError}</p>
            )}
            <MentionTextarea
              rows={2}
              autoFocus
              value={editBody}
              onChange={setEditBody}
              disabled={editSaving}
              placeholder="عدّل نص التعليق…"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs sm:text-sm outline-none focus:border-[var(--accent)] resize-none"
            />
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                disabled={editSaving}
                onClick={() => {
                  setEditingId(null);
                  setEditBody("");
                  setEditError("");
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <X className="h-3 w-3" />
                <span>إلغاء</span>
              </button>
              <button
                type="button"
                disabled={editSaving || !editBody.trim()}
                onClick={() => handleSaveEdit(c.id)}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] text-white px-3 py-1 text-[11px] font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer"
              >
                <Check className="h-3 w-3" />
                <span>{editSaving ? "جاري الحفظ…" : "حفظ التعديل"}</span>
              </button>
            </div>
          </div>
        ) : (
          <CommentBodyText body={c.body} onLinkClick={onClose} />
        )}

        {!isEditing && canComment && (
          <div className="flex items-center gap-3 pt-0.5">
            <button
              type="button"
              onClick={() => startReply(c, threadRootId)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--accent)] cursor-pointer transition"
            >
              <CornerDownLeft className="h-3 w-3" />
              <span>رد</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <NativeDialog
        open={open}
        onClose={onClose}
        title="التعليقات"
        subtitle={targetTitle ? targetTitle.slice(0, 90) : null}
        maxWidthClass="max-w-lg"
      >
        <div className="p-4 sm:p-5 space-y-4">
          {/* Comments & Replies List */}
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
          ) : threads.length === 0 ? (
            <div className="py-10 text-center space-y-1.5 text-[var(--text-muted)]">
              <MessageCircle className="h-6 w-6 mx-auto opacity-50" />
              <p className="text-xs font-medium">لا توجد تعليقات بعد</p>
            </div>
          ) : (
            <div className="space-y-3 max-h-[48dvh] overflow-y-auto pe-1">
              {threads.map((root) => {
                const showReplyBoxHere =
                  replyingTo && replyingTo.threadRootId === root.id && canComment;
                return (
                  <div key={root.id} className="space-y-2">
                    {renderCommentItem(root, { isReply: false, threadRootId: root.id })}

                    {(root.replies?.length > 0 || showReplyBoxHere) && (
                      <div className="ps-5 sm:ps-7 space-y-2 border-s-2 border-[var(--border)] ms-3">
                        {root.replies.map((reply) =>
                          renderCommentItem(reply, {
                            isReply: true,
                            threadRootId: root.id,
                          }),
                        )}

                        {showReplyBoxHere && (
                          <form
                            onSubmit={handleSubmitReply}
                            className="rounded-xl border border-[var(--accent)]/40 bg-[var(--bg)] p-2.5 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                              <span>
                                الرد على <strong className="text-[var(--text)]">{replyingTo.authorName}</strong>
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setReplyingTo(null);
                                  setReplyBody("");
                                  setReplyError("");
                                }}
                                className="text-[var(--text-subtle)] hover:text-[var(--text)] cursor-pointer"
                              >
                                إلغاء
                              </button>
                            </div>
                            {replyError && (
                              <p className="text-[11px] text-red-500 font-medium">
                                {replyError}
                              </p>
                            )}
                            <div className="flex items-end gap-2">
                              <MentionTextarea
                                rows={2}
                                autoFocus
                                value={replyBody}
                                onChange={setReplyBody}
                                disabled={replySubmitting}
                                placeholder="اكتب ردك… (يمكنك استخدام @ للإشارة)"
                                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)] resize-none"
                              />
                              <button
                                type="submit"
                                disabled={replySubmitting || !replyBody.trim()}
                                aria-label="إرسال الرد"
                                className="h-9 px-3 rounded-xl bg-[var(--accent)] text-white text-xs font-semibold inline-flex items-center gap-1 hover:opacity-90 disabled:opacity-40 cursor-pointer shrink-0 transition"
                              >
                                <Send className="h-3.5 w-3.5" />
                                <span>رد</span>
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Main Composer */}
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
            <form
              onSubmit={handleSubmit}
              className="space-y-2 pt-2 border-t border-[var(--border)]"
            >
              {errorMsg && (
                <p className="text-xs text-red-500 font-medium">{errorMsg}</p>
              )}
              <div className="flex items-end gap-2">
                <MentionTextarea
                  rows={2}
                  maxLength={2000}
                  value={body}
                  onChange={setBody}
                  disabled={submitting}
                  placeholder="اكتب تعليقاً… (اكتب @ للإشارة لحساب)"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs sm:text-sm outline-none focus:border-[var(--accent)] resize-none"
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

      {/* Edit History Modal */}
      <CommentEditHistoryDialog
        open={Boolean(historyCommentId)}
        onClose={() => setHistoryCommentId(null)}
        commentId={historyCommentId}
      />

      {/* Report Comment Modal */}
      <ReportContentDialog
        open={Boolean(reportTarget)}
        onClose={() => setReportTarget(null)}
        targetType="COMMENT"
        commentId={reportTarget?.id || null}
        targetPreview={reportTarget?.preview || ""}
      />

      {/* Confirm Delete Comment Modal */}
      <NativeDialog
        open={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        title="تأكيد حذف التعليق"
        subtitle={deleteTarget?.body ? deleteTarget.body.slice(0, 80) : null}
        maxWidthClass="max-w-md"
      >
        <div className="p-5 space-y-4">
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
            هل أنت متأكد من حذف هذا التعليق؟ سيتم أيضاً حذف جميع الردود المرتبطة به إن وُجدت ولا يمكن التراجع عن ذلك.
          </p>
          {Boolean(deleteTarget && !deleteTarget.isOwner && (deleteTarget.canModerate || mediaStatus?.canModerate)) && (
            <div className="space-y-1">
              <label className="text-xs font-semibold block">
                سبب الحذف (يُحفظ في سجل الإجراءات — اختياري)
              </label>
              <input
                type="text"
                maxLength={300}
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="مثال: تعليق مخالف لقواعد المجتمع"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
              />
            </div>
          )}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
              className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-medium hover:bg-[var(--surface-hover)] cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={handleConfirmDelete}
              className="rounded-xl bg-red-600 text-white px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {deleting ? "جاري الحذف…" : "تأكيد الحذف"}
            </button>
          </div>
        </div>
      </NativeDialog>
    </>
  );
}
