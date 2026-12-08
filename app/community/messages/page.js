"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  Copy,
  ExternalLink,
  FileText,
  Layers,
  MoreHorizontal,
  Paperclip,
  Pin,
  PinOff,
  Search,
  Send,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";
import { formatRelativeTimeAr } from "@/components/community/timeAgoAr.js";
import { importDuplicatedBundleToDexie } from "@/lib/local/shareImport.js";
import NativeDialog from "@/components/common/NativeDialog.jsx";
import { useMediaStatus } from "@/components/community/MediaStatusContext.jsx";
import {
  ConversationListSkeleton,
  MessageStreamSkeleton,
  SkeletonRegion,
  SkeletonText,
  UserSearchListSkeleton,
} from "@/components/common/Skeleton.jsx";

export default function CommunityMessagesPage() {
  const router = useRouter();
  const { user, authReady, lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);
  const { status: mediaStatus } = useMediaStatus();
  const queryClient = useQueryClient();

  const [activeConvId, setActiveConvId] = useState(null);
  const [composePeer, setComposePeer] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadedConvId, setLoadedConvId] = useState(null);
  const [activePeer, setActivePeer] = useState(null);
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // Sidebar filters & archive drawer state
  const [convTab, setConvTab] = useState("inbox"); // inbox | unread
  const [viewingArchive, setViewingArchive] = useState(false);
  const [convSearch, setConvSearch] = useState("");

  // Per-conversation action menu & delete confirm
  const [openMenuConvId, setOpenMenuConvId] = useState(null);
  const [deleteTargetConv, setDeleteTargetConv] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const menuContainerRef = useRef(null);

  // Attach a Nosha page as an embedded ShareLink card
  const [pickerOpen, setPickerOpen] = useState(false);
  const [myPages, setMyPages] = useState([]);
  const [loadingMyPages, setLoadingMyPages] = useState(false);
  const [attachedPage, setAttachedPage] = useState(null);

  // New conversation modal
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [userSearch, setUserSearch] = useState("");
  const [userMatches, setUserMatches] = useState([]);
  const [searchingUsers, setSearchingUsers] = useState(false);

  const [duplicatingToken, setDuplicatingToken] = useState(null);
  const bottomRef = useRef(null);
  const lastTimestampRef = useRef(null);

  const canMessage = mediaStatus ? mediaStatus.canMessage !== false : true;

  // Close conversation action menu on outside click
  useEffect(() => {
    if (!openMenuConvId) return undefined;
    const onOutside = (e) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target)
      ) {
        setOpenMenuConvId(null);
      }
    };
    document.addEventListener("pointerdown", onOutside);
    return () => document.removeEventListener("pointerdown", onOutside);
  }, [openMenuConvId]);

  // Read optional ?c=<convId> or ?to=<userId>&name=<name>
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const tid = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const c = params.get("c");
      const to = params.get("to");
      const name = params.get("name");
      if (c) setActiveConvId(c);
      else if (to) setComposePeer({ id: to, name: name || "" });
    }, 0);
    return () => clearTimeout(tid);
  }, []);

  const {
    data: convData,
    isLoading: convsLoading,
    refetch: refetchConvs,
  } = useQuery({
    queryKey: communityQueryKeys.conversations(),
    enabled: Boolean(user?.id),
    refetchInterval: 25_000,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const res = await fetch("/api/community/messages", { cache: "no-store" });
      if (!res.ok) throw new Error("FAILED");
      return res.json();
    },
  });

  const conversations = useMemo(
    () => convData?.conversations || [],
    [convData?.conversations],
  );

  const archivedConversations = useMemo(
    () => conversations.filter((c) => c.isArchived),
    [conversations],
  );

  const inboxConversations = useMemo(
    () => conversations.filter((c) => !c.isArchived),
    [conversations],
  );

  const unreadTotalCount = useMemo(
    () => inboxConversations.filter((c) => (c.unreadCount || 0) > 0).length,
    [inboxConversations],
  );

  const filteredConversations = useMemo(() => {
    const q = convSearch.trim().toLowerCase().replace(/^@+/, "");
    const source = viewingArchive ? archivedConversations : inboxConversations;
    return source.filter((c) => {
      if (!viewingArchive && convTab === "unread" && !(c.unreadCount > 0))
        return false;
      if (!q) return true;
      const name = String(c.peer?.name || "").toLowerCase();
      const uname = String(c.peer?.username || "").toLowerCase();
      const last = String(c.lastMessage?.body || "").toLowerCase();
      return name.includes(q) || uname.includes(q) || last.includes(q);
    });
  }, [
    archivedConversations,
    convSearch,
    convTab,
    inboxConversations,
    viewingArchive,
  ]);

  const activeConversationMeta = useMemo(
    () => conversations.find((c) => c.id === activeConvId) || null,
    [activeConvId, conversations],
  );

  const loadingThread = Boolean(activeConvId && loadedConvId !== activeConvId);

  const loadThread = useCallback(
    async (convId, { delta = false } = {}) => {
      if (!convId) return;
      try {
        const qs =
          delta && lastTimestampRef.current
            ? `?after=${encodeURIComponent(lastTimestampRef.current)}`
            : "";
        const res = await fetch(
          `/api/community/messages/${encodeURIComponent(convId)}${qs}`,
          { cache: "no-store" },
        );
        if (!res.ok) return;
        const json = await res.json();
        if (json.peer) setActivePeer(json.peer);
        const incoming = json.messages || [];
        if (delta) {
          if (incoming.length > 0) {
            setMessages((prev) => {
              const seen = new Set(prev.map((m) => m.id));
              const merged = [...prev];
              for (const m of incoming) {
                if (!seen.has(m.id)) merged.push(m);
              }
              return merged;
            });
            lastTimestampRef.current = incoming[incoming.length - 1].createdAt;
            queryClient.invalidateQueries({
              queryKey: communityQueryKeys.unreadSummary(),
            });
          }
        } else {
          setMessages(incoming);
          lastTimestampRef.current =
            incoming.length > 0
              ? incoming[incoming.length - 1].createdAt
              : null;
          queryClient.invalidateQueries({
            queryKey: communityQueryKeys.unreadSummary(),
          });
        }
      } finally {
        if (!delta) setLoadedConvId(convId);
      }
    },
    [queryClient],
  );

  useEffect(() => {
    if (!activeConvId || !user?.id) return undefined;
    lastTimestampRef.current = null;
    void loadThread(activeConvId, { delta: false });

    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadThread(activeConvId, { delta: true });
      }
    }, 8000);

    return () => clearInterval(interval);
  }, [activeConvId, loadThread, user?.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  useEffect(() => {
    if (!newChatOpen || !userSearch.trim()) {
      return undefined;
    }
    const ctrl = new AbortController();
    const tid = setTimeout(async () => {
      setSearchingUsers(true);
      try {
        const res = await fetch(
          `/api/community/search?q=${encodeURIComponent(userSearch.trim())}`,
          { signal: ctrl.signal },
        );
        if (res.ok) {
          const json = await res.json();
          setUserMatches(json.users || []);
        }
      } catch {
        // aborted
      } finally {
        setSearchingUsers(false);
      }
    }, 260);
    return () => {
      clearTimeout(tid);
      ctrl.abort();
    };
  }, [newChatOpen, userSearch]);

  async function handleConvAction(convId, action) {
    if (!convId || actionBusy) return;
    setActionBusy(true);
    setOpenMenuConvId(null);
    try {
      const res = await fetch(
        `/api/community/messages/${encodeURIComponent(convId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        },
      );
      if (res.ok) {
        await refetchConvs();
        if (action === "unarchive" && archivedConversations.length <= 1) {
          setViewingArchive(false);
        }
      }
    } finally {
      setActionBusy(false);
    }
  }

  async function handleConfirmDeleteConv() {
    if (!deleteTargetConv?.id || actionBusy) return;
    setActionBusy(true);
    try {
      const res = await fetch(
        `/api/community/messages/${encodeURIComponent(deleteTargetConv.id)}`,
        { method: "DELETE" },
      );
      if (res.ok) {
        if (activeConvId === deleteTargetConv.id) {
          setActiveConvId(null);
          setActivePeer(null);
          setMessages([]);
        }
        const wasLastArchived =
          viewingArchive && archivedConversations.length <= 1;
        setDeleteTargetConv(null);
        await refetchConvs();
        if (wasLastArchived) setViewingArchive(false);
      }
    } finally {
      setActionBusy(false);
    }
  }

  async function openPagePicker() {
    const nextOpen = !pickerOpen;
    setPickerOpen(nextOpen);
    if (nextOpen && myPages.length === 0) {
      setLoadingMyPages(true);
      try {
        const res = await fetch("/api/community/pages", { cache: "no-store" });
        if (res.ok) {
          const json = await res.json();
          setMyPages(json.pages || []);
        }
      } finally {
        setLoadingMyPages(false);
      }
    }
  }

  async function handleSend(e) {
    e.preventDefault();
    if ((!body.trim() && !attachedPage) || sending || !canMessage) return;
    if (!activeConvId && !composePeer?.id) return;

    setSending(true);
    setErrorMsg("");
    try {
      let shareLinkId = null;
      if (attachedPage) {
        const shareRes = await fetch("/api/share", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            pageId: attachedPage.id,
            targetType: "PAGE",
            privacy: "UNLISTED_LINK",
            allowDuplicate: true,
            publishToCommunity: false,
          }),
        });
        const shareJson = await shareRes.json().catch(() => ({}));
        if (!shareRes.ok || !shareJson.shareLink?.id) {
          setErrorMsg(
            L(
              "تعذّر إنشاء رابط للملف المرفق.",
              "Failed to create a link for the attached file.",
            ),
          );
          return;
        }
        shareLinkId = shareJson.shareLink.id;
      }

      const res = await fetch("/api/community/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(activeConvId
            ? { conversationId: activeConvId }
            : { recipientId: composePeer.id }),
          body: body.trim(),
          shareLinkId,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(
          json.error === "FOLLOW_REQUIRED"
            ? L(
                "هذا المستخدم حسابه خاص — يجب متابعته أولاً قبل مراسلته.",
                "This account is private — you must follow them first before messaging.",
              )
            : json.error === "MEDIA_READ_ONLY"
              ? L(
                  "حسابك في وضع التصفح فقط حالياً ولا يمكنك إرسال رسائل.",
                  "Your account is currently in read-only mode and cannot send messages.",
                )
              : L("تعذّر إرسال الرسالة.", "Failed to send message."),
        );
        return;
      }

      if (!activeConvId && json.conversationId) {
        setActiveConvId(json.conversationId);
        setComposePeer(null);
      }
      if (json.message) {
        setMessages((prev) => [...prev, json.message]);
        lastTimestampRef.current = json.message.createdAt;
      }
      setBody("");
      setAttachedPage(null);
      setPickerOpen(false);
      await refetchConvs();
    } finally {
      setSending(false);
    }
  }

  async function handleDuplicateFromCard(token) {
    if (!token || !user?.id || duplicatingToken) return;
    setDuplicatingToken(token);
    try {
      const res = await fetch(
        `/api/share/${encodeURIComponent(token)}/duplicate`,
        {
          method: "POST",
        },
      );
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.clonedRootPageId) {
        await importDuplicatedBundleToDexie(user.id, json);
        router.push(`/page/${json.clonedRootPageId}`);
      }
    } finally {
      setDuplicatingToken(null);
    }
  }

  function handleSelectPeerFromSearch(u) {
    const existing = conversations.find((c) => c.peer?.id === u.id);
    if (existing) {
      setActiveConvId(existing.id);
      setComposePeer(null);
      if (existing.isArchived) setViewingArchive(true);
    } else {
      setActiveConvId(null);
      setMessages([]);
      setActivePeer(null);
      setComposePeer(u);
    }
    setNewChatOpen(false);
    setUserSearch("");
    setUserMatches([]);
  }

  if (authReady && !user) {
    return (
      <div className="min-h-[75dvh] flex items-center justify-center p-6">
        <div className="max-w-sm w-full rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center space-y-4">
          <div className="h-14 w-14 mx-auto rounded-full bg-[var(--surface-muted)] flex items-center justify-center text-[var(--text-muted)]">
            <Send className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-base font-bold">
              {L("الرسائل الخاصة", "Direct Messages")}
            </h1>
            <p className="text-xs text-[var(--text-muted)]">
              {L(
                "سجّل دخولك لبدء محادثات ومشاركة ملفات نوشا مع أصدقائك.",
                "Sign in to start conversations and share Nosha files with your friends.",
              )}
            </p>
          </div>
          <Link
            href="/login?next=/community/messages"
            className="inline-block rounded-xl bg-[var(--text)] text-[var(--bg)] px-5 py-2.5 text-xs font-bold hover:opacity-90 transition"
          >
            {L("تسجيل الدخول", "Sign in")}
          </Link>
        </div>
      </div>
    );
  }

  const currentPeerHeader = activePeer || composePeer;
  const messagesReturnPath = activeConvId
    ? `/community/messages?c=${encodeURIComponent(activeConvId)}`
    : "/community/messages";

  return (
    <>
      <div className="h-[calc(100dvh-7rem)] md:h-[100dvh] flex bg-[var(--bg)] border-t md:border-t-0 border-[var(--border)]">
        {/* Start/Right Sidebar — Threads.com Messages Rail */}
        <aside
          className={`w-full md:w-[340px] lg:w-[370px] shrink-0 border-e border-[var(--border)] bg-[var(--bg)] flex flex-col ${
            activeConvId || composePeer ? "hidden md:flex" : "flex"
          }`}
        >
          {/* Sidebar Header */}
          <div className="px-5 pt-5 pb-3 flex items-center justify-between gap-2">
            {viewingArchive ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setViewingArchive(false)}
                  aria-label={L("العودة للرسائل", "Back to messages")}
                  className="h-8 w-8 rounded-xl flex items-center justify-center hover:bg-[var(--surface-hover)] cursor-pointer transition"
                >
                  <ArrowRight
                    className={`h-4 w-4 ${isAr ? "" : "rotate-180"}`}
                  />
                </button>
                <h1 className="text-lg font-bold tracking-tight">
                  {L("الأرشيف", "Archive")}
                </h1>
              </div>
            ) : (
              <h1 className="text-lg font-bold tracking-tight">
                {L("الرسائل", "Messages")}
              </h1>
            )}
            {canMessage && !viewingArchive && (
              <button
                type="button"
                onClick={() => setNewChatOpen(true)}
                title={L("رسالة جديدة", "New message")}
                aria-label={L("رسالة جديدة", "New message")}
                className="h-9 w-9 rounded-xl flex items-center justify-center text-[var(--text)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
              >
                <SquarePen className="h-[19px] w-[19px]" />
              </button>
            )}
          </div>

          {/* Search Input */}
          <div className="px-4 pb-3">
            <div className="relative">
              <Search className="h-4 w-4 text-[var(--text-subtle)] absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
              <input
                type="search"
                value={convSearch}
                onChange={(e) => setConvSearch(e.target.value)}
                placeholder={
                  viewingArchive
                    ? L("بحث في الأرشيف", "Search archive")
                    : L("بحث", "Search")
                }
                className="w-full rounded-full border border-[var(--border)] bg-[var(--surface)] ps-10 pe-4 py-2 text-xs outline-none focus:border-[var(--border-strong)] placeholder:text-[var(--text-subtle)] transition"
              />
            </div>
          </div>

          {/* Filter Pills (Inbox / Unread) */}
          {!viewingArchive && (
            <div className="px-4 pb-3 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConvTab("inbox")}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  convTab === "inbox"
                    ? "bg-[var(--surface-active)] text-[var(--text)]"
                    : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
                }`}
              >
                {L("الوارد", "Inbox")}
              </button>
              <button
                type="button"
                onClick={() => setConvTab("unread")}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer inline-flex items-center gap-1.5 ${
                  convTab === "unread"
                    ? "bg-[var(--surface-active)] text-[var(--text)]"
                    : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
                }`}
              >
                <span>{L("غير مقروءة", "Unread")}</span>
                {unreadTotalCount > 0 && (
                  <span className="h-4 min-w-[16px] px-1 rounded-full bg-[var(--accent)] text-white text-[10px] inline-flex items-center justify-center tabular-nums">
                    {unreadTotalCount}
                  </span>
                )}
              </button>
            </div>
          )}

          {/* Archive Entry Banner at Top (only shown when archived chats exist!) */}
          {!viewingArchive && archivedConversations.length > 0 && (
            <div className="px-3 pb-2">
              <button
                type="button"
                onClick={() => setViewingArchive(true)}
                className="w-full rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-[var(--text)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <span className="h-8 w-8 rounded-full bg-[var(--surface-muted)] flex items-center justify-center text-[var(--text-muted)]">
                    <Archive className="h-4 w-4" />
                  </span>
                  <span>
                    {L("المحادثات المؤرشفة", "Archived conversations")}
                  </span>
                </span>
                <span className="rounded-full bg-[var(--surface-muted)] px-2 py-0.5 text-[11px] font-bold text-[var(--text-muted)] tabular-nums">
                  {archivedConversations.length}
                </span>
              </button>
            </div>
          )}

          {/* Conversations List */}
          <div className="flex-1 overflow-y-auto px-2 pb-4 space-y-0.5">
            {!authReady || (convsLoading && conversations.length === 0) ? (
              <ConversationListSkeleton count={5} />
            ) : filteredConversations.length === 0 ? (
              <div className="px-6 py-14 text-center space-y-1.5">
                <p className="text-xs font-semibold text-[var(--text-muted)]">
                  {convSearch.trim()
                    ? L(
                        "لا توجد محادثات مطابقة للبحث",
                        "No conversations match your search",
                      )
                    : viewingArchive
                      ? L("لا توجد محادثات مؤرشفة", "No archived conversations")
                      : convTab === "unread"
                        ? L("لا توجد رسائل غير مقروءة", "No unread messages")
                        : L("لا توجد محادثات بعد", "No conversations yet")}
                </p>
                {!convSearch.trim() &&
                  !viewingArchive &&
                  convTab === "inbox" && (
                    <p className="text-[11px] text-[var(--text-subtle)]">
                      {L(
                        "اضغط على «رسالة جديدة» لبدء أول محادثة.",
                        'Click "New message" to start your first conversation.',
                      )}
                    </p>
                  )}
              </div>
            ) : (
              filteredConversations.map((c) => {
                const selected = activeConvId === c.id;
                const menuOpen = openMenuConvId === c.id;
                const preview = c.lastMessage?.shareCard
                  ? `${L("ملف", "File")}: ${c.lastMessage.shareCard.title}`
                  : c.lastMessage?.body ||
                    L("محادثة جديدة", "New conversation");

                return (
                  <div
                    key={c.id}
                    className={`group relative rounded-2xl flex items-center transition ${
                      selected
                        ? "bg-[var(--surface-active)]"
                        : "hover:bg-[var(--surface-hover)]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setComposePeer(null);
                        setActiveConvId(c.id);
                      }}
                      className="flex-1 min-w-0 text-start px-3 py-2.5 flex items-center gap-3 cursor-pointer"
                    >
                      <CommunityAvatar user={c.peer} size={44} />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-bold truncate text-[var(--text)] flex items-center gap-1">
                            <span className="truncate">
                              {c.peer?.username ||
                                c.peer?.name ||
                                L("مستخدم", "User")}
                            </span>
                            {c.isPinned && (
                              <Pin className="h-3 w-3 text-[var(--accent)] shrink-0" />
                            )}
                          </span>
                          {c.unreadCount > 0 && (
                            <span className="h-2 w-2 rounded-full bg-[var(--accent)] shrink-0" />
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                          <span
                            className={`truncate ${
                              c.unreadCount > 0
                                ? "font-semibold text-[var(--text)]"
                                : ""
                            }`}
                          >
                            {preview}
                          </span>
                          <span className="text-[11px] text-[var(--text-subtle)] shrink-0">
                            · {formatRelativeTimeAr(c.lastMessageAt, lang)}
                          </span>
                        </div>
                      </div>
                    </button>

                    {/* Subtle ••• Action Menu per Conversation */}
                    <div
                      ref={menuOpen ? menuContainerRef : null}
                      className="relative pe-2 shrink-0"
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuConvId((prev) =>
                            prev === c.id ? null : c.id,
                          );
                        }}
                        aria-label={L(
                          "خيارات المحادثة",
                          "Conversation options",
                        )}
                        className={`h-7 w-7 rounded-lg flex items-center justify-center text-[var(--text-subtle)] hover:text-[var(--text)] hover:bg-[var(--surface)] cursor-pointer transition ${
                          menuOpen
                            ? "opacity-100"
                            : "opacity-100 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100"
                        }`}
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>

                      {menuOpen && (
                        <div className="absolute end-2 top-8 z-40 w-44 rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-xl p-1 text-xs space-y-0.5">
                          {!c.isArchived && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleConvAction(
                                  c.id,
                                  c.isPinned ? "unpin" : "pin",
                                )
                              }
                              className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition"
                            >
                              {c.isPinned ? (
                                <>
                                  <PinOff className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                                  <span>{L("إلغاء التثبيت", "Unpin")}</span>
                                </>
                              ) : (
                                <>
                                  <Pin className="h-3.5 w-3.5 text-[var(--accent)]" />
                                  <span>
                                    {L("تثبيت المحادثة", "Pin conversation")}
                                  </span>
                                </>
                              )}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              void handleConvAction(
                                c.id,
                                c.isArchived ? "unarchive" : "archive",
                              )
                            }
                            className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition"
                          >
                            {c.isArchived ? (
                              <>
                                <ArchiveRestore className="h-3.5 w-3.5 text-emerald-500" />
                                <span>{L("إلغاء الأرشفة", "Unarchive")}</span>
                              </>
                            ) : (
                              <>
                                <Archive className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                                <span>
                                  {L("أرشفة المحادثة", "Archive conversation")}
                                </span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuConvId(null);
                              setDeleteTargetConv(c);
                            }}
                            className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-red-500 hover:bg-red-500/10 cursor-pointer transition"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>
                              {L("حذف المحادثة", "Delete conversation")}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* End/Left Main Chat Canvas */}
        <section
          className={`flex-1 min-w-0 flex flex-col bg-[var(--bg)] ${
            activeConvId || composePeer ? "flex" : "hidden md:flex"
          }`}
        >
          {!currentPeerHeader ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div className="max-w-xs space-y-4">
                <div className="h-14 w-14 mx-auto rounded-full border border-[var(--border)] bg-[var(--surface-muted)] flex items-center justify-center text-[var(--text-muted)]">
                  <Send className="h-6 w-6" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-[16px] font-bold text-[var(--text)]">
                    {L(
                      "رسائلك المباشرة في نوشا",
                      "Your Direct Messages on Nosha",
                    )}
                  </h2>
                  <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                    {L(
                      "ابدأ محادثة جانبية وشارك ملفاتك وملخصاتك بسهولة مع أصدقائك.",
                      "Start a direct conversation and easily share your files and notes with friends.",
                    )}
                  </p>
                </div>
                {canMessage && (
                  <button
                    type="button"
                    onClick={() => setNewChatOpen(true)}
                    className="inline-flex items-center justify-center rounded-xl bg-[var(--text)] text-[var(--bg)] px-5 py-2.5 text-xs font-bold hover:opacity-90 transition cursor-pointer"
                  >
                    {L("رسالة جديدة", "New message")}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Active Thread Header */}
              <div className="px-4 sm:px-6 h-16 shrink-0 border-b border-[var(--border)] bg-[var(--bg)] flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveConvId(null);
                      setComposePeer(null);
                    }}
                    aria-label={L("العودة للمحادثات", "Back to conversations")}
                    className="md:hidden h-8 w-8 rounded-full flex items-center justify-center hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <ArrowRight
                      className={`h-4 w-4 ${isAr ? "" : "rotate-180"}`}
                    />
                  </button>
                  <CommunityAvatar user={currentPeerHeader} size={38} />
                  <div className="min-w-0">
                    <div className="text-sm font-bold truncate">
                      {currentPeerHeader.name || L("مستخدم", "User")}
                    </div>
                    {currentPeerHeader.username && (
                      <Link
                        href={`/community/u/${encodeURIComponent(currentPeerHeader.username)}`}
                        dir="ltr"
                        className="inline-block text-xs text-[var(--text-subtle)] hover:underline"
                      >
                        @{currentPeerHeader.username}
                      </Link>
                    )}
                  </div>
                </div>

                {/* Thread Header Quick Actions (Pin / Archive / Delete) */}
                {activeConversationMeta && (
                  <div className="flex items-center gap-1 shrink-0">
                    {!activeConversationMeta.isArchived && (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() =>
                          void handleConvAction(
                            activeConversationMeta.id,
                            activeConversationMeta.isPinned ? "unpin" : "pin",
                          )
                        }
                        title={
                          activeConversationMeta.isPinned
                            ? L("إلغاء تثبيت المحادثة", "Unpin conversation")
                            : L("تثبيت المحادثة", "Pin conversation")
                        }
                        className={`h-8 w-8 rounded-xl flex items-center justify-center transition cursor-pointer ${
                          activeConversationMeta.isPinned
                            ? "text-[var(--accent)] bg-[var(--accent-soft)]"
                            : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
                        }`}
                      >
                        <Pin className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        void handleConvAction(
                          activeConversationMeta.id,
                          activeConversationMeta.isArchived
                            ? "unarchive"
                            : "archive",
                        )
                      }
                      title={
                        activeConversationMeta.isArchived
                          ? L("إلغاء الأرشفة", "Unarchive")
                          : L("أرشفة المحادثة", "Archive conversation")
                      }
                      className="h-8 w-8 rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] transition cursor-pointer"
                    >
                      {activeConversationMeta.isArchived ? (
                        <ArchiveRestore className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <Archive className="h-4 w-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        setDeleteTargetConv(activeConversationMeta)
                      }
                      title={L("حذف المحادثة", "Delete conversation")}
                      className="h-8 w-8 rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:bg-red-500/10 hover:text-red-500 transition cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>

              {/* Messages Stream */}
              <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-3">
                {loadingThread ? (
                  <MessageStreamSkeleton />
                ) : messages.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center py-12 space-y-2 text-xs text-[var(--text-subtle)]">
                    <CommunityAvatar user={currentPeerHeader} size={56} />
                    <p className="font-semibold text-[var(--text)] pt-1">
                      {currentPeerHeader.name || L("مستخدم", "User")}
                    </p>
                    <p>
                      {L(
                        "ابدأ المحادثة بكتابة رسالة أو إرفاق ملف من مساحتك.",
                        "Start the conversation by writing a message or attaching a file from your workspace.",
                      )}
                    </p>
                  </div>
                ) : (
                  messages.map((m) => {
                    const mine = m.senderId === user?.id;
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${mine ? "items-start" : "items-end"}`}
                      >
                        <div
                          className={`max-w-[82%] sm:max-w-[68%] rounded-2xl px-4 py-2.5 text-[13px] space-y-2 ${
                            mine
                              ? "bg-[var(--accent)] text-white"
                              : "bg-[var(--surface)] border border-[var(--border)] text-[var(--text)]"
                          }`}
                        >
                          {m.body && (
                            <p className="leading-relaxed whitespace-pre-line break-words">
                              {m.body}
                            </p>
                          )}

                          {m.shareCard && (
                            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] p-3 space-y-2">
                              <div className="flex items-center gap-1.5 text-[10px] font-medium text-[var(--accent)]">
                                {m.shareCard.targetType === "BLOCK" ? (
                                  <>
                                    <Layers className="h-3 w-3" />
                                    <span>
                                      {L(
                                        "مقطع مستقل من نوشا",
                                        "Standalone block from Nosha",
                                      )}
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <FileText className="h-3 w-3" />
                                    <span>
                                      {L("ملف من نوشا", "File from Nosha")}
                                    </span>
                                  </>
                                )}
                              </div>
                              <div className="text-xs font-bold">
                                {m.shareCard.title}
                              </div>
                              {m.shareCard.isActive ? (
                                <div className="flex items-center gap-1.5 pt-1">
                                  <Link
                                    href={`/s/${m.shareCard.token}?from=${encodeURIComponent(messagesReturnPath)}`}
                                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--surface-hover)]"
                                  >
                                    <ExternalLink className="h-3 w-3" />
                                    <span>{L("معاينة", "Preview")}</span>
                                  </Link>
                                  {m.shareCard.allowDuplicate && (
                                    <button
                                      type="button"
                                      disabled={
                                        duplicatingToken === m.shareCard.token
                                      }
                                      aria-busy={
                                        duplicatingToken ===
                                          m.shareCard.token || undefined
                                      }
                                      onClick={() =>
                                        handleDuplicateFromCard(
                                          m.shareCard.token,
                                        )
                                      }
                                      className="nosha-skeleton-btn inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] text-white px-2.5 py-1 text-[11px] font-medium hover:opacity-90 cursor-pointer"
                                    >
                                      <Copy className="h-3 w-3" />
                                      <span>
                                        {L(
                                          "نسخ لمساحتي",
                                          "Duplicate to workspace",
                                        )}
                                      </span>
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <div className="text-[10px] text-[var(--text-subtle)]">
                                  {L(
                                    "تم تعطيل هذا الرابط",
                                    "This link has been disabled",
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                        <span className="text-[10px] text-[var(--text-subtle)] mt-1 px-1">
                          {formatRelativeTimeAr(m.createdAt, lang)}
                        </span>
                      </div>
                    );
                  })
                )}
                <div ref={bottomRef} />
              </div>

              {/* Attached File Pill */}
              {attachedPage && (
                <div className="mx-4 sm:mx-6 mb-2 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)]/50 px-3 py-1.5 flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 truncate">
                    <FileText className="h-3.5 w-3.5 text-[var(--accent)]" />
                    <span className="truncate font-medium">
                      {L("مرفق", "Attached")}:{" "}
                      {attachedPage.title || L("بدون عنوان", "Untitled")}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setAttachedPage(null)}
                    aria-label={L("إزالة المرفق", "Remove attachment")}
                    className="text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* File Picker Drawer */}
              {pickerOpen && (
                <div className="mx-4 sm:mx-6 mb-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 max-h-44 overflow-y-auto space-y-1 shadow-sm">
                  <div className="text-[11px] font-semibold text-[var(--text-muted)] px-1 pb-1">
                    {L(
                      "اختر ملفاً من نوشا لإرساله:",
                      "Choose a Nosha file to send:",
                    )}
                  </div>
                  {loadingMyPages ? (
                    <SkeletonRegion local className="space-y-1 px-1 py-1">
                      {[0, 1, 2].map((i) => (
                        <div key={i} className="flex items-center gap-2 py-1.5">
                          <SkeletonText
                            className="text-xs flex-1"
                            width={i === 1 ? "64%" : "82%"}
                            local
                          />
                        </div>
                      ))}
                    </SkeletonRegion>
                  ) : myPages.length === 0 ? (
                    <div className="text-[11px] text-[var(--text-subtle)] px-1 py-2">
                      {L(
                        "لا توجد صفحات مزامنة متاحة حالياً.",
                        "No synced pages available right now.",
                      )}
                    </div>
                  ) : (
                    myPages.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setAttachedPage(p);
                          setPickerOpen(false);
                        }}
                        className="w-full text-start rounded-xl px-2.5 py-2 text-xs hover:bg-[var(--surface-hover)] truncate cursor-pointer flex items-center gap-2"
                      >
                        <FileText className="h-3.5 w-3.5 text-[var(--accent)] shrink-0" />
                        <span className="truncate">
                          {p.title || L("بدون عنوان", "Untitled")}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}

              {errorMsg && (
                <div className="mx-4 sm:mx-6 mb-2 text-xs text-red-500">
                  {errorMsg}
                </div>
              )}

              {/* Composer Bar */}
              {canMessage ? (
                <form
                  onSubmit={handleSend}
                  className="px-4 sm:px-6 py-3.5 border-t border-[var(--border)] bg-[var(--bg)]"
                >
                  <div className="flex items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 focus-within:border-[var(--border-strong)] transition">
                    <button
                      type="button"
                      onClick={openPagePicker}
                      title={L("إرسال ملف من نوشا", "Send a Nosha file")}
                      aria-label={L("إرسال ملف من نوشا", "Send a Nosha file")}
                      className="h-8 w-8 rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--surface-hover)] cursor-pointer shrink-0 transition"
                    >
                      <Paperclip className="h-4 w-4" />
                    </button>
                    <input
                      type="text"
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                      placeholder={L("اكتب رسالة…", "Write a message…")}
                      className="flex-1 bg-transparent px-1 py-1.5 text-[13px] outline-none placeholder:text-[var(--text-subtle)]"
                    />
                    <button
                      type="submit"
                      disabled={sending || (!body.trim() && !attachedPage)}
                      aria-label={L("إرسال", "Send")}
                      className="h-8 px-3.5 rounded-xl bg-[var(--text)] text-[var(--bg)] inline-flex items-center gap-1.5 text-xs font-semibold hover:opacity-90 disabled:opacity-35 cursor-pointer shrink-0 transition"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>{L("إرسال", "Send")}</span>
                    </button>
                  </div>
                </form>
              ) : (
                <div className="px-5 py-3 border-t border-[var(--border)] text-center text-xs text-amber-600 dark:text-amber-400">
                  {L(
                    "حسابك في وضع التصفح فقط حالياً ولا يمكنك إرسال رسائل.",
                    "Your account is currently in read-only mode and cannot send messages.",
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {/* New Message Modal */}
      <NativeDialog
        open={newChatOpen}
        onClose={() => setNewChatOpen(false)}
        title={L("رسالة جديدة", "New message")}
        subtitle={L(
          "ابحث عن صديق بالاسم أو @username لبدء المحادثة",
          "Search for a friend by name or @username to start chatting",
        )}
        maxWidthClass="max-w-md"
      >
        <div className="p-4 space-y-3">
          <div className="relative">
            <Search className="h-4 w-4 text-[var(--text-subtle)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              type="search"
              autoFocus
              value={userSearch}
              onChange={(e) => {
                const val = e.target.value;
                setUserSearch(val);
                if (!val.trim()) setUserMatches([]);
              }}
              placeholder={L(
                "ابحث بالاسم أو @username…",
                "Search by name or @username…",
              )}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] ps-9 pe-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="max-h-64 overflow-y-auto space-y-1">
            {!userSearch.trim() ? (
              <p className="py-8 text-center text-xs text-[var(--text-subtle)]">
                {L(
                  "اكتب اسم المستخدم للبحث عنه.",
                  "Type a username to search.",
                )}
              </p>
            ) : searchingUsers ? (
              <UserSearchListSkeleton count={3} avatarSize={36} compact local />
            ) : userMatches.length === 0 ? (
              <p className="py-8 text-center text-xs text-[var(--text-muted)]">
                {L(
                  "لم يتم العثور على مستخدمين مطابقين.",
                  "No matching users found.",
                )}
              </p>
            ) : (
              userMatches.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => handleSelectPeerFromSearch(u)}
                  className="w-full flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-[var(--surface-hover)] text-start cursor-pointer transition"
                >
                  <CommunityAvatar user={u} size={36} />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold truncate">{u.name}</div>
                    {u.username && (
                      <div
                        dir="ltr"
                        className="text-[11px] text-[var(--text-subtle)]"
                      >
                        @{u.username}
                      </div>
                    )}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      </NativeDialog>

      {/* Delete Conversation Confirmation Modal */}
      <NativeDialog
        open={Boolean(deleteTargetConv)}
        onClose={() => !actionBusy && setDeleteTargetConv(null)}
        title={L("حذف المحادثة", "Delete conversation")}
        subtitle={
          deleteTargetConv?.peer?.name || deleteTargetConv?.peer?.username
        }
        maxWidthClass="max-w-sm"
      >
        <div className="p-5 space-y-4">
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
            {L(
              "سيتم حذف هذه المحادثة من قائمتك فقط (ولن تُحذف من عند الطرف الآخر).",
              "This conversation will only be deleted from your list (it will not be deleted for the other person).",
            )}
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              disabled={actionBusy}
              onClick={() => setDeleteTargetConv(null)}
              className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-medium hover:bg-[var(--surface-hover)] cursor-pointer"
            >
              {L("إلغاء", "Cancel")}
            </button>
            <button
              type="button"
              disabled={actionBusy}
              aria-busy={actionBusy || undefined}
              onClick={() => void handleConfirmDeleteConv()}
              className="nosha-skeleton-btn rounded-xl bg-red-600 text-white px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {L("حذف المحادثة", "Delete conversation")}
            </button>
          </div>
        </div>
      </NativeDialog>
    </>
  );
}
