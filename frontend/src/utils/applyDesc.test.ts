import { describe, expect, it } from "vitest";
import { applyStatusTone, parseApplyDesc } from "./applyDesc";

describe("parseApplyDesc", () => {
  it("backend formatini qismlarga ajratadi", () => {
    expect(
      parseApplyDesc(
        "Ariza turi: Keyingi imtihonda ishtirok etish (to‘lovni qaytarmasdan) · Holati: To'lov qaytarish mumkin (Buxgalteriya)",
      ),
    ).toEqual({
      type: "Keyingi imtihonda ishtirok etish (to‘lovni qaytarmasdan)",
      status: "To'lov qaytarish mumkin (Buxgalteriya)",
      note: null,
    });
  });

  it("bitta qism ham o'qiladi", () => {
    expect(parseApplyDesc("Ariza turi: O‘zim ishtirok etgan imtihon uchun to‘lovini qaytarish")).toEqual({
      type: "O‘zim ishtirok etgan imtihon uchun to‘lovini qaytarish",
      status: null,
      note: null,
    });
    expect(parseApplyDesc("Holati: Yangi")).toEqual({ type: null, status: "Yangi", note: null });
  });

  it("qo'lda yozilgan izoh — note", () => {
    expect(parseApplyDesc("Ota-onasi ariza yozdi")).toEqual({
      type: null,
      status: null,
      note: "Ota-onasi ariza yozdi",
    });
  });

  it("bo'sh qiymat — null", () => {
    expect(parseApplyDesc(null)).toBeNull();
    expect(parseApplyDesc("   ")).toBeNull();
  });
});

describe("applyStatusTone", () => {
  it.each([
    ["Yangi", "new"],
    ["To'lov qaytarish mumkin (Buxgalteriya)", "approved"],
    ["Rad etildi", "rejected"],
    ["Ko'rib chiqilmoqda", "neutral"],
    [null, "neutral"],
  ])("%s → %s", (status, tone) => {
    expect(applyStatusTone(status)).toBe(tone);
  });
});
