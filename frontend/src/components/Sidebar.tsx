import { useCallback, useEffect, useState, type FocusEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { useTheme } from "../contexts/ThemeContext";
import { usePermission } from "../hooks/usePermission";
import { PERM } from "../permissions";
import logoBba from "../assets/logo_bba.png";

/* ============================================================================
 * Material 3 navigatsiya:
 *  - lg+ : doimiy navigation drawer (17.5rem) yoki yig'ilgan navigation rail (5.25rem).
 *          Rail rejimida faqat ikonkalar, nom — tooltip'da (portal: nav skroll
 *          konteyneri tooltip'ni kesmasin).
 *  - < lg: modal drawer (Layout dagi top app bar'dan ochiladi); rail bu yerda ta'sir qilmaydi.
 * Bo'limlar ma'lumot sifatida tasvirlangan — ruxsat shartlari har bir bandda `show`.
 * ========================================================================== */

export function NavIcon({ d, className = "w-5 h-5" }: { d: string | readonly string[]; className?: string }) {
  const paths = typeof d === "string" ? [d] : d;
  return (
    <svg className={`${className} shrink-0`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      {paths.map((p) => (
        <path key={p} strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d={p} />
      ))}
    </svg>
  );
}

export const ICON = {
  barChart:
    "M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z",
  trend: "M3 3v18h18M7 14l3-3 4 4 5-7",
  calendar:
    "M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z",
  academic: [
    "M12 14l9-5-9-5-9 5 9 5z",
    "M12 14l6.16-3.422a12.083 12.083 0 01.665 6.479A11.952 11.952 0 0012 20.055a11.952 11.952 0 00-6.824-2.998 12.078 12.078 0 01.665-6.479L12 14z",
  ],
  clipboard:
    "M9 5H7a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2",
  warning:
    "M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z",
  docChart:
    "M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z",
  users:
    "M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z",
  shield:
    "M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z",
  lock: "M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z",
  globe:
    "M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2.5 0 0010.5 8h.5a2 2 0 012 2 2 2 0 104 0 2 2 0 012-2h1.064M15 20.488V18a2 2 0 012-2h3.064M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
  building:
    "M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4",
  clipboardList:
    "M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01",
  clock: "M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z",
  tag: "M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A2 2 0 013 12V7a4 4 0 014-4z",
  collection:
    "M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10",
  user: "M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z",
  ban: "M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636",
  chat: "M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z",
  checkCircle: "M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z",
  userGroup:
    "M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z",
  swatch:
    "M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01",
  idCard:
    "M10 6H5a2 2 0 00-2 2v11a2 2 0 002 2h14a2 2 0 002-2V8a2 2 0 00-2-2h-5m-4 0V4a2 2 0 114 0v2m-4 0a2 2 0 104 0m-5 8a2 2 0 100-4 2 2 0 000 4zm0 0c1.306 0 2.417.835 2.83 2M9 14a3 3 0 00-2.83 2M15 11h3m-3 4h2",
  grid: "M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z",
  server:
    "M5 12h14M5 12a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v4a2 2 0 01-2 2M5 12a2 2 0 00-2 2v4a2 2 0 002 2h14a2 2 0 002-2v-4a2 2 0 00-2-2m-2-4h.01M17 16h.01",
  bolt: "M13 10V3L4 14h7v7l9-11h-7z",
  key: "M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z",
  cog: [
    "M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z",
    "M15 12a3 3 0 11-6 0 3 3 0 016 0z",
  ],
  logout:
    "M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1",
  sun: "M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z",
  moon: "M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z",
  close: "M6 18L18 6M6 6l12 12",
  menu: "M4 6h16M4 12h16M4 18h16",
  menuOpen: "M4 6h11M4 12h8M4 18h11M20 8l-4 4 4 4",
} as const;

interface NavItem {
  to: string;
  label: string;
  icon: string | readonly string[];
  show: boolean;
}

interface NavSection {
  key: string;
  label: string;
  accent: string;
  show: boolean;
  items: NavItem[];
}

const DESKTOP_QUERY = "(min-width: 1024px)";

function useIsDesktop() {
  const [isDesktop, setIsDesktop] = useState(() => window.matchMedia(DESKTOP_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY);
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return isDesktop;
}

interface SidebarProps {
  /** Mobile/tablet (< lg) drawer holati. Desktopda drawer doimiy. */
  drawerOpen?: boolean;
  /** Mobil drawer'ni yopish so'rovi. */
  onClose?: () => void;
  /** lg+ da navigation rail (faqat ikonkalar) rejimi. */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}

export default function Sidebar({
  drawerOpen = false,
  onClose,
  collapsed = false,
  onToggleCollapsed,
}: SidebarProps) {
  const { user, logout, isSuperAdmin } = useAuth();
  const { hasPermission, hasAnyPermission } = usePermission();
  const { mode, toggleMode } = useTheme();
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();
  const rail = collapsed && isDesktop;

  // Rail tooltip — fixed + portal, shuning uchun nav'ning overflow'i kesmaydi
  const [tip, setTip] = useState<{ label: string; top: number; left: number } | null>(null);
  const showTip = useCallback(
    (label: string) => (e: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>) => {
      if (!rail) return;
      const r = e.currentTarget.getBoundingClientRect();
      setTip({ label, top: r.top + r.height / 2, left: r.right + 12 });
    },
    [rail],
  );
  const hideTip = useCallback(() => setTip(null), []);
  useEffect(() => {
    if (!rail) setTip(null);
  }, [rail]);

  // Qabul menyusi yorlig'i — yil dinamik (har yili o'zgaradi).
  const qabulYear = new Date().getFullYear();

  // Bo'lim ko'rinishi: admin yoki shu bo'limdagi kamida bitta permissioni bor
  const sections: NavSection[] = [
    {
      key: "test",
      label: "Test markazi",
      accent: "bg-emerald-500",
      show: hasAnyPermission(
        PERM.TEST_SESSION_READ,
        PERM.STUDENT_READ,
        PERM.STUDENT_LOG_READ,
        PERM.CHEATING_LOG_READ,
        PERM.STATISTICS_READ,
        PERM.RESULT_ANALYSIS_READ,
      ),
      items: [
        { to: "/test-dashboard", label: "Test Dashboard", icon: ICON.barChart, show: hasAnyPermission(PERM.DASHBOARD_READ, PERM.TEST_SESSION_READ) },
        { to: "/statistics", label: "Davomat", icon: ICON.trend, show: hasPermission(PERM.STATISTICS_READ) },
        { to: "/test-sessions", label: "Test sessiyalar", icon: ICON.calendar, show: hasPermission(PERM.TEST_SESSION_READ) },
        { to: "/students", label: "Talabgorlar", icon: ICON.academic, show: hasPermission(PERM.STUDENT_READ) },
        { to: "/student-logs", label: "Binoga kirish loglari", icon: ICON.clipboard, show: hasPermission(PERM.STUDENT_LOG_READ) },
        { to: "/cheating-logs", label: "Chetlatilganlar", icon: ICON.warning, show: hasPermission(PERM.CHEATING_LOG_READ) },
        { to: "/result-analysis", label: "Natija uchun tahlil", icon: ICON.docChart, show: hasPermission(PERM.RESULT_ANALYSIS_READ) },
      ],
    },
    {
      key: "settings",
      label: "Sozlamalar",
      accent: "bg-violet-500",
      show: hasAnyPermission(
        PERM.USER_READ,
        PERM.ROLE_READ,
        PERM.ROLE_UPDATE,
        PERM.PERMISSION_READ,
        PERM.FAILED_LOGIN_READ,
        PERM.BLACKLIST_READ,
        PERM.GENDER_READ,
        PERM.REASON_READ,
        PERM.REASON_TYPE_READ,
        PERM.REGION_READ,
        PERM.SESSION_STATE_READ,
        PERM.SMENA_READ,
        PERM.TEST_READ,
        PERM.ZONE_READ,
      ),
      items: [
        { to: "/users", label: "Foydalanuvchilar", icon: ICON.users, show: hasPermission(PERM.USER_READ) },
        { to: "/manage-roles", label: "Rollar", icon: ICON.shield, show: hasPermission(PERM.ROLE_READ) },
        { to: "/manage-permissions", label: "Ruxsatlar", icon: ICON.lock, show: hasAnyPermission(PERM.ROLE_UPDATE, PERM.PERMISSION_READ) },
        { to: "/failed-logins", label: "Failed login audit", icon: ICON.warning, show: hasPermission(PERM.FAILED_LOGIN_READ) },
        { to: "/manage-regions", label: "Viloyatlar", icon: ICON.globe, show: hasPermission(PERM.REGION_READ) },
        { to: "/manage-zones", label: "Binolar", icon: ICON.building, show: hasPermission(PERM.ZONE_READ) },
        { to: "/manage-tests", label: "Testlar", icon: ICON.clipboardList, show: hasPermission(PERM.TEST_READ) },
        { to: "/manage-smenas", label: "Smenalar", icon: ICON.clock, show: hasPermission(PERM.SMENA_READ) },
        { to: "/manage-session-states", label: "Sessiya holatlari", icon: ICON.tag, show: hasPermission(PERM.SESSION_STATE_READ) },
        { to: "/manage-reasons", label: "Chetlatish sabablari", icon: ICON.warning, show: hasPermission(PERM.REASON_READ) },
        { to: "/manage-reason-types", label: "Chetlatish turi", icon: ICON.collection, show: hasPermission(PERM.REASON_TYPE_READ) },
        { to: "/manage-genders", label: "Jinslar", icon: ICON.user, show: hasPermission(PERM.GENDER_READ) },
        { to: "/manage-blacklist", label: "Qora ro'yxat", icon: ICON.ban, show: hasPermission(PERM.BLACKLIST_READ) },
      ],
    },
    {
      // Botlar — Davomat va Statistika bot foydalanuvchilari alohida guruhda
      key: "bots",
      label: "Botlar",
      accent: "bg-rose-500",
      show: hasAnyPermission(PERM.DAVOMAT_BOT_READ, PERM.STATISTIC_BOT_READ),
      items: [
        { to: "/davomat-bots", label: "Davomat bot", icon: ICON.chat, show: hasPermission(PERM.DAVOMAT_BOT_READ) },
        { to: "/statistic-bots", label: "Statistika bot", icon: ICON.chat, show: hasPermission(PERM.STATISTIC_BOT_READ) },
      ],
    },
    {
      key: "services",
      label: "Xizmatlar",
      accent: "bg-sky-500",
      show: hasAnyPermission(
        PERM.PHOTO_VERIFY,
        PERM.PHOTO_VERIFY_TWO_FACE,
        PERM.EMBEDDING_EXTRACT,
        PERM.PASPORT_INFO_READ,
        PERM.QABUL_READ,
      ),
      items: [
        { to: "/verify", label: "Rasm tekshirish", icon: ICON.checkCircle, show: hasPermission(PERM.PHOTO_VERIFY) },
        { to: "/verify-two-face", label: "Yuzlarni solishtirish", icon: ICON.userGroup, show: hasPermission(PERM.PHOTO_VERIFY_TWO_FACE) },
        { to: "/embedding", label: "Embedding olish", icon: ICON.swatch, show: hasPermission(PERM.EMBEDDING_EXTRACT) },
        { to: "/pasport-info", label: "Pasport info", icon: ICON.idCard, show: hasPermission(PERM.PASPORT_INFO_READ) },
        { to: "/qabul", label: `Qabul-${qabulYear}`, icon: ICON.barChart, show: hasPermission(PERM.QABUL_READ) },
      ],
    },
    {
      key: "admin",
      label: "Boshqaruv",
      accent: "bg-amber-500",
      show:
        isSuperAdmin ||
        hasAnyPermission(
          PERM.DASHBOARD_READ,
          PERM.DASHBOARD_STATS,
          PERM.ONLINE_USERS_READ,
          PERM.LOG_READ,
          PERM.FACE_LOG_READ,
          PERM.API_KEY_READ,
          PERM.API_KEY_CREATE,
        ),
      items: [
        { to: "/dashboard", label: "Dashboard", icon: ICON.grid, show: hasAnyPermission(PERM.DASHBOARD_READ, PERM.DASHBOARD_STATS) },
        // Faqat superadmin — permission orqali berilmaydi
        { to: "/server-monitor", label: "Server monitoringi", icon: ICON.server, show: isSuperAdmin },
        { to: "/online-users", label: "Online foydalanuvchilar", icon: ICON.bolt, show: hasPermission(PERM.ONLINE_USERS_READ) },
        { to: "/logs", label: "Ram tekshiruv loglari", icon: ICON.clipboard, show: hasPermission(PERM.LOG_READ) },
        { to: "/face-logs", label: "Yuz solishtirish loglari", icon: ICON.docChart, show: hasPermission(PERM.FACE_LOG_READ) },
        { to: "/api-keys", label: "API kalitlar", icon: ICON.key, show: hasAnyPermission(PERM.API_KEY_READ, PERM.API_KEY_CREATE) },
      ],
    },
  ];

  const visibleSections = sections
    .filter((s) => s.show)
    .map((s) => ({ ...s, items: s.items.filter((i) => i.show) }))
    .filter((s) => s.items.length > 0);

  const displayName = user?.full_name || user?.username || "";
  const initial = (displayName || "U").charAt(0).toUpperCase();

  /** MD3 nav item: faol — secondary-container "pill", nofaol — shaffof + state layer. */
  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    [
      "group relative flex items-center rounded-full font-medium tracking-[0.005em] transition-colors duration-200 outline-offset-0",
      rail
        ? "mx-auto h-10 w-14 justify-center"
        : "mx-3 h-11 gap-3 px-4 text-[0.84375rem]",
      isActive
        ? "bg-primary-container dark:bg-primary-container/60 text-primary-on-container"
        : "text-gray-700 dark:text-slate-300 hover:bg-gray-900/[0.06] dark:hover:bg-white/[0.06] hover:text-gray-900 dark:hover:text-white",
    ].join(" ");

  const tipHandlers = (label: string) => ({
    onMouseEnter: showTip(label),
    onMouseLeave: hideTip,
    onFocus: showTip(label),
    onBlur: hideTip,
  });

  return (
    <aside
      aria-label="Asosiy navigatsiya"
      className={[
        "fixed inset-y-0 left-0 z-50 flex h-dvh w-[17.5rem] max-w-[88vw] flex-col",
        "bg-surface-container-low dark:bg-slate-900 rounded-r-2xl shadow-md-4",
        "transition-[transform,width] duration-300 ease-md-emphasized",
        drawerOpen ? "translate-x-0" : "-translate-x-full",
        "lg:sticky lg:top-0 lg:max-w-none lg:translate-x-0 lg:rounded-none lg:shadow-none lg:bg-surface-bg",
        rail ? "lg:w-[5.25rem]" : "",
      ].join(" ")}
    >
      {/* Brend + rail tugmasi */}
      <div
        className={`select-none flex items-center ${
          rail ? "flex-col gap-3 px-2 pt-4 pb-2" : "gap-2 pl-3 pr-3 pt-5 pb-3"
        }`}
      >
        {/* Desktop: drawer ↔ rail */}
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-label={rail ? "Menyuni yoyish" : "Menyuni yig'ish"}
          aria-expanded={!rail}
          className="hidden lg:inline-flex btn-icon"
          {...tipHandlers("Menyuni yoyish")}
        >
          <NavIcon d={rail ? ICON.menu : ICON.menuOpen} className="w-[1.375rem] h-[1.375rem]" />
        </button>

        <div className={`flex items-center gap-3 min-w-0 ${rail ? "" : "flex-1 pl-2 lg:pl-0"}`}>
          <img
            src={logoBba}
            alt="BBA logotipi"
            className={`${rail ? "h-8" : "h-10"} w-auto object-contain select-none shrink-0`}
            draggable={false}
          />
          {!rail && (
            <>
              {/* Vertikal ajratuvchi — brend va ilova nomini ulaydi (co-brand lockup) */}
              <div className="w-px h-9 bg-gray-200 dark:bg-slate-700 shrink-0" />
              <div className="min-w-0">
                <h1 className="text-[0.9375rem] font-semibold text-gray-900 dark:text-white tracking-tight leading-tight">
                  FaceID Admin
                </h1>
                <p className="text-[0.65625rem] text-gray-500 dark:text-slate-400 leading-snug mt-0.5 truncate">
                  Bilim va malakalarni baholash agentligi
                </p>
              </div>
            </>
          )}
        </div>

        {/* Yopish — faqat mobil drawer */}
        <button type="button" onClick={onClose} aria-label="Yopish" className="lg:hidden btn-icon -mr-1">
          <NavIcon d={ICON.close} />
        </button>
      </div>

      {/* Navigatsiya */}
      <nav className="flex-1 overflow-y-auto overflow-x-hidden pb-3" onScroll={hideTip}>
        {visibleSections.map((section, idx) => (
          <div key={section.key} role="group" aria-label={section.label}>
            {rail ? (
              idx > 0 && <div className="mx-5 my-2.5 h-px bg-gray-200 dark:bg-slate-700/70" />
            ) : (
              <div className="px-7 pt-5 pb-2 select-none">
                <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.12em] text-gray-500 dark:text-slate-400 flex items-center gap-2">
                  <span className={`w-1.5 h-1.5 rounded-full ${section.accent}`} />
                  {section.label}
                </p>
              </div>
            )}
            <div className={rail ? "space-y-1" : "space-y-0.5"}>
              {section.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={navLinkClass}
                  aria-label={rail ? item.label : undefined}
                  {...tipHandlers(item.label)}
                >
                  <NavIcon d={item.icon} />
                  {!rail && <span className="truncate">{item.label}</span>}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>

      {/* Foydalanuvchi + rejim + chiqish */}
      <div
        className={`border-t border-gray-200/70 dark:border-slate-800 safe-pb ${
          rail ? "px-2 py-3 flex flex-col items-center gap-1.5" : "px-3 pb-3 pt-3"
        }`}
      >
        {rail ? (
          <>
            <button
              type="button"
              onClick={() => navigate("/settings")}
              aria-label="Sozlamalar"
              className="w-10 h-10 rounded-full bg-gradient-to-br from-primary-500 to-primary-700 flex items-center justify-center text-white text-[0.8125rem] font-semibold shadow-sm shadow-primary-500/30 hover:ring-4 hover:ring-primary-500/20 transition-shadow"
              {...tipHandlers(`${displayName} — Sozlamalar`)}
            >
              {initial}
            </button>
            <button
              type="button"
              onClick={toggleMode}
              aria-label={mode === "dark" ? "Yorug' rejim" : "Qorong'u rejim"}
              className="btn-icon"
              {...tipHandlers(mode === "dark" ? "Yorug' rejim" : "Qorong'u rejim")}
            >
              <NavIcon d={mode === "dark" ? ICON.sun : ICON.moon} />
            </button>
            <button
              type="button"
              onClick={logout}
              aria-label="Chiqish"
              className="btn-icon text-red-600 dark:text-red-400 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-900/20 dark:hover:text-red-300"
              {...tipHandlers("Chiqish")}
            >
              <NavIcon d={ICON.logout} />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => navigate("/settings")}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl bg-surface dark:bg-slate-800/70 hover:bg-gray-50 dark:hover:bg-slate-800 ring-1 ring-gray-200/70 dark:ring-slate-700/60 transition-colors text-left"
            >
              <div className="w-9 h-9 rounded-full bg-gradient-to-br from-primary-500 to-primary-700 flex items-center justify-center text-white shadow-sm shadow-primary-500/30 shrink-0">
                <span className="text-[0.8125rem] font-semibold">{initial}</span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[0.8125rem] font-semibold text-gray-900 dark:text-slate-100 truncate leading-tight">
                  {displayName}
                </p>
                <p className="text-[0.6875rem] text-gray-500 dark:text-slate-400 capitalize mt-0.5 truncate">
                  {user?.role}
                </p>
              </div>
              <NavIcon d={ICON.cog} className="w-4 h-4 text-gray-400 dark:text-slate-500" />
            </button>

            <div className="mt-2 flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleMode}
                aria-label={mode === "dark" ? "Yorug' rejim" : "Qorong'u rejim"}
                title={mode === "dark" ? "Yorug' rejim" : "Qorong'u rejim"}
                className="btn-icon"
              >
                <NavIcon d={mode === "dark" ? ICON.sun : ICON.moon} />
              </button>
              <button
                type="button"
                onClick={logout}
                className="flex-1 flex items-center justify-center gap-2 h-10 px-4 rounded-full text-[0.84375rem] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
              >
                <NavIcon d={ICON.logout} />
                Chiqish
              </button>
            </div>
          </>
        )}
      </div>

      {tip &&
        createPortal(
          <div role="tooltip" className="md-tooltip -translate-y-1/2" style={{ top: tip.top, left: tip.left }}>
            {tip.label}
          </div>,
          document.body,
        )}
    </aside>
  );
}
