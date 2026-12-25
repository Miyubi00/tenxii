import { reportNet } from "./net";
import { state } from "./state";
import type { AppConfig } from "./types";

export const ERR: Record<string, string> = {
  SESI_HABIS: "Sesi habis, login lagi.",
  LOGIN_GAGAL: "Username atau password salah.",
  AKUN_SEDANG_AKTIF: "Akun ini masih aktif di perangkat atau tab lain. Tutup AnonTalk di sana lalu coba lagi 3 menit, atau minta admin reset password untuk memutus sesi.",
  AKUN_NONAKTIF: "Akun ini sedang dinonaktifkan admin. Minta admin mengaktifkan kembali.",
  TERLALU_BANYAK_PERCOBAAN: "Terlalu banyak percobaan. Coba lagi nanti.",
  WAJIB_GANTI_PASSWORD: "Ganti password awal dulu.",
  PASSWORD_PENDEK: "Password minimal 8 karakter.",
  PASSWORD_TERLALU_PANJANG: "Password maksimal 72 karakter.",
  PASSWORD_TANPA_KAPITAL: "Password harus memuat minimal satu huruf kapital (A-Z).",
  PASSWORD_TANPA_ANGKA: "Password harus memuat minimal satu angka (0-9).",
  PASSWORD_TANPA_UNIK: "Password harus memuat minimal satu karakter unik (mis. !@#).",
  PASSWORD_SAMA_USERNAME: "Password tidak boleh sama dengan username.",
  PASSWORD_HARUS_BEDA: "Password harus beda dari yang awal.",
  SUDAH_GANTI: "Password sudah pernah diganti.",
  QR_TIDAK_VALID: "QR tidak valid. Minta QR baru ke admin.",
  QR_SUDAH_DIGUNAKAN: "QR sudah dipakai. Minta QR baru ke admin.",
  QR_KEDALUWARSA: "QR kedaluwarsa. Minta QR baru ke admin.",
  TERLALU_CEPAT: "Terlalu cepat. Coba sebentar lagi.",
  PESAN_TIDAK_VALID: "Pesan kosong atau lebih dari 1000 karakter.",
  PERCAKAPAN_TIDAK_ADA: "Percakapan tidak ditemukan.",
  PERCAKAPAN_DIARSIPKAN: "Percakapan ini sudah diarsipkan admin dan tidak bisa dibalas lagi.",
  PENERIMA_TIDAK_ADA: "Penerima tidak ditemukan.",
  TIDAK_BISA_KE_DIRI_SENDIRI: "Tidak bisa kirim ke diri sendiri.",
  BUKAN_ADMIN: "Khusus admin.",
  CHAT_TIDAK_DIIZINKAN: "Akun admin ini tidak punya izin untuk membuka halaman Pesan.",
  DAFTAR_KOSONG: "Daftar nama masih kosong.",
  TERLALU_BANYAK: "Maksimal 100 nama sekali tambah.",
  SISWA_TIDAK_ADA: "Siswa tidak ditemukan.",
  PESAN_TIDAK_ADA: "Pesan tidak ditemukan.",
  TANDAAN_PENUH: "Maksimal 100 pesan ditandai. Hapus sebagian dulu di menu Ditandai.",
  PUSH_ENDPOINT_TIDAK_VALID: "Browser ini tidak memberi alamat notifikasi yang valid.",
  PUSH_KUNCI_TIDAK_VALID: "Kunci notifikasi tidak valid. Coba ulangi lagi.",
  REAKSI_TIDAK_VALID: "Reaksi tidak valid.",
  MODE_PENGUMUMAN_TIDAK_VALID: "Pilih cara tampil pengumuman.",
  JUDUL_PENGUMUMAN_TERLALU_PANJANG: "Judul pengumuman maksimal 60 karakter.",
  PENGUMUMAN_TERLALU_PANJANG: "Isi pengumuman maksimal 300 karakter.",
  PENGUMUMAN_KOSONG: "Isi pengumuman dulu sebelum ditayangkan.",
  TANGGAL_PENGUMUMAN_SUDAH_LEWAT: "Tanggal berakhir sudah lewat. Pilih tanggal lain atau kosongkan.",
};

export const cfg: Partial<AppConfig> = window.APP_CONFIG ?? {};

export function isConfigured(): boolean {
  return Boolean(
    cfg.SUPABASE_URL && !/XXXX/.test(cfg.SUPABASE_URL) && cfg.SUPABASE_KEY && !/^ISI_/.test(cfg.SUPABASE_KEY),
  );
}

export class ApiError extends Error {
  constructor(message: string, readonly code = "") {
    super(message);
  }
}

/** Dipasang di main.ts. */
export const hooks = {
  onExpired: (): void => undefined,
  onMustChange: (): void => undefined,
};

export async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const key = cfg.SUPABASE_KEY ?? "";
  const headers: Record<string, string> = { "Content-Type": "application/json", apikey: key };
  // Key baru "sb_publishable_..." bukan JWT, jadi tidak boleh dikirim lewat Authorization.
  if (!key.startsWith("sb_")) headers["Authorization"] = "Bearer " + key;

  let res: Response;
  try {
    res = await fetch(`${cfg.SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers,
      body: JSON.stringify(args),
    });
  } catch {
    reportNet(false);
    throw new ApiError("Tidak ada koneksi internet.", "OFFLINE");
  }
  reportNet(true);

  let data: unknown = null;
  try { data = await res.json(); } catch { /* body kosong */ }

  if (!res.ok) {
    const code = typeof data === "object" && data && "message" in data ? String((data as { message: unknown }).message) : "";
    const friendly = ERR[code] ?? (code && !/function|schema|relation/i.test(code) ? code : "Terjadi kesalahan, coba lagi.");
    throw new ApiError(friendly, code);
  }
  return data as T;
}

/** RPC yang butuh login: token disisipkan otomatis. */
export async function call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const token = state.token;
  try {
    return await rpc<T>(name, { p_token: token, ...args });
  } catch (e) {
    // Abaikan error dari permintaan lama kalau token sudah berganti (mis. baru login ulang).
    if (e instanceof ApiError && state.token === token) {
      if (e.code === "SESI_HABIS") hooks.onExpired();
      else if (e.code === "WAJIB_GANTI_PASSWORD") hooks.onMustChange();
    }
    throw e;
  }
}

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : "Terjadi kesalahan.";
}
