"use client";

export default function LanguageToggleButton({ lang, onToggle }) {
  return (
    <div
      role="group"
      aria-label="Language"
      className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-0.5 text-xs font-medium"
    >
      <button
        type="button"
        onClick={() => onToggle("ar")}
        aria-pressed={lang === "ar"}
        className={`rounded-md px-2.5 py-1 transition-colors cursor-pointer min-h-[30px] ${
          lang === "ar"
            ? "bg-[var(--accent)] text-white shadow-xs"
            : "text-[var(--text-muted)] hover:text-[var(--text)]"
        }`}
      >
        عربي
      </button>
      <button
        type="button"
        onClick={() => onToggle("en")}
        aria-pressed={lang === "en"}
        className={`rounded-md px-2.5 py-1 transition-colors cursor-pointer min-h-[30px] ${
          lang === "en"
            ? "bg-[var(--accent)] text-white shadow-xs"
            : "text-[var(--text-muted)] hover:text-[var(--text)]"
        }`}
      >
        EN
      </button>
    </div>
  );
}
