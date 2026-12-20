import { h } from "./dom";
import { icon } from "./icons";

const RESET_RE = /#\/reset\/([0-9a-f]{32})$/;
const HINT = "Arahkan kamera ke QR dari admin.";

interface Barcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<Barcode[]>;
}
type BarcodeDetectorCtor = new (opts: { formats: string[] }) => BarcodeDetectorLike;
interface Decoder {
  decode: (video: HTMLVideoElement) => Promise<string | null>;
  dispose: () => void;
}

/** Ambil token reset dari isi QR (berupa tautan lengkap). */
export function resetTokenFromText(text: string): string | null {
  return RESET_RE.exec(text.trim())?.[1] ?? null;
}

function camError(e: unknown): string {
  const name = e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "Izin kamera ditolak. Aktifkan izin kamera di browser.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "Kamera tidak ditemukan.";
  if (name === "NotReadableError") return "Kamera sedang dipakai aplikasi lain.";
  return "Kamera gagal dibuka.";
}

/** BarcodeDetector bawaan browser bila ada; jika tidak, jsQR diunduh saat dibutuhkan. */
async function pickDecoder(): Promise<Decoder> {
  const BD = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (BD) {
    try {
      const det = new BD({ formats: ["qr_code"] });
      return {
        decode: async (v) => (await det.detect(v))[0]?.rawValue ?? null,
        dispose: () => undefined,
      };
    } catch { /* lanjut ke jsQR */ }
  }
  const { default: jsQR } = await import("jsqr");
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  return {
    decode: async (v) => {
      const vw = v.videoWidth, vh = v.videoHeight;
      if (!vw || !vh) return null;
      const scale = Math.min(1, 640 / Math.max(vw, vh));
      const w = Math.max(1, Math.round(vw * scale));
      const ht = Math.max(1, Math.round(vh * scale));
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== ht) canvas.height = ht;
      ctx.drawImage(v, 0, 0, w, ht);
      const px = ctx.getImageData(0, 0, w, ht);
      return jsQR(px.data, w, ht, { inversionAttempts: "dontInvert" })?.data ?? null;
    },
    dispose: () => {
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}

/** Buka kamera untuk scan QR reset password dari panel admin. */
export function openQrScanner(): void {
  const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const video = h("video", { class: "scan-video", playsinline: true, autoplay: true, muted: true });
  video.muted = true;
  const note = h("p", { class: "scan-note", role: "status", "aria-live": "polite" }, "Menyiapkan kamera…");
  const retry = h("button", { class: "btn small hidden", type: "button", onclick: () => void start() }, "Coba lagi");
  const closeBtn = h(
    "button",
    { class: "iconbtn", type: "button", "aria-label": "Tutup pemindai", onclick: () => close() },
    icon("x"),
  );
  const overlay = h(
    "div",
    {
      class: "scan",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "Scan QR reset password",
      onclick: (e: Event) => { if (e.target === overlay) close(); },
    },
    h(
      "div",
      { class: "scan-box" },
      h("div", { class: "scan-head" }, h("h3", null, "Scan QR"), closeBtn),
      h(
        "div",
        { class: "scan-view" },
        video,
        h("div", { class: "scan-frame", "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("i")),
      ),
      note,
      retry,
    ),
  );

  let stopped = false;
  let scanTimer = 0;
  let stream: MediaStream | null = null;
  let decoder: Decoder | null = null;
  let busy = false;
  let lastBad = 0;

  function setNote(msg: string, bad = false): void {
    note.textContent = msg;
    note.classList.toggle("bad", bad);
  }

  function fail(msg: string): void {
    setNote(msg, true);
    retry.classList.remove("hidden");
  }

  function stop(): void {
    if (stopped) return;
    stopped = true;
    window.clearTimeout(scanTimer);
    window.removeEventListener("keydown", onKey);
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    decoder?.dispose();
    decoder = null;
    video.srcObject = null;
  }

  function close(): void {
    stop();
    overlay.remove();
    back?.focus();
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key === "Escape") close();
  }

  function handle(text: string): void {
    const token = resetTokenFromText(text);
    if (!token) {
      if (Date.now() - lastBad > 2000) {
        lastBad = Date.now();
        setNote("QR bukan QR reset AnonTalk.", true);
      }
      return;
    }
    close();
    location.hash = "#/reset/" + token;
  }

  function schedule(): void {
    if (stopped) return;
    scanTimer = window.setTimeout(() => void tick(), 150);
  }

  async function tick(): Promise<void> {
    if (stopped) return;
    if (!busy && decoder && video.readyState >= 2 && video.videoWidth) {
      busy = true;
      try {
        const text = await decoder.decode(video);
        if (text && !stopped) handle(text);
      } catch { /* coba frame berikutnya */ }
      busy = false;
    }
    schedule();
  }

  async function start(): Promise<void> {
    retry.classList.add("hidden");
    setNote("Menyiapkan kamera…");
    if (!navigator.mediaDevices?.getUserMedia) {
      return fail("Kamera tidak tersedia. Buka situs lewat HTTPS.");
    }
    try {
      if (!decoder) decoder = await pickDecoder();
      if (stopped) {
        decoder.dispose();
        decoder = null;
        return;
      }
      const media = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" }, width: { ideal: 640 }, height: { ideal: 480 } },
      });
      if (stopped) {
        media.getTracks().forEach((t) => t.stop());
        return;
      }
      stream = media;
      video.srcObject = media;
      await video.play();
      if (stopped) return;
      setNote(HINT);
      schedule();
    } catch (e) {
      if (!stopped) fail(camError(e));
    }
  }

  window.addEventListener("keydown", onKey);
  document.body.append(overlay);
  closeBtn.focus();
  void start();
}
