"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { resolveAssetUrl } from "@/lib/storage/uploader.js";
import { SkeletonCircle, SkeletonImage } from "@/components/common/Skeleton.jsx";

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
  const [failedAssets, setFailedAssets] = useState({});

  useEffect(() => {
    if (!assetId || avatarUrlCache.has(assetId)) return undefined;
    let active = true;
    resolveAssetUrl(assetId)
      .then((res) => {
        if (!res?.url) {
          if (active) setFailedAssets((prev) => ({ ...prev, [assetId]: true }));
          return;
        }
        avatarUrlCache.set(assetId, res.url);
        if (active) {
          setUrlsByAsset((prev) =>
            prev[assetId] === res.url ? prev : { ...prev, [assetId]: res.url },
          );
        }
      })
      .catch(() => {
        if (active) setFailedAssets((prev) => ({ ...prev, [assetId]: true }));
      });
    return () => {
      active = false;
    };
  }, [assetId]);

  const resolvedUrl =
    previewUrl || (assetId ? avatarUrlCache.get(assetId) || urlsByAsset[assetId] || "" : "");

  if (resolvedUrl && !failedAssets[assetId]) {
    return (
      <SkeletonImage
        src={resolvedUrl}
        alt={user?.name || "Profile"}
        local
        onError={() => {
          if (assetId) setFailedAssets((prev) => ({ ...prev, [assetId]: true }));
        }}
        wrapperClassName={`${sizeClass} rounded-full shrink-0 border border-[var(--border)]`}
        skeletonClassName="rounded-full"
        className="w-full h-full object-cover"
      />
    );
  }

  if (assetId && !failedAssets[assetId]) {
    return <SkeletonCircle local className={`${sizeClass} border border-[var(--border)]`} />;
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
