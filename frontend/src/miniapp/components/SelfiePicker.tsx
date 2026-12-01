import { useRef, useState, type ReactNode, type RefObject } from "react";
import { prepareImage, SELFIE_OPTIONS, type PreparedImage } from "../utils/image";
import { Camera, ImageIcon, ScanFace } from "./icons";
import { Button, Section, Spinner, useToast } from "./ui";

/**
 * Talabgor surati: oldindan ko'rish + «Kamera» / «Galereya».
 * Face ID (selfi → rasm bilan solishtiriladi) va «JShShIR + rasm» (surat — dalil,
 * shuning uchun faqat kamera: `allowGallery={false}`) uchun umumiy.
 */
export function SelfiePicker({
  selfie,
  onSelfie,
  disabled = false,
  allowGallery = true,
  title = "Talabgor selfisi",
  footer = "Yorug' joyda, yuz to'liq va to'g'ri ko'rinadigan qilib oling.",
  emptyText = "Selfi hali olinmagan",
  onProcessingChange,
}: {
  selfie: PreparedImage | null;
  onSelfie: (image: PreparedImage | null) => void;
  disabled?: boolean;
  allowGallery?: boolean;
  title?: string;
  footer?: ReactNode;
  emptyText?: string;
  /** Rasm siqilayotganda — ota komponent asosiy tugmani to'xtatib turadi. */
  onProcessingChange?: (busy: boolean) => void;
}) {
  const toast = useToast();
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const [processing, setProcessing] = useState(false);

  const setBusy = (busy: boolean) => {
    setProcessing(busy);
    onProcessingChange?.(busy);
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      onSelfie(await prepareImage(file, SELFIE_OPTIONS));
    } catch (err) {
      toast((err as Error).message, "destructive");
    } finally {
      setBusy(false);
    }
  };

  const fileInput = (ref: RefObject<HTMLInputElement>, capture: boolean) => (
    <input
      ref={ref}
      type="file"
      accept="image/*"
      {...(capture ? { capture: "user" as const } : {})}
      className="hidden"
      onChange={(e) => {
        void onFile(e.target.files?.[0]);
        e.target.value = "";
      }}
    />
  );

  const busy = disabled || processing;

  return (
    <>
      <Section title={title} footer={footer}>
        {selfie ? (
          <div className="p-3">
            <img
              src={selfie.dataUrl}
              alt={title}
              className="mx-auto aspect-[3/4] w-full max-w-[200px] rounded-xl object-cover"
            />
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 px-4 py-8 text-center text-tg-hint">
            {processing ? <Spinner /> : <ScanFace width={40} height={40} />}
            <p className="text-[14px]">{processing ? "Rasm tayyorlanmoqda..." : emptyText}</p>
          </div>
        )}
      </Section>

      <div className={allowGallery ? "grid grid-cols-2 gap-3" : ""}>
        <Button
          variant="secondary"
          onClick={() => cameraInput.current?.click()}
          disabled={busy}
          icon={<Camera width={20} height={20} />}
        >
          {selfie ? "Qayta olish" : allowGallery ? "Kamera" : "Suratga olish"}
        </Button>
        {allowGallery && (
          <Button
            variant="secondary"
            onClick={() => galleryInput.current?.click()}
            disabled={busy}
            icon={<ImageIcon width={20} height={20} />}
          >
            Galereya
          </Button>
        )}
      </div>
      {fileInput(cameraInput, true)}
      {allowGallery && fileInput(galleryInput, false)}
    </>
  );
}
