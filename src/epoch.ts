import { cfg } from "./api";

const KEY = "sk_epoch";

/**
 * "Nomor edisi data" (DATA_EPOCH di config.js). Saat database di-reset, ganti nomornya:
 * perangkat yang membuka web dengan nomor berbeda membersihkan semua catatan lokal AnonTalk
 * (login, panduan, draf, outbox, dll) satu kali, lalu menyimpan nomor baru.
 * Kosongkan DATA_EPOCH untuk mematikan fitur ini.
 */
export function applyDataEpoch(): void {
  const want = String(cfg.DATA_EPOCH ?? "").trim();
  if (!want) return;
  try {
    if (localStorage.getItem(KEY) === want) return;
    for (const st of [localStorage, sessionStorage]) {
      for (let i = st.length - 1; i >= 0; i--) {
        const k = st.key(i);
        if (k?.startsWith("sk_")) st.removeItem(k);
      }
    }
    localStorage.setItem(KEY, want);
  } catch {
    /* penyimpanan tidak tersedia: abaikan */
  }
}
