"use client";

import { useEffect, useState } from "react";
import { resolveAssetUrl } from "@/lib/storage/uploader.js";
import { SkeletonBox, SkeletonImage } from "@/components/common/Skeleton.jsx";

const assetUrlCache = new Map();

/**
 * Renders either an uploaded image icon (`type === "asset"`) or an emoji icon (`value`),
 * falling back to `fallback` while asset URLs resolve or when no icon is set.
 */
export default function PageIcon({
  icon,
  imgClassName = "h-4 w-4 rounded-[3px]",
  emojiClassName = "text-[15px] leading-none",
  fallback = null,
}) {
  const assetId = icon?.type === "asset" && icon.assetId ? icon.assetId : null;
  const [urlsByAsset, setUrlsByAsset] = useState({});
  const [failedAssets, setFailedAssets] = useState({});

  useEffect(() => {
    if (!assetId || assetUrlCache.has(assetId)) return undefined;
    let active = true;
    resolveAssetUrl(assetId)
      .then((res) => {
        if (!res?.url) {
          if (active) setFailedAssets((prev) => ({ ...prev, [assetId]: true }));
          return;
        }
        assetUrlCache.set(assetId, res.url);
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

  if (assetId && !failedAssets[assetId]) {
    const resolvedUrl = assetUrlCache.get(assetId) || urlsByAsset[assetId] || "";
    if (resolvedUrl) {
      return (
        <SkeletonImage
          src={resolvedUrl}
          alt=""
          local
          onError={() => setFailedAssets((prev) => ({ ...prev, [assetId]: true }))}
          wrapperClassName={`shrink-0 ${imgClassName}`}
          className="w-full h-full object-cover"
        />
      );
    }
    return <SkeletonBox local className={`shrink-0 ${imgClassName}`} />;
  }

  if (icon?.value) {
    return (
      <span className={`shrink-0 select-none ${emojiClassName}`}>
        {icon.value}
      </span>
    );
  }

  return fallback;
}
