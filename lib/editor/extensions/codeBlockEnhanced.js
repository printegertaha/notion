import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import {
  ReactNodeViewRenderer,
  NodeViewWrapper,
  NodeViewContent,
} from "@tiptap/react";
import { all, createLowlight } from "lowlight";
import { Check, ChevronDown, Copy, Search, WrapText } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export const noshaLowlight = createLowlight(all);

// Register jsx alias explicitly so ```jsx code blocks in fixtures/cloudinary.md highlight cleanly
try {
  noshaLowlight.registerAlias({ javascript: ["jsx", "mjs", "cjs"] });
} catch {
  // ignore if already registered
}

const LANGUAGES = [
  { id: "plaintext", label: "Plain text" },
  { id: "javascript", label: "JavaScript" },
  { id: "jsx", label: "JSX" },
  { id: "typescript", label: "TypeScript" },
  { id: "python", label: "Python" },
  { id: "bash", label: "Bash" },
  { id: "json", label: "JSON" },
  { id: "html", label: "HTML" },
  { id: "css", label: "CSS" },
  { id: "sql", label: "SQL" },
  { id: "markdown", label: "Markdown" },
  { id: "yaml", label: "YAML" },
  { id: "c", label: "C" },
  { id: "cpp", label: "C++" },
  { id: "csharp", label: "C#" },
  { id: "java", label: "Java" },
  { id: "go", label: "Go" },
  { id: "rust", label: "Rust" },
  { id: "php", label: "PHP" },
  { id: "dart", label: "Dart" },
  { id: "kotlin", label: "Kotlin" },
  { id: "swift", label: "Swift" },
  { id: "dockerfile", label: "Docker" },
  { id: "graphql", label: "GraphQL" },
];

function getLanguageLabel(langId) {
  const found = LANGUAGES.find((l) => l.id === langId);
  if (found) return found.label;
  return langId ? langId.charAt(0).toUpperCase() + langId.slice(1) : "Plain text";
}

function CodeBlockComponent({ node, updateAttributes }) {
  const [copied, setCopied] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [langQuery, setLangQuery] = useState("");
  const menuRef = useRef(null);

  const language = node.attrs.language || "plaintext";
  const wrap = Boolean(node.attrs.wrap);

  // Code blocks are ALWAYS LTR & left-aligned by default unless manually overridden from the block menu
  const effectiveDir = node.attrs.manualDir
    ? node.attrs.direction === "rtl"
      ? "rtl"
      : "ltr"
    : "ltr";
  const effectiveAlign = node.attrs.manualDir
    ? node.attrs.alignment || "left"
    : "left";

  useEffect(() => {
    if (!langMenuOpen) return;
    const onPointerDown = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setLangMenuOpen(false);
        setLangQuery("");
      }
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setLangMenuOpen(false);
        setLangQuery("");
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [langMenuOpen]);

  function handleCopy() {
    const text = node.textContent || "";
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  const q = langQuery.trim().toLowerCase();
  const filteredLanguages = LANGUAGES.filter(
    (l) => !q || l.label.toLowerCase().includes(q) || l.id.includes(q),
  );

  return (
    <NodeViewWrapper
      data-block-id={node.attrs.id || undefined}
      id={node.attrs.id ? `block-${node.attrs.id}` : undefined}
      dir={effectiveDir}
      data-align={effectiveAlign}
      data-indent={node.attrs.indent > 0 ? String(node.attrs.indent) : undefined}
      className="nosha-code-block group relative my-2 rounded-[4px] bg-[var(--code-bg)] text-[var(--code-text)]"
    >
      {/* Top-left Notion Language Trigger (always physical left) */}
      <div
        ref={menuRef}
        contentEditable={false}
        dir="ltr"
        className="absolute top-2 left-3 z-20 select-none"
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setLangMenuOpen((o) => !o);
          }}
          className="inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[12px] text-[var(--text-subtle)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
        >
          <span>{getLanguageLabel(language)}</span>
          <ChevronDown className="h-3 w-3 opacity-70" />
        </button>

        {langMenuOpen && (
          <div
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute top-7 left-0 z-50 w-[200px] rounded-[8px] bg-[var(--surface)] shadow-[var(--shadow-popover)] p-1 text-[13px] text-[var(--text)]"
          >
            <div className="flex items-center gap-1.5 px-2 py-1 border-b border-[var(--border)] mb-1">
              <Search className="h-3.5 w-3.5 text-[var(--text-subtle)] shrink-0" />
              <input
                type="text"
                autoFocus
                value={langQuery}
                onChange={(e) => setLangQuery(e.target.value)}
                placeholder="Search language..."
                className="w-full bg-transparent text-[12px] outline-none placeholder:text-[var(--text-subtle)]"
              />
            </div>
            <div className="max-h-[210px] overflow-y-auto space-y-0.5">
              {filteredLanguages.map((lang) => (
                <button
                  key={lang.id}
                  type="button"
                  onClick={() => {
                    updateAttributes({ language: lang.id });
                    setLangMenuOpen(false);
                    setLangQuery("");
                  }}
                  className={`w-full flex items-center justify-between rounded-[5px] px-2 py-1 text-left text-[12px] cursor-pointer ${
                    language === lang.id
                      ? "bg-[var(--surface-active)] font-medium text-[var(--text)]"
                      : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                  }`}
                >
                  <span>{lang.label}</span>
                  {language === lang.id && (
                    <Check className="h-3 w-3 text-[var(--accent)]" />
                  )}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Top-right Notion Floating Action Pill (Copy + Wrap, always physical right) */}
      <div
        contentEditable={false}
        dir="ltr"
        className="absolute top-2 right-2.5 z-20 flex items-center gap-0.5 rounded-[5px] bg-[var(--surface)]/95 shadow-[var(--shadow-popover)] p-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 transition-opacity select-none"
      >
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded-[4px] px-2 py-1 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
          title="Copy code"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-500" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>

        <span className="h-3.5 w-px bg-[var(--border)]" />

        <button
          type="button"
          onClick={() => updateAttributes({ wrap: !wrap })}
          className={`inline-flex items-center justify-center rounded-[4px] p-1 cursor-pointer transition-colors ${
            wrap
              ? "bg-[var(--accent-soft)] text-[var(--accent)]"
              : "text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]"
          }`}
          title="Wrap code"
          aria-pressed={wrap}
        >
          <WrapText className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Unified Notion Code Surface */}
      <pre
        dir={effectiveDir}
        style={{ textAlign: effectiveAlign }}
        className={`nosha-code-pre m-0 px-6 pt-10 pb-6 text-[13.5px] leading-[1.55] font-editor-mono ${
          wrap
            ? "whitespace-pre-wrap break-words"
            : "whitespace-pre overflow-x-auto"
        }`}
      >
        <NodeViewContent as="code" className={`language-${language}`} />
      </pre>
    </NodeViewWrapper>
  );
}

export const CodeBlockEnhanced = CodeBlockLowlight.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      wrap: {
        default: false,
      },
    };
  },
  addCommands() {
    return {
      ...this.parent?.(),
      setCodeBlock:
        (attributes) =>
        ({ commands }) =>
          commands.setNode(this.name, {
            direction: "ltr",
            alignment: "left",
            manualDir: false,
            ...attributes,
          }),
      toggleCodeBlock:
        (attributes) =>
        ({ commands }) =>
          commands.toggleNode(this.name, "paragraph", {
            direction: "ltr",
            alignment: "left",
            manualDir: false,
            ...attributes,
          }),
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockComponent);
  },
}).configure({
  lowlight: noshaLowlight,
  defaultLanguage: "plaintext",
});
