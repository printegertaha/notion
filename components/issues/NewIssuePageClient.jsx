"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Bug,
  ImagePlus,
  Send,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { useMediaStatus } from "@/components/community/MediaStatusContext.jsx";
import { SkeletonBox } from "@/components/common/Skeleton.jsx";
import { MAX_ISSUE_IMAGES } from "@/lib/moderation/constants.js";
import { ALLOWED_IMAGE_MIMES, getMaxUploadSizeBytes } from "@/lib/storage/config.js";
import {
  clearIssueDraft,
  deleteIssueDraftImage,
  loadIssueDraft,
  saveIssueDraftImage,
  saveIssueDraftMeta,
} from "@/lib/local/issueDraftDb.js";

async function uploadImageAssetDirect(file, isAr = true) {
  const mimeType = String(file.type || "").trim().toLowerCase();
  if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
    throw new Error(
      isAr
        ? "نوع الصورة غير مدعوم. يُسمح فقط بـ PNG / JPEG / WebP / GIF / AVIF."
        : "Unsupported image format. Only PNG / JPEG / WebP / GIF / AVIF are allowed.",
    );
  }

  const maxBytes = getMaxUploadSizeBytes();
  if (file.size <= 0 || file.size > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new Error(
      isAr
        ? `حجم الصورة يتجاوز الحد المسموح (${maxMb} ميجابايت).`
        : `Image size exceeds the allowed limit (${maxMb} MB).`,
    );
  }

  const assetId = crypto.randomUUID();
  const urlRes = await fetch("/api/assets/upload-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      assetId,
      kind: "image",
      fileName: file.name || `screenshot-${Date.now()}.png`,
      mimeType,
      size: file.size,
    }),
  });
  const urlJson = await urlRes.json().catch(() => ({}));
  if (!urlRes.ok || !urlJson?.signedUrl) {
    if (urlRes.status === 401) {
      throw new Error(
        isAr
          ? "انتهت جلستك أو لم يتم التحقق من تسجيل الدخول — أعد تحديث الصفحة أو سجّل دخولك."
          : "Your session has expired or could not be verified — please refresh the page or sign in again.",
      );
    }
    if (urlJson?.error === "SUPABASE_STORAGE_NOT_CONFIGURED") {
      throw new Error(
        isAr
          ? "خدمة رفع الصور غير مُعدّة على الخادم حالياً."
          : "Image upload service is not currently configured on the server.",
      );
    }
    if (urlJson?.error === "FILE_TOO_LARGE") {
      throw new Error(
        isAr ? "حجم الصورة أكبر من الحد المسموح." : "Image size exceeds the allowed limit.",
      );
    }
    if (urlJson?.error === "RATE_LIMITED") {
      throw new Error(
        isAr
          ? "تم تجاوز حد الرفع مؤقتاً، حاول بعد دقيقة."
          : "Upload rate limit exceeded temporarily. Please try again in a minute.",
      );
    }
    throw new Error(
      isAr
        ? "تعذّر تجهيز رابط رفع الصورة. حاول مرة أخرى."
        : "Failed to prepare image upload link. Please try again.",
    );
  }

  const putRes = await fetch(urlJson.signedUrl, {
    method: "PUT",
    headers: { "Content-Type": mimeType },
    body: file,
  });
  if (!putRes.ok) {
    throw new Error(
      isAr ? "فشل رفع الصورة إلى التخزين." : "Failed to upload image to storage.",
    );
  }

  const confirmRes = await fetch("/api/assets/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ assetId, kind: "image" }),
  });
  if (!confirmRes.ok) {
    throw new Error(
      isAr
        ? "فشل التحقق من صحة الصورة المرفوعة."
        : "Failed to verify the uploaded image.",
    );
  }

  return assetId;
}

export default function NewIssuePageClient() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, authReady, lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);
  const BackArrow = isAr ? ArrowRight : ArrowLeft;
  const { status: mediaStatus } = useMediaStatus();

  const formId = useId();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  // Store { id, file, previewUrl } in state so URL is created once and revoked on exit
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [dragOver, setDragOver] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadStepText, setUploadStepText] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const fileInputRef = useRef(null);
  const selectedFilesRef = useRef(selectedFiles);
  const hydratedRef = useRef(false);

  useEffect(() => {
    selectedFilesRef.current = selectedFiles;
  }, [selectedFiles]);

  const revokeAllPreviewUrls = useCallback((items) => {
    for (const item of items || []) {
      if (item?.previewUrl) {
        try {
          URL.revokeObjectURL(item.previewUrl);
        } catch {
          // ignore
        }
      }
    }
  }, []);

  // Hydrate draft & images from IndexedDB once on mount; revoke ObjectURLs on unmount
  useEffect(() => {
    let active = true;
    loadIssueDraft().then((draft) => {
      if (!active) return;
      hydratedRef.current = true;
      setTitle(draft.title || "");
      setDescription(draft.description || "");

      // Deduplicate by image id cleanly so StrictMode or double-mount never duplicates
      const seen = new Set();
      const hydratedFiles = [];
      for (const img of (draft.images || []).slice(0, MAX_ISSUE_IMAGES)) {
        if (!img?.id || seen.has(img.id)) continue;
        seen.add(img.id);
        const fileObj =
          img.blob instanceof File
            ? img.blob
            : new File([img.blob], img.name || "screenshot.png", {
                type: img.type || "image/png",
              });
        hydratedFiles.push({
          id: img.id,
          file: fileObj,
          previewUrl: URL.createObjectURL(fileObj),
        });
      }

      setSelectedFiles((prev) => {
        revokeAllPreviewUrls(prev);
        return hydratedFiles;
      });
    });

    return () => {
      active = false;
      revokeAllPreviewUrls(selectedFilesRef.current);
    };
  }, [revokeAllPreviewUrls]);

  // Persist title/description draft to IndexedDB
  useEffect(() => {
    if (!hydratedRef.current) return undefined;
    const tid = setTimeout(() => {
      void saveIssueDraftMeta({ title, description });
    }, 200);
    return () => clearTimeout(tid);
  }, [description, title]);

  const addFiles = useCallback(
    (incomingFileList) => {
      setErrorMsg("");
      const files = Array.from(incomingFileList || []);
      if (files.length === 0) return;

      const currentFiles = selectedFilesRef.current || [];
      if (currentFiles.length >= MAX_ISSUE_IMAGES) {
        setErrorMsg(
          isAr
            ? `الحد الأقصى للصور هو ${MAX_ISSUE_IMAGES} صور فقط.`
            : `Maximum of ${MAX_ISSUE_IMAGES} images allowed.`,
        );
        return;
      }

      const maxBytes = getMaxUploadSizeBytes();
      const maxMb = Math.round(maxBytes / (1024 * 1024));
      const added = [];
      let skippedReason = "";

      for (const file of files) {
        if (currentFiles.length + added.length >= MAX_ISSUE_IMAGES) {
          skippedReason = isAr
            ? `تم قبول أول ${MAX_ISSUE_IMAGES} صور فقط (الحد الأقصى).`
            : `Only the first ${MAX_ISSUE_IMAGES} images were accepted (maximum limit).`;
          break;
        }
        const mime = String(file.type || "").toLowerCase();
        if (!ALLOWED_IMAGE_MIMES.has(mime)) {
          skippedReason = isAr
            ? "بعض الملفات ليست صوراً مدعومة (PNG / JPG / WebP / GIF / AVIF)."
            : "Some files are not supported images (PNG / JPG / WebP / GIF / AVIF).";
          continue;
        }
        if (file.size <= 0 || file.size > maxBytes) {
          skippedReason = isAr
            ? `تجاوزت إحدى الصور الحد المسموح (${maxMb} ميجابايت).`
            : `One of the images exceeds the allowed limit (${maxMb} MB).`;
          continue;
        }
        const id = crypto.randomUUID();
        const previewUrl = URL.createObjectURL(file);
        added.push({ id, file, previewUrl });
      }

      if (skippedReason) setErrorMsg(skippedReason);
      if (added.length === 0) return;

      setSelectedFiles((prev) => [...prev, ...added].slice(0, MAX_ISSUE_IMAGES));
      for (const item of added) {
        void saveIssueDraftImage({ id: item.id, file: item.file });
      }
    },
    [isAr],
  );

  function removeFile(id) {
    setSelectedFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.previewUrl) {
        try {
          URL.revokeObjectURL(target.previewUrl);
        } catch {
          // ignore
        }
      }
      return prev.filter((f) => f.id !== id);
    });
    void deleteIssueDraftImage(id);
  }

  function handlePaste(e) {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedImages = [];
    for (const item of items) {
      if (item.type?.startsWith("image/")) {
        const f = item.getAsFile();
        if (f) pastedImages.push(f);
      }
    }
    if (pastedImages.length > 0) {
      e.preventDefault();
      addFiles(pastedImages);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErrorMsg("");

    if (!user) {
      router.push("/login?next=/community/issues/new");
      return;
    }

    if (title.trim().length < 3) {
      setErrorMsg(
        L(
          "اكتب عنواناً مختصراً للمشكلة (3 أحرف على الأقل).",
          "Write a brief title for the issue (at least 3 characters).",
        ),
      );
      return;
    }
    if (description.trim().length < 5) {
      setErrorMsg(
        L(
          "اشرح المشكلة بالتفصيل (5 أحرف على الأقل).",
          "Describe the issue in detail (at least 5 characters).",
        ),
      );
      return;
    }

    setSubmitting(true);
    try {
      const assetIds = [];
      for (let i = 0; i < selectedFiles.length; i += 1) {
        setUploadStepText(`${i + 1}/${selectedFiles.length}`);
        const assetId = await uploadImageAssetDirect(selectedFiles[i].file, isAr);
        assetIds.push(assetId);
      }

      setUploadStepText("");
      const res = await fetch("/api/community/issues", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          assetIds,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401 || json.error === "UNAUTHORIZED") {
          setErrorMsg(
            L(
              "انتهت جلستك — يرجى تحديث الصفحة أو إعادة تسجيل الدخول.",
              "Your session expired — please refresh the page or sign in again.",
            ),
          );
        } else if (json.error === "ISSUE_BANNED") {
          setErrorMsg(
            L(
              "حسابك محظور حالياً من كتابة مشاكل جديدة.",
              "Your account is currently banned from submitting new issues.",
            ),
          );
        } else if (json.error === "MEDIA_READ_ONLY") {
          setErrorMsg(
            L(
              "حسابك في وضع التصفح فقط في الميديا.",
              "Your account is in read-only mode in the community.",
            ),
          );
        } else if (json.error === "MEDIA_BANNED") {
          setErrorMsg(
            L(
              "حسابك محظور من الدخول للميديا.",
              "Your account is banned from accessing the community.",
            ),
          );
        } else if (json.error === "RATE_LIMITED") {
          setErrorMsg(
            L(
              "أرسلت عدداً كبيراً من البلاغات مؤقتاً، حاول بعد قليل.",
              "You have submitted too many reports recently. Please try again shortly.",
            ),
          );
        } else if (json.error === "INVALID_ISSUE_IMAGES") {
          setErrorMsg(
            L(
              "تعذّر ربط إحدى الصور المرفوعة. أعد اختيارها وحاول مجدداً.",
              "Failed to attach one of the uploaded images. Please reselect it and try again.",
            ),
          );
        } else if (json.error === "VALIDATION_ERROR") {
          setErrorMsg(
            L(
              "تأكد من كتابة عنوان (3 أحرف+) ووصف واضح (5 أحرف+).",
              "Please enter a title (3+ characters) and a clear description (5+ characters).",
            ),
          );
        } else {
          setErrorMsg(
            L(
              "تعذّر حفظ المشكلة حالياً. حاول مرة أخرى.",
              "Could not save the issue right now. Please try again.",
            ),
          );
        }
        return;
      }

      revokeAllPreviewUrls(selectedFilesRef.current);
      setSelectedFiles([]);
      setTitle("");
      setDescription("");
      await clearIssueDraft();
      queryClient.invalidateQueries({ queryKey: ["community", "issues"] });
      router.push("/community/issues");
    } catch (err) {
      setErrorMsg(
        err?.message ||
          L("حدث خطأ أثناء إرسال المشكلة.", "An error occurred while submitting the issue."),
      );
    } finally {
      setSubmitting(false);
      setUploadStepText("");
    }
  }

  const canCreateIssue = mediaStatus ? mediaStatus.canCreateIssue !== false : true;

  if (authReady && !user) {
    return (
      <div className="sm:rounded-[28px] sm:border border-[var(--border)] bg-[var(--surface)] p-8 text-center space-y-3">
        <Bug className="h-8 w-8 mx-auto text-amber-500" />
        <h1 className="text-base font-bold">
          {L("سجّل دخولك للإبلاغ عن مشكلة", "Sign in to report an issue")}
        </h1>
        <p className="text-xs text-[var(--text-muted)]">
          {L(
            "يمكنك تصفح المشاكل المنشورة بدون تسجيل، أو تسجيل الدخول لإرسال مشكلة جديدة.",
            "You can browse published issues without signing in, or sign in to submit a new issue.",
          )}
        </p>
        <div className="flex items-center justify-center gap-2 pt-1">
          <Link
            href="/community/issues"
            className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-semibold hover:bg-[var(--surface-hover)]"
          >
            {L("العودة للمشاكل", "Back to issues")}
          </Link>
          <Link
            href="/login?next=/community/issues/new"
            className="rounded-xl bg-[var(--accent)] text-white px-4 py-2 text-xs font-semibold"
          >
            {L("تسجيل الدخول", "Sign in")}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="sm:rounded-[28px] sm:border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
      {/* Page Header */}
      <div className="px-5 py-4 border-b border-[var(--border)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link
            href="/community/issues"
            aria-label={L("العودة لعرض المشاكل", "Back to issues")}
            className="h-9 w-9 rounded-xl border border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--surface-hover)] flex items-center justify-center text-[var(--text)] shrink-0 transition"
          >
            <BackArrow className="h-4 w-4" />
          </Link>
          <div className="min-w-0">
            <h1 className="text-sm sm:text-base font-bold truncate">
              {L("الإبلاغ عن مشكلة في الموقع", "Report a Site Issue")}
            </h1>
            <p className="text-[11px] text-[var(--text-muted)] truncate">
              {isAr
                ? `اكتب تفاصيل المشكلة بحرية وأرفق حتى ${MAX_ISSUE_IMAGES} صور إسكرين شوت`
                : `Describe the issue freely and attach up to ${MAX_ISSUE_IMAGES} screenshots`}
            </p>
          </div>
        </div>
      </div>

      {!canCreateIssue ? (
        <div className="p-6 text-center space-y-3">
          <p className="text-sm font-bold text-amber-600 dark:text-amber-400">
            {L(
              "حسابك مقيد حالياً من تسجيل مشاكل جديدة",
              "Your account is currently restricted from submitting new issues",
            )}
          </p>
          <Link
            href="/community/issues"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-semibold hover:bg-[var(--surface-hover)]"
          >
            <BackArrow className="h-3.5 w-3.5" />
            <span>{L("العودة لعرض المشاكل", "Back to issues")}</span>
          </Link>
        </div>
      ) : (
        <form
          id={formId}
          onSubmit={handleSubmit}
          onPaste={handlePaste}
          className="p-5 sm:p-6 space-y-4"
        >
          {/* Title */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="issue-title" className="text-xs font-bold text-[var(--text)]">
                {L("عنوان المشكلة", "Issue title")}
              </label>
              <span className="text-[11px] text-[var(--text-subtle)] tabular-nums">
                {title.length} / 180
              </span>
            </div>
            <input
              id="issue-title"
              type="text"
              autoFocus
              maxLength={180}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={L(
                "مثال: زر التصدير لا يستجيب على الهاتف",
                "e.g., Export button is unresponsive on mobile",
              )}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)] transition"
            />
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="issue-desc" className="text-xs font-bold text-[var(--text)]">
                {L("تفاصيل المشكلة", "Issue details")}
              </label>
              <span className="text-[11px] text-[var(--text-subtle)] tabular-nums">
                {description.length} / 5000
              </span>
            </div>
            <textarea
              id="issue-desc"
              rows={6}
              maxLength={5000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={L(
                "اشرح ماذا حدث وفي أي صفحة… (يمكنك أيضاً لصق إسكرين شوت مباشرة بـ Ctrl+V)",
                "Explain what happened and on which page… (You can also paste a screenshot directly with Ctrl+V)",
              )}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm leading-relaxed outline-none focus:border-[var(--accent)] resize-y min-h-[140px] transition"
            />
          </div>

          {/* Screenshots Uploader (Max 5) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[var(--text)]">
                {L("إسكرين شوت للتوضيح والإثبات (اختياري)", "Screenshots for clarity (optional)")}
              </span>
              <span className="text-[11px] font-semibold text-[var(--text-muted)] tabular-nums">
                {selectedFiles.length} / {MAX_ISSUE_IMAGES}
              </span>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = "";
              }}
              className="hidden"
            />

            {selectedFiles.length < MAX_ISSUE_IMAGES && (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  addFiles(e.dataTransfer?.files);
                }}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`rounded-xl border border-dashed px-4 py-3 flex items-center gap-3 cursor-pointer transition ${
                  dragOver
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]/50"
                    : "border-[var(--border-strong)] bg-[var(--bg)]/60 hover:border-[var(--accent)] hover:bg-[var(--surface-hover)]/40"
                }`}
              >
                <div className="h-9 w-9 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                  <UploadCloud className="h-4 w-4" />
                </div>
                <div className="min-w-0 text-start">
                  <p className="text-xs font-semibold text-[var(--text)] truncate">
                    {L(
                      "اختر صوراً أو اسحبها هنا (أو الصق بـ Ctrl+V)",
                      "Choose images or drag them here (or paste with Ctrl+V)",
                    )}
                  </p>
                  <p className="text-[11px] text-[var(--text-subtle)]">
                    {isAr
                      ? `حد أقصى ${MAX_ISSUE_IMAGES} صور · PNG, JPG, WebP, GIF`
                      : `Up to ${MAX_ISSUE_IMAGES} images · PNG, JPG, WebP, GIF`}
                  </p>
                </div>
              </div>
            )}

            {selectedFiles.length > 0 && (
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5">
                {selectedFiles.map((item, idx) => (
                  <div
                    key={item.id}
                    className="relative group aspect-square rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--surface-muted)]"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={item.previewUrl}
                      alt={isAr ? `معاينة ${idx + 1}` : `Preview ${idx + 1}`}
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => removeFile(item.id)}
                      aria-label={isAr ? `حذف الصورة ${idx + 1}` : `Remove image ${idx + 1}`}
                      className="absolute top-1.5 end-1.5 h-6 w-6 rounded-full bg-black/75 hover:bg-red-600 text-white flex items-center justify-center cursor-pointer transition"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                {selectedFiles.length < MAX_ISSUE_IMAGES && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => fileInputRef.current?.click()}
                    className="aspect-square rounded-xl border border-dashed border-[var(--border-strong)] hover:border-[var(--accent)] flex flex-col items-center justify-center gap-1 text-[var(--text-muted)] hover:text-[var(--accent)] cursor-pointer transition"
                  >
                    <ImagePlus className="h-4 w-4" />
                    <span className="text-[10px] font-medium">{L("إضافة", "Add")}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-500 leading-relaxed">
              {errorMsg}
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--border)]">
            <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-2 min-w-0">
              {submitting && (
                <div className="flex items-center gap-2 min-w-0" role="progressbar" aria-label={L("تقدم النشر", "Publish progress")}>
                  <SkeletonBox local className="h-2 w-24 sm:w-28 rounded-full shrink-0" />
                  {uploadStepText && (
                    <span dir="ltr" className="text-[10.5px] tabular-nums text-[var(--text-subtle)] shrink-0">
                      {uploadStepText}
                    </span>
                  )}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Link
                href="/community/issues"
                className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition"
              >
                {L("رجوع للمشاكل", "Back to issues")}
              </Link>
              <button
                type="submit"
                disabled={submitting}
                aria-busy={submitting || undefined}
                className="nosha-skeleton-btn inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] text-white px-5 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer transition"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{L("نشر المشكلة", "Publish issue")}</span>
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
