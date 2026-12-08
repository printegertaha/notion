"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, SlidersHorizontal, Trash2, User } from "lucide-react";
import AppShell from "@/components/shell/AppShell.jsx";
import UserAvatar from "@/components/common/UserAvatar.jsx";
import SignOutConfirmModal from "@/components/common/SignOutConfirmModal.jsx";
import { useApp } from "@/components/providers/AppProviders.jsx";
import LanguageToggleButton from "@/components/auth/LanguageToggleButton.jsx";
import {
  apiChangePassword,
  apiUpdatePreferences,
} from "@/lib/auth/authClient.js";
import { changePasswordSchema } from "@/lib/auth/schemas.js";
import { ALLOWED_IMAGE_MIMES } from "@/lib/storage/config.js";
import { queueAndUploadAsset } from "@/lib/storage/uploader.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import { SkeletonCircle } from "@/components/common/Skeleton.jsx";

export default function SettingsView() {
  const router = useRouter();
  const {
    user,
    refreshUser,
    signOutUser,
    lang,
    setLang,
    theme,
    setTheme,
    t,
  } = useApp();

  const [activeTab, setActiveTab] = useState("settings"); // 'settings' | 'account'
  const [name, setName] = useState(user?.name || "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [pwErrors, setPwErrors] = useState({});
  const [pwStatus, setPwStatus] = useState({ type: "", text: "" });
  const [savingName, setSavingName] = useState(false);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState("");
  const [savingPhoto, setSavingPhoto] = useState(false);
  const [photoStatus, setPhotoStatus] = useState({ type: "", text: "" });
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);

  async function handlePhotoUpload(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !user?.id) return;

    const mime = String(file.type || "").trim().toLowerCase();
    if (!ALLOWED_IMAGE_MIMES.has(mime)) {
      setPhotoStatus({ type: "error", text: t.settings.photoInvalidType });
      return;
    }

    setPhotoStatus({ type: "", text: "" });
    setSavingPhoto(true);
    try {
      const up = await queueAndUploadAsset(user.id, file, { kind: "image" });
      setAvatarPreviewUrl(up.previewUrl);
      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        await syncEngine.uploadPendingAssets(user.id).catch(() => {});
      }
      const res = await apiUpdatePreferences({ image: `asset:${up.assetId}` });
      if (!res.ok || !res.data?.user) {
        setPhotoStatus({ type: "error", text: t.settings.photoError });
        return;
      }
      await refreshUser(res.data.user);
      setPhotoStatus({ type: "success", text: t.settings.photoSaved });
    } catch {
      setPhotoStatus({ type: "error", text: t.settings.photoError });
    } finally {
      setSavingPhoto(false);
    }
  }

  async function handleRemovePhoto() {
    if (!user?.id) return;
    setPhotoStatus({ type: "", text: "" });
    setSavingPhoto(true);
    try {
      const res = await apiUpdatePreferences({ image: null });
      if (!res.ok || !res.data?.user) {
        setPhotoStatus({ type: "error", text: t.settings.photoError });
        return;
      }
      setAvatarPreviewUrl("");
      await refreshUser(res.data.user);
      setPhotoStatus({ type: "success", text: t.settings.photoRemoved });
    } catch {
      setPhotoStatus({ type: "error", text: t.settings.photoError });
    } finally {
      setSavingPhoto(false);
    }
  }

  async function saveName(e) {
    e.preventDefault();
    if (!name.trim()) return;
    setSavingName(true);
    const res = await apiUpdatePreferences({ name: name.trim() });
    if (res.ok && res.data?.user) {
      await refreshUser(res.data.user);
    }
    setSavingName(false);
  }

  async function handleUpdatePassword(e) {
    e.preventDefault();
    setPwStatus({ type: "", text: "" });
    const parsed = changePasswordSchema.safeParse({
      currentPassword,
      newPassword,
      confirmNewPassword,
    });
    if (!parsed.success) {
      setPwErrors(parsed.error.flatten().fieldErrors);
      return;
    }
    setPwErrors({});
    const res = await apiChangePassword({
      currentPassword,
      newPassword,
      confirmNewPassword,
    });
    if (!res.ok) {
      setPwStatus({
        type: "error",
        text:
          t.auth.errors[res.data?.error] ||
          t.auth.errors.CURRENT_PASSWORD_INVALID,
      });
      return;
    }
    setCurrentPassword("");
    setNewPassword("");
    setConfirmNewPassword("");
    setPwStatus({ type: "success", text: t.settings.passwordUpdated });
  }

  const appearance = user?.editorAppearance || {
    font: "default",
    smallText: false,
    fullWidth: false,
  };

  async function updateAppearance(patch) {
    const res = await apiUpdatePreferences({
      editorAppearance: { ...appearance, ...patch },
    });
    if (res.ok && res.data?.user) {
      await refreshUser(res.data.user);
    }
  }

  const navItems = [
    { id: "settings", label: t.settings.mySettings, Icon: SlidersHorizontal },
    { id: "account", label: t.settings.myAccount, Icon: User },
  ];

  return (
    <AppShell hideTopbar>
      <div className="min-h-screen flex flex-col md:flex-row">
        {/* Notion Settings Rail */}
        <aside className="md:w-[220px] shrink-0 bg-[var(--sidebar-bg)] border-b md:border-b-0 md:border-e border-[var(--border)] px-3 pt-12 md:pt-8 pb-3 md:pb-6">
          <div className="px-2 pb-2 text-[11px] font-medium text-[var(--text-subtle)]">
            {t.settings.title}
          </div>
          <div className="flex md:flex-col gap-1">
            {navItems.map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`flex items-center gap-2 rounded-[6px] px-2.5 h-[32px] text-[14px] cursor-pointer transition-colors ${
                    active
                      ? "bg-[var(--surface-active)] text-[var(--text)] font-medium"
                      : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Settings Content Pane */}
        <div className="flex-1 min-w-0 px-6 sm:px-10 py-8 md:py-10 max-w-[700px]">
          {activeTab === "settings" ? (
            <div className="space-y-6">
              <h1 className="text-[18px] font-semibold pb-3 border-b border-[var(--border)]">
                {t.settings.mySettings}
              </h1>

              {/* Appearance */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-[var(--border)]">
                <div>
                  <div className="text-[14px] font-medium">
                    {t.settings.themeSection}
                  </div>
                  <div className="text-xs text-[var(--text-muted)] mt-0.5">
                    {t.settings.appearanceDesc}
                  </div>
                </div>
                <select
                  aria-label={t.settings.themeSection}
                  value={theme}
                  onChange={(e) => setTheme(e.target.value)}
                  className="rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-[13px] outline-none focus:border-[var(--accent)] cursor-pointer"
                >
                  <option value="light">{t.settings.themeLight}</option>
                  <option value="dark">{t.settings.themeDark}</option>
                  <option value="system">{t.settings.themeSystem}</option>
                </select>
              </div>

              {/* Language & Direction */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-[var(--border)]">
                <div>
                  <div className="text-[14px] font-medium">
                    {t.settings.languageSection}
                  </div>
                  <div className="text-xs text-[var(--text-muted)] mt-0.5">
                    {t.settings.languageDesc}
                  </div>
                </div>
                <LanguageToggleButton lang={lang} onToggle={setLang} />
              </div>

              {/* Default Editor Appearance */}
              <div className="space-y-4 pb-6 border-b border-[var(--border)]">
                <div>
                  <div className="text-[14px] font-medium">
                    {t.settings.editorSection}
                  </div>
                  <div className="text-xs text-[var(--text-muted)] mt-0.5">
                    {t.settings.editorDesc}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 max-w-sm text-xs">
                  {[
                    { key: "default", label: t.page.fontDefault, cls: "" },
                    { key: "serif", label: t.page.fontSerif, cls: "font-editor-serif" },
                    { key: "mono", label: t.page.fontMono, cls: "font-editor-mono" },
                  ].map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => updateAppearance({ font: f.key })}
                      className={`rounded-[6px] border py-2 px-3 flex flex-col items-center gap-0.5 cursor-pointer transition-colors ${
                        appearance.font === f.key
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                          : "border-[var(--border-strong)] bg-[var(--bg)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      <span className={`text-base font-semibold ${f.cls}`}>Ag</span>
                      <span>{f.label}</span>
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap gap-6 pt-1 text-[13px]">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(appearance.smallText)}
                      onChange={(e) =>
                        updateAppearance({ smallText: e.target.checked })
                      }
                      className="accent-[var(--accent)]"
                    />
                    <span>{t.page.smallText}</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(appearance.fullWidth)}
                      onChange={(e) =>
                        updateAppearance({ fullWidth: e.target.checked })
                      }
                      className="accent-[var(--accent)]"
                    />
                    <span>{t.page.fullWidth}</span>
                  </label>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              <h1 className="text-[18px] font-semibold pb-3 border-b border-[var(--border)]">
                {t.settings.myAccount}
              </h1>

              {/* Profile Photo (Add / Change / Remove) */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-4 pb-6 border-b border-[var(--border)]">
                <div className="relative h-16 w-16 shrink-0">
                  <UserAvatar
                    user={user}
                    previewUrl={avatarPreviewUrl}
                    sizeClass="h-16 w-16"
                    textClass="text-xl"
                  />
                  {savingPhoto && (
                    <SkeletonCircle local className="h-16 w-16 absolute inset-0" />
                  )}
                </div>
                <div className="space-y-2 flex-1 min-w-0">
                  <div className="text-[14px] font-medium">
                    {t.settings.profilePhoto}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      aria-busy={savingPhoto || undefined}
                      className={`nosha-skeleton-btn inline-flex items-center gap-1.5 h-[32px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg)] hover:bg-[var(--surface-hover)] px-3 text-[13px] font-medium cursor-pointer transition-colors ${
                        savingPhoto ? "pointer-events-none" : ""
                      }`}
                    >
                      <ImagePlus className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                      <span>
                        {user?.image || avatarPreviewUrl
                          ? t.settings.changePhoto
                          : t.settings.addPhoto}
                      </span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                        disabled={savingPhoto}
                        onChange={handlePhotoUpload}
                        className="hidden"
                      />
                    </label>
                    {(user?.image || avatarPreviewUrl) && (
                      <button
                        type="button"
                        disabled={savingPhoto}
                        aria-busy={savingPhoto || undefined}
                        onClick={handleRemovePhoto}
                        className="nosha-skeleton-btn inline-flex items-center gap-1.5 h-[32px] rounded-[6px] border border-[var(--danger)]/35 text-[var(--danger)] hover:bg-[var(--danger-soft)] px-3 text-[13px] font-medium cursor-pointer transition-colors disabled:opacity-60"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>{t.settings.removePhoto}</span>
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-[var(--text-subtle)]">
                    {t.settings.photoHint}
                  </p>
                  {photoStatus.text && (
                    <p
                      className={`text-xs ${
                        photoStatus.type === "error"
                          ? "text-[var(--danger)]"
                          : "text-emerald-600"
                      }`}
                    >
                      {photoStatus.text}
                    </p>
                  )}
                </div>
              </div>

              {/* Profile Name */}
              <form
                onSubmit={saveName}
                className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-6 border-b border-[var(--border)]"
              >
                <div className="flex-1 space-y-1.5">
                  <label className="block text-xs font-medium text-[var(--text-muted)]">
                    {t.settings.currentName}
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full max-w-sm h-[34px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-[14px] outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingName}
                  aria-busy={savingName || undefined}
                  className="nosha-skeleton-btn h-[34px] rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] px-3.5 text-[13px] font-medium text-white cursor-pointer"
                >
                  {t.common.save}
                </button>
              </form>

              {/* Real Email / Phone (NEVER synthetic .invalid email) */}
              {(user?.hasRealEmail && user?.email) || user?.phone ? (
                <div className="space-y-2 pb-6 border-b border-[var(--border)] text-[14px]">
                  {user?.hasRealEmail && user?.email && (
                    <div>
                      <span className="text-[var(--text-muted)]">
                        {t.settings.currentEmail}:{" "}
                      </span>
                      <span dir="ltr" className="font-mono text-[13px]">
                        {user.email}
                      </span>
                    </div>
                  )}
                  {user?.phone && (
                    <div>
                      <span className="text-[var(--text-muted)]">
                        {t.settings.currentPhone}:{" "}
                      </span>
                      <span dir="ltr" className="font-mono text-[13px]">
                        {user.phone}
                      </span>
                    </div>
                  )}
                </div>
              ) : null}

              {/* Change Password */}
              <form
                onSubmit={handleUpdatePassword}
                className="space-y-3 pb-6 border-b border-[var(--border)] max-w-sm"
              >
                <h2 className="text-[14px] font-medium">
                  {t.settings.changePasswordTitle}
                </h2>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder={t.settings.currentPassword}
                  className="w-full h-[34px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-[13px] outline-none focus:border-[var(--accent)]"
                />
                {pwErrors.currentPassword?.[0] && (
                  <p className="text-xs text-[var(--danger)]">
                    {t.auth.errors[pwErrors.currentPassword[0]]}
                  </p>
                )}
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder={t.settings.newPassword}
                  className="w-full h-[34px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-[13px] outline-none focus:border-[var(--accent)]"
                />
                {pwErrors.newPassword?.[0] && (
                  <p className="text-xs text-[var(--danger)]">
                    {t.auth.errors[pwErrors.newPassword[0]]}
                  </p>
                )}
                <input
                  type="password"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  placeholder={t.settings.confirmNewPassword}
                  className="w-full h-[34px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-[13px] outline-none focus:border-[var(--accent)]"
                />
                {pwErrors.confirmNewPassword?.[0] && (
                  <p className="text-xs text-[var(--danger)]">
                    {t.auth.errors[pwErrors.confirmNewPassword[0]]}
                  </p>
                )}

                {pwStatus.text && (
                  <p
                    className={`text-xs ${
                      pwStatus.type === "error"
                        ? "text-[var(--danger)]"
                        : "text-emerald-600"
                    }`}
                  >
                    {pwStatus.text}
                  </p>
                )}

                <button
                  type="submit"
                  className="h-[34px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg)] px-3.5 text-[13px] font-medium hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  {t.settings.updatePassword}
                </button>
              </form>

              {/* Sign Out */}
              <div className="space-y-2">
                <p className="text-xs text-[var(--text-muted)]">
                  {t.settings.signOutVaultNote}
                </p>
                <button
                  type="button"
                  onClick={() => setSignOutConfirmOpen(true)}
                  className="h-[34px] rounded-[6px] border border-[var(--danger)]/40 text-[var(--danger)] hover:bg-[var(--danger-soft)] px-3.5 text-[13px] font-medium cursor-pointer"
                >
                  {t.settings.signOut}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <SignOutConfirmModal
        open={signOutConfirmOpen}
        onClose={() => setSignOutConfirmOpen(false)}
        onConfirm={async () => {
          await signOutUser();
          router.replace("/login");
        }}
      />
    </AppShell>
  );
}
