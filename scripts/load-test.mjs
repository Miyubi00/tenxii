// Uji beban AnonTalk terhadap project Supabase asli.
// Skenario: 35 siswa login serentak, lalu tiap siswa kirim 1 pesan ke 34 siswa lain
// (total 1.190 pesan) serentak. Akun tes dibuat dan dihapus lagi di akhir.
//
// Pemakaian:
//   ADMIN_PASS=password-admin node scripts/load-test.mjs
// Opsional: STUDENTS=35  ADMIN_USER=admin  CLEANUP=1

import { readFileSync } from "node:fs";

const cfgSrc = readFileSync(new URL("../public/config.js", import.meta.url), "utf8");
const URL_BASE = cfgSrc.match(/SUPABASE_URL:\s*"([^"]+)"/)?.[1];
const KEY = cfgSrc.match(/SUPABASE_KEY:\s*"([^"]+)"/)?.[1];
if (!URL_BASE || !KEY) {
  console.error("Gagal membaca SUPABASE_URL / SUPABASE_KEY dari public/config.js");
  process.exit(1);
}

const ADMIN_USER = process.env.ADMIN_USER ?? "admin";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "";
const N = Math.max(2, Number(process.env.STUDENTS ?? 35));
const CLEANUP = process.env.CLEANUP !== "0";
const PREFIX = "TESTBEBAN ";
const NEW_PASS = "uji12345";
const TIMEOUT_MS = 30000;

if (!ADMIN_PASS) {
  console.error("Isi ADMIN_PASS dulu, contoh: ADMIN_PASS=rahasia node scripts/load-test.mjs");
  process.exit(1);
}

const headers = { "Content-Type": "application/json", apikey: KEY };
if (!KEY.startsWith("sb_")) headers.Authorization = "Bearer " + KEY;

async function rpc(name, args = {}, timeoutMs = TIMEOUT_MS) {
  const t0 = performance.now();
  try {
    const res = await fetch(`${URL_BASE}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers,
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    const ms = performance.now() - t0;
    let data = null;
    try { data = JSON.parse(text); } catch { /* body kosong */ }
    if (!res.ok) {
      const code = (data && typeof data === "object" && data.message) || `HTTP_${res.status}`;
      return { ok: false, ms, code, status: res.status };
    }
    if (data && typeof data === "object" && data.ok === false) {
      return { ok: false, ms, code: data.error || "GAGAL", status: res.status, data };
    }
    return { ok: true, ms, status: res.status, data };
  } catch (e) {
    const ms = performance.now() - t0;
    const timeout = e?.name === "TimeoutError" || e?.name === "AbortError";
    return { ok: false, ms, code: timeout ? "TIMEOUT" : "OFFLINE", status: 0 };
  }
}

function stats(msList) {
  if (!msList.length) return null;
  const s = [...msList].sort((a, b) => a - b);
  const at = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return {
    n: s.length,
    avg: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(0),
    p50: +at(0.5).toFixed(0),
    p95: +at(0.95).toFixed(0),
    p99: +at(0.99).toFixed(0),
    max: +s[s.length - 1].toFixed(0),
  };
}

function summarize(label, results) {
  const ok = results.filter((r) => r.ok);
  const errors = {};
  let http5xx = 0;
  let timeouts = 0;
  for (const r of results) {
    if (r.ok) continue;
    errors[r.code] = (errors[r.code] ?? 0) + 1;
    if (r.status >= 500) http5xx++;
    if (r.code === "TIMEOUT") timeouts++;
  }
  const out = {
    tahap: label,
    total: results.length,
    sukses: ok.length,
    gagal: results.length - ok.length,
    "http_5xx": http5xx,
    timeout: timeouts,
    error: errors,
    latensi_ms: stats(ok.map((r) => r.ms)),
  };
  console.log(JSON.stringify(out));
  return out;
}

const ISO = () => new Date().toISOString();
const log = (msg) => console.log(`[${ISO()}] ${msg}`);
const summary = [];

// ------------------------------------------------------------------
// 0. Login admin + bersihkan sisa akun tes dari run sebelumnya
// ------------------------------------------------------------------
log("Login admin...");
const adminLogin = await rpc("app_login", { p_username: ADMIN_USER, p_password: ADMIN_PASS });
if (!adminLogin.ok || !adminLogin.data?.token) {
  console.error("Login admin gagal:", adminLogin.code ?? adminLogin.data);
  process.exit(1);
}
const adminToken = adminLogin.data.token;

async function listStudents() {
  const r = await rpc("admin_overview", { p_token: adminToken });
  if (!r.ok) throw new Error("admin_overview gagal: " + r.code);
  return r.data.students;
}

async function cleanup() {
  if (!CLEANUP) return;
  // Berurutan: hapus serentak bisa deadlock karena cascade antar siswa tes.
  const mine = (await listStudents()).filter((s) => s.name.startsWith(PREFIX));
  if (!mine.length) return;
  log(`Menghapus ${mine.length} akun tes...`);
  const failed = [];
  for (const s of mine) {
    let r = await rpc("admin_delete_student", { p_token: adminToken, p_student: s.id });
    for (let attempt = 0; !r.ok && attempt < 3; attempt++) {
      r = await rpc("admin_delete_student", { p_token: adminToken, p_student: s.id });
    }
    if (!r.ok) failed.push(`${s.name}: ${r.code}`);
  }
  if (failed.length) log(`Gagal hapus ${failed.length}: ${failed.join(", ")}`);
}

if (process.env.ONLY_CLEANUP === "1") {
  await cleanup();
  const ov = await rpc("admin_overview", { p_token: adminToken });
  log(`Data akhir: ${ov.data?.stats?.students} siswa, ${ov.data?.stats?.conversations} percakapan, ${ov.data?.stats?.messages} pesan`);
  process.exit(0);
}

let students = await listStudents();
const leftover = students.filter((s) => s.name.startsWith(PREFIX));
if (leftover.length) {
  await cleanup();
  students = await listStudents();
}
const beforeStats = (await rpc("admin_overview", { p_token: adminToken })).data.stats;
log(`Data awal: ${beforeStats.students} siswa, ${beforeStats.conversations} percakapan, ${beforeStats.messages} pesan`);

// ------------------------------------------------------------------
// 1. Buat 35 akun tes
// ------------------------------------------------------------------
log(`Membuat ${N} akun tes...`);
const names = Array.from({ length: N }, (_, i) => `${PREFIX}${String(i + 1).padStart(2, "0")}`);
const addRes = await rpc("admin_add_students", { p_token: adminToken, p_names: names }, 120000);
if (!addRes.ok) {
  console.error("Gagal membuat akun tes:", addRes.code);
  process.exit(1);
}
const accounts = addRes.data;
if (accounts.length !== N) {
  console.error(`Hanya ${accounts.length} dari ${N} akun yang dibuat.`);
  await cleanup();
  process.exit(1);
}
log(`${accounts.length} akun tes dibuat.`);

// ------------------------------------------------------------------
// 2. LOGIN 35 AKUN SERENTAK
// ------------------------------------------------------------------
log(`LOGIN ${N} akun serentak...`);
const loginResults = await Promise.all(
  accounts.map((a) => rpc("app_login", { p_username: a.username, p_password: a.password })),
);
summary.push(summarize(`login ${N} serentak`, loginResults));

const logged = accounts
  .map((a, i) => ({ ...a, token: loginResults[i].data?.token, me: loginResults[i].data?.me }))
  .filter((a) => a.token);
log(`Login berhasil: ${logged.length}/${N}`);
if (!logged.length) {
  console.error("Tidak ada akun yang berhasil login, tes dihentikan.");
  await cleanup();
  process.exit(1);
}

// ------------------------------------------------------------------
// 3. GANTI PASSWORD AWAL (bcrypt) SERENTAK
// ------------------------------------------------------------------
log(`Ganti password awal ${logged.length} akun serentak...`);
const setpwResults = await Promise.all(
  logged.map((a) => rpc("app_set_password", { p_token: a.token, p_new: NEW_PASS })),
);
summary.push(summarize(`app_set_password ${logged.length} serentak`, setpwResults));
// Akun yang sudah selesai ganti password wajib ikut: kalau gagal, tetap lanjut (mungkin sudah pernah diganti).

// ------------------------------------------------------------------
// 4. Ambil daftar siswa (untuk id penerima) SERENTAK
// ------------------------------------------------------------------
log(`Ambil daftar siswa ${logged.length} akun serentak...`);
const listResults = await Promise.all(
  logged.map((a) => rpc("app_students", { p_token: a.token })),
);
summary.push(summarize(`app_students ${logged.length} serentak`, listResults));

const myIds = new Set(logged.map((a) => a.me?.id).filter(Boolean));
const recipientIds = [...myIds];
log(`ID siswa tes terkumpul: ${recipientIds.length}`);

// ------------------------------------------------------------------
// 5. SEMUA PESAN SERENTAK: tiap siswa kirim ke semua siswa lain
// ------------------------------------------------------------------
const tasks = [];
for (const a of logged) {
  for (const rid of recipientIds) {
    if (rid === a.me?.id) continue;
    tasks.push({ from: a, to: rid });
  }
}
log(`Mengirim ${tasks.length} pesan (${logged.length} x ${recipientIds.length - 1}) serentak...`);
const tSend = performance.now();
const sendResults = await Promise.all(
  tasks.map((t) => rpc("app_start", { p_token: t.from.token, p_recipient: t.to, p_body: "pesan uji beban" })),
);
const wallMs = performance.now() - tSend;
const sendSummary = summarize(`app_start ${tasks.length} pesan serentak`, sendResults);
sendSummary.wall_ms = +wallMs.toFixed(0);
sendSummary.rps = +((tasks.length / wallMs) * 1000).toFixed(1);
console.log(JSON.stringify({ wall_ms: sendSummary.wall_ms, rps: sendSummary.rps }));
summary.push(sendSummary);

// ------------------------------------------------------------------
// 6. CEK SERVER MASIH HIDUP + DATA KONSISTEN
// ------------------------------------------------------------------
log("Cek server setelah beban...");
const afterRes = await rpc("admin_overview", { p_token: adminToken });
if (afterRes.ok) {
  const afterStats = afterRes.data.stats;
  console.log(JSON.stringify({
    cek_setelah_beban: "ok",
    latensi_ms: +afterRes.ms.toFixed(0),
    siswa_tes: afterStats.students - beforeStats.students,
    percakapan_baru: afterStats.conversations - beforeStats.conversations,
    pesan_baru: afterStats.messages - beforeStats.messages,
  }));
} else {
  console.error("SERVER TIDAK MERESPONS admin_overview setelah beban:", afterRes.code);
}

const inboxResults = await Promise.all(
  logged.map((a) => rpc("app_inbox", { p_token: a.token })),
);
summary.push(summarize(`app_inbox ${logged.length} serentak setelah beban`, inboxResults));
const inboxed = inboxResults.filter((r) => r.ok);
const totalInbox = inboxed.reduce((acc, r) => acc + (Array.isArray(r.data) ? r.data.length : 0), 0);
console.log(JSON.stringify({ inbox_total_percakapan_terlihat: totalInbox }));

// ------------------------------------------------------------------
// 7. BERSIHKAN AKUN TES
// ------------------------------------------------------------------
if (CLEANUP) {
  await cleanup();
  const finalOv = await rpc("admin_overview", { p_token: adminToken });
  const finalStats = finalOv.data?.stats;
  const sisa = finalOv.ok ? finalOv.data.students.filter((s) => s.name.startsWith(PREFIX)).length : -1;
  log(`Pembersihan selesai. Sisa akun tes: ${sisa}. Data akhir: ${finalStats?.students} siswa, ${finalStats?.conversations} percakapan, ${finalStats?.messages} pesan.`);
}
log("Selesai.");
