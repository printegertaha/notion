"use client";

import { useEffect, useState } from "react";
import { resolveAssetUrl } from "@/lib/storage/uploader.js";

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

  useEffect(() => {
    if (!assetId || assetUrlCache.has(assetId)) return undefined;
    let active = true;
    resolveAssetUrl(assetId)
      .then((res) => {
        if (!res?.url) return;
        assetUrlCache.set(assetId, res.url);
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

  if (assetId) {
    const resolvedUrl = assetUrlCache.get(assetId) || urlsByAsset[assetId] || "";
    if (resolvedUrl) {
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={resolvedUrl}
          alt=""
          className={`object-cover shrink-0 ${imgClassName}`}
        />
      );
    }
    return fallback;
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
