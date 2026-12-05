"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";

const IDLE_TIMEOUT_MS = 2 * 60 * 1000; // Pause polling after 2 minutes of inactivity

/**
 * Zero-WebSocket smart polling for unread messages & notifications.
 * - `mode === "workspace"`: 90 seconds (ultra-low overhead in calm study mode)
 * - `mode === "community"`: 25 seconds
 * Automatically pauses when tab is hidden or user is idle > 2 minutes.
 */
export function useSmartUnreadPolling({ enabled = true, mode = "workspace" } = {}) {
  const [isActive, setIsActive] = useState(true);

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return undefined;

    let idleTimer = setTimeout(() => setIsActive(false), IDLE_TIMEOUT_MS);

    const markActive = () => {
      setIsActive(true);
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => setIsActive(false), IDLE_TIMEOUT_MS);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        markActive();
      } else {
        setIsActive(false);
      }
    };

    window.addEventListener("pointerdown", markActive, { passive: true });
    window.addEventListener("keydown", markActive, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      clearTimeout(idleTimer);
      window.removeEventListener("pointerdown", markActive);
      window.removeEventListener("keydown", markActive);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled]);

  const intervalMs = mode === "community" ? 25_000 : 90_000;

  return useQuery({
    queryKey: communityQueryKeys.unreadSummary(),
    enabled: Boolean(enabled),
    staleTime: Math.min(20_000, intervalMs),
    refetchInterval: isActive ? intervalMs : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const res = await fetch("/api/community/unread-summary", {
        cache: "no-store",
      });
      if (!res.ok) {
        return {
          unreadNotifications: 0,
          unreadMessages: 0,
          pendingFollowRequests: 0,
          totalUnread: 0,
        };
      }
      return res.json();
    },
  });
}
