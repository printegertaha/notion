"use client";

import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";

/**
 * Accessible native <dialog> modal wrapper following Modern Web Guidance:
 * - Uses native showModal() top layer, Esc dismissal, and focus return automatically
 * - Uses closedby="any" for declarative light-dismiss with pointer-rect fallback for Safari
 * - Never sets unconditional `display` on <dialog> and never locks body overflow
 */
export default function NativeDialog({
  open,
  onClose,
  title,
  subtitle = null,
  maxWidthClass = "max-w-lg",
  maxHeightClass = "max-h-[88dvh]",
  centeredHeader = false,
  backdropVariant = "default",
  bodyClassName = "",
  footerClassName = "",
  lightDismiss = true,
  hideHeader = false,
  headerActions = null,
  footer = null,
  children,
}) {
  const { lang } = useApp();
  const isAr = lang === "ar";
  const dialogRef = useRef(null);
  const pressedOutsideRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const titleId = useId();

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        try {
          dialog.showModal();
        } catch {
          // ignore if already open
        }
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;

    const handleClose = () => {
      dialog.returnValue = "";
      onCloseRef.current?.();
    };

    const handleCancel = (e) => {
      if (!lightDismiss) {
        e.preventDefault();
      }
    };

    dialog.addEventListener("close", handleClose);
    dialog.addEventListener("cancel", handleCancel);

    // Fallback light-dismiss for browsers without native HTMLDialogElement.prototype.closedBy (e.g. Safari)
    const supportsClosedBy =
      typeof HTMLDialogElement !== "undefined" &&
      "closedBy" in HTMLDialogElement.prototype;

    const isOutsideRect = (e) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    const handlePointerDown = (e) => {
      if (!lightDismiss || supportsClosedBy) return;
      pressedOutsideRef.current = isOutsideRect(e);
    };

    const handlePointerUp = (e) => {
      if (!lightDismiss || supportsClosedBy) return;
      if (pressedOutsideRef.current && isOutsideRect(e)) {
        dialog.close();
      }
      pressedOutsideRef.current = false;
    };

    dialog.addEventListener("pointerdown", handlePointerDown);
    dialog.addEventListener("pointerup", handlePointerUp);

    return () => {
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("cancel", handleCancel);
      dialog.removeEventListener("pointerdown", handlePointerDown);
      dialog.removeEventListener("pointerup", handlePointerUp);
    };
  }, [lightDismiss]);

  const dialogProps = lightDismiss ? { closedby: "any" } : { closedby: "closerequest" };
  const backdropClass = backdropVariant === "focus" ? "nosha-dialog-focus" : "";

  return (
    <dialog
      ref={dialogRef}
      {...dialogProps}
      aria-labelledby={hideHeader ? undefined : titleId}
      aria-label={hideHeader ? title || (isAr ? "نافذة" : "Dialog") : undefined}
      dir={isAr ? "rtl" : "ltr"}
      className={`nosha-dialog ${backdropClass} w-[calc(100vw-2rem)] ${maxWidthClass} rounded-[22px] border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-2xl p-0 overflow-hidden`}
    >
      {open && (
        <div className={`flex flex-col ${maxHeightClass}`}>
          {!hideHeader &&
            (centeredHeader ? (
              <div className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-[var(--border)] bg-[var(--surface)]">
                <div className="w-9 shrink-0 flex items-center justify-start">
                  {headerActions}
                </div>
                <div className="min-w-0 flex-1 text-center">
                  <h1 id={titleId} className="text-sm sm:text-[15.5px] font-bold truncate">
                    {title}
                  </h1>
                  {subtitle && (
                    <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                      {subtitle}
                    </p>
                  )}
                </div>
                <div className="w-9 shrink-0 flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => dialogRef.current?.close()}
                    aria-label={isAr ? "إغلاق" : "Close"}
                    className="h-9 w-9 rounded-full bg-[var(--surface-muted)] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="shrink-0 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--border)] bg-[var(--surface)]">
                <div className="min-w-0">
                  <h1 id={titleId} className="text-sm sm:text-[15px] font-bold truncate">
                    {title}
                  </h1>
                  {subtitle && (
                    <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                      {subtitle}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {headerActions}
                  <button
                    type="button"
                    onClick={() => dialogRef.current?.close()}
                    aria-label={isAr ? "إغلاق" : "Close"}
                    className="h-8 w-8 rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          <div className={`overflow-y-auto overscroll-contain flex-1 ${bodyClassName}`}>
            {children}
          </div>
          {footer && (
            <div
              className={`shrink-0 border-t border-[var(--border)] bg-[var(--surface)] ${
                footerClassName || "px-5 py-3"
              }`}
            >
              {footer}
            </div>
          )}
        </div>
      )}
    </dialog>
  );
}
