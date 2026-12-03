/**
 * «JShShIR + rasm» — bazadagi rasm nomzodniki bo'lmaganda davomatga qo'shish.
 *
 * Test uchun yuklangan rasm ba'zan nomzodniki emas (ota-onasi yoki boshqa odamniki) —
 * «Baza + test» ham, «GTSP + test» ham bunday nomzodni o'tkazmaydi. Oqim (desktop
 * «JShShIR» oynasidagi qo'lda qo'shish bilan bir xil):
 *   1. JShShIR → talabgor shu smenada ekani tekshiriladi (`POST /cert-lookup`),
 *      bazadagi rasm ko'rsatiladi — operator u nomzodniki emasligini ko'radi;
 *   2. nomzod suratga olinadi (faqat kamera — surat dalil, `StudentLog` ga yoziladi);
 *   3. «Davomatga qo'shish» (`POST /cert-attendance`) — yuz solishtirilmaydi, server
 *      suratda yuz borligini tekshiradi va `Student.is_cert=True` yozadi: admin panelda
 *      bunday nomzodlar «JShShIR bilan kirgan» deb alohida ko'rinadi.
 */

import { useState, type ReactElement } from "react";
import { api } from "../api";
import { ApplicationNotice } from "../components/ApplicationNotice";
import { Pencil } from "../components/icons";
import { JshshirSearch } from "../components/JshshirSearch";
import { SelfiePicker } from "../components/SelfiePicker";
import { StudentSlotSection } from "../components/StudentSlot";
import { Button, Card, MainButton, Notice, Screen, useToast } from "../components/ui";
import { useApp } from "../context";
import { useBackHandler } from "../navigation";
import { telegram } from "../telegram";
import type {
  CertAttendanceResponse,
  CertLookupResponse,
  ReadySession,
  SmenaInfo,
} from "../types";
import { formatDay } from "../utils/format";
import type { PreparedImage } from "../utils/image";

type State =
  | { step: "search"; rejected?: CertLookupResponse }
  | { step: "photo"; lookup: CertLookupResponse }
  | { step: "done"; lookup: CertLookupResponse; result: CertAttendanceResponse };

export function CertScreen({ session, smena }: { session: ReadySession; smena: SmenaInfo }) {
  const { region } = useApp();
  const toast = useToast();
  const [state, setState] = useState<State>({ step: "search" });
  const [jshshir, setJshshir] = useState("");
  const [selfie, setSelfie] = useState<PreparedImage | null>(null);
  const [processing, setProcessing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [faceError, setFaceError] = useState<string | null>(null);

  useBackHandler(() => {
    if (busy) return true;
    if (state.step === "photo") {
      setState({ step: "search" });
      return true;
    }
    return false;
  });

  const reset = () => {
    setState({ step: "search" });
    setJshshir("");
    setSelfie(null);
    setFaceError(null);
    window.scrollTo(0, 0);
  };

  const lookup = async (value: string) => {
    setJshshir(value);
    setBusy(true);
    try {
      const response = await api.certLookup({
        session_id: session.id,
        session_smena_id: smena.id,
        region_id: region.id,
        jshshir: value,
      });
      if (response.status === "in_smena" && response.slot) {
        telegram.haptic(response.can_attend ? "success" : "warning");
        setSelfie(null);
        setFaceError(null);
        setState({ step: "photo", lookup: response });
      } else {
        telegram.haptic("warning");
        setState({ step: "search", rejected: response });
      }
      window.scrollTo(0, 0);
    } catch (err) {
      telegram.haptic("error");
      toast((err as Error).message, "destructive");
    } finally {
      setBusy(false);
    }
  };

  const attend = async (lookupResult: CertLookupResponse) => {
    if (!selfie || !lookupResult.slot) return;
    setBusy(true);
    setFaceError(null);
    try {
      const result = await api.certAttendance({
        student_id: lookupResult.slot.student_id,
        session_smena_id: smena.id,
        region_id: region.id,
        jshshir,
        selfie_b64: selfie.base64,
      });
      if (result.status === "no_face") {
        // Surat yaroqsiz — shu qadamda qolamiz, operator qayta suratga oladi.
        telegram.haptic("warning");
        setFaceError(result.message);
        return;
      }
      telegram.haptic(result.status === "ok" ? "success" : "warning");
      setState({ step: "done", lookup: lookupResult, result });
      window.scrollTo(0, 0);
    } catch (err) {
      telegram.haptic("error");
      toast((err as Error).message, "destructive");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title="JShShIR + rasm" subtitle={`${smena.smena_name} • ${formatDay(smena.day)}`}>
      {state.step === "search" && (
        <>
          {state.rejected ? (
            <LookupRejected result={state.rejected} jshshir={jshshir} />
          ) : (
            <Notice tone="accent" title="Bazadagi rasm nomzodniki bo'lmasa">
              {
                "Masalan, ota-onasining yoki boshqa odamning rasmi yuklangan. JShShIR kiriting, nomzodning o'zini suratga oling va davomatga qo'shing.\nYuz solishtirilmaydi — admin panelda «JShShIR bilan kirgan» deb belgilanadi."
              }
            </Notice>
          )}
          {state.rejected?.slot && (
            <StudentSlotSection slot={state.rejected.slot} title="Talabgorning testdagi joyi" />
          )}
          <JshshirSearch
            key={state.rejected ? "retry" : "first"}
            initial={jshshir}
            loading={busy}
            footer="Talabgor faqat shu smenada va tanlangan viloyatda qidiriladi."
            onSearch={(value) => void lookup(value)}
          />
        </>
      )}

      {state.step === "photo" && state.lookup.slot && (
        <>
          {state.lookup.can_attend ? (
            <Notice tone="warning" title="Yuz tekshiruvisiz qo'shiladi">
              Nomzod shaxsini hujjati bo'yicha tasdiqlang. Surat davomat logiga dalil sifatida yoziladi.
            </Notice>
          ) : (
            <Notice tone="accent" title="Talabgor allaqachon davomatga qo'shilgan" />
          )}

          <PhotoPair dbPhoto={state.lookup.photo_b64} selfie={selfie} />
          <StudentSlotSection slot={state.lookup.slot} title="Talabgor" />

          {state.lookup.can_attend ? (
            <>
              {faceError && (
                <Notice tone="warning" title="Suratda yuz aniqlanmadi">
                  {faceError}
                </Notice>
              )}
              <SelfiePicker
                selfie={selfie}
                onSelfie={(image) => {
                  setSelfie(image);
                  setFaceError(null);
                }}
                disabled={busy}
                allowGallery={false}
                title="Nomzod surati"
                footer="Nomzodning o'zini, yuzi to'liq ko'rinadigan qilib suratga oling."
                emptyText="Surat hali olinmagan"
                onProcessingChange={setProcessing}
              />
              <Button
                variant="plain"
                onClick={() => setState({ step: "search" })}
                disabled={busy}
                icon={<Pencil width={18} height={18} />}
              >
                JShShIRni o'zgartirish
              </Button>
              <MainButton
                text="Davomatga qo'shish"
                onClick={() => void attend(state.lookup)}
                disabled={!selfie || processing}
                loading={busy}
              />
            </>
          ) : (
            <MainButton text="Keyingi talabgor" onClick={reset} />
          )}
        </>
      )}

      {state.step === "done" && (
        <>
          <AttendanceResult result={state.result} />
          <PhotoPair dbPhoto={state.lookup.photo_b64} selfie={selfie} />
          {state.lookup.slot && <StudentSlotSection slot={state.lookup.slot} title="Talabgor" />}
          <MainButton text="Keyingi talabgor" onClick={reset} />
        </>
      )}
    </Screen>
  );
}

function LookupRejected({ result, jshshir }: { result: CertLookupResponse; jshshir: string }) {
  switch (result.status) {
    case "wrong_slot":
      return (
        <Notice tone="warning" title="Talabgor bu smenada yo'q">
          {`${result.message}\nBu holatda davomatga qo'shib bo'lmaydi.`}
        </Notice>
      );
    case "not_in_session":
      return (
        <Notice tone="destructive" title="Talabgor bu test tadbirida yo'q">
          {`JShShIR: ${jshshir}\n${result.message}`}
        </Notice>
      );
    case "applied":
      return <ApplicationNotice message={result.message} />;
    default:
      return <Notice tone="destructive" title="Xatolik">{result.message || result.status}</Notice>;
  }
}

function AttendanceResult({ result }: { result: CertAttendanceResponse }): ReactElement {
  switch (result.status) {
    case "ok":
      return (
        <Notice tone="success" title="Davomatga qo'shildi">
          {`${result.message}\nYuz tekshiruvisiz — admin panelda «JShShIR bilan kirgan» deb belgilandi.`}
        </Notice>
      );
    case "already_entered":
      return <Notice tone="accent" title="Talabgor allaqachon kirgan">{result.message}</Notice>;
    case "applied":
      return <ApplicationNotice message={result.message} />;
    case "not_found":
      return <Notice tone="destructive" title="Talabgor topilmadi">{result.message}</Notice>;
    default:
      return <Notice tone="destructive" title="Xatolik">{result.message || result.status}</Notice>;
  }
}

function photoSrc(b64: string): string {
  return b64.startsWith("data:") ? b64 : `data:image/jpeg;base64,${b64}`;
}

/** Bazadagi rasm va yangi surat yonma-yon — operator ko'z bilan solishtiradi. */
function PhotoPair({ dbPhoto, selfie }: { dbPhoto: string | null; selfie: PreparedImage | null }) {
  const items = [
    { src: dbPhoto ? photoSrc(dbPhoto) : null, label: "Bazadagi rasm", empty: "Rasm yo'q" },
    { src: selfie?.dataUrl ?? null, label: "Yangi surat", empty: "Olinmagan" },
  ];
  return (
    <Card>
      <div className="grid grid-cols-2 gap-3">
        {items.map(({ src, label, empty }) => (
          <figure key={label} className="space-y-1.5">
            {src ? (
              <img src={src} alt={label} className="aspect-[3/4] w-full rounded-xl bg-tg-secondary object-cover" />
            ) : (
              <div className="flex aspect-[3/4] w-full items-center justify-center rounded-xl bg-tg-secondary text-[13px] text-tg-hint">
                {empty}
              </div>
            )}
            <figcaption className="text-center text-[12px] text-tg-hint">{label}</figcaption>
          </figure>
        ))}
      </div>
    </Card>
  );
}
