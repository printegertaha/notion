"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";

function detectActiveMention(text, cursorPos) {
  if (typeof text !== "string" || cursorPos == null) return null;
  const before = text.slice(0, cursorPos);
  const match = before.match(/(^|[\s([{\u200B-\u200F])@([a-zA-Z0-9_]{0,24})$/);
  if (!match) return null;
  const query = match[2] || "";
  const atIndex = before.length - query.length - 1;
  return { query, start: atIndex, end: cursorPos };
}

/**
 * Textarea with smart `@username` mention suggestions (eligible non-SOLO Media users only).
 */
export default function MentionTextarea({
  value,
  onChange,
  placeholder = "",
  rows = 2,
  maxLength = 2000,
  disabled = false,
  autoFocus = false,
  className = "",
  onKeyDown,
}) {
  const textareaRef = useRef(null);
  const containerRef = useRef(null);

  const [activeMention, setActiveMention] = useState(null);
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [dismissed, setDismissed] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const mentionQuery = activeMention?.query ?? null;

  useEffect(() => {
    if (mentionQuery === null) return undefined;
    const timer = setTimeout(() => {
      setDebouncedQuery(mentionQuery);
    }, 180);
    return () => clearTimeout(timer);
  }, [mentionQuery]);

  useEffect(() => {
    if (!activeMention || dismissed) return undefined;
    const onOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setDismissed(true);
      }
    };
    document.addEventListener("pointerdown", onOutside);
    return () => document.removeEventListener("pointerdown", onOutside);
  }, [activeMention, dismissed]);

  const isDropdownActive = Boolean(activeMention && !dismissed);
  const activeDebouncedQuery = activeMention ? debouncedQuery : "";

  const { data, isFetching } = useQuery({
    queryKey: communityQueryKeys.mentionSuggestions(activeDebouncedQuery),
    enabled: isDropdownActive && !disabled,
    staleTime: 15_000,
    queryFn: async () => {
      const res = await fetch(
        `/api/community/mentions?q=${encodeURIComponent(activeDebouncedQuery)}`,
        { cache: "no-store" },
      );
      if (!res.ok) return { users: [] };
      return res.json();
    },
  });

  const suggestions = data?.users || [];

  function syncMentionFromTarget(target) {
    const pos = target?.selectionStart ?? target?.value?.length ?? 0;
    const detected = detectActiveMention(target?.value || "", pos);
    setActiveMention(detected);
    setDismissed(false);
    setSelectedIndex(0);
  }

  function applySuggestion(suggestedUser) {
    if (!activeMention || !suggestedUser?.username) return;
    const current = String(value || "");
    const before = current.slice(0, activeMention.start);
    const after = current.slice(activeMention.end);
    const insertion = `@${suggestedUser.username} `;
    const nextValue = `${before}${insertion}${after}`;
    onChange?.(nextValue);
    setActiveMention(null);
    setDismissed(true);
    setSelectedIndex(0);

    const nextCursor = before.length + insertion.length;
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      }
    });
  }

  function handleKeyDown(e) {
    if (isDropdownActive && suggestions.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((idx) => (idx + 1) % suggestions.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((idx) => (idx - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const picked = suggestions[selectedIndex] || suggestions[0];
        if (picked) applySuggestion(picked);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setDismissed(true);
        return;
      }
    }
    onKeyDown?.(e);
  }

  return (
    <div ref={containerRef} className="relative flex-1 min-w-0">
      <textarea
        ref={textareaRef}
        rows={rows}
        maxLength={maxLength}
        disabled={disabled}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => {
          onChange?.(e.target.value);
          syncMentionFromTarget(e.target);
        }}
        onClick={(e) => syncMentionFromTarget(e.currentTarget)}
        onKeyUp={(e) => {
          if (
            e.key === "ArrowLeft" ||
            e.key === "ArrowRight" ||
            e.key === "Home" ||
            e.key === "End"
          ) {
            syncMentionFromTarget(e.currentTarget);
          }
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className={className}
      />

      {isDropdownActive && (suggestions.length > 0 || isFetching) && (
        <div
          role="listbox"
          aria-label="اقتراحات الإشارة"
          className="absolute bottom-full mb-1.5 start-0 z-40 w-full max-w-xs rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-xl overflow-hidden"
        >
          {isFetching && suggestions.length === 0 ? (
            <div className="px-3 py-2 text-[11px] text-[var(--text-muted)]">
              جاري البحث عن الحسابات…
            </div>
          ) : (
            <div className="max-h-52 overflow-y-auto divide-y divide-[var(--border)]/60">
              {suggestions.map((u, idx) => {
                const isSelected = idx === selectedIndex;
                return (
                  <button
                    key={u.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applySuggestion(u);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-start text-xs transition cursor-pointer ${
                      isSelected
                        ? "bg-[var(--accent-soft)] text-[var(--text)]"
                        : "hover:bg-[var(--surface-hover)] text-[var(--text)]"
                    }`}
                  >
                    <CommunityAvatar user={u} size={26} />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold truncate">{u.name || "مستخدم"}</div>
                      <div dir="ltr" className="text-[11px] text-[var(--text-subtle)] truncate">
                        @{u.username}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
