// Supabase Edge Function: send-push
// Mengirim Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID ES256) memakai Web Crypto murni
// tanpa dependensi eksternal. Menerima payload dari trigger pg_net maupun Database Webhook.
//
// Secrets yang wajib diset di Supabase:
//   VAPID_PUBLIC_KEY    : public key P-256 uncompressed (base64url, 65 byte)
//   VAPID_PRIVATE_KEY   : private key P-256 raw (base64url, 32 byte)
//   VAPID_SUBJECT       : mis. "mailto:admin@anontalk.example" atau "https://domainmu.com"
//   PUSH_WEBHOOK_SECRET : string acak (>= 16 karakter) yang sama dengan public.configure_push()
//
// SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY sudah tersedia otomatis di Supabase Edge Functions.

const enc = new TextEncoder();

function b64UrlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64UrlDecode(str: string): Uint8Array {
  const pad = "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob((str + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function timingSafeEqual(a: string, b: string): boolean {
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i]! ^ bb[i]!;
  return diff === 0;
}

async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}

async function hkdfExpand(prk: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const out = await hmacSha256(prk, concatBytes(info, new Uint8Array([1])));
  return out.slice(0, length);
}

/** Enkripsi payload Web Push sesuai RFC 8291 (Content-Encoding: aes128gcm). */
export async function encryptWebPushPayload(
  plaintext: string,
  uaPublicKeyB64: string,
  authSecretB64: string,
): Promise<Uint8Array> {
  const uaPublicBytes = b64UrlDecode(uaPublicKeyB64);
  const authSecret = b64UrlDecode(authSecretB64);
  if (uaPublicBytes.length !== 65 || uaPublicBytes[0] !== 4) {
    throw new Error("Invalid p256dh public key");
  }
  if (authSecret.length !== 16) {
    throw new Error("Invalid auth secret length");
  }

  const uaPublic = await crypto.subtle.importKey(
    "raw",
    uaPublicBytes,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const asKeys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublicBytes = new Uint8Array(await crypto.subtle.exportKey("raw", asKeys.publicKey));
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: uaPublic }, asKeys.privateKey, 256),
  );

  // Key derivation RFC 8291 section 3.3
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concatBytes(enc.encode("WebPush: info\0"), uaPublicBytes, asPublicBytes);
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);

  // CEK & nonce RFC 8188 section 2.2-2.3
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmacSha256(salt, ikm);
  const cek = await hkdfExpand(prk, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdfExpand(prk, enc.encode("Content-Encoding: nonce\0"), 12);

  // Plaintext + final delimiter byte 0x02
  const padded = concatBytes(enc.encode(plaintext), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, aesKey, padded),
  );

  // Header aes128gcm: salt(16) || rs(4 BE = 4096) || idlen(1 = 65) || as_public(65)
  const header = new Uint8Array(16 + 4 + 1 + 65);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = 65;
  header.set(asPublicBytes, 21);

  return concatBytes(header, ciphertext);
}

let cachedVapidKey: { key: CryptoKey; pubB64: string } | null = null;

async function getVapidSigningKey(pubB64: string, privB64: string): Promise<CryptoKey> {
  if (cachedVapidKey && cachedVapidKey.pubB64 === pubB64) return cachedVapidKey.key;
  const pubBytes = b64UrlDecode(pubB64);
  const privBytes = b64UrlDecode(privB64);
  if (pubBytes.length !== 65 || pubBytes[0] !== 4 || privBytes.length !== 32) {
    throw new Error("Invalid VAPID key format");
  }
  const jwk: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    x: b64UrlEncode(pubBytes.slice(1, 33)),
    y: b64UrlEncode(pubBytes.slice(33, 65)),
    d: b64UrlEncode(privBytes),
    ext: true,
    key_ops: ["sign"],
  };
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  cachedVapidKey = { key, pubB64 };
  return key;
}

/** Buat header Authorization VAPID (RFC 8292). */
export async function buildVapidAuth(
  endpoint: string,
  pubB64: string,
  privB64: string,
  subject: string,
): Promise<string> {
  const origin = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const header = b64UrlEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64UrlEncode(enc.encode(JSON.stringify({ aud: origin, exp, sub: subject })));
  const signingInput = `${header}.${claims}`;
  const key = await getVapidSigningKey(pubB64, privB64);
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(signingInput)),
  );
  const jwt = `${signingInput}.${b64UrlEncode(sig)}`;
  return `vapid t=${jwt}, k=${pubB64}`;
}

interface PushSub {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
}

interface ResolvedNotification {
  convId: string;
  targetStudentId: string;
  title: string;
  body: string;
}

function restHeaders(serviceKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: serviceKey,
    "Content-Type": "application/json",
  };
  // Key baru "sb_secret_..." bukan JWT, jadi tidak boleh dikirim lewat Authorization.
  if (!serviceKey.startsWith("sb_")) headers["Authorization"] = `Bearer ${serviceKey}`;
  return headers;
}

function truncateBody(raw: string): string {
  const t = raw.trim();
  return t.length > 120 ? t.slice(0, 119) + "…" : t;
}

async function resolvePayload(
  payload: Record<string, unknown>,
  supabaseUrl: string,
  serviceKey: string,
): Promise<ResolvedNotification | null> {
  // Format 1: langsung dari trigger pg_net (_notify_message_push)
  if (typeof payload.target_student_id === "string" && typeof payload.conv_id === "string") {
    return {
      convId: payload.conv_id,
      targetStudentId: payload.target_student_id,
      title: typeof payload.title === "string" && payload.title ? payload.title : "AnonTalk",
      body: typeof payload.body === "string" && payload.body ? payload.body : "Ada pesan baru masuk.",
    };
  }

  // Format 2: Supabase Database Webhook (INSERT pada public.messages)
  const record = payload.record as Record<string, unknown> | undefined;
  if (record && typeof record.conversation_id === "string" && typeof record.author_id === "string") {
    const convRes = await fetch(
      `${supabaseUrl}/rest/v1/conversations?id=eq.${encodeURIComponent(record.conversation_id)}&select=id,sender_id,recipient_id,alias`,
      { headers: restHeaders(serviceKey) },
    );
    if (!convRes.ok) return null;
    const convs = (await convRes.json()) as Array<{
      id: string;
      sender_id: string;
      recipient_id: string;
      alias: string;
    }>;
    const conv = convs[0];
    if (!conv) return null;

    let targetStudentId: string;
    let title: string;
    if (record.author_id === conv.sender_id) {
      targetStudentId = conv.recipient_id;
      title = conv.alias || "Pesan anonim baru";
    } else {
      targetStudentId = conv.sender_id;
      const stRes = await fetch(
        `${supabaseUrl}/rest/v1/students?id=eq.${encodeURIComponent(conv.recipient_id)}&select=name`,
        { headers: restHeaders(serviceKey) },
      );
      const stRows = stRes.ok ? ((await stRes.json()) as Array<{ name: string }>) : [];
      title = stRows[0]?.name || "Balasan baru";
    }

    const rawBody = typeof record.body === "string" ? record.body : "";
    return {
      convId: conv.id,
      targetStudentId,
      title,
      body: rawBody ? truncateBody(rawBody) : "Ada pesan baru masuk.",
    };
  }

  return null;
}

if (typeof Deno !== "undefined" && typeof Deno.serve === "function") {
  Deno.serve(async (req: Request): Promise<Response> => {
    if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });

    const webhookSecret = Deno.env.get("PUSH_WEBHOOK_SECRET") ?? "";
    const providedSecret = req.headers.get("x-push-secret") ?? "";
    if (!webhookSecret || !timingSafeEqual(providedSecret, webhookSecret)) {
      return new Response("Unauthorized", { status: 401 });
    }

    const supabaseUrl = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const vapidPub = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
    const vapidPriv = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
    const vapidSubject = Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@anontalk.local";

    if (!supabaseUrl || !serviceKey || !vapidPub || !vapidPriv) {
      return new Response(JSON.stringify({ ok: false, error: "Server push belum dikonfigurasi." }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    let rawPayload: Record<string, unknown>;
    try {
      rawPayload = (await req.json()) as Record<string, unknown>;
    } catch {
      return new Response("Bad Request", { status: 400 });
    }

    const note = await resolvePayload(rawPayload, supabaseUrl, serviceKey);
    if (!note) {
      return new Response(JSON.stringify({ ok: true, sent: 0, skipped: "invalid_payload" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const subRes = await fetch(
      `${supabaseUrl}/rest/v1/push_subscriptions?student_id=eq.${encodeURIComponent(note.targetStudentId)}&select=id,endpoint,p256dh,auth`,
      { headers: restHeaders(serviceKey) },
    );
    if (!subRes.ok) {
      const detail = (await subRes.text().catch(() => "")).slice(0, 200);
      console.error("push_subscriptions fetch failed:", subRes.status, detail);
      return new Response(JSON.stringify({ ok: false, error: "Gagal mengambil langganan push.", status: subRes.status }), {
        status: 502,
        headers: { "Content-Type": "application/json" },
      });
    }
    const subs = (await subRes.json()) as PushSub[];
    if (!subs.length) {
      return new Response(JSON.stringify({ ok: true, sent: 0 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const pushBodyJson = JSON.stringify({
      convId: note.convId,
      title: note.title,
      body: note.body,
    });

    let sent = 0;
    let removed = 0;
    let failed = 0;

    await Promise.all(
      subs.map(async (sub) => {
        try {
          const encrypted = await encryptWebPushPayload(pushBodyJson, sub.p256dh, sub.auth);
          const authHeader = await buildVapidAuth(sub.endpoint, vapidPub, vapidPriv, vapidSubject);
          const pushRes = await fetch(sub.endpoint, {
            method: "POST",
            headers: {
              Authorization: authHeader,
              "Content-Encoding": "aes128gcm",
              "Content-Type": "application/octet-stream",
              TTL: "86400",
              Urgency: "high",
            },
            body: encrypted,
          });
          if (pushRes.ok) {
            sent++;
          } else if (pushRes.status === 404 || pushRes.status === 410) {
            await fetch(`${supabaseUrl}/rest/v1/push_subscriptions?id=eq.${sub.id}`, {
              method: "DELETE",
              headers: restHeaders(serviceKey),
            });
            removed++;
          } else {
            failed++;
          }
        } catch {
          failed++;
        }
      }),
    );

    return new Response(JSON.stringify({ ok: true, sent, removed, failed }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}
