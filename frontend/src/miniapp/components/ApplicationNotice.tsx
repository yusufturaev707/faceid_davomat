import { applyStatusTone, parseApplyDesc, type ApplyStatusTone } from "../../utils/applyDesc";
import { AlertTriangle } from "./icons";

/**
 * «Talabgor arizali» — to'lovni qaytarish arizasi bergan talabgor davomatga
 * kiritilmaydi. Backend `message` ga `desc_apply` ni qo'yadi:
 * `Ariza turi: … · Holati: …` — shu yerda ikki qatorga ajratiladi. Qo'lda
 * yozilgan izoh yoki backend'ning standart xabari bo'lsa — matn o'zi.
 */

const STATUS_CLASS: Record<ApplyStatusTone, string> = {
  new: "tg-tint text-tg-button",
  approved: "tg-tint-success text-tg-success",
  rejected: "tg-tint-destructive text-tg-destructive",
  neutral: "bg-tg-secondary text-tg-text",
};

export function ApplicationNotice({ message }: { message: string }) {
  const parsed = parseApplyDesc(message);

  return (
    <div className="flex gap-3 rounded-2xl p-4 tg-tint-warning">
      <span className="mt-0.5 text-tg-warning">
        <AlertTriangle width={22} height={22} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[16px] font-semibold leading-snug text-tg-text">Talabgor arizali</p>

        {parsed?.note ? (
          <p className="mt-1 whitespace-pre-line text-[14px] leading-snug text-tg-text opacity-80">
            {parsed.note}
          </p>
        ) : (
          <p className="mt-0.5 text-[13px] leading-snug text-tg-hint">
            To'lovni qaytarish uchun ariza bergan — davomatga qo'shib bo'lmaydi
          </p>
        )}

        {parsed && !parsed.note && (
          <div className="mt-3 space-y-2.5">
            {parsed.type && (
              <div>
                <p className="text-[12px] font-medium uppercase tracking-wide text-tg-hint">Ariza turi</p>
                <p className="mt-0.5 text-[15px] leading-snug text-tg-text">{parsed.type}</p>
              </div>
            )}
            {parsed.status && (
              <div>
                <p className="text-[12px] font-medium uppercase tracking-wide text-tg-hint">Holati</p>
                <span
                  className={`mt-1 inline-flex max-w-full items-center gap-1.5 rounded-lg px-2.5 py-1 text-[14px] font-medium ${
                    STATUS_CLASS[applyStatusTone(parsed.status)]
                  }`}
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden />
                  <span className="min-w-0 break-words">{parsed.status}</span>
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
