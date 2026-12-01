import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "../components/ui";
import { AppProvider, type AppState } from "../context";
import { NavigationProvider } from "../navigation";
import type { CertLookupResponse, ReadySession, SmenaInfo, StudentSlot } from "../types";
import { CertScreen } from "./CertScreen";

const certLookup = vi.fn();
const certAttendance = vi.fn();

vi.mock("../api", () => ({
  api: {
    certLookup: (...args: unknown[]) => certLookup(...args),
    certAttendance: (...args: unknown[]) => certAttendance(...args),
  },
  ApiError: class extends Error {},
}));
// jsdom'da canvas yo'q — rasm siqish o'rniga tayyor natija.
vi.mock("../utils/image", () => ({
  SELFIE_OPTIONS: {},
  prepareImage: vi.fn(async () => ({ base64: "U0VMRklF", dataUrl: "data:image/jpeg;base64,U0VMRklF" })),
}));

const JSHSHIR = "31234567890123";
const smena: SmenaInfo = { id: 7, smena_id: 1, smena_number: 1, smena_name: "1-smena", day: "2026-12-01" };
const session: ReadySession = {
  id: 1, name: "S1", test_name: "DTM", start_date: "2026-12-01", finish_date: "2026-12-01", smenas: [smena],
};
const slot: StudentSlot = {
  student_id: 1001, fio: "Aliyev Vali Sobirovich", jshshir: JSHSHIR, region_name: "Toshkent",
  zone_name: "1-bino", test_day: "2026-12-01", smena_number: 1, smena_name: "1-smena", gr_n: 3, sp_n: 12,
  subject_name: null, is_applied: false, is_entered: false,
};
const found: CertLookupResponse = {
  status: "in_smena", can_attend: true, fio: slot.fio, photo_b64: "QkFaQQ==", message: "", slot,
};
const app: AppState = {
  operator: {
    id: 1, fio: "Operator", telegram_id: 5, is_active: true, role: null,
    regions: [{ id: 3, name: "Toshkent", number: 1 }], allowed_region_ids: [3],
  },
  region: { id: 3, name: "Toshkent", number: 1 },
  regions: [{ id: 3, name: "Toshkent", number: 1 }],
  selectRegion: () => {},
};

function renderScreen() {
  render(
    <ToastProvider>
      <AppProvider value={app}>
        <NavigationProvider initial={{ name: "cert", session, smena }}>
          {() => <CertScreen session={session} smena={smena} />}
        </NavigationProvider>
      </AppProvider>
    </ToastProvider>,
  );
}

async function findStudent() {
  fireEvent.change(screen.getByPlaceholderText("14 ta raqam"), { target: { value: JSHSHIR } });
  fireEvent.click(screen.getByRole("button", { name: "Qidirish" }));
  await screen.findByText("Yuz tekshiruvisiz qo'shiladi");
}

function takePhoto() {
  const input = document.querySelector<HTMLInputElement>('input[type="file"][capture]')!;
  fireEvent.change(input, { target: { files: [new File(["x"], "s.jpg", { type: "image/jpeg" })] } });
}

describe("CertScreen — JShShIR + rasm", () => {
  beforeEach(() => {
    certLookup.mockReset();
    certAttendance.mockReset();
    window.scrollTo = vi.fn();
  });

  it("topadi, suratga oladi va yuz tekshiruvisiz qo'shadi", async () => {
    certLookup.mockResolvedValue(found);
    certAttendance.mockResolvedValue({ status: "ok", student_id: 1001, log_id: 9, message: "Talabgor davomatga qo'shildi" });
    renderScreen();
    await findStudent();

    expect(certLookup).toHaveBeenCalledWith({ session_id: 1, session_smena_id: 7, region_id: 3, jshshir: JSHSHIR });
    expect(screen.getByAltText("Bazadagi rasm")).toHaveAttribute("src", "data:image/jpeg;base64,QkFaQQ==");
    expect(screen.getByText("Aliyev Vali Sobirovich")).toBeInTheDocument();
    // Surat — dalil: galereyadan tanlab bo'lmaydi.
    expect(screen.queryByRole("button", { name: "Galereya" })).toBeNull();
    const add = screen.getByRole("button", { name: "Davomatga qo'shish" });
    expect(add).toBeDisabled();

    takePhoto();
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);

    await screen.findByText("Davomatga qo'shildi");
    expect(certAttendance).toHaveBeenCalledWith({
      student_id: 1001, session_smena_id: 7, region_id: 3, jshshir: JSHSHIR, selfie_b64: "U0VMRklF",
    });
    expect(screen.getByRole("button", { name: "Keyingi talabgor" })).toBeInTheDocument();
  });

  it("suratda yuz bo'lmasa shu qadamda qoladi", async () => {
    certLookup.mockResolvedValue(found);
    certAttendance.mockResolvedValue({ status: "no_face", student_id: 1001, log_id: null, message: "Suratda yuz aniqlanmadi." });
    renderScreen();
    await findStudent();
    takePhoto();
    const add = screen.getByRole("button", { name: "Davomatga qo'shish" });
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);

    expect(await screen.findByText("Suratda yuz aniqlanmadi.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Qayta olish" })).toBeInTheDocument();
    expect(screen.queryByText("Davomatga qo'shildi")).toBeNull();
  });

  it("allaqachon kirgan talabgorga qo'shish tugmasi yo'q", async () => {
    certLookup.mockResolvedValue({ ...found, can_attend: false });
    renderScreen();
    fireEvent.change(screen.getByPlaceholderText("14 ta raqam"), { target: { value: JSHSHIR } });
    fireEvent.click(screen.getByRole("button", { name: "Qidirish" }));

    await screen.findByText("Talabgor allaqachon davomatga qo'shilgan");
    expect(screen.queryByRole("button", { name: "Davomatga qo'shish" })).toBeNull();
    expect(screen.getByRole("button", { name: "Keyingi talabgor" })).toBeInTheDocument();
  });

  it("boshqa smenadagi talabgor uchun sabab va joyi ko'rsatiladi", async () => {
    certLookup.mockResolvedValue({
      status: "wrong_slot", can_attend: false, fio: slot.fio, photo_b64: null,
      message: "Talabgor shu test sessiyasida bor, lekin boshqa kun / smena / binoda.", slot,
    });
    renderScreen();
    fireEvent.change(screen.getByPlaceholderText("14 ta raqam"), { target: { value: JSHSHIR } });
    fireEvent.click(screen.getByRole("button", { name: "Qidirish" }));

    await screen.findByText("Talabgor bu smenada yo'q");
    expect(screen.getByText("Talabgorning testdagi joyi")).toBeInTheDocument();
    expect(certAttendance).not.toHaveBeenCalled();
  });
});
