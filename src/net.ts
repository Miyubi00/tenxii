/** Status koneksi sederhana: dari event browser + hasil nyata permintaan ke server. */
type Listener = (online: boolean) => void;

let ok = typeof navigator === "undefined" ? true : navigator.onLine !== false;
const listeners = new Set<Listener>();

export function isOnline(): boolean {
  return ok;
}

/** Dipanggil api.ts: true bila server terjangkau, false bila fetch gagal total. */
export function reportNet(v: boolean): void {
  if (v === ok) return;
  ok = v;
  for (const fn of listeners) {
    try {
      fn(v);
    } catch {
      /* abaikan */
    }
  }
}

export function onNet(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => reportNet(true));
  window.addEventListener("offline", () => reportNet(false));
}
