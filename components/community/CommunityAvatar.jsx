"use client";

import { useState } from "react";
import { useApp } from "@/components/providers/AppProviders.jsx";

/**
 * Renders a community user's avatar strictly via `/api/community/avatar/[userId]`
 * (reusing `User.image` asset:<uuid> without ever exposing private storage URLs).
 */
export default function CommunityAvatar({
  user,
  size = 36,
  className = "",
}) {
  const { lang } = useApp();
  const [imgError, setImgError] = useState(false);
  const name = user?.name || user?.username || (lang === "ar" ? "؟" : "?");
  const initial = Array.from(name.trim())[0]?.toUpperCase() || (lang === "ar" ? "ن" : "N");
  const src =
    !imgError && (user?.avatarUrl || (user?.image && user?.id ? `/api/community/avatar/${encodeURIComponent(user.id)}` : null));

  const style = { width: `${size}px`, height: `${size}px` };

  if (src) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        src={src}
        alt={name}
        width={size}
        height={size}
        style={style}
        onError={() => setImgError(true)}
        className={`rounded-full object-cover shrink-0 border border-[var(--border)] bg-[var(--surface-muted)] ${className}`}
      />
    );
  }

  return (
    <span
      style={style}
      aria-hidden="true"
      className={`inline-flex items-center justify-center rounded-full shrink-0 bg-[var(--accent-soft)] text-[var(--accent)] font-semibold border border-[var(--border)] select-none ${className}`}
    >
      <span style={{ fontSize: Math.max(11, Math.round(size * 0.4)) }}>{initial}</span>
    </span>
  );
}
