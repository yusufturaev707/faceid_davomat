import { useEffect, useState, type ReactNode } from "react";
import {
  useTheme,
  type ThemeColor,
  type ThemePreference,
  type UiScale,
} from "../contexts/ThemeContext";
import { ICON, NavIcon } from "./Sidebar";

const themes: { value: ThemeColor; label: string; swatch: string }[] = [
  { value: "blue", label: "Ko'k", swatch: "bg-blue-600" },
  { value: "emerald", label: "Yashil", swatch: "bg-emerald-600" },
  { value: "violet", label: "Binafsha", swatch: "bg-violet-600" },
];

const MONITOR_ICON =
  "M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z";
const CHECK_ICON = "M5 13l4 4L19 7";

const modes: { value: ThemePreference; label: string; icon: string }[] = [
  { value: "light", label: "Yorug'", icon: ICON.sun },
  { value: "dark", label: "Qorong'u", icon: ICON.moon },
  { value: "system", label: "Tizim", icon: MONITOR_ICON },
];

const scales: { value: UiScale; label: string; hint: string }[] = [
  { value: "compact", label: "Ixcham", hint: "90%" },
  { value: "default", label: "Standart", hint: "100%" },
  { value: "large", label: "Katta", hint: "110%" },
  { value: "xlarge", label: "Juda katta", hint: "122%" },
];

/** Joriy ekran ma'lumoti — avtomatik moslashuv qanday ishlayotganini ko'rsatadi. */
function useViewportInfo() {
  const read = () => ({
    w: window.innerWidth,
    h: window.innerHeight,
    dpr: window.devicePixelRatio || 1,
    base: parseFloat(getComputedStyle(document.documentElement).fontSize) || 16,
  });
  const [info, setInfo] = useState(read);
  useEffect(() => {
    let raf = 0;
    const onResize = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setInfo(read()));
    };
    window.addEventListener("resize", onResize);
    // Masshtab o'zgarishi (data-ui-scale) ham root font-size'ni o'zgartiradi
    const mo = new MutationObserver(onResize);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-ui-scale"] });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      mo.disconnect();
    };
  }, []);
  return info;
}

/** MD3 segmented button — tanlangan segmentda secondary-container + belgi. */
function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string; icon?: string; hint?: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex w-full sm:w-auto rounded-full border border-outline/60 dark:border-slate-600 overflow-hidden"
    >
      {options.map((o, i) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 h-10 px-3 sm:px-4 text-[0.8125rem] font-medium transition-colors duration-200 ${
              i > 0 ? "border-l border-outline/60 dark:border-slate-600" : ""
            } ${
              active
                ? "bg-primary-container dark:bg-primary-container/60 text-primary-on-container"
                : "text-gray-700 dark:text-slate-300 hover:bg-gray-900/[0.05] dark:hover:bg-white/[0.06]"
            }`}
          >
            {active ? (
              <NavIcon d={CHECK_ICON} className="w-4 h-4" />
            ) : (
              o.icon && <NavIcon d={o.icon} className="w-4 h-4" />
            )}
            <span className="whitespace-nowrap">{o.label}</span>
            {o.hint && (
              <span className={`hidden sm:inline text-[0.6875rem] ${active ? "opacity-80" : "text-gray-400 dark:text-slate-500"}`}>
                {o.hint}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function Row({ title, desc, children }: { title: string; desc?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <p className="label-text mb-1">{title}</p>
      {desc && <p className="text-xs text-gray-500 dark:text-slate-400 mb-3 leading-relaxed">{desc}</p>}
      <div className={desc ? "" : "mt-2"}>{children}</div>
    </div>
  );
}

interface ThemeSwitcherProps {
  compact?: boolean;
}

export default function ThemeSwitcher({ compact = false }: ThemeSwitcherProps) {
  const { color, mode, preference, scale, setColor, setPreference, setScale, toggleMode } = useTheme();
  const vp = useViewportInfo();

  if (compact) {
    return (
      <div className="flex items-center gap-2">
        {themes.map((t) => (
          <button
            key={t.value}
            type="button"
            onClick={() => setColor(t.value)}
            className={`w-6 h-6 rounded-full ${t.swatch} transition-all duration-200 ${
              color === t.value
                ? "ring-2 ring-offset-2 ring-offset-surface ring-gray-400 dark:ring-slate-400 scale-110"
                : "opacity-50 hover:opacity-80"
            }`}
            title={t.label}
            aria-label={t.label}
          />
        ))}
        <div className="w-px h-5 bg-gray-200 dark:bg-slate-600 mx-1" />
        <button
          type="button"
          onClick={toggleMode}
          className="btn-icon w-8 h-8"
          title={mode === "dark" ? "Yorug' rejim" : "Qorong'u rejim"}
        >
          <NavIcon d={mode === "dark" ? ICON.sun : ICON.moon} className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Row title="Rang sxemasi" desc="Asosiy rang; neytral ranglar (fon, matn, chegaralar) ham shu tusga moslashadi.">
        <div className="grid grid-cols-3 gap-3 max-w-md">
          {themes.map((t) => {
            const active = color === t.value;
            return (
              <button
                key={t.value}
                type="button"
                onClick={() => setColor(t.value)}
                aria-pressed={active}
                className={`relative flex flex-col items-center gap-2 py-3 rounded-2xl border-2 transition-all duration-200 ${
                  active
                    ? "border-primary-500 bg-primary-50 dark:bg-primary-900/20"
                    : "border-gray-200 dark:border-slate-600 hover:border-gray-300 dark:hover:border-slate-500"
                }`}
              >
                <span className={`w-8 h-8 rounded-full ${t.swatch} shadow-inner flex items-center justify-center text-white`}>
                  {active && <NavIcon d={CHECK_ICON} className="w-4 h-4" />}
                </span>
                <span className="text-[0.8125rem] font-medium text-gray-700 dark:text-slate-300">{t.label}</span>
              </button>
            );
          })}
        </div>
      </Row>

      <Row title="Rejim" desc="«Tizim» — kompyuteringizdagi yorug'/qorong'u sozlamaga avtomatik ergashadi.">
        <Segmented label="Rejim" value={preference} options={modes} onChange={setPreference} />
      </Row>

      <Row
        title="Interfeys o'lchami"
        desc={
          <>
            O'lcham ekran kengligi va balandligiga qarab <strong>avtomatik</strong> moslashadi
            (HD, Full HD, 2K, 4K, 8K). Monitor dyumi kichik yoki katta bo'lsa, shu yerda qo'shimcha
            moslang.
          </>
        }
      >
        <Segmented label="Interfeys o'lchami" value={scale} options={scales} onChange={setScale} />
        <p className="mt-3 inline-flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 rounded-full bg-surface-container dark:bg-slate-700/50 text-[0.71875rem] text-gray-600 dark:text-slate-300 font-mono">
          <NavIcon d={MONITOR_ICON} className="w-3.5 h-3.5" />
          <span>
            {vp.w}×{vp.h}
          </span>
          <span className="text-gray-400 dark:text-slate-500">·</span>
          <span>DPR {Number(vp.dpr.toFixed(2))}×</span>
          <span className="text-gray-400 dark:text-slate-500">·</span>
          <span>asos {vp.base.toFixed(1)}px</span>
        </p>
      </Row>
    </div>
  );
}
