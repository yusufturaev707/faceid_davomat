/**
 * `students.desc_apply` — to'lovni qaytarish arizasi izohi.
 *
 * Backend «Arizalarni yangilash» (`services/applications_sync.format_apply_desc`)
 * uni bitta o'qiladigan satr qilib yozadi:
 *   `Ariza turi: <applicant_type> · Holati: <status>`
 * (ikki qismdan biri bo'lmasa — faqat bittasi). Desktop shu satrni o'zgarishsiz
 * ko'rsatadi; admin va Mini App esa qismlarga ajratib chiroyli chiqaradi.
 * Admin qo'lda yozgan ixtiyoriy matn ham bo'lishi mumkin — u `note` bo'ladi.
 *
 * FORMATNI O'ZGARTIRSANGIZ — backenddagi `format_apply_desc` ham.
 */

export interface ApplyDesc {
  /** Ariza turi (`applicant_type`) */
  type: string | null;
  /** Ariza holati (`status`) */
  status: string | null;
  /** Format mos kelmagan matn (admin qo'lda yozgan izoh) */
  note: string | null;
}

const TYPE_RE = /^Ariza turi:\s*([\s\S]+?)(?:\s+·\s+Holati:\s*([\s\S]+))?$/;
const STATUS_ONLY_RE = /^Holati:\s*([\s\S]+)$/;

export function parseApplyDesc(desc: string | null | undefined): ApplyDesc | null {
  const text = (desc ?? "").trim();
  if (!text) return null;
  const typed = TYPE_RE.exec(text);
  if (typed) {
    return { type: typed[1].trim(), status: typed[2]?.trim() || null, note: null };
  }
  const statusOnly = STATUS_ONLY_RE.exec(text);
  if (statusOnly) return { type: null, status: statusOnly[1].trim(), note: null };
  return { type: null, status: null, note: text };
}

export type ApplyStatusTone = "new" | "approved" | "rejected" | "neutral";

/**
 * Holat matnidan rang ohangi — faqat ko'rinish uchun (mantiq bunga tayanmaydi).
 * Tashqi tizim holatlari erkin matn: tanilmaganlari `neutral`.
 */
export function applyStatusTone(status: string | null | undefined): ApplyStatusTone {
  const s = (status ?? "").toLowerCase();
  if (!s) return "neutral";
  if (/rad\s|rad$|bekor|qaytarilmaydi|mumkin emas/.test(s)) return "rejected";
  if (/yangi/.test(s)) return "new";
  if (/mumkin|tasdiq|qaytarildi|o['‘’ʻ]tkazildi|to['‘’ʻ]landi|bajarildi/.test(s)) return "approved";
  return "neutral";
}
