import { store } from "./state";

/** Draf ketikan per percakapan, disimpan di perangkat ini saja. Dihapus saat logout. */
const PREFIX = "sk_draft_";
const TTL_MS = 7 * 24 * 3600 * 1000;

export function loadDraft(key: string): string {
  const raw = store.get(PREFIX + key);
  if (!raw) return "";
  try {
    const o = JSON.parse(raw) as { t?: unknown; at?: unknown };
    if (typeof o.t === "string" && typeof o.at === "number" && Date.now() - o.at < TTL_MS) return o.t.slice(0, 1000);
  } catch {
    /* rusak: buang */
  }
  store.del(PREFIX + key);
  return "";
}

export function saveDraft(key: string, text: string): void {
  if (!text.trim()) store.del(PREFIX + key);
  else store.set(PREFIX + key, JSON.stringify({ t: text.slice(0, 1000), at: Date.now() }));
}

export function clearDraft(key: string): void {
  store.del(PREFIX + key);
}

export function clearAllDrafts(): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(PREFIX)) localStorage.removeItem(k);
    }
  } catch {
    /* penyimpanan tidak tersedia */
  }
}

/**
 * Outbox: pesan yang sedang / gagal dikirim, disimpan supaya tidak hilang kalau halaman
 * dimuat ulang atau ditutup. Kuncinya memakai awalan draf sehingga ikut terhapus saat logout.
 */
const OUT_PREFIX = PREFIX + "out_";

export interface OutboxItem {
  t: string;
  at: number;
  r?: number; // id pesan yang dibalas (opsional)
}

export function loadOutbox(key: string): OutboxItem[] {
  const raw = store.get(OUT_PREFIX + key);
  if (!raw) return [];
  try {
    const a = JSON.parse(raw) as unknown;
    if (!Array.isArray(a)) throw new Error("bukan array");
    const out: OutboxItem[] = [];
    for (const o of a as { t?: unknown; at?: unknown; r?: unknown }[]) {
      if (typeof o?.t === "string" && typeof o.at === "number" && Date.now() - o.at < TTL_MS && o.t.trim()) {
        const item: OutboxItem = { t: o.t.slice(0, 1000), at: o.at };
        if (typeof o.r === "number" && Number.isFinite(o.r)) item.r = o.r;
        out.push(item);
      }
    }
    return out.slice(0, 20);
  } catch {
    store.del(OUT_PREFIX + key);
    return [];
  }
}

export function saveOutbox(key: string, items: OutboxItem[]): void {
  if (!items.length) store.del(OUT_PREFIX + key);
  else store.set(OUT_PREFIX + key, JSON.stringify(items.slice(0, 20)));
}
