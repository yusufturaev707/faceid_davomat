import { Fragment, useEffect, useMemo, useState } from "react";
import { exportGenderReportApi, getGenderReportApi } from "../api";
import type { GenderReport, GenderReportRow } from "../interfaces";
import { PERM } from "../permissions";
import { extractErrorMessage } from "../utils/errorMessage";
import PermissionGate from "./PermissionGate";

/**
 * «Gender info» — tanlangan test va sana oralig'ida viloyatlar bo'yicha
 * erkak/ayol talabgorlar soni. Ustunlar: har (sana, smena) uchun Erkak | Ayol,
 * oxirida viloyat jami. Excel faylida ustun nomlari tekis
 * ("12-oktabr 1-smena Erkak") — backend shunday yozadi.
 *
 * Binolar kesimi: filtr natijasida 2 va undan ko'p binosi bor viloyatda
 * backend `zones` ni qaytaradi — viloyat qatori ochilib, ostida har bino
 * alohida ko'rinadi. Bino qatorlari viloyat soniga kiradi (qo'shimcha emas).
 * Hisobotda bitta viloyat bo'lsa (viloyat foydalanuvchisi), u darhol ochiq.
 * Excel'da binolar har doim bor — viloyat ostida Excel guruhi sifatida.
 */

interface Props {
  /** `GET /students` bilan bir xil filtr parametrlari (test va sana majburiy). */
  params: Record<string, string | number | boolean>;
  /** Test va sanadan tashqari qo'llangan filtrlar soni — ogohlantirish uchun. */
  extraFilterCount: number;
  onClose: () => void;
}

const fmt = (n: number) => n.toLocaleString("uz-UZ").replace(/,/g, " ");

const pct = (part: number, total: number) =>
  total > 0 ? `${((part / total) * 100).toFixed(1).replace(/\.0$/, "")}%` : "0%";

const fmtDate = (iso: string) => {
  const [y, m, d] = iso.split("-");
  return d && m && y ? `${d}.${m}.${y}` : iso;
};

export default function GenderReportModal({ params, extraFilterCount, onClose }: Props) {
  const [report, setReport] = useState<GenderReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  // Binolari ochilgan viloyatlar (region_id)
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    getGenderReportApi(params)
      .then((r) => {
        if (cancelled) return;
        setReport(r);
        const only = r.rows.length === 1 ? r.rows[0] : null;
        setExpanded(new Set(only && only.zones.length > 0 ? [only.region_id] : []));
      })
      .catch((e) => !cancelled && setError(extractErrorMessage(e)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [params]);

  const multiZoneIds = useMemo(
    () => (report?.rows ?? []).filter((r) => r.zones.length > 0).map((r) => r.region_id),
    [report],
  );
  const zoneTotal = useMemo(
    () => (report?.rows ?? []).reduce((s, r) => s + r.zone_count, 0),
    [report],
  );
  const allExpanded =
    multiZoneIds.length > 0 && multiZoneIds.every((id) => expanded.has(id));

  const toggleRegion = (id: number) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAll = () => setExpanded(new Set(allExpanded ? [] : multiZoneIds));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleExport = async () => {
    setExporting(true);
    setError("");
    try {
      await exportGenderReportApi(params);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  const total = report ? report.male + report.female : 0;
  const hasData = !!report && report.rows.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 dark:bg-black/65 backdrop-blur-[3px] p-0 sm:p-4 animate-modal-overlay"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="gender-report-title"
    >
      <div
        className="md3-dialog w-full sm:max-w-7xl max-h-[92vh] overflow-hidden rounded-t-3xl sm:rounded-3xl flex flex-col safe-pb animate-modal-panel"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-gray-100 dark:border-slate-700/60">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300 flex items-center justify-center shrink-0">
                <UsersIcon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3
                  id="gender-report-title"
                  className="text-base sm:text-lg font-semibold text-gray-900 dark:text-white leading-tight"
                >
                  Jins bo'yicha hisobot
                </h3>
                <p className="text-[0.75rem] text-gray-500 dark:text-slate-400 mt-1 truncate">
                  {report?.test_name ?? "Test"} ·{" "}
                  {fmtDate(String(params.e_date_from))} — {fmtDate(String(params.e_date_to))}
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="btn-icon shrink-0"
              aria-label="Yopish"
              title="Yopish (Esc)"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {hasData && (
            <div className="grid grid-cols-3 gap-2 sm:gap-3 mt-4">
              <SummaryTile label="Erkak" value={report.male} share={pct(report.male, total)} />
              <SummaryTile label="Ayol" value={report.female} share={pct(report.female, total)} />
              <SummaryTile
                label="Jami"
                value={total}
                share={`${report.rows.length} viloyat · ${zoneTotal} bino · ${report.columns.length} smena`}
              />
            </div>
          )}
          {(extraFilterCount > 0 || (hasData && multiZoneIds.length > 0)) && (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="min-w-0 space-y-0.5 text-[0.71875rem] text-gray-500 dark:text-slate-400">
                {hasData && multiZoneIds.length > 0 && (
                  <p>
                    {multiZoneIds.length} ta viloyatda 2 va undan ortiq bino bor — viloyat
                    nomini bosib, binolar kesimini oching.
                  </p>
                )}
                {extraFilterCount > 0 && (
                  <p>Ro'yxatdagi qo'shimcha filtrlar ({extraFilterCount} ta) ham hisobga olingan.</p>
                )}
              </div>
              {hasData && multiZoneIds.length > 0 && (
                <button
                  type="button"
                  onClick={toggleAll}
                  aria-pressed={allExpanded}
                  className="btn-text ml-auto !h-9 shrink-0"
                >
                  <ExpandAllIcon className="w-[1.125rem] h-[1.125rem]" collapse={allExpanded} />
                  {allExpanded ? "Binolarni yopish" : "Barcha binolarni ochish"}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-auto">
          {loading ? (
            <div className="p-6 space-y-2" aria-busy="true">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-9 rounded-lg bg-gray-100 dark:bg-slate-700/50 animate-pulse" />
              ))}
            </div>
          ) : error && !report ? (
            <div className="m-6 rounded-2xl px-4 py-3 text-sm bg-red-50 text-red-700 dark:bg-red-900/25 dark:text-red-300">
              {error}
            </div>
          ) : !hasData ? (
            <div className="py-16 text-center">
              <UsersIcon className="w-12 h-12 mx-auto mb-3 text-gray-300 dark:text-slate-600" />
              <p className="text-sm text-gray-500 dark:text-slate-400">
                Tanlangan test va sana oralig'ida talabgor topilmadi
              </p>
            </div>
          ) : (
            <table className="w-full text-sm border-separate border-spacing-0">
              <thead className="sticky top-0 z-20">
                <tr>
                  <th
                    rowSpan={2}
                    className="sticky left-0 z-30 bg-gray-50 dark:bg-slate-800 px-4 py-2.5 text-left text-[0.6875rem] font-semibold uppercase tracking-wider text-gray-500 dark:text-slate-400 border-b border-r border-gray-200 dark:border-slate-700 min-w-[8.75rem] sm:min-w-[11.875rem]"
                  >
                    {multiZoneIds.length > 0 ? "Viloyat / bino" : "Viloyat"}
                  </th>
                  {report.columns.map((c) => (
                    <th
                      key={`${c.day}-${c.smena_number}`}
                      colSpan={2}
                      className="bg-gray-50 dark:bg-slate-800 px-3 pt-2.5 pb-1 text-center text-[0.75rem] font-semibold text-gray-800 dark:text-slate-200 whitespace-nowrap border-l border-gray-200 dark:border-slate-700"
                    >
                      {c.label}
                    </th>
                  ))}
                  <th
                    colSpan={3}
                    className="bg-primary-50 dark:bg-primary-900/30 px-3 pt-2.5 pb-1 text-center text-[0.75rem] font-semibold text-primary-800 dark:text-primary-200 border-l border-gray-200 dark:border-slate-700"
                  >
                    Jami
                  </th>
                </tr>
                <tr>
                  {report.columns.map((c) => (
                    <SubHeads key={`${c.day}-${c.smena_number}`} />
                  ))}
                  <SubHeads tone="primary" withTotal />
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r) => {
                  const open = expanded.has(r.region_id);
                  return (
                    <Fragment key={r.region_id}>
                      <tr className="group">
                        <RegionCell
                          row={r}
                          open={open}
                          indentForChevron={multiZoneIds.length > 0}
                          onToggle={() => toggleRegion(r.region_id)}
                        />
                        {r.cells.map(([m, f], i) => (
                          <PairCells key={i} male={m} female={f} />
                        ))}
                        <PairCells male={r.male} female={r.female} total tone="primary" />
                      </tr>
                      {open &&
                        r.zones.map((z, zi) => (
                          <tr key={z.zone_id} id={`gender-zone-${z.zone_id}`} className="group">
                            <td className="sticky left-0 z-10 bg-surface-container-low group-hover:bg-surface-container py-2 pl-4 pr-4 border-b border-r border-gray-100 dark:border-slate-700/60 max-w-[10rem] sm:max-w-none sm:whitespace-nowrap">
                              <div className="flex items-center gap-2 pl-3">
                                {/* Daraxt chizig'i: oxirgi bino — └, qolgani — ├ */}
                                <span
                                  aria-hidden="true"
                                  className={`relative self-stretch w-3 shrink-0 before:absolute before:left-0 before:top-[-0.5rem] before:w-px before:bg-outline-variant after:absolute after:left-0 after:top-1/2 after:w-full after:h-px after:bg-outline-variant ${
                                    zi === r.zones.length - 1
                                      ? "before:h-[calc(50%+0.5rem)]"
                                      : "before:bottom-[-0.5rem]"
                                  }`}
                                />
                                <BuildingIcon className="w-4 h-4 shrink-0 text-on-surface-variant opacity-70" />
                                <span className="min-w-0 text-[0.8125rem] text-on-surface-variant">
                                  {z.zone_name}
                                  {z.unknown > 0 && (
                                    <span
                                      className="block sm:inline sm:ml-2 text-[0.65625rem] text-amber-700 dark:text-amber-400"
                                      title="Jinsi aniqlanmagan talabgorlar — ustunlarga kirmagan"
                                    >
                                      +{fmt(z.unknown)} aniqlanmagan
                                    </span>
                                  )}
                                </span>
                              </div>
                            </td>
                            {z.cells.map(([m, f], i) => (
                              <PairCells key={i} male={m} female={f} zone />
                            ))}
                            <PairCells male={z.male} female={z.female} total tone="primary" zone />
                          </tr>
                        ))}
                    </Fragment>
                  );
                })}
              </tbody>
              <tfoot className="sticky bottom-0 z-20">
                <tr>
                  <td className="sticky left-0 z-30 bg-gray-100 dark:bg-slate-700 px-4 py-2.5 font-semibold text-gray-900 dark:text-white border-t border-r border-gray-200 dark:border-slate-600">
                    Jami
                  </td>
                  {report.totals.map(([m, f], i) => (
                    <PairCells key={i} male={m} female={f} footer />
                  ))}
                  <PairCells male={report.male} female={report.female} total footer tone="primary" />
                </tr>
              </tfoot>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-gray-100 dark:border-slate-700/60 flex flex-wrap items-center gap-3">
          {error && report && (
            <p className="text-[0.78125rem] text-red-600 dark:text-red-400 mr-auto">{error}</p>
          )}
          {report && report.unknown > 0 && !error && (
            <p className="text-[0.75rem] text-amber-700 dark:text-amber-400 mr-auto">
              {fmt(report.unknown)} ta talabgorning jinsi aniqlanmadi (pasport ma'lumoti va JShShIR yo'q)
              — ular ustunlarga kirmagan.
            </p>
          )}
          <div className="ml-auto flex items-center gap-2">
            <button onClick={onClose} className="btn-text">
              Yopish
            </button>
            <PermissionGate permission={PERM.STUDENT_EXPORT_EXCEL}>
              <button
                onClick={handleExport}
                disabled={!hasData || exporting}
                className="btn-primary !h-10 !min-h-[2.5rem]"
              >
                {exporting ? (
                  <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4} />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                ) : (
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                )}
                {exporting ? "Tayyorlanmoqda..." : "Excel yuklab olish"}
              </button>
            </PermissionGate>
          </div>
        </div>
      </div>
    </div>
  );
}

function SummaryTile({ label, value, share }: { label: string; value: number; share: string }) {
  return (
    <div className="surface-tonal px-3.5 py-2.5">
      <p className="text-[0.6875rem] font-medium text-gray-500 dark:text-slate-400">{label}</p>
      <p className="text-lg sm:text-xl font-bold tabular-nums text-gray-900 dark:text-white leading-tight mt-0.5">
        {fmt(value)}
      </p>
      <p className="text-[0.6875rem] tabular-nums text-gray-500 dark:text-slate-400 truncate">{share}</p>
    </div>
  );
}

/**
 * Viloyat nomi katakchasi. Binolar kesimi bor bo'lsa — butun katakcha tugma
 * (MD3 state layer, chevron + «N bino» chip); bo'lmasa oddiy matn, lekin
 * nomlar bir chiziqda tursin deb chevron joyi bo'sh qoldiriladi.
 */
function RegionCell({
  row,
  open,
  indentForChevron,
  onToggle,
}: {
  row: GenderReportRow;
  open: boolean;
  indentForChevron: boolean;
  onToggle: () => void;
}) {
  const expandable = row.zones.length > 0;
  const unknown = row.unknown > 0 && (
    <span
      className="block sm:inline sm:ml-2 text-[0.65625rem] font-normal text-amber-700 dark:text-amber-400"
      title="Jinsi aniqlanmagan talabgorlar — ustunlarga kirmagan"
    >
      +{fmt(row.unknown)} aniqlanmagan
    </span>
  );
  const td =
    "sticky left-0 z-10 bg-surface dark:bg-slate-800 group-hover:bg-gray-50 dark:group-hover:bg-slate-700/60 border-b border-r border-gray-100 dark:border-slate-700/60 max-w-[10rem] sm:max-w-none sm:whitespace-nowrap";

  if (!expandable) {
    return (
      <td className={`${td} px-4 py-2.5 font-medium text-gray-800 dark:text-slate-200`}>
        <div className="flex items-center gap-2">
          {indentForChevron && <span className="w-6 shrink-0" aria-hidden="true" />}
          <span className="min-w-0">
            {row.region_name}
            {unknown}
          </span>
        </div>
      </td>
    );
  }

  return (
    <td className={`${td} p-0`}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={row.zones.map((z) => `gender-zone-${z.zone_id}`).join(" ")}
        title={open ? "Binolarni yopish" : "Binolar kesimini ko'rsatish"}
        className="state-layer w-full flex items-center gap-2 px-4 py-2.5 text-left font-medium text-gray-800 dark:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500"
      >
        <span
          className={`w-6 h-6 shrink-0 rounded-full flex items-center justify-center transition-[transform,background-color,color] duration-200 ease-md-standard ${
            open
              ? "rotate-90 bg-primary-container text-primary-on-container"
              : "text-on-surface-variant"
          }`}
          aria-hidden="true"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M9 5l7 7-7 7" />
          </svg>
        </span>
        <span className="min-w-0">
          {row.region_name}
          <span
            className={`ml-2 inline-flex items-center gap-1 align-middle h-5 px-2 rounded-full border text-[0.65625rem] font-medium tabular-nums transition-colors duration-200 ${
              open
                ? "border-transparent bg-primary-container text-primary-on-container"
                : "border-outline-variant text-on-surface-variant"
            }`}
          >
            <BuildingIcon className="w-3 h-3" />
            {row.zone_count} bino
          </span>
          {unknown}
        </span>
      </button>
    </td>
  );
}

function SubHeads({ tone, withTotal }: { tone?: "primary"; withTotal?: boolean }) {
  const base =
    "px-3 pb-2 pt-1 text-right text-[0.65625rem] font-semibold uppercase tracking-wider border-b border-gray-200 dark:border-slate-700 whitespace-nowrap";
  const bg =
    tone === "primary"
      ? "bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300"
      : "bg-gray-50 dark:bg-slate-800 text-gray-500 dark:text-slate-400";
  return (
    <>
      <th className={`${base} ${bg} border-l`}>Erkak</th>
      <th className={`${base} ${bg}`}>Ayol</th>
      {withTotal && <th className={`${base} ${bg}`}>Jami</th>}
    </>
  );
}

function PairCells({
  male,
  female,
  total,
  footer,
  tone,
  zone,
}: {
  male: number;
  female: number;
  total?: boolean;
  footer?: boolean;
  tone?: "primary";
  /** Bino qatori — tonal fon, ikkinchi darajali matn. */
  zone?: boolean;
}) {
  const bg = footer
    ? "bg-gray-100 dark:bg-slate-700 font-semibold text-gray-900 dark:text-white border-t border-gray-200 dark:border-slate-600"
    : zone
      ? tone === "primary"
        ? "bg-primary-50/60 dark:bg-primary-900/10 font-medium text-on-surface-variant text-[0.8125rem] border-b border-gray-100 dark:border-slate-700/60 group-hover:bg-primary-50 dark:group-hover:bg-primary-900/20"
        : "bg-surface-container-low text-on-surface-variant text-[0.8125rem] border-b border-gray-100 dark:border-slate-700/60 group-hover:bg-surface-container"
      : tone === "primary"
        ? "bg-primary-50/50 dark:bg-primary-900/15 font-semibold text-gray-900 dark:text-white border-b border-gray-100 dark:border-slate-700/60 group-hover:bg-primary-50 dark:group-hover:bg-primary-900/25"
        : "text-gray-700 dark:text-slate-300 border-b border-gray-100 dark:border-slate-700/60 group-hover:bg-gray-50 dark:group-hover:bg-slate-700/40";
  const cell = `px-3 ${zone ? "py-2" : "py-2.5"} text-right tabular-nums whitespace-nowrap ${bg}`;
  const val = (n: number) =>
    n === 0 && !footer ? <span className="text-gray-300 dark:text-slate-600">0</span> : fmt(n);
  return (
    <>
      <td className={`${cell} border-l border-l-gray-200 dark:border-l-slate-700`}>{val(male)}</td>
      <td className={cell}>{val(female)}</td>
      {total && <td className={cell}>{val(male + female)}</td>}
    </>
  );
}

function BuildingIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.8}
        d="M3 21h18M5 21V5a2 2 0 012-2h7a2 2 0 012 2v16m0-10h1a2 2 0 012 2v8M9 7h3m-3 4h3m-3 4h3"
      />
    </svg>
  );
}

/** «Hammasini ochish» — chevronlar tashqariga; «yopish» — ichkariga. */
function ExpandAllIcon({ className, collapse }: { className?: string; collapse: boolean }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d={collapse ? "M8 4l4 4 4-4M8 20l4-4 4 4" : "M8 9l4-4 4 4M8 15l4 4 4-4"}
      />
    </svg>
  );
}

function UsersIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.8}
        d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z"
      />
    </svg>
  );
}
