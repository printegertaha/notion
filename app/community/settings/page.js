"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Camera,
  Check,
  EyeOff,
  Globe,
  Lock,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";
import { queueAndUploadAsset } from "@/lib/storage/uploader.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import {
  CommunitySettingsSkeleton,
  SkeletonCircle,
  SkeletonText,
} from "@/components/common/Skeleton.jsx";

const PRIVACY_OPTIONS = [
  {
    key: "PUBLIC",
    titleAr: "ملف عام",
    titleEn: "Public profile",
    descAr: "يمكن للجميع البحث عنك وتصفح ملخصاتك العامة ومتابعتك فوراً.",
    descEn: "Anyone can find you in search, browse your public summaries, and follow you right away.",
    Icon: Globe,
  },
  {
    key: "PRIVATE",
    titleAr: "ملف خاص بموافقة",
    titleEn: "Private profile (approval required)",
    descAr: "يظهر حسابك في البحث لكن محتواك لا يراه إلا من تقبل طلب متابعتهم.",
    descEn: "Your account appears in search, but only approved followers can view your content.",
    Icon: Lock,
  },
  {
    key: "SOLO",
    titleAr: "وضع المذاكرة فقط",
    titleEn: "Study-only mode",
    descAr: "مخفي تماماً عن المجتمع والبحث؛ روابط المشاركة المباشرة فقط تعمل.",
    descEn: "Completely hidden from the community and search; only direct share links work.",
    Icon: EyeOff,
  },
];

/**
 * Threads.com-style Settings Surface:
 * Clean grouped rows inside a single Threads column (no noisy scattered boxes).
 */
export default function CommunitySettingsPage() {
  const { user, authReady, refreshUser, lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [bio, setBio] = useState("");
  const [accountPrivacy, setAccountPrivacy] = useState("SOLO");
  const [usernameStatus, setUsernameStatus] = useState(null);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!user) return undefined;
    const tid = setTimeout(() => {
      setName(user.name || "");
      setUsername(user.username || "");
      setBio(user.bio || "");
      setAccountPrivacy(user.accountPrivacy || "SOLO");
    }, 0);
    return () => clearTimeout(tid);
  }, [user]);

  useEffect(() => {
    if (!user) return undefined;
    const raw = username.trim().replace(/^@+/, "").toLowerCase();
    if (!raw || raw === (user.username || "").toLowerCase()) {
      return undefined;
    }
    if (!/^[a-z0-9_]{3,24}$/.test(raw)) {
      const tid = setTimeout(() => setUsernameStatus("invalid"), 150);
      return () => clearTimeout(tid);
    }
    const ctrl = new AbortController();
    const tid = setTimeout(async () => {
      setUsernameStatus("checking");
      try {
        const res = await fetch(
          `/api/community/profile?checkUsername=${encodeURIComponent(raw)}`,
          { signal: ctrl.signal },
        );
        if (res.ok) {
          const json = await res.json();
          setUsernameStatus(
            json.available
              ? "available"
              : json.reason === "USERNAME_TAKEN"
                ? "taken"
                : "invalid",
          );
        }
      } catch {
        // aborted
      }
    }, 350);
    return () => {
      clearTimeout(tid);
      ctrl.abort();
    };
  }, [user, username]);

  if (authReady && !user) {
    return (
      <div className="sm:rounded-[28px] sm:border border-[var(--border)] bg-[var(--surface)] p-10 text-center space-y-3">
        <p className="text-sm font-semibold">{L("سجّل دخولك لضبط إعدادات المجتمع", "Sign in to manage community settings")}</p>
        <Link
          href="/login?next=/community/settings"
          className="inline-block rounded-xl bg-[var(--text)] text-[var(--bg)] px-4 py-2 text-xs font-semibold"
        >
          {L("تسجيل الدخول", "Sign in")}
        </Link>
      </div>
    );
  }

  async function handlePhotoUpload(e) {
    const file = e.target.files?.[0];
    if (!file || !user?.id) return;
    setUploadingPhoto(true);
    setErrorMsg("");
    try {
      const uploaded = await queueAndUploadAsset(user.id, file, { kind: "image" });
      await syncEngine.uploadPendingAssets(user.id).catch(() => {});
      const res = await fetch("/api/community/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: `asset:${uploaded.assetId}` }),
      });
      if (res.ok) {
        const json = await res.json();
        await refreshUser(json.user);
        setStatusMsg(L("تم تحديث الصورة الشخصية.", "Profile photo updated."));
      }
    } catch (err) {
      setErrorMsg(err?.message || L("تعذّر رفع الصورة.", "Failed to upload photo."));
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleSave(e) {
    e.preventDefault();
    setErrorMsg("");
    setStatusMsg("");
    setSaving(true);
    try {
      const res = await fetch("/api/community/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          username: username.trim()
            ? username.trim().replace(/^@+/, "").toLowerCase()
            : undefined,
          bio: bio.trim(),
          accountPrivacy,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.error === "USERNAME_TAKEN") {
          setErrorMsg(L("هذا المعرّف محجوز بالفعل، جرّب اسماً آخر.", "This username is already taken. Try another one."));
        } else if (json.error === "INVALID_USERNAME") {
          setErrorMsg(L("استخدم 3 إلى 24 حرفاً إنجليزياً صغيراً أو أرقام أو _.", "Use 3 to 24 lowercase English letters, numbers, or _."));
        } else {
          setErrorMsg(L("تعذّر حفظ التغييرات.", "Failed to save changes."));
        }
        return;
      }
      await refreshUser(json.user);
      setStatusMsg(L("تم حفظ التغييرات بنجاح.", "Changes saved successfully."));
    } finally {
      setSaving(false);
    }
  }

  if (!authReady) {
    return <CommunitySettingsSkeleton />;
  }

  return (
    <form
      onSubmit={handleSave}
      className="sm:rounded-[28px] sm:border border-[var(--border)] bg-[var(--surface)] overflow-hidden"
    >
      {/* Privacy Section — Threads Clean Grouped Radio Rows */}
      <section className="p-6 border-b border-[var(--border)] space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold">{L("الخصوصية والظهور", "Privacy & Visibility")}</h2>
          {user?.username && (
            <Link
              href={`/community/u/${encodeURIComponent(user.username)}`}
              className="text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)]"
            >
              {L("عرض الملف الشخصي ←", "View profile →")}
            </Link>
          )}
        </div>

        <div className="rounded-2xl border border-[var(--border)] divide-y divide-[var(--border)] overflow-hidden bg-[var(--bg)]/40">
          {PRIVACY_OPTIONS.map(({ key, titleAr, titleEn, descAr, descEn, Icon }) => {
            const selected = accountPrivacy === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setAccountPrivacy(key)}
                className="w-full text-start px-4 py-3.5 flex items-center gap-3.5 hover:bg-[var(--surface-hover)]/60 transition cursor-pointer"
              >
                <Icon
                  className={`h-5 w-5 shrink-0 ${
                    selected ? "text-[var(--text)]" : "text-[var(--text-subtle)]"
                  }`}
                />
                <div className="flex-1 min-w-0">
                  <div className="text-[13.5px] font-semibold">{L(titleAr, titleEn)}</div>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5 leading-snug">
                    {L(descAr, descEn)}
                  </p>
                </div>
                <span
                  className={`h-5 w-5 rounded-full border-2 flex items-center justify-center shrink-0 transition ${
                    selected
                      ? "border-[var(--text)] bg-[var(--text)]"
                      : "border-[var(--border-strong,var(--border))]"
                  }`}
                >
                  {selected && <Check className="h-3 w-3 text-[var(--bg)]" strokeWidth={3} />}
                </span>
              </button>
            );
          })}
        </div>

        {user?.accountPrivacy === "PRIVATE" && accountPrivacy === "PUBLIC" && (
          <p className="text-[11px] text-[var(--text-muted)]">
            {L(
              "ملاحظة: عند التحويل إلى «ملف عام» سيتم قبول جميع طلبات المتابعة المعلقة تلقائياً.",
              'Note: Switching to "Public profile" will automatically accept all pending follow requests.',
            )}
          </p>
        )}
      </section>

      {/* Profile Identity Section — Threads Clean Inline Fields */}
      <section className="p-6 space-y-5">
        <h2 className="text-sm font-bold">{L("بيانات الملف الشخصي", "Profile Details")}</h2>

        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[var(--border)]">
          <div className="flex-1 space-y-1">
            <label className="block text-xs font-semibold text-[var(--text-muted)]">
              {L("الاسم الظاهر", "Display Name")}
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              className="w-full bg-transparent text-sm outline-none"
            />
          </div>

          <div className="shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
              onChange={handlePhotoUpload}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploadingPhoto}
              onClick={() => fileInputRef.current?.click()}
              title={L("تغيير الصورة الشخصية", "Change profile photo")}
              className="relative rounded-full group cursor-pointer block"
            >
              <CommunityAvatar user={user} size={56} />
              {uploadingPhoto ? (
                <SkeletonCircle size={56} local className="absolute inset-0" />
              ) : (
                <span className="absolute inset-0 rounded-full bg-black/45 opacity-0 group-hover:opacity-100 transition flex items-center justify-center text-white">
                  <Camera className="h-4 w-4" />
                </span>
              )}
            </button>
          </div>
        </div>

        <div className="pb-4 border-b border-[var(--border)] space-y-1">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-[var(--text-muted)]">
              {L("اسم المستخدم", "Username")}
            </label>
            {usernameStatus === "checking" && (
              <SkeletonText inline local className="text-[11px]" width="3.5rem" />
            )}
            {usernameStatus === "available" && (
              <span className="text-[11px] text-emerald-500 inline-flex items-center gap-0.5">
                <Check className="h-3 w-3" /> {L("متاح", "Available")}
              </span>
            )}
            {usernameStatus === "taken" && (
              <span className="text-[11px] text-red-500">{L("مستخدم بالفعل", "Already taken")}</span>
            )}
            {usernameStatus === "invalid" && (
              <span className="text-[11px] text-red-500">{L("3-24 حرف إنجليزي/أرقام/_", "3–24 letters, numbers, or _")}</span>
            )}
          </div>
          <div dir="ltr" className="flex items-center gap-0.5 text-sm">
            <span className="text-[var(--text-subtle)]">@</span>
            <input
              type="text"
              value={username}
              onChange={(e) => {
                const val = e.target.value;
                setUsername(val);
                const clean = val.trim().replace(/^@+/, "").toLowerCase();
                if (!clean || clean === (user?.username || "").toLowerCase()) {
                  setUsernameStatus(null);
                }
              }}
              placeholder="username"
              maxLength={24}
              className="w-full bg-transparent outline-none"
            />
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-[var(--text-muted)]">
              {L("النبذة التعريفية", "Bio")}
            </label>
            <span className="text-[11px] text-[var(--text-subtle)] tabular-nums">
              {bio.length}/240
            </span>
          </div>
          <textarea
            rows={2}
            maxLength={240}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder={L("+ أضف نبذة مختصرة عن تخصصك أو اهتماماتك…", "+ Add a short bio about your studies or interests…")}
            className="w-full bg-transparent text-sm outline-none resize-none placeholder:text-[var(--text-subtle)]"
          />
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs text-red-500">
            {errorMsg}
          </div>
        )}
        {statusMsg && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-500">
            {statusMsg}
          </div>
        )}

        <button
          type="submit"
          disabled={saving || usernameStatus === "taken" || usernameStatus === "invalid"}
          aria-busy={saving || undefined}
          className="nosha-skeleton-btn w-full rounded-xl bg-[var(--text)] text-[var(--bg)] py-2.5 text-sm font-bold hover:opacity-90 disabled:opacity-50 transition cursor-pointer"
        >
          {L("حفظ التغييرات", "Save changes")}
        </button>
      </section>
    </form>
  );
}
