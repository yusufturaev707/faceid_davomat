import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  getApplicationsSyncApi,
  startApplicationsSyncApi,
  type ApplicationsSyncDay,
  type ApplicationsSyncState,
} from "../api";
import { extractErrorMessage } from "../utils/errorMessage";
import ApplyDescView from "./ApplyDescView";

/**
 * «Arizalarni biriktirish» — to'lovni qaytarish arizalari (CEFR/MS/MS-PEDU
 * `cancel-task-items`) → `students.is_applied` + `desc_apply`.
 *
 * Faqat talabgorlar yuklab olingandan keyin (`can_run` / `blocked_reason` —
 * backend hal qiladi). Talabgorlarni yuklash bu jarayonga aloqasiz.
 *
 * Ish Celery'da: tugma bosilgach dialog holatni polling qiladi. Dialogni
 * yopish jarayonni to'xtatmaydi — qayta ochilganda progress/natija ko'rinadi.
 */

const POLL_MS = 2000;
const QUEUED_WARN_MS = 60_000;

const UZ_MONTHS = [
  "yanvar", "fevral", "mart", "aprel", "may", "iyun",
  "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr",
];

const fmtNum = (n: number) => n.toLocaleString("ru-RU");

/** "2026-05-11" → "11-may, 2026" (sana satri — vaqt zonasi siljimasin). */
function fmtDay(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return m ? `${d}-${UZ_MONTHS[m - 1]}, ${y}` : iso;
}

const fmtDateTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

const isRunning = (s: ApplicationsSyncState | null) =>
  s?.status === "queued" || s?.status === "processing";

export default function ApplicationsSyncModal({
  sessionId,
  onClose,
}: {
  sessionId: number;
  onClose: () => void;
}) {
  const [state, setState] = useState<ApplicationsSyncState | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    const data = await getApplicationsSyncApi(sessionId);
    setState(data);
    setNow(Date.now());
    return data;
  }, [sessionId]);

  useEffect(() => {
    refresh()
      .catch((e) => setError(extractErrorMessage(e)))
      .finally(() => setLoading(false));
  }, [refresh]);

  // Jarayon davomida polling (setTimeout zanjiri — so'rovlar ustma-ust tushmaydi).
  const running = isRunning(state);
  useEffect(() => {
    if (!running) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        await refresh();
      } catch (e) {
        if (alive) setError(extractErrorMessage(e));
      }
      if (alive) timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, POLL_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [running, refresh]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const start = async () => {
    setStarting(true);
    setError("");
    try {
      setState(await startApplicationsSyncApi(sessionId));
      setNow(Date.now());
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setStarting(false);
    }
  };

  const source = state?.source;
  const canRun = !!state?.can_run && !starting;
  // Eskirgan "queued" (worker olmagan) — backend qayta yuborishga ruxsat beradi.
  const busy = starting || (running && !state?.can_run);
  const hasResult = state?.status === "completed" || state?.status === "error";
  const queuedTooLong =
    state?.status === "queued" &&
    !!state.queued_at &&
    now - new Date(state.queued_at).getTime() > QUEUED_WARN_MS;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="applications-dialog-title"
        className="flex w-full sm:max-w-5xl max-h-[94vh] sm:max-h-[90vh] flex-col overflow-hidden rounded-t-[1.75rem] sm:rounded-[1.75rem] bg-white dark:bg-slate-800 shadow-2xl"
      >
        {/* Sarlavha */}
        <div className="flex items-start gap-4 px-6 pt-6 pb-4">
          <div className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300 sm:flex">
            <ReceiptIcon className="h-6 w-6" />
          </div>
          <div className="min-w-0 flex-1">
            <h3
              id="applications-dialog-title"
              className="text-[1.375rem] font-semibold leading-tight text-gray-900 dark:text-white"
            >
              To'lovni qaytarish arizalari
            </h3>
            <p className="mt-1 text-sm text-gray-500 dark:text-slate-400">
              Ariza bergan talabgorlar «Arizali» deb belgilanadi va davomatga kiritilmaydi
            </p>
            {source && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Chip icon={<TagIcon />}>
                  {source.test_name || "Test"}
                  <span className="font-mono text-xs text-gray-400 dark:text-slate-500">{source.test_key || "—"}</span>
                </Chip>
                {source.env_name && (
                  <Chip icon={<LinkIcon />}>
                    <span className="font-mono text-xs">{source.env_name}</span>
                    <span className="text-xs text-gray-400 dark:text-slate-500">→ cancel-task-items</span>
                  </Chip>
                )}
              </div>
            )}
          </div>
          <button onClick={onClose} aria-label="Yopish" className="btn-icon -mr-2 -mt-1">
            <CloseIcon />
          </button>
        </div>

        {/* Tana */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 pb-6">
          {error && (
            <Notice tone="error" title="Xatolik">
              {error}
            </Notice>
          )}

          {loading ? (
            <div className="space-y-4">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-16 animate-pulse rounded-2xl bg-gray-100 dark:bg-slate-700/50" />
              ))}
            </div>
          ) : (
            state && (
              <>
                {!running && state.blocked_reason && (
                  <Notice tone="warning" title="Hozircha biriktirib bo'lmaydi">
                    {state.blocked_reason}
                  </Notice>
                )}

                {/* Yig'iladigan: natija bo'lsa yopiq — 768px balandlikdagi ekranda
                    jadval va ro'yxatlar birinchi ko'rinishda qolishi uchun. */}
                <HowItWorks open={state.status === "idle"}>
                  <ul className="list-disc space-y-1 pl-5">
                    <li>
                      Sessiyaning <b>har bir imtihon kuni</b> bo'yicha arizalar ro'yxati olinadi va
                      arizadagi <code className="rounded bg-black/5 px-1 dark:bg-white/10">task_id</code> shu
                      kundagi talabgorning ID siga solishtiriladi.
                    </li>
                    <li>
                      Topilganlar <b>«Arizali»</b> bo'ladi: Face ID va desktop ro'yxatida davomatga
                      qo'shilmaydi, izohda <b>ariza turi va holati</b> ko'rinadi.
                    </li>
                    <li>
                      Allaqachon <b>kirgan</b> talabgorlarga tegilmaydi — ular pastda alohida ko'rsatiladi.
                    </li>
                    <li>
                      Talabgorlarni yuklash bunga bog'liq emas — yuklash avvalgidek ishlaydi. Talabgorlar
                      qayta yuklansa, arizalarni qayta biriktiring. Belgi avtomatik olib tashlanmaydi.
                    </li>
                  </ul>
                </HowItWorks>

                {state.status === "idle" && (
                  <div className="surface-tonal flex flex-col items-center gap-2 px-6 py-8 text-center">
                    <ReceiptIcon className="h-8 w-8 text-gray-400 dark:text-slate-500" />
                    <p className="text-sm font-medium text-gray-800 dark:text-slate-200">Hali biriktirilmagan</p>
                    <p className="text-xs text-gray-500 dark:text-slate-400">
                      «Arizalarni biriktirish» ni bosing — har kun uchun natija shu yerda chiqadi.
                    </p>
                  </div>
                )}

                {running && <RunningCard state={state} queuedTooLong={queuedTooLong} />}

                {hasResult && <ResultHeader state={state} />}

                {(hasResult || state.status === "processing") && state.days.length > 0 && (
                  <>
                    {hasResult && <Totals state={state} />}
                    <DaysTable days={state.days} currentDay={state.current_day} />
                  </>
                )}

                {hasResult && state.entered_items.length > 0 && (
                  <Collapsible
                    tone="warning"
                    title={`Allaqachon kirgan — ${fmtNum(state.totals.entered)} ta talabgorga tegilmadi`}
                    hint="Ular imtihonda qatnashgan. Ariza noto'g'ri bo'lsa, talabgorlar sahifasida qo'lda belgilang."
                  >
                    <div className="max-h-72 overflow-auto">
                      <table className="w-full min-w-[40rem] text-sm">
                        <thead className="sticky top-0 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:bg-slate-700/60 dark:text-slate-400">
                          <tr>
                            <th className="px-4 py-2.5 text-left">Talabgor</th>
                            <th className="px-4 py-2.5 text-left">Kun</th>
                            <th className="px-4 py-2.5 text-left">Ariza</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 dark:divide-slate-700">
                          {state.entered_items.map((it) => (
                            <tr key={it.student_id} className="align-top">
                              <td className="px-4 py-2.5">
                                <div className="font-medium text-gray-900 dark:text-white">{it.fio || "—"}</div>
                                <div className="font-mono text-xs text-gray-400 dark:text-slate-500">
                                  {it.imei || "—"} · task {it.task_id}
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-4 py-2.5 text-gray-600 dark:text-slate-300">
                                {fmtDay(it.day)}
                              </td>
                              <td className="px-4 py-2.5">
                                <ApplyDescView desc={it.desc} labels={false} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Collapsible>
                )}

                {hasResult && state.not_found_items.length > 0 && (
                  <Collapsible
                    tone="neutral"
                    title={`Sessiyada topilmadi — ${fmtNum(state.totals.not_found)} ta ariza`}
                    hint="Bu task_id lar sessiyaning o'sha kunida yo'q (yuklanmagan yoki boshqa kunga tegishli)."
                  >
                    <div className="max-h-60 overflow-auto">
                      <table className="w-full min-w-[34rem] text-sm">
                        <thead className="sticky top-0 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:bg-slate-700/60 dark:text-slate-400">
                          <tr>
                            <th className="px-4 py-2.5 text-left">task_id</th>
                            <th className="px-4 py-2.5 text-left">Kun</th>
                            <th className="px-4 py-2.5 text-left">Ariza</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 dark:divide-slate-700">
                          {state.not_found_items.map((it) => (
                            <tr key={`${it.day}-${it.task_id}`} className="align-top">
                              <td className="px-4 py-2.5 font-mono text-gray-700 dark:text-slate-200">{it.task_id}</td>
                              <td className="whitespace-nowrap px-4 py-2.5 text-gray-600 dark:text-slate-300">
                                {fmtDay(it.day)}
                              </td>
                              <td className="px-4 py-2.5">
                                <ApplyDescView desc={it.desc} labels={false} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Collapsible>
                )}
              </>
            )
          )}
        </div>

        {/* Amallar */}
        <div className="flex flex-col gap-3 border-t border-gray-200 px-6 py-4 dark:border-slate-700 sm:flex-row sm:items-center">
          <p className="text-xs text-gray-500 dark:text-slate-400 sm:mr-auto">
            {running
              ? "Jarayon fonda davom etadi — oynani yopsangiz ham to'xtamaydi"
              : state?.finished_at
                ? `Oxirgi biriktirish: ${fmtDateTime(state.finished_at)}`
                : "Arizalar tashqi API'dan olinadi"}
          </p>
          <div className="flex gap-2">
            <button onClick={onClose} className="btn-text hidden justify-center sm:inline-flex">
              Yopish
            </button>
            <button onClick={start} disabled={!canRun} className="btn-primary flex-1 sm:flex-none">
              {busy ? <Spinner /> : <RefreshIcon />}
              {busy ? "Biriktirilmoqda..." : hasResult ? "Qayta biriktirish" : "Arizalarni biriktirish"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Jarayon ────────────────────────────────────────────────────────────

function RunningCard({ state, queuedTooLong }: { state: ApplicationsSyncState; queuedTooLong: boolean }) {
  const days = state.days;
  const doneDays = days.filter((d) => d.status === "completed" || d.status === "error").length;
  const current = days.find((d) => d.status === "processing");
  const pageShare = current && current.pages_total ? current.pages_done / current.pages_total : 0;
  const pct = days.length ? Math.min(100, Math.round(((doneDays + pageShare) / days.length) * 100)) : 0;
  const queued = state.status === "queued";

  return (
    <div className="space-y-3">
      <div className="surface-tonal space-y-3 px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="text-primary-600 dark:text-primary-300">
            <Spinner />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-gray-900 dark:text-white">
              {queued ? "Navbatda — worker kutilmoqda" : "Arizalar olinmoqda"}
            </p>
            <p className="text-xs text-gray-500 dark:text-slate-400">
              {queued
                ? state.triggered_by
                  ? `Ishga tushirdi: ${state.triggered_by}`
                  : state.message
                : current
                  ? `${fmtDay(current.day)} · kun ${doneDays + 1}/${days.length}` +
                    (current.pages_total ? ` · sahifa ${current.pages_done}/${current.pages_total}` : "")
                  : `${doneDays}/${days.length} kun`}
            </p>
          </div>
          {!queued && (
            <span className="text-sm font-semibold tabular-nums text-primary-700 dark:text-primary-300">{pct}%</span>
          )}
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-primary-100 dark:bg-primary-900/40">
          {queued ? (
            <div className="h-full w-1/3 animate-pulse rounded-full bg-primary-400" />
          ) : (
            <div className="h-full rounded-full bg-primary-600 transition-all duration-500" style={{ width: `${pct}%` }} />
          )}
        </div>
      </div>
      {queuedTooLong && (
        <Notice tone="warning" title="Jarayon boshlanmadi">
          Vazifa bir daqiqadan beri navbatda. Celery <code className="rounded bg-black/5 px-1 dark:bg-white/10">storage</code>{" "}
          navbati worker'i ishlayotganini tekshiring — u ishga tushgach jarayon o'zi boshlanadi.
        </Notice>
      )}
    </div>
  );
}

// ─── Natija ─────────────────────────────────────────────────────────────

function ResultHeader({ state }: { state: ApplicationsSyncState }) {
  const ok = state.status === "completed";
  return (
    <Notice tone={ok ? "success" : "error"} title={ok ? "Arizalar biriktirildi" : "Biriktirish xatolik bilan tugadi"}>
      <p>{state.message}</p>
      <p className="mt-1 text-xs opacity-80">
        {fmtDateTime(state.finished_at)}
        {state.triggered_by ? ` · ${state.triggered_by}` : ""}
        {state.applied_total != null ? ` · Sessiyada jami arizali: ${fmtNum(state.applied_total)}` : ""}
      </p>
    </Notice>
  );
}

function Totals({ state }: { state: ApplicationsSyncState }) {
  const t = state.totals;
  const tiles: { label: string; value: number; hint: string; tone: string }[] = [
    { label: "Arizalar", value: t.applications, hint: "API'dan, noyob", tone: "text-gray-900 dark:text-white" },
    {
      label: "Yangi belgilandi",
      value: t.applied_new,
      hint: "«Arizali» bo'ldi",
      tone: "text-primary-600 dark:text-primary-400",
    },
    { label: "Yangilandi", value: t.updated, hint: "holati o'zgardi", tone: "text-emerald-600 dark:text-emerald-400" },
    { label: "O'zgarishsiz", value: t.unchanged, hint: "avval ham shunday", tone: "text-gray-900 dark:text-white" },
    {
      label: "Kirgan",
      value: t.entered,
      hint: "tegilmadi",
      tone: t.entered ? "text-amber-600 dark:text-amber-400" : "text-gray-900 dark:text-white",
    },
    { label: "Topilmadi", value: t.not_found, hint: "sessiyada yo'q", tone: "text-gray-500 dark:text-slate-400" },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {tiles.map((tile) => (
        <div key={tile.label} className="surface-tonal px-4 py-3">
          <div className="text-xs font-medium text-gray-500 dark:text-slate-400">{tile.label}</div>
          <div className={`mt-1 text-2xl font-bold tabular-nums ${tile.tone}`}>{fmtNum(tile.value)}</div>
          <div className="text-[0.6875rem] text-gray-400 dark:text-slate-500">{tile.hint}</div>
        </div>
      ))}
    </div>
  );
}

const DAY_STATUS: Record<ApplicationsSyncDay["status"], { label: string; cls: string }> = {
  pending: { label: "Kutilmoqda", cls: "bg-gray-100 text-gray-600 dark:bg-slate-700 dark:text-slate-300" },
  processing: {
    label: "Olinmoqda",
    cls: "bg-primary-100 text-primary-800 dark:bg-primary-900/40 dark:text-primary-200",
  },
  completed: {
    label: "Tayyor",
    cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300",
  },
  error: { label: "Xato", cls: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300" },
};

function DaysTable({ days, currentDay }: { days: ApplicationsSyncDay[]; currentDay: string | null }) {
  const num = (n: number, tone = "") => (
    <td className={`px-4 py-2.5 text-right tabular-nums ${n ? tone : "text-gray-300 dark:text-slate-600"}`}>
      {fmtNum(n)}
    </td>
  );
  return (
    <div className="overflow-hidden rounded-2xl border border-gray-200 dark:border-slate-700">
      <div className="max-h-80 overflow-auto">
        <table className="w-full min-w-[46rem] text-sm">
          <thead className="sticky top-0 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:bg-slate-700/60 dark:text-slate-400">
            <tr>
              <th className="px-4 py-3 text-left">Imtihon kuni</th>
              <th className="px-4 py-3 text-left">Holat</th>
              <th className="px-4 py-3 text-right">Arizalar</th>
              <th className="px-4 py-3 text-right">Yangi</th>
              <th className="px-4 py-3 text-right">Yangilandi</th>
              <th className="px-4 py-3 text-right">O'zgarishsiz</th>
              <th className="px-4 py-3 text-right">Kirgan</th>
              <th className="px-4 py-3 text-right">Topilmadi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-slate-700">
            {days.map((d) => {
              const st = DAY_STATUS[d.status];
              return (
                <tr
                  key={d.day}
                  className={
                    d.status === "error"
                      ? "bg-red-50/60 dark:bg-red-900/10"
                      : d.day === currentDay
                        ? "bg-primary-50/60 dark:bg-primary-900/10"
                        : ""
                  }
                >
                  <td className="px-4 py-2.5 align-top">
                    <div className="font-medium text-gray-900 dark:text-white">{fmtDay(d.day)}</div>
                    {d.message && (
                      <div
                        className={`mt-0.5 max-w-[28rem] text-xs ${
                          d.status === "error" ? "text-red-600 dark:text-red-400" : "text-amber-700 dark:text-amber-400"
                        }`}
                      >
                        {d.message}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 align-top">
                    <span className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-xs font-medium ${st.cls}`}>
                      {d.status === "processing" && <Spinner small />}
                      {st.label}
                      {d.status === "processing" && d.pages_total > 0 && (
                        <span className="tabular-nums opacity-70">
                          {d.pages_done}/{d.pages_total}
                        </span>
                      )}
                    </span>
                  </td>
                  {num(d.applications, "text-gray-900 dark:text-white")}
                  {num(d.applied_new, "font-semibold text-primary-600 dark:text-primary-400")}
                  {num(d.updated, "text-emerald-600 dark:text-emerald-400")}
                  {num(d.unchanged, "text-gray-700 dark:text-slate-300")}
                  {num(d.entered, "font-semibold text-amber-600 dark:text-amber-400")}
                  {num(d.not_found, "text-gray-500 dark:text-slate-400")}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ─── Kichik MD3 bo'laklar ───────────────────────────────────────────────

const NOTICE_TONES = {
  info: {
    box: "bg-primary-50 border-primary-200 text-primary-900 dark:bg-primary-900/20 dark:border-primary-800 dark:text-primary-100",
    icon: "text-primary-600 dark:text-primary-300",
    path: "M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
  },
  warning: {
    box: "bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-900/20 dark:border-amber-800 dark:text-amber-100",
    icon: "text-amber-600 dark:text-amber-300",
    path: "M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z",
  },
  error: {
    box: "bg-red-50 border-red-200 text-red-900 dark:bg-red-900/20 dark:border-red-800 dark:text-red-100",
    icon: "text-red-600 dark:text-red-300",
    path: "M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
  },
  success: {
    box: "bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-900/20 dark:border-emerald-800 dark:text-emerald-100",
    icon: "text-emerald-600 dark:text-emerald-300",
    path: "M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z",
  },
} as const;

function Notice({
  tone,
  title,
  children,
}: {
  tone: keyof typeof NOTICE_TONES;
  title: string;
  children: ReactNode;
}) {
  const t = NOTICE_TONES[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`flex gap-3 rounded-2xl border px-4 py-3.5 ${t.box}`}>
      <svg className={`mt-0.5 h-5 w-5 shrink-0 ${t.icon}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={t.path} />
      </svg>
      <div className="min-w-0 flex-1 text-sm leading-relaxed">
        <div className="font-semibold">{title}</div>
        <div className="opacity-90">{children}</div>
      </div>
    </div>
  );
}

function Collapsible({
  tone,
  title,
  hint,
  children,
}: {
  tone: "warning" | "neutral";
  title: string;
  hint: string;
  children: ReactNode;
}) {
  const head =
    tone === "warning"
      ? "bg-amber-50 text-amber-900 dark:bg-amber-900/20 dark:text-amber-100"
      : "bg-surface-container-low text-gray-800 dark:bg-slate-700/40 dark:text-slate-100";
  return (
    <details className="group overflow-hidden rounded-2xl border border-gray-200 dark:border-slate-700" open={tone === "warning"}>
      <summary
        className={`flex cursor-pointer list-none items-start gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden ${head}`}
      >
        <svg
          className="mt-0.5 h-4 w-4 shrink-0 transition-transform group-open:rotate-90"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
          aria-hidden
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
        </svg>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold">{title}</div>
          <div className="text-xs opacity-80">{hint}</div>
        </div>
      </summary>
      {children}
    </details>
  );
}

function HowItWorks({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <details
      className="group rounded-2xl border border-primary-200 bg-primary-50 text-primary-900 dark:border-primary-800 dark:bg-primary-900/20 dark:text-primary-100"
      open={open}
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <svg className="h-5 w-5 shrink-0 text-primary-600 dark:text-primary-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
        <span className="flex-1">Qanday ishlaydi</span>
        <svg className="h-4 w-4 shrink-0 opacity-70 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </summary>
      <div className="px-4 pb-3.5 pl-12 text-sm leading-relaxed opacity-90">{children}</div>
    </details>
  );
}

function Chip({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex min-h-8 max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-lg border border-gray-300 px-3 py-1 text-sm text-gray-700 dark:border-slate-600 dark:text-slate-200">
      <span className="text-gray-500 dark:text-slate-400">{icon}</span>
      {children}
    </span>
  );
}

// ─── Ikonkalar ──────────────────────────────────────────────────────────

function Icon({ d, className = "h-4 w-4" }: { d: string; className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={d} />
    </svg>
  );
}
const ReceiptIcon =({ className }: { className?: string }) => (
  <Icon
    className={className}
    d="M9 14l-2-2m0 0l2-2m-2 2h7a3 3 0 010 6h-1M5 3h14a1 1 0 011 1v17l-3-2-2 2-3-2-3 2-2-2-3 2V4a1 1 0 011-1z"
  />
);
const RefreshIcon = () => (
  <Icon d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
);
const CloseIcon = () => <Icon className="h-5 w-5" d="M6 18L18 6M6 6l12 12" />;
const TagIcon = () => (
  <Icon d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
);
const LinkIcon = () => (
  <Icon d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
);

function Spinner({ small = false }: { small?: boolean }) {
  return (
    <span
      className={`${small ? "h-3 w-3" : "h-4 w-4"} inline-block animate-spin rounded-full border-2 border-current border-t-transparent`}
      aria-hidden
    />
  );
}
