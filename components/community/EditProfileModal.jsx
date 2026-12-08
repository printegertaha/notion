"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Check, EyeOff, Globe, Lock, X } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";
import { SkeletonCircle, SkeletonText } from "@/components/common/Skeleton.jsx";
import { queueAndUploadAsset } from "@/lib/storage/uploader.js";
import { syncEngine } from "@/lib/local/syncEngine.js";

const PRIVACY_ROWS = [
  {
    key: "PUBLIC",
    label: "عام",
    labelEn: "Public",
    desc: "يمكن للجميع تصفح ملفك الشخصي وملخصاتك العامة.",
    descEn: "Anyone can view your profile and public summaries.",
    Icon: Globe,
  },
  {
    key: "PRIVATE",
    label: "خاص",
    labelEn: "Private",
    desc: "المتابعون الذين توافق عليهم فقط يرون ملفاتك.",
    descEn: "Only followers you approve can see your files.",
    Icon: Lock,
  },
  {
    key: "SOLO",
    label: "مذاكرة فقط",
    labelEn: "Study Only",
    desc: "مخفي تماماً عن البحث والمجتمع.",
    descEn: "Completely hidden from search and the community.",
    Icon: EyeOff,
  },
];

/**
 * Threads.com-style inline Edit Profile Modal opened directly from the Profile page.
 */
export default function EditProfileModal({ open, onClose, onSaved }) {
  const router = useRouter();
  const { user, refreshUser, lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);

  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [bio, setBio] = useState("");
  const [accountPrivacy, setAccountPrivacy] = useState("SOLO");
  const [usernameStatus, setUsernameStatus] = useState(null);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!open || !user) return undefined;
    const tid = setTimeout(() => {
      setName(user.name || "");
      setUsername(user.username || "");
      setBio(user.bio || "");
      setAccountPrivacy(user.accountPrivacy || "SOLO");
      setUsernameStatus(null);
      setErrorMsg("");
    }, 0);
    return () => clearTimeout(tid);
  }, [open, user]);

  useEffect(() => {
    if (!open || !user) return undefined;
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
    }, 320);
    return () => {
      clearTimeout(tid);
      ctrl.abort();
    };
  }, [open, user, username]);

  if (!open || !user) return null;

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
        onSaved?.(json.user);
      }
    } catch (err) {
      setErrorMsg(err?.message || L("تعذّر تحديث الصورة.", "Failed to update photo."));
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErrorMsg("");
    const prevUsername = user.username;
    const cleanUsername = username.trim().replace(/^@+/, "").toLowerCase();

    setSaving(true);
    try {
      const res = await fetch("/api/community/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          username: cleanUsername || undefined,
          bio: bio.trim(),
          accountPrivacy,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.error === "USERNAME_TAKEN") {
          setErrorMsg(L("اسم المستخدم هذا محجوز بالفعل.", "This username is already taken."));
        } else if (json.error === "INVALID_USERNAME") {
          setErrorMsg(
            L(
              "استخدم 3 إلى 24 حرفاً إنجليزياً صغيراً أو أرقام أو _.",
              "Use 3 to 24 lowercase English letters, numbers, or _.",
            ),
          );
        } else {
          setErrorMsg(L("تعذّر حفظ التغييرات.", "Failed to save changes."));
        }
        return;
      }

      await refreshUser(json.user);
      onSaved?.(json.user);
      onClose();

      if (json.user?.username && json.user.username !== prevUsername) {
        router.replace(`/community/u/${encodeURIComponent(json.user.username)}`);
      }
    } finally {
      setSaving(false);
    }
  }

  const activePrivacy = PRIVACY_ROWS.find((r) => r.key === accountPrivacy);

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[3px] flex items-center justify-center p-4"
    >
      <form
        dir={isAr ? "rtl" : "ltr"}
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[520px] rounded-[24px] border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
          >
            {L("إلغاء", "Cancel")}
          </button>
          <h2 className="text-sm font-bold">{L("تعديل الملف الشخصي", "Edit Profile")}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={L("إغلاق", "Close")}
            className="h-7 w-7 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Threads Grouped Form Surface */}
        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Name + Avatar Row (Exact Threads Signature) */}
          <div className="flex items-start justify-between gap-4 pb-4 border-b border-[var(--border)]">
            <div className="flex-1 space-y-1">
              <label className="block text-xs font-bold">{L("الاسم", "Name")}</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                placeholder={L("اسمك الظاهر", "Display name")}
                className="w-full bg-transparent text-sm outline-none placeholder:text-[var(--text-subtle)]"
              />
            </div>

            <div className="relative shrink-0">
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
                  <span className="absolute inset-0 rounded-full bg-black/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center text-white">
                    <Camera className="h-4 w-4" />
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* @username Row */}
          <div className="pb-4 border-b border-[var(--border)] space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold">{L("اسم المستخدم", "Username")}</label>
              {usernameStatus === "checking" && (
                <SkeletonText inline local className="text-[11px]" width="3.25rem" />
              )}
              {usernameStatus === "available" && (
                <span className="text-[11px] text-emerald-500 inline-flex items-center gap-0.5">
                  <Check className="h-3 w-3" /> {L("متاح", "Available")}
                </span>
              )}
              {usernameStatus === "taken" && (
                <span className="text-[11px] text-red-500">{L("محجوز", "Taken")}</span>
              )}
              {usernameStatus === "invalid" && (
                <span className="text-[11px] text-red-500">
                  {L("3-24 حرف إنجليزي/أرقام/_", "3-24 letters/numbers/_")}
                </span>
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
                  if (!clean || clean === (user.username || "").toLowerCase()) {
                    setUsernameStatus(null);
                  }
                }}
                maxLength={24}
                placeholder="username"
                className="w-full bg-transparent outline-none placeholder:text-[var(--text-subtle)]"
              />
            </div>
          </div>

          {/* Bio Row */}
          <div className="pb-4 border-b border-[var(--border)] space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold">{L("النبذة التعريفية", "Bio")}</label>
              <span className="text-[11px] text-[var(--text-subtle)] tabular-nums">
                {bio.length}/240
              </span>
            </div>
            <textarea
              rows={2}
              maxLength={240}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder={L("+ اكتب نبذة مختصرة عنك…", "+ Write a short bio…")}
              className="w-full bg-transparent text-sm outline-none resize-none placeholder:text-[var(--text-subtle)]"
            />
          </div>

          {/* Compact Threads Segmented Privacy Row */}
          <div className="space-y-2.5">
            <div className="text-xs font-bold">
              {L("خصوصية الملف الشخصي", "Profile Privacy")}
            </div>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[var(--bg)] border border-[var(--border)]">
              {PRIVACY_ROWS.map(({ key, label, labelEn, Icon }) => {
                const selected = accountPrivacy === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setAccountPrivacy(key)}
                    className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition cursor-pointer ${
                      selected
                        ? "bg-[var(--surface)] text-[var(--text)] shadow-xs border border-[var(--border)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text)]"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{isAr ? label : labelEn}</span>
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
              {isAr ? activePrivacy?.desc : activePrivacy?.descEn}
            </p>
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
              {errorMsg}
            </div>
          )}

          {/* Full-width Threads Primary Submit */}
          <button
            type="submit"
            disabled={saving || usernameStatus === "taken" || usernameStatus === "invalid"}
            aria-busy={saving || undefined}
            className="nosha-skeleton-btn w-full rounded-xl bg-[var(--text)] text-[var(--bg)] py-2.5 text-sm font-bold hover:opacity-90 disabled:opacity-50 transition cursor-pointer"
          >
            {L("تم", "Done")}
          </button>
        </div>
      </form>
    </div>
  );
}
