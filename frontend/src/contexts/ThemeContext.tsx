import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

export type ThemeColor = "blue" | "emerald" | "violet";
/** Haqiqatda qo'llangan rejim (komponentlar shunga qaraydi). */
export type ThemeMode = "light" | "dark";
/** Foydalanuvchi tanlovi: "system" — OS sozlamasini jonli kuzatadi. */
export type ThemePreference = ThemeMode | "system";
/**
 * Interfeys o'lchami koeffitsienti. Asosiy o'lcham baribir avtomatik (ekran kengligi
 * va balandligiga qarab — index.css), bu yerda faqat ustiga ko'paytiriladi:
 * bir xil o'lchamli, lekin dyumi har xil monitorlar uchun qo'lda moslash.
 */
export type UiScale = "compact" | "default" | "large" | "xlarge";

interface ThemeContextType {
  color: ThemeColor;
  /** Qo'llangan rejim — "system" bo'lsa OS'nikiga teng. */
  mode: ThemeMode;
  preference: ThemePreference;
  scale: UiScale;
  setColor: (color: ThemeColor) => void;
  setMode: (mode: ThemeMode) => void;
  setPreference: (pref: ThemePreference) => void;
  setScale: (scale: UiScale) => void;
  toggleMode: () => void;
}

const ThemeContext = createContext<ThemeContextType | null>(null);

// index.html dagi oldindan-qo'llash skripti ham shu kalitlarni o'qiydi — birga o'zgartiring.
const STORAGE_KEY_COLOR = "faceid_theme_color";
const STORAGE_KEY_MODE = "faceid_theme_mode";
const STORAGE_KEY_SCALE = "faceid_ui_scale";

const COLORS: ThemeColor[] = ["blue", "emerald", "violet"];
const SCALES: UiScale[] = ["compact", "default", "large", "xlarge"];

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private rejim / kvota — sozlama shu sessiyada qoladi */
  }
}

const darkQuery = () => window.matchMedia("(prefers-color-scheme: dark)");

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [color, setColorState] = useState<ThemeColor>(() => {
    const saved = readStorage(STORAGE_KEY_COLOR) as ThemeColor | null;
    return saved && COLORS.includes(saved) ? saved : "blue";
  });
  const [preference, setPreferenceState] = useState<ThemePreference>(() => {
    const saved = readStorage(STORAGE_KEY_MODE);
    return saved === "light" || saved === "dark" || saved === "system" ? saved : "system";
  });
  const [scale, setScaleState] = useState<UiScale>(() => {
    const saved = readStorage(STORAGE_KEY_SCALE) as UiScale | null;
    return saved && SCALES.includes(saved) ? saved : "default";
  });
  const [systemDark, setSystemDark] = useState<boolean>(() => darkQuery().matches);

  // OS mavzusi o'zgarsa ("system" rejimida) — darhol qo'llanadi
  useEffect(() => {
    const mq = darkQuery();
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const mode: ThemeMode = preference === "system" ? (systemDark ? "dark" : "light") : preference;

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", color);
    writeStorage(STORAGE_KEY_COLOR, color);
  }, [color]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", mode === "dark");
    // Brauzer UI (mobil manzil satri) ham mavzuga mos
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      const bg = getComputedStyle(root).getPropertyValue("--color-bg").trim();
      if (bg) meta.setAttribute("content", `rgb(${bg.split(/\s+/).join(",")})`);
    }
  }, [mode, color]);

  useEffect(() => {
    writeStorage(STORAGE_KEY_MODE, preference);
  }, [preference]);

  useEffect(() => {
    const root = document.documentElement;
    if (scale === "default") root.removeAttribute("data-ui-scale");
    else root.setAttribute("data-ui-scale", scale);
    writeStorage(STORAGE_KEY_SCALE, scale);
  }, [scale]);

  const setColor = useCallback((c: ThemeColor) => setColorState(c), []);
  const setMode = useCallback((m: ThemeMode) => setPreferenceState(m), []);
  const setPreference = useCallback((p: ThemePreference) => setPreferenceState(p), []);
  const setScale = useCallback((s: UiScale) => setScaleState(s), []);
  const toggleMode = useCallback(() => {
    setPreferenceState(mode === "dark" ? "light" : "dark");
  }, [mode]);

  const value = useMemo(
    () => ({ color, mode, preference, scale, setColor, setMode, setPreference, setScale, toggleMode }),
    [color, mode, preference, scale, setColor, setMode, setPreference, setScale, toggleMode],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider");
  return ctx;
}
