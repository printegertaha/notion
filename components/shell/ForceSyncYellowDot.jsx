"use client";

import { useApp } from "@/components/providers/AppProviders.jsx";

/**
 * Renders ONLY the small yellow dot for Ctrl+S until Server ACK.
 * No text, no toast, no regular auto-save indicator.
 */
export default function ForceSyncYellowDot() {
  const { yellowDotVisible } = useApp();
  if (!yellowDotVisible) return null;

  return (
    <div
      aria-label="Syncing changes"
      className="fixed bottom-4 end-4 z-[100] h-2.5 w-2.5 rounded-full bg-amber-400 shadow-sm ring-2 ring-amber-200/70 pointer-events-none"
    />
  );
}
