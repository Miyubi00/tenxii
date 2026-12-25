import { RealtimeClient, REALTIME_SUBSCRIBE_STATES } from "@supabase/realtime-js";
import { call, cfg } from "./api";
import { state } from "./state";

/**
 * Supabase Realtime: channel privat "session:<token>" per sesi login.
 * Database hanya mengirim sinyal kecil (conversation id / sesi berakhir) lewat
 * Broadcast from Database, lalu data lengkap tetap diambil lewat RPC.
 */
export type RealtimeEvent =
  | { type: "message"; conv: string }
  | { type: "read"; conv: string }
  | { type: "react"; conv: string }
  | { type: "archive"; conv: string }
  | { type: "resume" }
  | { type: "session" }
  | { type: "status"; connected: boolean };

let client: RealtimeClient | null = null;
let activeToken: string | null = null;
let connected = false;
let handler: ((e: RealtimeEvent) => void) | null = null;

function emit(e: RealtimeEvent): void {
  try {
    handler?.(e);
  } catch {
    /* abaikan error handler view */
  }
}

/** Satu handler aktif untuk view yang sedang tampil. */
export function setRealtimeHandler(fn: ((e: RealtimeEvent) => void) | null): void {
  handler = fn;
}

export function isRealtimeConnected(): boolean {
  return connected;
}

export function connectRealtime(token: string): void {
  if (token === activeToken) return;
  disconnectRealtime();
  activeToken = token;
  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_KEY) return;

  const endpoint = cfg.SUPABASE_URL.replace(/^http/i, "ws").replace(/\/+$/, "") + "/realtime/v1";
  let rt: RealtimeClient;
  try {
    rt = new RealtimeClient(endpoint, { params: { apikey: cfg.SUPABASE_KEY } });
  } catch {
    return;
  }
  client = rt;

  const convOf = (m: unknown): string => {
    let payload = (m as { payload?: unknown } | null)?.payload;
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch {
        return "";
      }
    }
    const conv = (payload as { conv?: unknown } | null | undefined)?.conv;
    return typeof conv === "string" ? conv : "";
  };

  const channel = rt.channel("session:" + token, { config: { private: true } });
  channel
    .on("broadcast", { event: "message" }, (m) => {
      if (client !== rt) return;
      const conv = convOf(m);
      if (conv) emit({ type: "message", conv });
    })
    .on("broadcast", { event: "read" }, (m) => {
      if (client !== rt) return;
      const conv = convOf(m);
      if (conv) emit({ type: "read", conv });
    })
    .on("broadcast", { event: "react" }, (m) => {
      if (client !== rt) return;
      const conv = convOf(m);
      if (conv) emit({ type: "react", conv });
    })
    .on("broadcast", { event: "archive" }, (m) => {
      if (client !== rt) return;
      const conv = convOf(m);
      if (conv) emit({ type: "archive", conv });
    })
    .on("broadcast", { event: "session" }, () => {
      if (client !== rt || state.token !== activeToken) return;
      emit({ type: "session" });
      // Pastikan sesi benar-benar habis; kalau iya, call() memicu hooks.onExpired.
      void call("app_me").catch(() => undefined);
    })
    .subscribe((status) => {
      if (client !== rt) return;
      const ok = status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED;
      if (ok === connected) return;
      connected = ok;
      emit({ type: "status", connected });
    });
}

export function disconnectRealtime(): void {
  const old = client;
  client = null;
  activeToken = null;
  connected = false;
  if (old) {
    try {
      void old.disconnect();
    } catch {
      /* abaikan */
    }
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && activeToken && connected) emit({ type: "resume" });
  });
}
