import { call, cfg, errMsg, rpc } from "./api";
import { btn, h, toast } from "./dom";
import { icon } from "./icons";
import { state } from "./state";

export type PushState = "unsupported" | "unconfigured" | "ios-install" | "denied" | "on" | "off";

let swRegPromise: Promise<ServiceWorkerRegistration | null> | null = null;
let messageBound = false;
let lastSynced = "";

function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function isIos(): boolean {
  const ua = navigator.userAgent || "";
  return /iP(hone|ad|od)/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIosNeedsInstall(): boolean {
  return isIos() && !isStandalone();
}

function vapidKey(): string {
  const k = (cfg.VAPID_PUBLIC_KEY ?? "").trim();
  return k && !/^ISI_/.test(k) ? k : "";
}

function b64UrlToBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64url.length % 4)) % 4);
  const bin = atob((b64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const buf = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function keyB64Url(sub: PushSubscription, name: "p256dh" | "auth"): string {
  const raw = sub.getKey(name);
  if (!raw) return "";
  const bytes = new Uint8Array(raw);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function ensureSw(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return Promise.resolve(null);
  if (!swRegPromise) {
    swRegPromise = navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => null);
  }
  return swRegPromise;
}

async function getActiveRegistration(): Promise<ServiceWorkerRegistration | null> {
  const reg = await ensureSw();
  if (!reg) return null;
  try {
    return await navigator.serviceWorker.ready;
  } catch {
    return reg;
  }
}

/** Daftarkan Service Worker dan Dengarkan klik notifikasi dari tab yang sudah terbuka. */
export function initPush(onOpenChat: (convId: string) => void): void {
  if (!("serviceWorker" in navigator)) return;
  void ensureSw();
  if (messageBound) return;
  messageBound = true;
  navigator.serviceWorker.addEventListener("message", (e: MessageEvent) => {
    const data = e.data as { type?: unknown; convId?: unknown } | null;
    if (data?.type === "open-chat") {
      onOpenChat(typeof data.convId === "string" ? data.convId : "");
    }
  });
}

export async function getPushState(): Promise<PushState> {
  if (isIosNeedsInstall()) return "ios-install";
  if (!isPushSupported()) return "unsupported";
  if (!vapidKey()) return "unconfigured";
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission !== "granted") return "off";

  const reg = await getActiveRegistration();
  if (!reg) return "off";
  try {
    const sub = await reg.pushManager.getSubscription();
    return sub ? "on" : "off";
  } catch {
    return "off";
  }
}

async function saveSubscription(sub: PushSubscription): Promise<void> {
  const p256dh = keyB64Url(sub, "p256dh");
  const auth = keyB64Url(sub, "auth");
  if (!sub.endpoint || !p256dh || !auth) throw new Error("Kunci notifikasi tidak lengkap.");
  await call("app_push_save", { p_endpoint: sub.endpoint, p_p256dh: p256dh, p_auth: auth });
  lastSynced = `${state.token}:${sub.endpoint}`;
}

/** Pastikan langganan yang sudah aktif di browser tersinkron ke token sesi terbaru. */
export async function syncPushSubscription(): Promise<void> {
  if (!state.token || !state.me || state.me.is_admin || state.me.must_change) return;
  if (!isPushSupported() || !vapidKey() || Notification.permission !== "granted") return;

  const reg = await getActiveRegistration();
  if (!reg) return;
  try {
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const key = `${state.token}:${sub.endpoint}`;
    if (key === lastSynced) return;
    await saveSubscription(sub);
  } catch {
    /* sinkronisasi latar tidak boleh mengganggu pemakaian app */
  }
}

export async function enablePush(): Promise<PushState> {
  if (isIosNeedsInstall()) return "ios-install";
  if (!isPushSupported()) throw new Error("Browser ini belum mendukung notifikasi push.");
  const pub = vapidKey();
  if (!pub) throw new Error("Notifikasi push belum diaktifkan oleh admin (VAPID_PUBLIC_KEY kosong).");

  const perm = await Notification.requestPermission();
  if (perm === "denied") return "denied";
  if (perm !== "granted") return "off";

  const reg = await getActiveRegistration();
  if (!reg) throw new Error("Service worker gagal dijalankan. Pastikan memakai HTTPS.");

  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    // Jika VAPID key berubah, buat langganan baru agar tidak gagal kirim.
    const existingKey = sub.options.applicationServerKey;
    const expected = b64UrlToBytes(pub);
    let sameKey = false;
    if (existingKey && existingKey.byteLength === expected.byteLength) {
      const a = new Uint8Array(existingKey);
      sameKey = a.every((v, i) => v === expected[i]);
    }
    if (!sameKey) {
      await sub.unsubscribe().catch(() => false);
      sub = null;
    }
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: b64UrlToBytes(pub),
    });
  }
  await saveSubscription(sub);
  return "on";
}

export async function disablePush(): Promise<PushState> {
  if (!isPushSupported()) return "unsupported";
  const reg = await getActiveRegistration();
  const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
  if (sub) {
    const ep = sub.endpoint;
    await call("app_push_delete", { p_endpoint: ep }).catch(() => undefined);
    await sub.unsubscribe().catch(() => false);
  }
  lastSynced = "";
  return "off";
}

/** Lepas langganan push saat logout supaya perangkat lama tidak menerima notif. */
export async function detachPushOnLogout(token: string): Promise<void> {
  lastSynced = "";
  if (!isPushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration("./");
    const sub = await reg?.pushManager.getSubscription();
    if (sub?.endpoint) {
      await rpc("app_push_delete", { p_token: token, p_endpoint: sub.endpoint }).catch(() => undefined);
    }
  } catch {
    /* server juga otomatis menghapus lewat ON DELETE CASCADE saat sesi dihapus */
  }
}

/** Sheet pengaturan notifikasi push (dipanggil dari tombol lonceng di header). */
export async function openPushSheet(onChange?: (st: PushState) => void): Promise<void> {
  const statusEl = h("p", { class: "muted push-desc" }, "Memeriksa status notifikasi…");
  const pillEl = h("span", { class: "badge" }, "…");
  const actionWrap = h("div", { class: "actions" });
  const close = (): void => sheet.remove();

  const sheet = h(
    "div",
    { class: "sheet", onclick: (e: Event) => { if (e.target === sheet) close(); } },
    h(
      "div",
      { class: "card push-card", role: "dialog", "aria-modal": "true", "aria-label": "Notifikasi pesan" },
      h(
        "div",
        { class: "sheet-head" },
        h("div", { class: "step-ic push-ic" }, icon("bell")),
        h(
          "div",
          null,
          h("h3", null, "Notifikasi pesan"),
          pillEl,
        ),
      ),
      statusEl,
      actionWrap,
    ),
  );
  document.body.append(sheet);

  const setBtnLoading = (b: HTMLButtonElement, loading: boolean, idleIcon: "bell" | "bellOff", idleText: string, busyText: string): void => {
    b.disabled = loading;
    b.setAttribute("aria-busy", String(loading));
    if (loading) {
      b.replaceChildren(h("span", { class: "btn-spin", "aria-hidden": "true" }), h("span", null, busyText));
    } else {
      b.replaceChildren(icon(idleIcon), h("span", null, idleText));
    }
  };

  const render = (st: PushState): void => {
    onChange?.(st);
    const closeBtn = btn("Tutup", { cls: "ghost", onclick: close });
    if (st === "on") {
      pillEl.className = "badge in";
      pillEl.textContent = "Aktif";
      statusEl.textContent =
        "Notifikasi aktif di perangkat ini. Kamu tetap dapat pemberitahuan saat ada pesan baru, meski browser sudah ditutup.";
      const offBtn = btn("Matikan", { cls: "ghost grow", icon: "bellOff" });
      offBtn.addEventListener("click", async () => {
        setBtnLoading(offBtn, true, "bellOff", "Matikan", "Mematikan…");
        try {
          const next = await disablePush();
          toast("Notifikasi dimatikan");
          render(next);
        } catch (e) {
          toast(errMsg(e), "bad");
          setBtnLoading(offBtn, false, "bellOff", "Matikan", "Mematikan…");
        }
      });
      actionWrap.replaceChildren(offBtn, btn("Selesai", { cls: "mint", onclick: close }));
      return;
    }

    if (st === "off") {
      pillEl.className = "badge";
      pillEl.textContent = "Nonaktif";
      statusEl.textContent =
        "Aktifkan supaya ada notifikasi langsung saat pesan masuk, termasuk waktu tab atau browser ditutup.";
      const onBtn = btn("Aktifkan notifikasi", { cls: "pink grow", icon: "bell" });
      onBtn.addEventListener("click", async () => {
        setBtnLoading(onBtn, true, "bell", "Aktifkan notifikasi", "Mengaktifkan…");
        try {
          const next = await enablePush();
          if (next === "on") toast("Notifikasi aktif!", "good");
          else if (next === "denied") toast("Izin notifikasi diblokir browser", "bad");
          render(next);
        } catch (e) {
          toast(errMsg(e), "bad");
          setBtnLoading(onBtn, false, "bell", "Aktifkan notifikasi", "Mengaktifkan…");
        }
      });
      actionWrap.replaceChildren(closeBtn, onBtn);
      return;
    }

    if (st === "ios-install") {
      pillEl.className = "badge";
      pillEl.textContent = "Perlu pasang";
      statusEl.textContent =
        "Di iPhone/iPad, notifikasi saat browser ditutup hanya jalan setelah AnonTalk ditambahkan ke layar utama. Tekan ikon Bagikan (Share) → Tambah ke Layar Utama (Add to Home Screen), lalu buka dari sana.";
      actionWrap.replaceChildren(btn("Mengerti", { cls: "mint block", onclick: close }));
      return;
    }

    if (st === "denied") {
      pillEl.className = "badge out";
      pillEl.textContent = "Diblokir";
      statusEl.textContent =
        "Izin notifikasi sebelumnya ditolak. Buka pengaturan situs di browser (ikon gembok/info di dekat alamat), ubah Notifikasi ke Izinkan, lalu muat ulang halaman.";
      actionWrap.replaceChildren(btn("Mengerti", { cls: "mint block", onclick: close }));
      return;
    }

    if (st === "unconfigured") {
      pillEl.className = "badge";
      pillEl.textContent = "Belum siap";
      statusEl.textContent =
        "Fitur notifikasi push belum dikonfigurasi oleh admin (VAPID_PUBLIC_KEY di config.js masih kosong).";
      actionWrap.replaceChildren(closeBtn);
      return;
    }

    pillEl.className = "badge";
    pillEl.textContent = "Tidak didukung";
    statusEl.textContent = "Browser ini belum mendukung Web Push notification. Coba pakai Chrome, Edge, atau Safari terbaru.";
    actionWrap.replaceChildren(closeBtn);
  };

  render(await getPushState());
}
