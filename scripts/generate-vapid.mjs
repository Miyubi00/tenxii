// Generator kunci VAPID (EC P-256) + PUSH_WEBHOOK_SECRET untuk Web Push AnonTalk.
// Jalankan:  node scripts/generate-vapid.mjs
// Simpan VAPID_PRIVATE_KEY & PUSH_WEBHOOK_SECRET sebagai rahasia (jangan di-commit!).

import crypto from "node:crypto";

function b64url(buf) {
  return Buffer.from(buf).toString("base64url");
}

const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const pubJwk = publicKey.export({ format: "jwk" });
const privJwk = privateKey.export({ format: "jwk" });

const pubRaw = Buffer.concat([
  Buffer.from([0x04]),
  Buffer.from(pubJwk.x, "base64url"),
  Buffer.from(pubJwk.y, "base64url"),
]);
const privRaw = Buffer.from(privJwk.d, "base64url");
const webhookSecret = b64url(crypto.randomBytes(24));

console.log("=== 1) Isi ke public/config.js (atau dist/config.js) ===");
console.log(`VAPID_PUBLIC_KEY: "${b64url(pubRaw)}",\n`);

console.log("=== 2) Set sebagai secret Supabase Edge Function ===");
console.log(
  `supabase secrets set VAPID_PUBLIC_KEY="${b64url(pubRaw)}" VAPID_PRIVATE_KEY="${b64url(privRaw)}" VAPID_SUBJECT="mailto:admin@example.com" PUSH_WEBHOOK_SECRET="${webhookSecret}"\n`,
);

console.log("=== 3) Jalankan di Supabase SQL Editor (ganti <PROJECT_REF>) ===");
console.log(
  `select public.configure_push('https://<PROJECT_REF>.supabase.co/functions/v1/send-push', '${webhookSecret}');`,
);
