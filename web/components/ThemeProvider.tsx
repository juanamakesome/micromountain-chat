"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ThemeName } from "@/lib/types";

interface ThemeContextValue {
  theme: ThemeName;
  userTheme: ThemeName;
  previewTheme: ThemeName | null;
  isRosey: boolean;
  setUserTheme: (theme: ThemeName | undefined | null) => void;
  setPreviewTheme: (theme: ThemeName | null) => void;
  resetToAlpine: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: "alpine",
  userTheme: "alpine",
  previewTheme: null,
  isRosey: false,
  setUserTheme: () => {},
  setPreviewTheme: () => {},
  resetToAlpine: () => {},
});

const PREVIEW_STORAGE_KEY = "mm_admin_theme_preview";

function syncDocumentTheme(theme: ThemeName) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;

  if (theme === "rosey") {
    root.dataset.theme = "rosey";
    root.classList.remove("dark");
    document.title = "Rosey";
  } else {
    delete root.dataset.theme;
    root.classList.add("dark");
    document.title = "MicroMountain Chat";
  }

  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.appendChild(meta);
  }
  meta.content = theme === "rosey" ? "#f9f3e5" : "#06080a";

  const iconHref = theme === "rosey" ? "/images/favicon-rosey.svg" : "/images/favicon-32.png";
  const iconType = theme === "rosey" ? "image/svg+xml" : "image/png";
  const existingIcons = document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]');
  if (existingIcons.length === 0) {
    const link = document.createElement("link");
    link.rel = "icon";
    link.href = iconHref;
    link.type = iconType;
    document.head.appendChild(link);
  } else {
    existingIcons.forEach((link) => {
      link.href = iconHref;
      link.type = iconType;
    });
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [userTheme, setUserThemeState] = useState<ThemeName>("alpine");
  const [previewTheme, setPreviewThemeState] = useState<ThemeName | null>(null);

  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(PREVIEW_STORAGE_KEY);
      if (saved === "rosey") {
        setPreviewThemeState("rosey");
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const setUserTheme = useCallback((next: ThemeName | undefined | null) => {
    setUserThemeState(next === "rosey" ? "rosey" : "alpine");
  }, []);

  const setPreviewTheme = useCallback((next: ThemeName | null) => {
    setPreviewThemeState(next);
    try {
      if (next) {
        window.sessionStorage.setItem(PREVIEW_STORAGE_KEY, next);
      } else {
        window.sessionStorage.removeItem(PREVIEW_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const resetToAlpine = useCallback(() => {
    setUserThemeState("alpine");
    setPreviewThemeState(null);
    try {
      window.sessionStorage.removeItem(PREVIEW_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    syncDocumentTheme("alpine");
  }, []);

  const activeTheme: ThemeName = previewTheme ?? userTheme;

  useEffect(() => {
    syncDocumentTheme(activeTheme);
  }, [activeTheme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme: activeTheme,
      userTheme,
      previewTheme,
      isRosey: activeTheme === "rosey",
      setUserTheme,
      setPreviewTheme,
      resetToAlpine,
    }),
    [activeTheme, userTheme, previewTheme, setUserTheme, setPreviewTheme, resetToAlpine]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
