import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ApplicationsSyncState } from "../api";
import ApplicationsSyncModal from "./ApplicationsSyncModal";

const getApplicationsSyncApi = vi.fn();
const startApplicationsSyncApi = vi.fn();

vi.mock("../api", () => ({
  getApplicationsSyncApi: (...a: unknown[]) => getApplicationsSyncApi(...a),
  startApplicationsSyncApi: (...a: unknown[]) => startApplicationsSyncApi(...a),
}));

const counts = {
  api_total: 0, received: 0, applications: 0, applied_new: 0,
  updated: 0, unchanged: 0, entered: 0, not_found: 0,
};

const base = (over: Partial<ApplicationsSyncState> = {}): ApplicationsSyncState => ({
  source: {
    test_key: "ms", test_name: "Milliy sertifikat", supported: true,
    configured: true, env_name: "API_MS", message: "",
  },
  students_loaded: true, students_loading: false, can_run: true, blocked_reason: "",
  status: "idle", message: "", triggered_by: null,
  queued_at: null, started_at: null, finished_at: null, current_day: null,
  days: [], totals: { ...counts }, applied_total: null,
  entered_items: [], not_found_items: [],
  ...over,
});

const DESC = "Ariza turi: Keyingi imtihonda ishtirok etish (to‘lovni qaytarmasdan) · Holati: Yangi";

describe("ApplicationsSyncModal", () => {
  beforeEach(() => {
    getApplicationsSyncApi.mockReset();
    startApplicationsSyncApi.mockReset();
  });

  it("natija: kun jadvali, kirganlar ro'yxati va o'qiladigan ariza", async () => {
    getApplicationsSyncApi.mockResolvedValue(
      base({
        status: "completed",
        message: "3 ta ariza: 1 ta yangi belgilandi, 0 ta yangilandi",
        finished_at: "2026-12-03T10:00:00+00:00",
        triggered_by: "Ali Valiyev",
        applied_total: 12,
        days: [
          { ...counts, day: "2026-12-10", status: "completed", message: "", pages_done: 1, pages_total: 1,
            applications: 3, applied_new: 1, entered: 1, not_found: 1 },
          { ...counts, day: "2026-12-11", status: "error", message: "Arizalar API'si: server xatosi HTTP 502",
            pages_done: 0, pages_total: 0 },
        ],
        totals: { ...counts, applications: 3, applied_new: 1, entered: 1, not_found: 1 },
        entered_items: [
          { student_id: 5, fio: "ALIYEV VALI", imei: "12345678901234", task_id: 777, day: "2026-12-10", desc: DESC },
        ],
        not_found_items: [{ task_id: 999, day: "2026-12-10", desc: DESC }],
      }),
    );

    render(<ApplicationsSyncModal sessionId={1} onClose={() => {}} />);

    expect(await screen.findByText("Arizalar biriktirildi")).toBeInTheDocument();
    expect(screen.getByText(/Sessiyada jami arizali: 12/)).toBeInTheDocument();
    expect(screen.getAllByText("10-dekabr, 2026").length).toBeGreaterThan(0);
    expect(screen.getByText("Arizalar API'si: server xatosi HTTP 502")).toBeInTheDocument();
    expect(screen.getByText("ALIYEV VALI")).toBeInTheDocument();
    // desc_apply qismlarga ajratilgan: tur va holat chipi alohida.
    expect(screen.getAllByText("Keyingi imtihonda ishtirok etish (to‘lovni qaytarmasdan)").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Yangi").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Qayta biriktirish/ })).toBeEnabled();
  });

  it("qo'llab-quvvatlanmagan test turida tugma o'chiq va sababi ko'rinadi", async () => {
    getApplicationsSyncApi.mockResolvedValue(
      base({
        source: {
          test_key: "iiv", test_name: "IIV", supported: false, configured: false,
          env_name: null, message: "Bu test turi uchun arizalar API'si yo'q",
        },
        can_run: false,
        blocked_reason: "Bu test turi uchun arizalar API'si yo'q",
      }),
    );

    render(<ApplicationsSyncModal sessionId={1} onClose={() => {}} />);

    expect(await screen.findByText("Bu test turi uchun arizalar API'si yo'q")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Arizalarni biriktirish/ })).toBeDisabled();
  });

  it("talabgorlar yuklanmagan bo'lsa tugma o'chiq", async () => {
    getApplicationsSyncApi.mockResolvedValue(
      base({
        students_loaded: false,
        can_run: false,
        blocked_reason: "Avval talabgorlarni yuklab oling — arizalar yuklangan talabgorlarga biriktiriladi",
      }),
    );

    render(<ApplicationsSyncModal sessionId={1} onClose={() => {}} />);

    expect(await screen.findByText(/Avval talabgorlarni yuklab oling/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Arizalarni biriktirish/ })).toBeDisabled();
    expect(startApplicationsSyncApi).not.toHaveBeenCalled();
  });

  it("tugma jarayonni boshlaydi va navbat holatini ko'rsatadi", async () => {
    getApplicationsSyncApi.mockResolvedValue(base());
    startApplicationsSyncApi.mockResolvedValue(
      base({ status: "queued", can_run: false, triggered_by: "Ali Valiyev", queued_at: new Date().toISOString() }),
    );

    render(<ApplicationsSyncModal sessionId={7} onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /Arizalarni biriktirish/ }));

    await waitFor(() => expect(startApplicationsSyncApi).toHaveBeenCalledWith(7));
    expect(await screen.findByText("Navbatda — worker kutilmoqda")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Biriktirilmoqda/ })).toBeDisabled();
  });
});
