import { useCallback, useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { useTheme } from "../contexts/ThemeContext";
import Sidebar, { ICON, NavIcon } from "./Sidebar";
import logoBba from "../assets/logo_bba.png";

const NAV_COLLAPSED_KEY = "faceid_nav_collapsed";

/**
 * Material 3 moslashuvchan ilova qobig'i:
 * - lg+    : doimiy navigation drawer yoki yig'ilgan rail (tanlov localStorage'da saqlanadi)
 * - < lg   : top app bar + modal drawer
 *
 * Kontent maydoni maksimal kenglik bilan CHEKLANMAGAN — jadval va panellar har qanday
 * monitorda (HD … 4K/8K) butun ekranni egallaydi. Gutter `page-gutter` (index.css) ekran
 * kengligiga qarab suyuq; matn/bo'shliq o'lchami esa root font-size orqali moslashadi.
 * Tor bo'lishi kerak bo'lgan sahifalar (forma, profil) o'zi `max-w-*` qo'yadi.
 */
export default function Layout() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(NAV_COLLAPSED_KEY) === "1";
    } catch {
      return false;
    }
  });
  const location = useLocation();
  const { mode, toggleMode } = useTheme();

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(NAV_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        /* saqlanmasa ham shu sessiyada ishlaydi */
      }
      return next;
    });
  }, []);

  // Route o'zgarsa mobil drawer yopiladi
  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  // Modal drawer ochiq — body skrolli qulflanadi, Escape yopadi
  useEffect(() => {
    if (!drawerOpen) return;
    const original = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = original;
      window.removeEventListener("keydown", onKey);
    };
  }, [drawerOpen]);

  return (
    <div className="min-h-dvh flex flex-col lg:flex-row bg-surface-bg">
      {/* === Mobil top app bar (< lg) === */}
      <header className="lg:hidden sticky top-0 z-30 h-14 px-2 sm:px-3 flex items-center gap-2 bg-surface-bg/85 backdrop-blur-md border-b border-gray-200/70 dark:border-slate-800 safe-pt">
        <button type="button" onClick={() => setDrawerOpen(true)} aria-label="Menyu" className="btn-icon">
          <NavIcon d={ICON.menu} className="w-6 h-6" />
        </button>
        <div className="flex items-center gap-2.5 min-w-0">
          <img src={logoBba} alt="" className="h-8 w-auto object-contain shrink-0" draggable={false} />
          <span className="font-semibold text-[0.9375rem] text-gray-900 dark:text-white truncate">
            FaceID Admin
          </span>
        </div>
        <button
          type="button"
          onClick={toggleMode}
          aria-label={mode === "dark" ? "Yorug' rejim" : "Qorong'u rejim"}
          className="btn-icon ml-auto"
        >
          <NavIcon d={mode === "dark" ? ICON.sun : ICON.moon} />
        </button>
      </header>

      {/* === Scrim (mobil drawer foni) === */}
      {drawerOpen && (
        <button
          type="button"
          aria-label="Yopish"
          onClick={() => setDrawerOpen(false)}
          className="lg:hidden fixed inset-0 z-40 bg-black/40 dark:bg-black/60 backdrop-blur-[2px] animate-fade-in"
        />
      )}

      <Sidebar
        drawerOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        collapsed={collapsed}
        onToggleCollapsed={toggleCollapsed}
      />

      {/* === Asosiy kontent ===
          overflow-x-clip (hidden emas): hidden skroll-konteyner yaratib, ichidagi
          `position: sticky` elementlarni (detal panellar, jadval sarlavhalari) buzadi. */}
      <main className="flex-1 min-w-0 overflow-x-clip">
        <div className="page-gutter w-full">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
