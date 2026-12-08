"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  CornerDownLeft,
  ExternalLink,
  FileText,
  Flag,
  History,
  Layers,
  Link2,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Send,
  Shield,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";
import {
  buildCommentFailureMessageAr,
  buildCommentThreads,
  countCommentDescendants,
  formatCommentPublishErrorAr,
  parseCommentBodySegments,
  resolveReplyParentId,
} from "@/lib/community/comments.js";
import NativeDialog from "@/components/common/NativeDialog.jsx";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";
import { formatRelativeTimeAr } from "@/components/community/timeAgoAr.js";
import { useMediaStatus } from "@/components/community/MediaStatusContext.jsx";
import MentionTextarea from "@/components/community/MentionTextarea.jsx";
import ReportContentDialog from "@/components/community/ReportContentDialog.jsx";
import {
  CommentsListSkeleton,
  SkeletonText,
} from "@/components/common/Skeleton.jsx";
import CommentEditHistoryDialog from "@/components/community/CommentEditHistoryDialog.jsx";

function CommentBodyText({ body, onLinkClick }) {
  const segments = parseCommentBodySegments(body);
  return (
    <p className="text-[13px] leading-relaxed text-[var(--text)] whitespace-pre-line break-words">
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
  post = null,
  postActions = null,
  onCountChange,
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);
  const {
    status: mediaStatus,
    openUserModeration,
    publishCommentInBackground,
    getPendingComments,
    commentFailureAlerts,
    dismissCommentFailureAlert,
  } = useMediaStatus();
  const queryClient = useQueryClient();

  const [body, setBody] = useState("");
  const [sortOrder, setSortOrder] = useState("oldest"); // "oldest" | "newest"
  const [expandedThreads, setExpandedThreads] = useState(() => new Set());
  const [ratingOpen, setRatingOpen] = useState(false);
  const [hoverStar, setHoverStar] = useState(0);
  const [localAlerts, setLocalAlerts] = useState([]);

  // 3-dot dropdown menu per comment
  const [openMenuId, setOpenMenuId] = useState(null);
  const menuContainerRef = useRef(null);
  const commentsListEndRef = useRef(null);
  const commentsSectionTopRef = useRef(null);

  // Stacked focused Reply Modal state
  const [replyTarget, setReplyTarget] = useState(null); // { id, parentId, threadRootId, authorName, author, body, createdAt }
  const [replyBody, setReplyBody] = useState("");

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
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target)
      ) {
        setOpenMenuId(null);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpenMenuId(null);
      }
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
      const json = await res.json();
      const pending = getPendingComments?.(targetType, targetId) || [];
      if (pending.length === 0) return json;

      const serverItems = Array.isArray(json?.items) ? json.items : [];
      const seenIds = new Set(serverItems.map((item) => item.id));
      const stillPending = pending.filter((item) => !seenIds.has(item.id));
      return {
        ...json,
        items: [...serverItems, ...stillPending],
      };
    },
  });

  const comments = useMemo(() => data?.items || [], [data]);

  const commentsById = useMemo(() => {
    const map = new Map();
    for (const c of comments) {
      if (c?.id) map.set(c.id, c);
    }
    return map;
  }, [comments]);

  const threads = useMemo(() => {
    const built = buildCommentThreads(comments);
    if (sortOrder === "newest") {
      return [...built].reverse();
    }
    return built;
  }, [comments, sortOrder]);

  const canComment =
    Boolean(user) &&
    (targetType === "post"
      ? mediaStatus?.canCommentOnPost !== false
      : mediaStatus?.canCommentOnIssue !== false);

  const canReport =
    Boolean(user) && !mediaStatus?.readOnly && !mediaStatus?.blockedFromMedia;

  const restrictedHint = mediaStatus?.readOnly
    ? L(
        "حسابك في وضع التصفح فقط حالياً ولا يمكنك إضافة تعليقات.",
        "Your account is in read-only mode and cannot add comments.",
      )
    : targetType === "post" && mediaStatus?.canCommentOnPost === false
      ? L(
          "حسابك محظور مؤقتاً من التعليق والنشر في البوستات.",
          "Your account is temporarily restricted from commenting and posting.",
        )
      : targetType === "issue" && mediaStatus?.canCommentOnIssue === false
        ? L(
            "حسابك محظور من المشاركة في صفحة المشاكل حالياً.",
            "Your account is currently restricted from participating in Issues.",
          )
        : null;

  const supportsPopover =
    typeof HTMLElement !== "undefined" &&
    "showPopover" in HTMLElement.prototype;

  const fallbackAlerts = useMemo(() => {
    const contextAlerts = supportsPopover
      ? []
      : (commentFailureAlerts || []).filter(
          (a) => a.targetType === targetType && a.targetId === targetId,
        );
    return [...localAlerts, ...contextAlerts];
  }, [
    commentFailureAlerts,
    localAlerts,
    supportsPopover,
    targetId,
    targetType,
  ]);

  function fallbackPublishInBackground({
    parentId = null,
    optimisticParentId = null,
    trimmedBody,
  }) {
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const nowIso = new Date().toISOString();
    const optimisticComment = {
      id: tempId,
      postId: targetType === "post" ? targetId : null,
      issueId: targetType === "issue" ? targetId : null,
      parentId: optimisticParentId ?? parentId ?? null,
      body: trimmedBody,
      isEdited: false,
      editedAt: null,
      editHistoryCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
      author: {
        id: user.id,
        name: user.name || L("أنت", "You"),
        username: user.username || null,
        avatarUrl: user.image
          ? `/api/community/avatar/${encodeURIComponent(user.id)}`
          : null,
        accountPrivacy: user.accountPrivacy || "PUBLIC",
      },
      isOwner: true,
      canModerate: Boolean(mediaStatus?.canModerate),
      _optimistic: true,
    };

    let nextCount = 1;
    queryClient.setQueryData(queryKey, (old) => {
      const prev = Array.isArray(old?.items) ? old.items : [];
      const next = [...prev, optimisticComment];
      nextCount = next.length;
      return { items: next };
    });
    onCountChange?.(nextCount);

    const rollback = (reason) => {
      let revertedCount = 0;
      queryClient.setQueryData(queryKey, (old) => {
        const prev = Array.isArray(old?.items) ? old.items : [];
        const next = prev.filter((item) => item.id !== tempId);
        revertedCount = next.length;
        return { items: next };
      });
      onCountChange?.(revertedCount);
      const id = `local-fail-${Date.now()}`;
      setLocalAlerts((prev) => [
        ...prev,
        {
          id,
          title: parentId
            ? L("تعذّر نشر الرد", "Failed to post reply")
            : L("تعذّر نشر التعليق", "Failed to post comment"),
          message: isAr
            ? buildCommentFailureMessageAr({
                body: trimmedBody,
                isReply: Boolean(parentId),
                reason,
              })
            : reason ||
              (parentId
                ? "Could not publish your reply. Please try again."
                : "Could not publish your comment. Please try again."),
        },
      ]);
    };

    void (async () => {
      try {
        const payload =
          targetType === "post"
            ? {
                postId: targetId,
                parentId: parentId || undefined,
                body: trimmedBody,
              }
            : {
                issueId: targetId,
                parentId: parentId || undefined,
                body: trimmedBody,
              };
        const res = await fetch("/api/community/comments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.comment) {
          rollback(
            isAr
              ? formatCommentPublishErrorAr({
                  errorCode: json?.error,
                  status: res.status,
                  restriction: json?.restriction,
                })
              : json?.error === "UNAUTHORIZED" || res.status === 401
                ? "Your session expired. Please log in again."
                : json?.error === "RATE_LIMITED" || res.status === 429
                  ? "Too many comments sent in a short time. Please try again shortly."
                  : `Server error while saving (code ${res.status}).`,
          );
          return;
        }
        let finalCount = 0;
        queryClient.setQueryData(queryKey, (old) => {
          const prev = Array.isArray(old?.items) ? old.items : [];
          const next = prev.map((item) =>
            item.id === tempId ? json.comment : item,
          );
          finalCount = next.length;
          return { items: next };
        });
        onCountChange?.(finalCount);
      } catch {
        rollback(
          isAr
            ? formatCommentPublishErrorAr({ isNetworkError: true })
            : "Network error or unable to reach the server.",
        );
      }
    })();
  }

  function submitTopLevelComment(e) {
    e?.preventDefault?.();
    const trimmedBody = body.trim();
    if (!trimmedBody) return;
    if (!user) {
      router.push("/login?next=/community");
      return;
    }

    setBody("");

    if (publishCommentInBackground) {
      void publishCommentInBackground({
        targetType,
        targetId,
        parentId: null,
        optimisticParentId: null,
        body: trimmedBody,
        user,
        onCountChange,
      });
    } else {
      fallbackPublishInBackground({
        parentId: null,
        optimisticParentId: null,
        trimmedBody,
      });
    }

    requestAnimationFrame(() => {
      if (sortOrder === "newest") {
        commentsSectionTopRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      } else {
        commentsListEndRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
      }
    });
  }

  function openReplyModal(comment, threadRootId) {
    if (!user) {
      router.push("/login?next=/community");
      return;
    }
    if (comment._optimistic) return;
    setOpenMenuId(null);
    const mentionPrefix =
      comment.author?.username && comment.author.id !== user.id
        ? `@${comment.author.username} `
        : "";
    setReplyTarget({
      ...comment,
      threadRootId: threadRootId || comment.id,
      authorName: comment.author?.name || L("مستخدم", "User"),
    });
    setReplyBody(mentionPrefix);
  }

  function closeReplyModal() {
    setReplyTarget(null);
    setReplyBody("");
  }

  function handleSubmitReply(e) {
    e?.preventDefault?.();
    if (!replyTarget) return;
    const trimmedBody = replyBody.trim();
    if (!trimmedBody) return;
    if (!user) {
      router.push("/login?next=/community");
      return;
    }

    const target = replyTarget;
    const optimisticParentId = resolveReplyParentId(target, commentsById);

    setExpandedThreads((prev) => {
      const next = new Set(prev);
      next.add(target.threadRootId || target.id);
      return next;
    });

    closeReplyModal();

    if (publishCommentInBackground) {
      void publishCommentInBackground({
        targetType,
        targetId,
        parentId: target.id,
        optimisticParentId,
        body: trimmedBody,
        user,
        onCountChange,
      });
    } else {
      fallbackPublishInBackground({
        parentId: target.id,
        optimisticParentId,
        trimmedBody,
      });
    }
  }

  async function handleSaveEdit(commentId) {
    if (!editBody.trim() || editSaving) return;
    setEditError("");
    setEditSaving(true);
    try {
      const res = await fetch(
        `/api/community/comments/${encodeURIComponent(commentId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ body: editBody.trim() }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setEditError(L("تعذّر حفظ التعديل حالياً.", "Failed to save edit."));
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

  function toggleThreadExpand(rootId, currentlyExpanded) {
    setExpandedThreads((prev) => {
      const next = new Set(prev);
      if (currentlyExpanded) {
        next.delete(rootId);
      } else {
        next.add(rootId);
      }
      return next;
    });
  }

  function renderCommentNode(
    node,
    {
      depth = 0,
      isLast = true,
      threadRootId = node.id,
      hasThreadStem = false,
    } = {},
  ) {
    const profileUrl = node.author?.username
      ? `/community/u/${encodeURIComponent(node.author.username)}`
      : null;
    const isOptimistic = Boolean(node._optimistic);
    const canDelete = Boolean(
      !isOptimistic &&
      (node.isOwner || node.canModerate || mediaStatus?.canModerate),
    );
    const canEdit = Boolean(!isOptimistic && node.isOwner && canComment);
    const hasEditHistory = Boolean(
      !isOptimistic && (node.isEdited || (node.editHistoryCount || 0) > 0),
    );
    const isSuperAdmin = Boolean(mediaStatus?.isSuperAdmin);
    const menuOpen = openMenuId === node.id;
    const isEditing = editingId === node.id;

    const showAnyMenuItem = Boolean(
      !isOptimistic &&
      (canEdit ||
        hasEditHistory ||
        canReport ||
        canDelete ||
        (isSuperAdmin && node.author?.id && node.author.id !== user?.id)),
    );

    const avatarSize = depth === 0 ? 34 : depth === 1 ? 28 : 24;
    const childReplies = Array.isArray(node.replies) ? node.replies : [];

    // For root level, show collapsed/expanded logic if thread has > 2 descendants
    const totalDescendants =
      depth === 0 ? countCommentDescendants(node) : childReplies.length;
    const isExpanded =
      depth === 0
        ? expandedThreads.has(node.id) || totalDescendants <= 2
        : true;
    const showChildren = childReplies.length > 0 && isExpanded;
    const showCollapsedToggle =
      depth === 0 && childReplies.length > 0 && !isExpanded;
    const showStemUnderAvatar =
      hasThreadStem || showChildren || showCollapsedToggle;

    const bubbleRow = (
      <div className="flex items-start gap-2.5 group">
        {/* Avatar Column + Vertical Stem */}
        <div className="flex flex-col items-center shrink-0 self-stretch">
          <div className="relative z-10 shrink-0">
            {profileUrl ? (
              <Link href={profileUrl} onClick={onClose}>
                <CommunityAvatar user={node.author} size={avatarSize} />
              </Link>
            ) : (
              <CommunityAvatar user={node.author} size={avatarSize} />
            )}
          </div>
          {showStemUnderAvatar && (
            <div className="w-[1.5px] flex-1 bg-[var(--border-strong)]/70 mt-1 rounded-full min-h-[12px]" />
          )}
        </div>

        {/* Bubble & Actions Column */}
        <div className="min-w-0 flex-1 pb-1.5">
          <div className="flex items-start gap-1.5">
            <div
              className={`min-w-0 max-w-full rounded-2xl px-3.5 py-2 transition ${
                depth === 0
                  ? "bg-[var(--surface-muted)]/70"
                  : "bg-[var(--surface-muted)]/50"
              } ${isOptimistic ? "opacity-85" : ""}`}
            >
              {/* Author Name + Username */}
              <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                {profileUrl ? (
                  <Link
                    href={profileUrl}
                    onClick={onClose}
                    className="text-[12.5px] font-bold hover:underline truncate"
                  >
                    {node.author?.name || L("مستخدم", "User")}
                  </Link>
                ) : (
                  <span className="text-[12.5px] font-bold truncate">
                    {node.author?.name || L("مستخدم", "User")}
                  </span>
                )}
                {node.author?.username && (
                  <span
                    dir="ltr"
                    className="text-[11px] text-[var(--text-subtle)]"
                  >
                    @{node.author.username}
                  </span>
                )}
              </div>

              {isEditing ? (
                <div className="space-y-2 pt-1 min-w-[220px] sm:min-w-[300px]">
                  {editError && (
                    <p className="text-[11px] text-red-500 font-medium">
                      {editError}
                    </p>
                  )}
                  <MentionTextarea
                    rows={2}
                    minLines={2}
                    maxLines={8}
                    padY="1rem"
                    autoFocus
                    value={editBody}
                    onChange={setEditBody}
                    disabled={editSaving}
                    placeholder={L("عدّل نص التعليق…", "Edit your comment…")}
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
                      <span>{L("إلغاء", "Cancel")}</span>
                    </button>
                    <button
                      type="button"
                      disabled={editSaving || !editBody.trim()}
                      aria-busy={editSaving || undefined}
                      onClick={() => handleSaveEdit(node.id)}
                      className="nosha-skeleton-btn inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] text-white px-3 py-1 text-[11px] font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer"
                    >
                      <Check className="h-3 w-3" />
                      <span>{L("حفظ", "Save")}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <CommentBodyText body={node.body} onLinkClick={onClose} />
              )}
            </div>

            {showAnyMenuItem && !isEditing && (
              <div
                ref={menuOpen ? menuContainerRef : undefined}
                className="relative shrink-0 mt-1"
              >
                <button
                  type="button"
                  onClick={() => setOpenMenuId(menuOpen ? null : node.id)}
                  aria-label={L("خيارات التعليق", "Comment options")}
                  aria-expanded={menuOpen}
                  className="h-7 w-7 rounded-full flex items-center justify-center text-[var(--text-subtle)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>

                {menuOpen && (
                  <div className="absolute end-0 top-8 z-30 w-48 rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-xl p-1 text-xs space-y-0.5">
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuId(null);
                          setEditError("");
                          setEditingId(node.id);
                          setEditBody(node.body);
                        }}
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition"
                      >
                        <Pencil className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                        <span>{L("تعديل", "Edit")}</span>
                      </button>
                    )}

                    {hasEditHistory && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuId(null);
                          setHistoryCommentId(node.id);
                        }}
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition"
                      >
                        <History className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                        <span>
                          {L("عرض التعديلات السابقة", "View edit history")}
                        </span>
                      </button>
                    )}

                    {canReport && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuId(null);
                          setReportTarget({
                            id: node.id,
                            preview: node.body,
                          });
                        }}
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition"
                      >
                        <Flag className="h-3.5 w-3.5 text-amber-500" />
                        <span>{L("إبلاغ", "Report")}</span>
                      </button>
                    )}

                    {isSuperAdmin &&
                      node.author?.id &&
                      node.author.id !== user?.id &&
                      openUserModeration && (
                        <button
                          type="button"
                          onClick={() => {
                            setOpenMenuId(null);
                            openUserModeration(node.author.id);
                          }}
                          className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition"
                        >
                          <Shield className="h-3.5 w-3.5 text-[var(--accent)]" />
                          <span>
                            {L("إدارة حساب المعلق", "Manage commenter account")}
                          </span>
                        </button>
                      )}

                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuId(null);
                          setDeleteReason("");
                          setDeleteTarget(node);
                        }}
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-red-500 hover:bg-red-500/10 cursor-pointer transition"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>{L("حذف", "Delete")}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Meta & Reply Row */}
          {!isEditing && (
            <div className="flex items-center gap-3 px-2 pt-1 text-[11px] text-[var(--text-muted)]">
              <span>{formatRelativeTimeAr(node.createdAt, lang)}</span>

              {isOptimistic ? (
                <SkeletonText
                  inline
                  local
                  className="text-[10.5px]"
                  width="2.25rem"
                />
              ) : (
                canComment && (
                  <button
                    type="button"
                    onClick={() => openReplyModal(node, threadRootId)}
                    className="font-bold text-[var(--text-muted)] hover:text-[var(--accent)] cursor-pointer transition"
                  >
                    {L("رد", "Reply")}
                  </button>
                )
              )}

              {!isOptimistic && node.isEdited && (
                <button
                  type="button"
                  onClick={() => setHistoryCommentId(node.id)}
                  title={L("عرض سجل التعديلات السابقة", "View edit history")}
                  className="text-[10.5px] text-[var(--text-subtle)] hover:text-[var(--text)] hover:underline cursor-pointer transition"
                >
                  {L("معدل", "Edited")}
                </button>
              )}
            </div>
          )}

          {/* Nested Replies Tree */}
          {showCollapsedToggle && (
            <div className="relative mt-1.5 ps-4">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-1.5 start-0 h-5 w-3.5 border-s-[1.5px] border-b-[1.5px] border-[var(--border-strong)]/70 rounded-es-xl"
              />
              <button
                type="button"
                onClick={() => toggleThreadExpand(node.id, false)}
                className="inline-flex items-center gap-1.5 rounded-xl px-2 py-1 text-xs font-bold text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
              >
                <ChevronDown className="h-3.5 w-3.5" />
                <span>
                  {L(
                    `عرض ${totalDescendants} ردود`,
                    `View ${totalDescendants} ${totalDescendants === 1 ? "reply" : "replies"}`,
                  )}
                </span>
              </button>
            </div>
          )}

          {showChildren && (
            <div className="mt-2 space-y-1.5">
              {childReplies.map((reply, idx) =>
                renderCommentNode(reply, {
                  depth: Math.min(depth + 1, 2),
                  isLast: idx === childReplies.length - 1,
                  threadRootId,
                  hasThreadStem: false,
                }),
              )}

              {depth === 0 && totalDescendants > 2 && (
                <div className="ps-5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => toggleThreadExpand(node.id, true)}
                    className="inline-flex items-center gap-1 rounded-xl px-2 py-1 text-[11px] font-semibold text-[var(--text-subtle)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
                  >
                    <ChevronUp className="h-3 w-3" />
                    <span>{L("إخفاء الردود", "Hide replies")}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );

    if (depth === 0) {
      return (
        <div key={node.id} className="pt-1">
          {bubbleRow}
        </div>
      );
    }

    const connectorOffset = depth === 1 ? "ps-7" : "ps-6";
    return (
      <div key={node.id} className={`relative ${connectorOffset}`}>
        {/* Vertical trunk line for non-last siblings */}
        {!isLast && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 bottom-0 start-0 w-[1.5px] bg-[var(--border-strong)]/70"
          />
        )}
        {/* Curved RTL elbow connector from trunk into this reply's avatar */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 start-0 h-[18px] w-5 border-s-[1.5px] border-b-[1.5px] border-[var(--border-strong)]/70 rounded-es-xl"
        />
        {bubbleRow}
      </div>
    );
  }

  const isPostMode = targetType === "post" && Boolean(post);
  const postAuthor = post?.author;
  const postProfileUrl = postAuthor?.username
    ? `/community/u/${encodeURIComponent(postAuthor.username)}`
    : null;
  const liveCommentsCount =
    comments.length > 0 ? comments.length : post?.commentsCount || 0;

  const dialogTitle = isPostMode
    ? L(
        `منشور ${postAuthor?.name || "مستخدم نوشا"}`,
        `${postAuthor?.name || "Nosha User"}'s Post`,
      )
    : L("التعليقات", "Comments");

  const pinnedFooter = !user ? (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-2.5 text-center">
      <Link
        href="/login?next=/community"
        onClick={onClose}
        className="text-xs font-semibold text-[var(--accent)] hover:underline"
      >
        {L("سجّل دخولك لإضافة تعليق", "Log in to add a comment")}
      </Link>
    </div>
  ) : !canComment ? (
    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-400">
      {restrictedHint ||
        L("غير مسموح بالتعليق حالياً.", "Commenting is currently disabled.")}
    </div>
  ) : (
    <form onSubmit={submitTopLevelComment} className="flex items-end gap-2.5">
      <div className="shrink-0 mb-0.5">
        <CommunityAvatar user={user} size={34} />
      </div>
      <div className="flex-1 min-w-0 flex items-end gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface-muted)]/60 focus-within:border-[var(--accent)] focus-within:bg-[var(--bg)] px-3 py-1.5 transition">
        <MentionTextarea
          rows={1}
          minLines={1}
          maxLines={5}
          padY="0.5rem"
          maxLength={2000}
          value={body}
          onChange={setBody}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              e.preventDefault();
              submitTopLevelComment();
            }
          }}
          placeholder={L("أرسل تعليقك…", "Write a comment…")}
          className="w-full block bg-transparent py-1 text-xs sm:text-sm outline-none resize-none"
        />
        <button
          type="submit"
          disabled={!body.trim()}
          aria-label={L("إرسال التعليق", "Send comment")}
          className="h-8 w-8 rounded-full bg-[var(--accent)] text-white inline-flex items-center justify-center hover:opacity-90 disabled:opacity-35 cursor-pointer shrink-0 transition"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </div>
    </form>
  );

  return (
    <>
      <NativeDialog
        open={open}
        onClose={onClose}
        title={dialogTitle}
        subtitle={!isPostMode && targetTitle ? targetTitle.slice(0, 90) : null}
        centeredHeader={isPostMode}
        maxWidthClass={isPostMode ? "max-w-[680px]" : "max-w-xl"}
        maxHeightClass="max-h-[92dvh]"
        bodyClassName="p-0"
        footerClassName="px-4 py-3"
        footer={pinnedFooter}
      >
        <div>
          {/* Full Post View (Facebook-style modal header + content + stats bar) */}
          {isPostMode && (
            <div className="border-b border-[var(--border)]">
              <div className="p-4 sm:px-5 sm:pt-4 sm:pb-3 space-y-3">
                {/* Post Author Row */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {postProfileUrl ? (
                      <Link
                        href={postProfileUrl}
                        onClick={onClose}
                        className="shrink-0"
                      >
                        <CommunityAvatar user={postAuthor} size={40} />
                      </Link>
                    ) : (
                      <CommunityAvatar user={postAuthor} size={40} />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {postProfileUrl ? (
                          <Link
                            href={postProfileUrl}
                            onClick={onClose}
                            className="text-sm font-bold hover:underline truncate"
                          >
                            {postAuthor?.name || L("مستخدم نوشا", "Nosha User")}
                          </Link>
                        ) : (
                          <span className="text-sm font-bold truncate">
                            {postAuthor?.name || L("مستخدم نوشا", "Nosha User")}
                          </span>
                        )}
                        {postAuthor?.username && (
                          <span
                            dir="ltr"
                            className="text-xs text-[var(--text-subtle)]"
                          >
                            @{postAuthor.username}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--text-subtle)]">
                        {formatRelativeTimeAr(post.createdAt, lang)}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Caption */}
                {post.caption && (
                  <p className="text-[14px] leading-relaxed text-[var(--text)] whitespace-pre-line break-words">
                    {post.caption}
                  </p>
                )}

                {/* Shared Page / Block Preview Card */}
                {(post.type === "SHARED_PAGE" ||
                  post.type === "SHARED_BLOCK") && (
                  <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] overflow-hidden">
                    {post.coverUrl && (
                      <div className="max-h-80 w-full overflow-hidden border-b border-[var(--border)] bg-[var(--surface-muted)]">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={post.coverUrl}
                          alt={post.title || ""}
                          className="w-full max-h-80 object-cover"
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
                                <span>
                                  {L("مقطع مستقل", "Standalone Block")}
                                </span>
                              </>
                            ) : (
                              <>
                                <FileText className="h-3 w-3" />
                                <span>{L("ملف نوشا", "Nosha Page")}</span>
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
                            onClick={onClose}
                            className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] px-2.5 py-1.5 text-xs font-medium transition"
                          >
                            <ExternalLink className="h-3 w-3" />
                            <span>{L("فتح", "Open")}</span>
                          </Link>
                        )}
                      </div>

                      {post.summarySnippet && (
                        <p className="text-xs text-[var(--text-muted)] leading-relaxed whitespace-pre-line">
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
                        onClick={onClose}
                        className="rounded-full bg-[var(--surface-muted)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] px-2.5 py-0.5 text-[11px] text-[var(--text-muted)] transition"
                      >
                        #{tg}
                      </Link>
                    ))}
                  </div>
                )}
              </div>

              {/* Post Action & Metrics Bar */}
              <div className="border-t border-[var(--border)] px-4 sm:px-5 py-2 flex items-center justify-between gap-2 bg-[var(--surface)]">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {/* Star Rating Picker */}
                  {postActions?.onRate && (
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
                              onClick={() => {
                                setRatingOpen(false);
                                postActions.onRate(s);
                              }}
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
                  )}

                  <span className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-[var(--accent)] bg-[var(--accent-soft)]">
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>{liveCommentsCount}</span>
                  </span>

                  {post.shareToken && postActions?.onDuplicate && (
                    <button
                      type="button"
                      disabled={
                        (!post.allowDuplicate && !post.isOwner) ||
                        postActions.duplicating
                      }
                      onClick={postActions.onDuplicate}
                      aria-busy={postActions.duplicating || undefined}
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
                          : L("نسخ لمساحتي", "Duplicate to workspace")}
                      </span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  {post.shareToken && postActions?.onCopyLink && (
                    <button
                      type="button"
                      onClick={postActions.onCopyLink}
                      title={L("نسخ رابط المشاركة", "Copy share link")}
                      className="h-8 w-8 rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer"
                    >
                      {postActions.copiedLink ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Link2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}

                  {postActions?.onBookmark && (
                    <button
                      type="button"
                      onClick={postActions.onBookmark}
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
                        className={`h-3.5 w-3.5 ${
                          post.isBookmarked ? "fill-current" : ""
                        }`}
                      />
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Comments Section */}
          <div
            ref={commentsSectionTopRef}
            className="px-4 sm:px-5 py-3.5 space-y-3"
          >
            {/* Fallback In-Dialog Failure Alert (when Top-Layer Popover API isn't supported) */}
            {fallbackAlerts.length > 0 && (
              <div className="space-y-2">
                {fallbackAlerts.map((alert) => (
                  <div
                    key={alert.id}
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2.5 text-xs"
                  >
                    <AlertCircle className="h-4 w-4 text-red-500 shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="font-bold text-red-600 dark:text-red-400">
                        {alert.title}
                      </div>
                      <p className="text-[11.5px] leading-relaxed text-[var(--text)]">
                        {alert.message}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setLocalAlerts((prev) =>
                          prev.filter((a) => a.id !== alert.id),
                        );
                        dismissCommentFailureAlert?.(alert.id);
                      }}
                      className="h-6 w-6 rounded-lg flex items-center justify-center text-[var(--text-subtle)] hover:text-[var(--text)] cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Sort / Count Header */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[var(--text-muted)]">
                {comments.length > 0
                  ? L(
                      `التعليقات (${comments.length})`,
                      `Comments (${comments.length})`,
                    )
                  : L("التعليقات", "Comments")}
              </span>

              {comments.length > 1 && (
                <div className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg)] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSortOrder("oldest")}
                    className={`px-2 py-0.5 rounded-md font-medium transition cursor-pointer ${
                      sortOrder === "oldest"
                        ? "bg-[var(--surface-hover)] text-[var(--text)] font-bold"
                        : "text-[var(--text-subtle)] hover:text-[var(--text)]"
                    }`}
                  >
                    {L("الأقدم", "Oldest")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSortOrder("newest")}
                    className={`px-2 py-0.5 rounded-md font-medium transition cursor-pointer ${
                      sortOrder === "newest"
                        ? "bg-[var(--surface-hover)] text-[var(--text)] font-bold"
                        : "text-[var(--text-subtle)] hover:text-[var(--text)]"
                    }`}
                  >
                    {L("الأحدث", "Newest")}
                  </button>
                </div>
              )}
            </div>

            {/* Comments Tree */}
            {isLoading && comments.length === 0 ? (
              <CommentsListSkeleton count={3} />
            ) : threads.length === 0 ? (
              <div className="py-10 text-center space-y-1.5 text-[var(--text-muted)]">
                <MessageCircle className="h-6 w-6 mx-auto opacity-50" />
                <p className="text-xs font-medium">
                  {L("لا توجد تعليقات بعد", "No comments yet")}
                </p>
                <p className="text-[11px] text-[var(--text-subtle)]">
                  {L(
                    "كن أول من يضيف تعليقاً على هذا المنشور",
                    "Be the first to add a comment",
                  )}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {threads.map((root) =>
                  renderCommentNode(root, {
                    depth: 0,
                    isLast: true,
                    threadRootId: root.id,
                  }),
                )}
                <div ref={commentsListEndRef} />
              </div>
            )}
          </div>
        </div>
      </NativeDialog>

      {/* Stacked Focused Reply Modal (sits above the Post+Comments popup, opaque backdrop hides distractions) */}
      <NativeDialog
        open={Boolean(replyTarget)}
        onClose={closeReplyModal}
        title={
          replyTarget
            ? L(
                `الرد على "${replyTarget.authorName}"`,
                `Reply to "${replyTarget.authorName}"`,
              )
            : L("الرد على تعليق", "Reply to comment")
        }
        centeredHeader
        backdropVariant="focus"
        maxWidthClass="max-w-lg"
        lightDismiss
      >
        {replyTarget && (
          <div className="p-4 sm:p-5 space-y-4">
            {/* Target Comment Preview with thread stem */}
            <div className="flex items-start gap-2.5">
              <div className="flex flex-col items-center shrink-0 self-stretch">
                <CommunityAvatar user={replyTarget.author} size={34} />
                <div className="w-[1.5px] flex-1 bg-[var(--border-strong)]/70 mt-1.5 rounded-full min-h-[16px]" />
              </div>
              <div className="min-w-0 flex-1 rounded-2xl border border-[var(--border)] bg-[var(--surface-muted)]/60 px-3.5 py-2.5 space-y-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-xs font-bold">
                    {replyTarget.authorName}
                  </span>
                  {replyTarget.author?.username && (
                    <span
                      dir="ltr"
                      className="text-[11px] text-[var(--text-subtle)]"
                    >
                      @{replyTarget.author.username}
                    </span>
                  )}
                  <span className="text-[10px] text-[var(--text-subtle)]">
                    · {formatRelativeTimeAr(replyTarget.createdAt, lang)}
                  </span>
                </div>
                <div className="max-h-44 overflow-y-auto pe-1">
                  <CommentBodyText body={replyTarget.body} />
                </div>
              </div>
            </div>

            {/* Reply Form */}
            <form onSubmit={handleSubmitReply} className="space-y-3">
              <div className="flex items-start gap-2.5">
                <div className="shrink-0 mt-1">
                  <CommunityAvatar user={user} size={32} />
                </div>
                <MentionTextarea
                  rows={2}
                  minLines={2}
                  maxLines={10}
                  padY="1.25rem"
                  autoFocus
                  focusAtEnd
                  maxLength={2000}
                  value={replyBody}
                  onChange={setReplyBody}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                      e.preventDefault();
                      handleSubmitReply();
                    }
                  }}
                  placeholder={L(
                    `اكتب ردك على ${replyTarget.authorName}…`,
                    `Write your reply to ${replyTarget.authorName}…`,
                  )}
                  className="w-full block rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-xs sm:text-sm outline-none focus:border-[var(--accent)] resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={closeReplyModal}
                  className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-medium hover:bg-[var(--surface-hover)] transition cursor-pointer"
                >
                  {L("إلغاء", "Cancel")}
                </button>
                <button
                  type="submit"
                  disabled={!replyBody.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] text-white px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-40 transition cursor-pointer"
                >
                  <CornerDownLeft className="h-3.5 w-3.5" />
                  <span>{L("إرسال الرد", "Send Reply")}</span>
                </button>
              </div>
            </form>
          </div>
        )}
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
        title={L("تأكيد حذف التعليق", "Confirm Delete Comment")}
        subtitle={deleteTarget?.body ? deleteTarget.body.slice(0, 80) : null}
        backdropVariant="focus"
        maxWidthClass="max-w-md"
      >
        <div className="p-5 space-y-4">
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
            {L(
              "هل أنت متأكد من حذف هذا التعليق؟ سيتم أيضاً حذف جميع الردود المرتبطة به إن وُجدت ولا يمكن التراجع عن ذلك.",
              "Are you sure you want to delete this comment? All associated replies will also be deleted and this action cannot be undone.",
            )}
          </p>
          {Boolean(
            deleteTarget &&
            !deleteTarget.isOwner &&
            (deleteTarget.canModerate || mediaStatus?.canModerate),
          ) && (
            <div className="space-y-1">
              <label className="text-xs font-semibold block">
                {L(
                  "سبب الحذف (يُحفظ في سجل الإجراءات — اختياري)",
                  "Deletion reason (saved in audit log — optional)",
                )}
              </label>
              <input
                type="text"
                maxLength={300}
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder={L(
                  "مثال: تعليق مخالف لقواعد المجتمع",
                  "e.g., Comment violates community guidelines",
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
              onClick={() => setDeleteTarget(null)}
              className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-medium hover:bg-[var(--surface-hover)] cursor-pointer"
            >
              {L("إلغاء", "Cancel")}
            </button>
            <button
              type="button"
              disabled={deleting}
              aria-busy={deleting || undefined}
              onClick={handleConfirmDelete}
              className="nosha-skeleton-btn rounded-xl bg-red-600 text-white px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {L("تأكيد الحذف", "Confirm Delete")}
            </button>
          </div>
        </div>
      </NativeDialog>
    </>
  );
}
