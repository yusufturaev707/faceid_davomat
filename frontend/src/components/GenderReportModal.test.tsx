import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GenderReport, GenderReportRow } from "../interfaces";
import GenderReportModal from "./GenderReportModal";

const getGenderReportApi = vi.fn();

vi.mock("../api", () => ({
  getGenderReportApi: (...args: unknown[]) => getGenderReportApi(...args),
  exportGenderReportApi: vi.fn(),
}));
vi.mock("./PermissionGate", () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const zone = (zone_id: number, zone_name: string, m: number, f: number) => ({
  zone_id,
  zone_name,
  zone_number: zone_id,
  cells: [[m, f]] as [number, number][],
  male: m,
  female: f,
  unknown: 0,
});

const region = (
  region_id: number,
  region_name: string,
  zones: ReturnType<typeof zone>[],
): GenderReportRow => {
  const m = zones.reduce((s, z) => s + z.male, 0);
  const f = zones.reduce((s, z) => s + z.female, 0);
  return {
    region_id,
    region_name,
    cells: [[m, f]],
    male: m,
    female: f,
    unknown: 0,
    zone_count: zones.length,
    // Backend qoidasi: 2 va undan ko'p bino bo'lsa kesim qaytadi.
    zones: zones.length >= 2 ? zones : [],
  };
};

const report = (rows: GenderReportRow[]): GenderReport => ({
  test_id: 1,
  test_name: "DTM",
  date_from: "2026-10-12",
  date_to: "2026-10-12",
  columns: [{ day: "2026-10-12", smena_number: 1, smena_name: "1-smena", label: "12-oktabr 1-smena" }],
  rows,
  totals: [[rows.reduce((s, r) => s + r.male, 0), rows.reduce((s, r) => s + r.female, 0)]],
  male: rows.reduce((s, r) => s + r.male, 0),
  female: rows.reduce((s, r) => s + r.female, 0),
  unknown: 0,
});

const PARAMS = { test_id: 1, e_date_from: "2026-10-12", e_date_to: "2026-10-12" };

const renderModal = async () => {
  render(<GenderReportModal params={PARAMS} extraFilterCount={0} onClose={() => {}} />);
  await waitFor(() => expect(screen.queryByText("DTM", { exact: false })).not.toBeNull());
};

describe("GenderReportModal — binolar kesimi", () => {
  beforeEach(() => getGenderReportApi.mockReset());

  it("ko'p binoli viloyat ochiladi/yopiladi, bitta binolida tugma yo'q", async () => {
    getGenderReportApi.mockResolvedValue(
      report([
        region(1, "Andijon", [zone(10, "Bino A1", 3, 4)]),
        region(2, "Toshkent sh.", [zone(20, "Bino T1", 1, 2), zone(21, "Bino T2", 5, 0)]),
      ]),
    );
    await renderModal();

    expect(screen.getByText("1 ta viloyatda", { exact: false })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Andijon/ })).toBeNull();
    const toshkent = screen.getByRole("button", { name: /Toshkent sh\./ });
    expect(toshkent.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Bino T1")).toBeNull();
    // Bitta binoli viloyatning binosi hech qachon alohida qator bo'lmaydi.
    expect(screen.queryByText("Bino A1")).toBeNull();

    fireEvent.click(toshkent);
    expect(toshkent.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Bino T1")).toBeTruthy();
    expect(screen.getByText("Bino T2")).toBeTruthy();

    fireEvent.click(toshkent);
    expect(screen.queryByText("Bino T1")).toBeNull();
  });

  it("«Barcha binolarni ochish» hammasini ochadi va yopadi", async () => {
    getGenderReportApi.mockResolvedValue(
      report([
        region(1, "Andijon", [zone(10, "Bino A1", 1, 1), zone(11, "Bino A2", 1, 1)]),
        region(2, "Toshkent sh.", [zone(20, "Bino T1", 1, 2), zone(21, "Bino T2", 5, 0)]),
      ]),
    );
    await renderModal();

    fireEvent.click(screen.getByRole("button", { name: "Barcha binolarni ochish" }));
    for (const name of ["Bino A1", "Bino A2", "Bino T1", "Bino T2"]) {
      expect(screen.getByText(name)).toBeTruthy();
    }
    fireEvent.click(screen.getByRole("button", { name: "Binolarni yopish" }));
    expect(screen.queryByText("Bino A1")).toBeNull();
    expect(screen.queryByText("Bino T2")).toBeNull();
  });

  it("hisobotda bitta viloyat bo'lsa, binolari darhol ochiq", async () => {
    getGenderReportApi.mockResolvedValue(
      report([region(2, "Toshkent sh.", [zone(20, "Bino T1", 1, 2), zone(21, "Bino T2", 5, 0)])]),
    );
    await renderModal();

    expect(screen.getByText("Bino T1")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Toshkent sh\./ }).getAttribute("aria-expanded"),
    ).toBe("true");
    // Jami plitkasi binolar sonini ham ko'rsatadi.
    expect(screen.getByText("1 viloyat · 2 bino · 1 smena")).toBeTruthy();
  });
});
