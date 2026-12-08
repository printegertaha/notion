"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { LogOut, X } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";

/**
 * Confirmation modal shown before signing out of the user's account.
 */
export default function SignOutConfirmModal({ open, onClose, onConfirm }) {
  const { t } = useApp();
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !submitting) {
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open, submitting]);

  if (!open || typeof document === "undefined") return null;

  async function handleConfirm() {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onConfirm?.();
    } finally {
      setSubmitting(false);
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="signout-confirm-title"
      onClick={() => {
        if (!submitting) onClose?.();
      }}
      className="fixed inset-0 z-[170] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[390px] rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-5 text-[var(--text)] shadow-[var(--shadow-popover)] space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="h-9 w-9 shrink-0 rounded-[8px] bg-[var(--danger-soft)] text-[var(--danger)] flex items-center justify-center">
              <LogOut className="h-4 w-4" />
            </span>
            <h2
              id="signout-confirm-title"
              className="text-[15px] font-semibold tracking-tight"
            >
              {t.settings.confirmSignOutTitle}
            </h2>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={() => onClose?.()}
            aria-label={t.common.close}
            className="h-7 w-7 flex items-center justify-center rounded-[5px] text-[var(--text-subtle)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] disabled:opacity-50 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-2.5">
          <p className="text-[13px] text-[var(--text)] leading-relaxed">
            {t.settings.confirmSignOutBody}
          </p>
          <p className="rounded-[8px] border border-[var(--border)] bg-[var(--sidebar-bg)] px-3 py-2 text-[12px] text-[var(--text-muted)] leading-relaxed">
            {t.settings.signOutVaultNote}
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={submitting}
            onClick={() => onClose?.()}
            className="h-[34px] rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg)] px-3.5 text-[12.5px] font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] disabled:opacity-50 cursor-pointer transition-colors"
          >
            {t.common.cancel}
          </button>
          <button
            type="button"
            disabled={submitting}
            aria-busy={submitting || undefined}
            onClick={() => void handleConfirm()}
            className="nosha-skeleton-btn h-[34px] rounded-[7px] bg-[var(--danger)] px-4 text-[12.5px] font-medium text-white hover:opacity-90 disabled:opacity-60 cursor-pointer transition-opacity"
          >
            {t.settings.signOut}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
