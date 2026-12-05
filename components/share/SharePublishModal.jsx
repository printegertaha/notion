"use client";

import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  Link2,
  Lock,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";

/**
 * Unified Share & Publish Modal for both Full Pages (`targetType: "PAGE"`)
 * and standalone Single Blocks (`targetType: "BLOCK"`).
 */
export default function SharePublishModal({
  open,
  onClose,
  pageId,
  pageTitle = "",
  targetType = "PAGE",
  blockId = null,
}) {
  const { user, refreshUser } = useApp();

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [privacy, setPrivacy] = useState("UNLISTED_LINK");
  const [allowDuplicate, setAllowDuplicate] = useState(true);
  const [titleOverride, setTitleOverride] = useState("");
  const [caption, setCaption] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [summaryPreview, setSummaryPreview] = useState("");
  const [activeLink, setActiveLink] = useState(null);
  const [copied, setCopied] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [switchingPrivacy, setSwitchingPrivacy] = useState(false);

  // Quick Send to a Friend inside Nosha
  const [sendPanelOpen, setSendPanelOpen] = useState(false);
  const [friendQuery, setFriendQuery] = useState("");
  const [friendResults, setFriendResults] = useState([]);
  const [searchingFriends, setSearchingFriends] = useState(false);
  const [sendingToId, setSendingToId] = useState(null);
  const [sentIds, setSentIds] = useState(new Set());

  const isSolo = (user?.accountPrivacy || "SOLO") === "SOLO";

  useEffect(() => {
    if (!open || !pageId) return undefined;
    let active = true;

    async function loadExisting() {
      setErrorMsg("");
      setStatusMsg("");
      setSendPanelOpen(false);
      setSentIds(new Set());
      setLoading(true);
      try {
        const res = await fetch(`/api/share?pageId=${encodeURIComponent(pageId)}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const json = await res.json();
        if (!active) return;
        setSummaryPreview(json.summaryPreview || "");

        const match = (json.shareLinks || []).find((l) =>
          targetType === "BLOCK"
            ? l.targetType === "BLOCK" && l.blockId === blockId
            : l.targetType === "PAGE",
        );

        if (match) {
          setActiveLink(match);
          setPrivacy(match.isActive ? match.privacy : "PRIVATE");
          setAllowDuplicate(Boolean(match.allowDuplicate));
          setTitleOverride(match.titleOverride || "");
          const linkedPost = (json.communityPosts || []).find(
            (p) => p.shareLinkId === match.id,
          );
          if (linkedPost) {
            setCaption(linkedPost.caption || "");
            setTagsText((linkedPost.tags || []).join("، "));
          }
        } else {
          setActiveLink(null);
          setPrivacy(targetType === "BLOCK" ? "UNLISTED_LINK" : json.page?.privacy || "PRIVATE");
          setAllowDuplicate(json.page?.allowDuplicate !== false);
          setTitleOverride("");
          setCaption("");
          setTagsText("");
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    const tid = setTimeout(() => {
      void loadExisting();
    }, 0);
    return () => {
      active = false;
      clearTimeout(tid);
    };
  }, [blockId, open, pageId, targetType]);

  // Debounced friend search for "إرسال لصديق داخل نوشه"
  useEffect(() => {
    if (!sendPanelOpen) return undefined;
    const q = friendQuery.trim();
    if (q.length < 1) {
      return undefined;
    }
    const ctrl = new AbortController();
    const tid = setTimeout(async () => {
      setSearchingFriends(true);
      try {
        const res = await fetch(
          `/api/community/search?q=${encodeURIComponent(q)}`,
          { signal: ctrl.signal },
        );
        if (res.ok) {
          const json = await res.json();
          setFriendResults(json.users || []);
        }
      } catch {
        // aborted or offline
      } finally {
        setSearchingFriends(false);
      }
    }, 280);
    return () => {
      clearTimeout(tid);
      ctrl.abort();
    };
  }, [friendQuery, sendPanelOpen]);

  if (!open) return null;

  const fullShareUrl =
    activeLink && typeof window !== "undefined"
      ? `${window.location.origin}/s/${activeLink.token}`
      : "";

  const parsedTags = tagsText
    .split(/[،,#\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 6);

  async function handleSave({ publishToCommunity = false } = {}) {
    setErrorMsg("");
    setStatusMsg("");
    setSaving(true);
    try {
      const res = await fetch("/api/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pageId,
          targetType,
          blockId: targetType === "BLOCK" ? blockId : null,
          titleOverride: titleOverride.trim() || null,
          privacy: publishToCommunity ? "PUBLIC" : privacy,
          allowDuplicate,
          publishToCommunity,
          caption: caption.trim(),
          tags: parsedTags,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.error === "ACCOUNT_IS_SOLO") {
          setErrorMsg("حسابك حالياً في وضع «مذاكرة فقط». فعّل الحساب للمجتمع أولاً لنشر الملفات العامة.");
        } else {
          setErrorMsg("تعذّر حفظ إعدادات المشاركة. تأكد من اتصالك بالإنترنت ومزامنة الصفحة.");
        }
        return;
      }
      setActiveLink(json.shareLink);
      setPrivacy(json.shareLink.isActive ? json.shareLink.privacy : "PRIVATE");
      setStatusMsg(
        publishToCommunity
          ? "تم نشر الملف في مجتمع نوشه بنجاح!"
          : json.shareLink.isActive
            ? "تم تجهيز رابط المشاركة بنجاح."
            : "تم إرجاع الملف للوضع الخاص.",
      );
    } catch {
      setErrorMsg("تعذّر الاتصال بالخادم.");
    } finally {
      setSaving(false);
    }
  }

  async function handlePatchLink(payload, msg) {
    if (!activeLink?.id) return;
    setSaving(true);
    setErrorMsg("");
    try {
      const res = await fetch(`/api/share/${encodeURIComponent(activeLink.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.shareLink) {
        setActiveLink(json.shareLink);
        setPrivacy(json.shareLink.isActive ? json.shareLink.privacy : "PRIVATE");
        setAllowDuplicate(Boolean(json.shareLink.allowDuplicate));
        setStatusMsg(msg);
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickSwitchToPublic() {
    setSwitchingPrivacy(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/community/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountPrivacy: "PUBLIC" }),
      });
      if (res.ok) {
        await refreshUser();
        setStatusMsg("تم تفعيل حسابك للمجتمع (عام). يمكنك النشر الآن!");
      }
    } finally {
      setSwitchingPrivacy(false);
    }
  }

  async function handleSendToFriend(friendUser) {
    if (!activeLink?.id || sendingToId) return;
    setSendingToId(friendUser.id);
    try {
      const res = await fetch("/api/community/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipientId: friendUser.id,
          body: `أرسلت لك ${targetType === "BLOCK" ? "مقطعًا" : "ملفًا"} من نوشه: ${titleOverride || pageTitle || "ملف مشترك"}`,
          shareLinkId: activeLink.id,
        }),
      });
      if (res.ok) {
        setSentIds((prev) => new Set([...prev, friendUser.id]));
      } else {
        const json = await res.json().catch(() => ({}));
        setErrorMsg(
          json.error === "FOLLOW_REQUIRED"
            ? "هذا المستخدم حسابه خاص — يجب متابعته أولاً قبل مراسلته."
            : "تعذّر إرسال الرابط لهذا المستخدم.",
        );
      }
    } finally {
      setSendingToId(null);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl max-h-[88vh] rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border)]">
          <div>
            <h2 className="text-base font-bold">
              {targetType === "BLOCK"
                ? "مشاركة هذا الجزء كملف مستقل"
                : "مشاركة ونشر الصفحة"}
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate max-w-md">
              {titleOverride || pageTitle || "بدون عنوان"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {loading ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              جاري تحميل إعدادات المشاركة…
            </div>
          ) : (
            <>
              {/* Title Override for Block shares */}
              {targetType === "BLOCK" && (
                <div>
                  <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                    عنوان المقطع المستقل (اختياري)
                  </label>
                  <input
                    type="text"
                    value={titleOverride}
                    onChange={(e) => setTitleOverride(e.target.value)}
                    placeholder="مثال: ملخص قوانين الفصل الثالث"
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
                  />
                </div>
              )}

              {/* 3 Privacy Mode Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {[
                  {
                    key: "PRIVATE",
                    label: "خاص",
                    desc: "لك وحدك داخل مساحتك",
                    Icon: Lock,
                  },
                  {
                    key: "UNLISTED_LINK",
                    label: "بالرابط فقط",
                    desc: "لأي شخص لديه الرابط المباشر",
                    Icon: Link2,
                  },
                  {
                    key: "PUBLIC",
                    label: "نشر للمجتمع",
                    desc: "يظهر في مجتمع نوشه وبروفايلك",
                    Icon: Globe,
                  },
                ].map(({ key, label, desc, Icon }) => {
                  const selected = privacy === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setPrivacy(key)}
                      className={`text-start rounded-xl border p-3 transition cursor-pointer ${
                        selected
                          ? "border-[var(--accent)] bg-[var(--accent-soft)]/50"
                          : "border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 mb-1.5 ${
                          selected ? "text-[var(--accent)]" : "text-[var(--text-muted)]"
                        }`}
                      />
                      <div className="text-xs font-semibold">{label}</div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">
                        {desc}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Allow Duplicate Toggle */}
              {privacy !== "PRIVATE" && (
                <div className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5">
                  <div>
                    <div className="text-xs font-semibold">
                      السماح بالنسخ إلى مساحة الآخرين
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      يمكن للقارئ أخذ نسخة مستقلة للتعديل عليها في نوشه
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={allowDuplicate}
                    onClick={() => setAllowDuplicate((v) => !v)}
                    className={`w-10 h-5 rounded-full p-0.5 transition flex items-center cursor-pointer ${
                      allowDuplicate
                        ? "bg-[var(--accent)] justify-end"
                        : "bg-[var(--border-strong)] justify-start"
                    }`}
                  >
                    <span className="h-4 w-4 rounded-full bg-white shadow-xs" />
                  </button>
                </div>
              )}

              {/* Community Post Live Preview + SOLO Guard */}
              {privacy === "PUBLIC" && (
                <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5">
                  {isSolo && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 flex items-start gap-2.5">
                      <ShieldAlert className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                      <div className="flex-1 text-xs space-y-2">
                        <p className="font-medium text-[var(--text)]">
                          حسابك حالياً في وضع «مذاكرة فقط» (مخفي عن المجتمع)
                        </p>
                        <p className="text-[var(--text-muted)]">
                          لتتمكن من النشر في مجتمع نوشه، حوّل خصوصية حسابك إلى «عام» أو «خاص بمتابعة».
                        </p>
                        <button
                          type="button"
                          disabled={switchingPrivacy}
                          onClick={handleQuickSwitchToPublic}
                          className="rounded-lg bg-[var(--accent)] text-white px-3 py-1.5 text-[11px] font-medium hover:opacity-90 cursor-pointer"
                        >
                          {switchingPrivacy ? "جاري التفعيل…" : "تفعيل الحساب للمجتمع الآن"}
                        </button>
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                      وصف مختصر للمنشور في المجتمع
                    </label>
                    <textarea
                      rows={2}
                      value={caption}
                      onChange={(e) => setCaption(e.target.value)}
                      placeholder="اكتب نبذة سريعة تشرح فائدة هذا الملف للطلاب…"
                      className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)] resize-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                      وسوم المادة (مفصولة بفاصلة)
                    </label>
                    <input
                      type="text"
                      value={tagsText}
                      onChange={(e) => setTagsText(e.target.value)}
                      placeholder="فيزياء، ثانوية، ملخصات"
                      className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                    />
                  </div>

                  {/* Live Community Card Preview */}
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--accent)]">
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>معاينة شكل البوست في المجتمع</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <CommunityAvatar user={user} size={28} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{user?.name}</div>
                        <div className="text-[10px] text-[var(--text-subtle)]">
                          @{user?.username || "nosha"} · الآن
                        </div>
                      </div>
                    </div>
                    {caption.trim() && (
                      <p className="text-xs text-[var(--text)] leading-relaxed">
                        {caption.trim()}
                      </p>
                    )}
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2.5 space-y-1">
                      <div className="text-xs font-bold">
                        {titleOverride || pageTitle || "بدون عنوان"}
                      </div>
                      {summaryPreview && (
                        <p className="text-[11px] text-[var(--text-muted)] line-clamp-2">
                          {summaryPreview}
                        </p>
                      )}
                      {parsedTags.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {parsedTags.map((tg) => (
                            <span
                              key={tg}
                              className="rounded-full bg-[var(--accent-soft)] text-[var(--accent)] px-2 py-0.5 text-[10px]"
                            >
                              #{tg}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Active Link Box + Controls + Quick Send to Friend */}
              {activeLink && activeLink.isActive && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5 space-y-3">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={fullShareUrl}
                      dir="ltr"
                      className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--text-muted)] outline-none"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard?.writeText(fullShareUrl).catch(() => {});
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1600);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] text-white px-3 py-1.5 text-xs font-medium hover:opacity-90 cursor-pointer shrink-0"
                    >
                      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{copied ? "تم النسخ" : "نسخ الرابط"}</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <a
                      href={`/s/${activeLink.token}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 hover:bg-[var(--surface-hover)]"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>معاينة الرابط</span>
                    </a>

                    <button
                      type="button"
                      onClick={() => setSendPanelOpen((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)]/50 text-[var(--accent)] px-2.5 py-1 hover:bg-[var(--accent-soft)] cursor-pointer font-medium"
                    >
                      <Send className="h-3 w-3" />
                      <span>إرسال لصديق داخل نوشه</span>
                    </button>

                    <button
                      type="button"
                      disabled={saving}
                      onClick={() =>
                        handlePatchLink(
                          { regenerateToken: true },
                          "تم إنشاء رابط جديد وإلغاء الرابط القديم.",
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>تجديد الرابط</span>
                    </button>

                    <button
                      type="button"
                      disabled={saving}
                      onClick={() =>
                        handlePatchLink(
                          { isActive: false, privacy: "PRIVATE" },
                          "تم تعطيل الرابط بنجاح.",
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 px-2.5 py-1 text-red-500 hover:bg-red-500/10 cursor-pointer"
                    >
                      <span>تعطيل الرابط</span>
                    </button>
                  </div>

                  {sendPanelOpen && (
                    <div className="border-t border-[var(--border)] pt-3 space-y-2">
                      <div className="relative">
                        <Search className="h-3.5 w-3.5 text-[var(--text-subtle)] absolute top-1/2 -translate-y-1/2 start-3" />
                        <input
                          type="text"
                          value={friendQuery}
                          onChange={(e) => {
                            const val = e.target.value;
                            setFriendQuery(val);
                            if (!val.trim()) setFriendResults([]);
                          }}
                          placeholder="ابحث بالاسم أو @username…"
                          className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] ps-8 pe-3 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
                        />
                      </div>

                      {searchingFriends && (
                        <div className="text-[11px] text-[var(--text-muted)] px-1">
                          جاري البحث…
                        </div>
                      )}

                      {!searchingFriends && friendResults.length > 0 && (
                        <div className="max-h-40 overflow-y-auto space-y-1">
                          {friendResults.map((fu) => {
                            const isSent = sentIds.has(fu.id);
                            return (
                              <div
                                key={fu.id}
                                className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-[var(--surface-hover)]"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <CommunityAvatar user={fu} size={26} />
                                  <div className="min-w-0">
                                    <div className="text-xs font-medium truncate">
                                      {fu.name}
                                    </div>
                                    <div className="text-[10px] text-[var(--text-subtle)] truncate">
                                      @{fu.username}
                                    </div>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  disabled={isSent || sendingToId === fu.id}
                                  onClick={() => handleSendToFriend(fu)}
                                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                                    isSent
                                      ? "bg-emerald-500/15 text-emerald-600"
                                      : "bg-[var(--accent)] text-white hover:opacity-90"
                                  }`}
                                >
                                  {isSent
                                    ? "تم الإرسال"
                                    : sendingToId === fu.id
                                      ? "…"
                                      : "إرسال"}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {errorMsg && (
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
                  {errorMsg}
                </div>
              )}

              {statusMsg && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-600">
                  {statusMsg}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--border)] bg-[var(--bg)]/60">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-medium hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            إغلاق
          </button>

          {privacy === "PUBLIC" ? (
            <button
              type="button"
              disabled={saving || isSolo}
              onClick={() => handleSave({ publishToCommunity: true })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] text-white px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              <Globe className="h-3.5 w-3.5" />
              <span>{saving ? "جاري النشر…" : "نشر في مجتمع نوشه"}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave({ publishToCommunity: false })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] text-white px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              <span>
                {saving
                  ? "جاري الحفظ…"
                  : privacy === "PRIVATE"
                    ? "حفظ كخاص"
                    : activeLink
                      ? "تحديث الرابط"
                      : "إنشاء رابط مشاركة"}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
