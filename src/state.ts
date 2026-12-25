import type { ConvKind, Me } from "./types";

export type View = "login" | "setpw" | "reset" | "home" | "chat" | "admin";

export const state = {
  token: null as string | null,
  me: null as Me | null,
  tab: "inbox" as "inbox" | "new",
  inboxFilter: "all" as "all" | "unread" | ConvKind | "fav",
  inboxQuery: "",
  pickFilter: "all" as "all" | "chat",
  pickQuery: "",
  view: "login" as View,
  convId: null as string | null,
};

export function canUseAdminChat(me: Me | null | undefined): boolean {
  return Boolean(me?.is_admin && me.can_anon_chat);
}

export const LS_TOKEN = "sk_token";
export const SS_RESET = "sk_reset";

function safe<T>(fn: () => T, fallback: T): T {
  try { return fn(); } catch { return fallback; }
}

export const store = {
  get: (k: string): string | null => safe(() => localStorage.getItem(k), null),
  set: (k: string, v: string): void => safe(() => localStorage.setItem(k, v), undefined),
  del: (k: string): void => safe(() => localStorage.removeItem(k), undefined),
};

export const session = {
  get: (k: string): string | null => safe(() => sessionStorage.getItem(k), null),
  set: (k: string, v: string): void => safe(() => sessionStorage.setItem(k, v), undefined),
  del: (k: string): void => safe(() => sessionStorage.removeItem(k), undefined),
};

/** Daftar layar. Diisi di main.ts supaya antar-modul tidak saling impor melingkar. */
export const views = {
  login: (_msg?: string): void => undefined,
  setpw: (): void => undefined,
  reset: (_token: string): void => undefined,
  home: (): void => undefined,
  chat: (_convId: string): void => undefined,
  admin: (): void => undefined,
  /** Arahkan ke layar yang tepat sesuai status akun. */
  enter: (): Promise<void> => Promise.resolve(),
};
