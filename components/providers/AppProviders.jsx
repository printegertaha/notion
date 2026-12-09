"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { getDictionary } from "@/lib/i18n/dictionaries.js";
import { apiGetMe, apiSignOut, apiUpdatePreferences } from "@/lib/auth/authClient.js";
import {
  getVaultSession,
  lockVaultOnLogout,
  requestPersistentStorage,
  saveVaultSession,
} from "@/lib/local/vault.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import { matchesActiveColorShadeDigit } from "@/lib/editor/textColors.js";
import { clearAssetUrlCaches } from "@/lib/storage/uploader.js";
import { clearCommunityCache } from "@/lib/local/communityCache.js";
import QueryProvider from "@/components/providers/QueryProvider.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import { performRedo, performUndo } from "@/lib/local/undoManager.js";
import ContextMenuProvider from "@/components/contextMenu/ContextMenuProvider.jsx";

const AppContext = createContext(null);

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProviders");
  return ctx;
}

function writeCookie(name, value) {
  if (typeof document === "undefined") return;
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`;
}

export default function AppProviders({
  children,
  initialLang = "ar",
  initialTheme = "system",
  initialUser = null,
}) {
  const [lang, setLangState] = useState(initialLang === "en" ? "en" : "ar");
  const [theme, setThemeState] = useState(
    ["light", "dark", "system"].includes(initialTheme) ? initialTheme : "system",
  );
  const [user, setUser] = useState(initialUser);
  const [authReady, setAuthReady] = useState(Boolean(initialUser));
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [yellowDotVisible, setYellowDotVisible] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [inPageSearchOpen, setInPageSearchOpen] = useState(false);
  const [importExportOpen, setImportExportOpen] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [conflicts, setConflicts] = useState([]);
  const [popupStack, setPopupStack] = useState([]);
  const popupZCounterRef = useRef(1);
  const popupOriginRef = useRef(null);
  const userRef = useRef(user);
  const langRef = useRef(lang);
  const themeRef = useRef(theme);
  const bootedKeyRef = useRef(null);
  const refreshInFlightRef = useRef(null);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  const t = useMemo(() => getDictionary(lang), [lang]);

  const applyThemeToDom = useCallback((nextTheme) => {
    if (typeof document === "undefined") return;
    const meta = document.querySelector('meta[name="color-scheme"]');
    const content =
      nextTheme === "light"
        ? "light"
        : nextTheme === "dark"
          ? "dark"
          : "light dark";
    if (meta) meta.setAttribute("content", content);
    document.documentElement.dataset.theme = nextTheme;
    try {
      window.localStorage.setItem("nosha_theme_pref", nextTheme);
    } catch {
      // ignore
    }
  }, []);

  const setLang = useCallback((nextLang) => {
    const normalized = nextLang === "en" ? "en" : "ar";
    langRef.current = normalized;
    setLangState(normalized);
    if (typeof document !== "undefined") {
      document.documentElement.lang = normalized;
      document.documentElement.dir = normalized === "ar" ? "rtl" : "ltr";
      writeCookie("nosha_lang", normalized);
      try {
        window.localStorage.setItem("nosha_lang_pref", normalized);
      } catch {
        // ignore
      }
    }
    if (userRef.current) {
      apiUpdatePreferences({ preferredLang: normalized }).catch(() => {});
    }
  }, []);

  const setTheme = useCallback(
    (nextTheme) => {
      const normalized = ["light", "dark", "system"].includes(nextTheme)
        ? nextTheme
        : "system";
      themeRef.current = normalized;
      setThemeState(normalized);
      applyThemeToDom(normalized);
      writeCookie("nosha_theme", normalized);
      if (userRef.current) {
        apiUpdatePreferences({ preferredTheme: normalized }).catch(() => {});
      }
    },
    [applyThemeToDom],
  );

  const refreshUser = useCallback(
    async (knownUser = null) => {
      if (knownUser) {
        userRef.current = knownUser;
        setUser(knownUser);
        setAuthReady(true);
        await saveVaultSession(knownUser);
        syncEngine.start(knownUser.id);
        return knownUser;
      }

      if (refreshInFlightRef.current) {
        return refreshInFlightRef.current;
      }

      const promise = (async () => {
        const serverUser = await apiGetMe().catch(() => null);
        if (serverUser) {
          userRef.current = serverUser;
          setUser(serverUser);
          setAuthReady(true);
          await saveVaultSession(serverUser);
          if (serverUser.preferredLang && serverUser.preferredLang !== langRef.current) {
            setLang(serverUser.preferredLang);
          }
          if (serverUser.preferredTheme && serverUser.preferredTheme !== themeRef.current) {
            setTheme(serverUser.preferredTheme);
          }
          syncEngine.start(serverUser.id);
          return serverUser;
        }

        // Offline fallback: hydrate active vault user so closing/reopening tab offline works
        const vaultUser = await getVaultSession();
        if (vaultUser) {
          userRef.current = vaultUser;
          setUser(vaultUser);
          setAuthReady(true);
          syncEngine.start(vaultUser.id);
          return vaultUser;
        }

        userRef.current = null;
        setUser(null);
        setAuthReady(true);
        syncEngine.stop();
        return null;
      })().finally(() => {
        refreshInFlightRef.current = null;
      });

      refreshInFlightRef.current = promise;
      return promise;
    },
    [setLang, setTheme],
  );

  const signOutUser = useCallback(async () => {
    await apiSignOut().catch(() => {});
    await lockVaultOnLogout();
    clearAssetUrlCaches();
    clearCommunityCache().catch(() => {});
    if (typeof navigator !== "undefined" && navigator.serviceWorker?.controller) {
      navigator.serviceWorker.controller.postMessage({ type: "CLEAR_USER_CACHE" });
    }
    syncEngine.stop();
    setUser(null);
    setInboxOpen(false);
    popupOriginRef.current = null;
    setPopupStack([]);
  }, []);

  const refreshConflicts = useCallback(async (uid) => {
    const db = getLocalDb();
    if (!db || !uid) {
      setConflicts([]);
      return;
    }
    const list = await db.conflicts.where("userId").equals(uid).toArray();
    setConflicts(list);
  }, []);

  const initialUserId = initialUser?.id || null;

  useEffect(() => {
    const bootKey = initialUserId || "__anon__";
    if (bootedKeyRef.current === bootKey) return undefined;

    requestPersistentStorage();
    const tid = setTimeout(() => {
      if (bootedKeyRef.current === bootKey) return;
      bootedKeyRef.current = bootKey;
      if (initialUser) {
        saveVaultSession(initialUser);
        syncEngine.start(initialUser.id);
        void refreshConflicts(initialUser.id);
        if (typeof navigator === "undefined" || navigator.onLine !== false) {
          void refreshUser();
        }
      } else {
        void refreshUser();
      }
    }, 0);
    return () => clearTimeout(tid);
  }, [initialUser, initialUserId, refreshConflicts, refreshUser]);

  useEffect(() => {
    applyThemeToDom(theme);
  }, [applyThemeToDom, theme]);

  // Ensure every browser/device has a persistent device ID cookie for device tracking & moderation
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (!document.cookie.includes("nosha_did=")) {
      const id =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `dev_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
      document.cookie = `nosha_did=${encodeURIComponent(id)}; path=/; max-age=63072000; samesite=lax`;
    }
  }, []);

  useEffect(() => {
    const updateOnline = () => {
      setIsOffline(typeof navigator !== "undefined" && !navigator.onLine);
    };
    updateOnline();
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, []);

  useEffect(() => {
    const unsub = syncEngine.subscribe((snap) => {
      setYellowDotVisible(Boolean(snap.yellowDotVisible));
      const evType = snap.event?.type;
      if (
        (evType === "conflict" ||
          evType === "conflict_resolved" ||
          evType === "bootstrapped") &&
        user?.id
      ) {
        refreshConflicts(user.id);
      }
    });
    return unsub;
  }, [refreshConflicts, user?.id]);

  const closeTopPopup = useCallback(() => {
    setPopupStack((prev) => {
      if (prev.length === 0) return prev;
      let topIdx = 0;
      let topZ = prev[0]?.zOrder ?? 0;
      for (let i = 1; i < prev.length; i++) {
        const z = prev[i]?.zOrder ?? 0;
        if (z >= topZ) {
          topZ = z;
          topIdx = i;
        }
      }
      if (prev[topIdx]?.isLocked) {
        return prev;
      }
      const next = prev.filter((_, idx) => idx !== topIdx);
      if (next.length === 0) popupOriginRef.current = null;
      return next;
    });
  }, []);

  // Global Keyboard Shortcuts using KeyboardEvent.code (works on Arabic & English keyboards)
  // NOTE: Ctrl+L is explicitly forbidden and NEVER bound.
  useEffect(() => {
    const onKeyDown = (e) => {
      // Yield Alt+1..9 / Ctrl+Alt+1..9 while an editor color-shade chord is active
      if (matchesActiveColorShadeDigit(e)) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (!mod) {
        if (e.altKey && !e.shiftKey && !e.repeat) {
          // Alt + 8 -> Toggle Language (ar <-> en)
          if (e.code === "Digit8" || e.code === "Numpad8") {
            e.preventDefault();
            setLang(langRef.current === "ar" ? "en" : "ar");
            return;
          }
          // Alt + 9 -> Toggle Theme (dark <-> light)
          if (e.code === "Digit9" || e.code === "Numpad9") {
            e.preventDefault();
            const currentTheme = themeRef.current;
            const isCurrentlyDark =
              currentTheme === "dark" ||
              (currentTheme === "system" &&
                typeof window !== "undefined" &&
                window.matchMedia?.("(prefers-color-scheme: dark)").matches);
            setTheme(isCurrentlyDark ? "light" : "dark");
            return;
          }
        }

        if (e.code === "Escape" && popupStack.length > 0) {
          const blockingOverlay = document.querySelector(
            '[role="dialog"][aria-modal="true"], [role="listbox"], .nosha-block-menu-popup, [popover]:popover-open',
          );
          const hasBlockSelection = Boolean(
            document.querySelector(".nosha-block-selected"),
          );
          const inPopupEditor = Boolean(
            document.activeElement?.closest?.(
              "[data-popup-window-id] .nosha-prosemirror",
            ),
          );
          if (!blockingOverlay && !hasBlockSelection && !inPopupEditor) {
            e.preventDefault();
            e.stopPropagation();
            closeTopPopup();
          }
        }
        return;
      }

      // Ctrl + S -> Force immediate cloud sync with yellow dot until Server ACK
      if (e.code === "KeyS" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (user?.id) {
          syncEngine.requestForceSync(user.id);
        }
        return;
      }

      // Ctrl + K -> Quick Find / Search
      if (e.code === "KeyK" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setInboxOpen(false);
        setSearchOpen((prev) => !prev);
        return;
      }

      // Ctrl + \ -> Toggle Sidebar
      if (e.code === "Backslash" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (window.innerWidth < 768) {
          setMobileDrawerOpen((prev) => !prev);
        } else {
          setSidebarOpen((prev) => !prev);
        }
        return;
      }

      // Ctrl + F -> Search inside current page
      if (e.code === "KeyF" && !e.shiftKey && !e.altKey) {
        if (window.location.pathname.startsWith("/page/")) {
          e.preventDefault();
          setInPageSearchOpen(true);
        }
        return;
      }

      const activeTag = document.activeElement?.tagName?.toLowerCase();
      const inPlainInput =
        activeTag === "input" || activeTag === "textarea";

      // Global Undo/Redo fallback when focus is outside native text inputs
      if (!inPlainInput && !document.activeElement?.closest(".ProseMirror")) {
        if (e.code === "KeyZ" && !e.shiftKey && !e.altKey && user?.id) {
          e.preventDefault();
          performUndo(user.id);
          return;
        }
        if (
          ((e.code === "KeyY" && !e.shiftKey) ||
            (e.code === "KeyZ" && e.shiftKey)) &&
          !e.altKey &&
          user?.id
        ) {
          e.preventDefault();
          performRedo(user.id);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [closeTopPopup, popupStack.length, setLang, setTheme, user?.id]);

  const openPopup = useCallback((popupMeta) => {
    const nextZ = ++popupZCounterRef.current;
    setPopupStack((prev) => {
      if (prev.length === 0 && popupMeta?.sourceBlockId) {
        popupOriginRef.current = {
          blockId: popupMeta.sourceBlockId,
          documentId: popupMeta.sourceDocumentId || popupMeta.documentId || null,
        };
      }
      const idx = prev.findIndex((p) => p.id === popupMeta.id);
      if (idx !== -1) {
        return prev.map((p, i) =>
          i === idx
            ? { ...p, ...popupMeta, isLocked: Boolean(p.isLocked), zOrder: nextZ }
            : p,
        );
      }
      return [...prev, { ...popupMeta, isLocked: false, zOrder: nextZ }];
    });
  }, []);

  const togglePopupLock = useCallback((popupId) => {
    setPopupStack((prev) =>
      prev.map((p) => (p.id === popupId ? { ...p, isLocked: !p.isLocked } : p)),
    );
  }, []);

  const bringPopupToFront = useCallback((popupId) => {
    setPopupStack((prev) => {
      const target = prev.find((p) => p.id === popupId);
      if (!target) return prev;
      let maxZ = 0;
      for (const p of prev) {
        if ((p.zOrder ?? 0) > maxZ) maxZ = p.zOrder ?? 0;
      }
      if ((target.zOrder ?? 0) >= maxZ && prev.filter((p) => (p.zOrder ?? 0) === maxZ).length === 1) {
        return prev;
      }
      const nextZ = ++popupZCounterRef.current;
      return prev.map((p) => (p.id === popupId ? { ...p, zOrder: nextZ } : p));
    });
  }, []);

  const closePopup = useCallback((popupId) => {
    setPopupStack((prev) => {
      const next = prev.filter((p) => p.id !== popupId);
      if (next.length === 0) popupOriginRef.current = null;
      return next;
    });
  }, []);

  const closeAllPopups = useCallback(({ focusOrigin = false } = {}) => {
    const origin = popupOriginRef.current;
    popupOriginRef.current = null;
    setPopupStack([]);
    if (focusOrigin && origin?.blockId && typeof window !== "undefined") {
      requestAnimationFrame(() => {
        window.dispatchEvent(
          new CustomEvent("nosha:focus-popup-origin", { detail: origin }),
        );
      });
    }
  }, []);

  // Force-remove popups from display (even when locked) if their owning block/page/popup is deleted
  useEffect(() => {
    const onPopupsDeleted = (ev) => {
      const deletedIds = Array.isArray(ev?.detail?.popupIds)
        ? ev.detail.popupIds.filter(Boolean)
        : [];
      if (!deletedIds.length) return;
      const deletedSet = new Set(deletedIds);
      setPopupStack((prev) => {
        if (!prev.some((p) => deletedSet.has(p.id))) return prev;
        const next = prev.filter((p) => !deletedSet.has(p.id));
        if (next.length === 0) popupOriginRef.current = null;
        return next;
      });
    };
    window.addEventListener("nosha:popups-deleted", onPopupsDeleted);
    return () => window.removeEventListener("nosha:popups-deleted", onPopupsDeleted);
  }, []);

  const value = useMemo(
    () => ({
      lang,
      setLang,
      theme,
      setTheme,
      t,
      user,
      authReady,
      refreshUser,
      signOutUser,
      sidebarOpen,
      setSidebarOpen,
      toggleSidebar: () => setSidebarOpen((p) => !p),
      mobileDrawerOpen,
      setMobileDrawerOpen,
      yellowDotVisible,
      isOffline,
      searchOpen,
      setSearchOpen,
      inPageSearchOpen,
      setInPageSearchOpen,
      importExportOpen,
      setImportExportOpen,
      inboxOpen,
      setInboxOpen,
      toggleInbox: () => setInboxOpen((p) => !p),
      conflicts,
      refreshConflicts,
      popupStack,
      openPopup,
      bringPopupToFront,
      togglePopupLock,
      closePopup,
      closeTopPopup,
      closeAllPopups,
    }),
    [
      lang,
      setLang,
      theme,
      setTheme,
      t,
      user,
      authReady,
      refreshUser,
      signOutUser,
      sidebarOpen,
      mobileDrawerOpen,
      yellowDotVisible,
      isOffline,
      searchOpen,
      inPageSearchOpen,
      importExportOpen,
      inboxOpen,
      conflicts,
      refreshConflicts,
      popupStack,
      openPopup,
      bringPopupToFront,
      togglePopupLock,
      closePopup,
      closeTopPopup,
      closeAllPopups,
    ],
  );

  return (
    <QueryProvider>
      <AppContext.Provider value={value}>
        <ContextMenuProvider>{children}</ContextMenuProvider>
      </AppContext.Provider>
    </QueryProvider>
  );
}
