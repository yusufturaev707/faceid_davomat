import { applyStatusTone, parseApplyDesc, type ApplyStatusTone } from "../utils/applyDesc";

/**
 * `desc_apply` ni o'qiladigan ko'rinishda: ariza turi + holat chipi.
 * Format mos kelmasa (admin qo'lda yozgan izoh) — matn o'zi.
 */

const TONE_CLASS: Record<ApplyStatusTone, string> = {
  new: "bg-primary-100 text-primary-800 dark:bg-primary-900/40 dark:text-primary-200",
  approved: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300",
  rejected: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300",
  neutral: "bg-gray-100 text-gray-700 dark:bg-slate-700 dark:text-slate-200",
};

export function ApplyStatusChip({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium ${TONE_CLASS[applyStatusTone(status)]}`}
    >
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden />
      <span className="min-w-0 break-words">{status}</span>
    </span>
  );
}

export default function ApplyDescView({
  desc,
  labels = true,
  className = "",
}: {
  desc: string | null | undefined;
  /** «Ariza turi» / «Holati» yorliqlari (jadval ichida — false) */
  labels?: boolean;
  className?: string;
}) {
  const parsed = parseApplyDesc(desc);
  if (!parsed) {
    return <p className={`text-xs italic text-gray-400 dark:text-slate-500 ${className}`}>Izoh yo'q</p>;
  }
  if (parsed.note) {
    return (
      <p className={`whitespace-pre-wrap break-words text-xs text-gray-800 dark:text-slate-200 ${className}`}>
        {parsed.note}
      </p>
    );
  }
  return (
    <div className={`space-y-2 ${className}`}>
      {parsed.type && (
        <div>
          {labels && (
            <p className="text-[0.6875rem] font-medium text-gray-500 dark:text-slate-400">Ariza turi</p>
          )}
          <p className="break-words text-sm leading-snug text-gray-900 dark:text-slate-100">{parsed.type}</p>
        </div>
      )}
      {parsed.status && (
        <div>
          {labels && (
            <p className="mb-1 text-[0.6875rem] font-medium text-gray-500 dark:text-slate-400">Holati</p>
          )}
          <ApplyStatusChip status={parsed.status} />
        </div>
      )}
    </div>
  );
}
