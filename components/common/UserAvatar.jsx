"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { resolveAssetUrl } from "@/lib/storage/uploader.js";

const avatarUrlCache = new Map();

/**
 * Displays a user's uploaded profile image (`asset:<id>`) or instant `previewUrl`,
 * falling back smoothly to the circular initial badge.
 */
export default function UserAvatar({
  user,
  previewUrl = "",
  sizeClass = "h-5 w-5",
  textClass = "text-[10px]",
}) {
  const { lang } = useApp();
  const assetId =
    user?.image && typeof user.image === "string" && user.image.startsWith("asset:")
      ? user.image.slice(6)
      : null;
  const [urlsByAsset, setUrlsByAsset] = useState({});

  useEffect(() => {
    if (!assetId || avatarUrlCache.has(assetId)) return undefined;
    let active = true;
    resolveAssetUrl(assetId)
      .then((res) => {
        if (!res?.url) return;
        avatarUrlCache.set(assetId, res.url);
        if (active) {
          setUrlsByAsset((prev) =>
            prev[assetId] === res.url ? prev : { ...prev, [assetId]: res.url },
          );
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [assetId]);

  const resolvedUrl =
    previewUrl || (assetId ? avatarUrlCache.get(assetId) || urlsByAsset[assetId] || "" : "");

  if (resolvedUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={resolvedUrl}
        alt={user?.name || "Profile"}
        className={`${sizeClass} rounded-full object-cover shrink-0 border border-[var(--border)]`}
      />
    );
  }

  const initial = (user?.name?.trim()?.[0] || (lang === "ar" ? "ن" : "N")).toUpperCase();
  return (
    <span
      className={`${sizeClass} rounded-full bg-[var(--accent)] text-white flex items-center justify-center ${textClass} font-semibold shrink-0`}
    >
      {initial}
    </span>
  );
}
