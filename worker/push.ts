/* Web Push (VAPID + RFC 8291 aes128gcm payload encryption).
 *
 * Runs inside the Worker only. Phones receive these pushes through their
 * browser's push service, so a reminder arrives even when the app is closed
 * and the screen is off — the Cloudflare cron asks for it, not the phone.
 *
 * No dependencies: the WebCrypto primitives needed are all present in
 * workerd, and a hand-rolled implementation keeps the bundle (and the
 * workspace file count) small.
 */

const te = new TextEncoder();

/* WebCrypto here is typed against BufferSource<ArrayBuffer>, while a plain
 * Uint8Array is Uint8Array<ArrayBufferLike>. Copying into a fresh buffer both
 * satisfies the type and guarantees the bytes are not a shared view. */
function bytes(value: Uint8Array): BufferSource {
  const copy = new Uint8Array(value.length);
  copy.set(value);
  return copy.buffer;
}

function b64urlToBytes(value: string): Uint8Array {
  const normalised = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalised + "=".repeat((4 - (normalised.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function bytesToB64url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/* The signing key is stored as a JWK (JSON). Keeping the whole key — not just
 * the 32-byte "d" — means the public half can always be derived, and lets the
 * server mint its own key on first use with no manual setup. */
function parseJwk(jwkJson: string): JsonWebKey {
  return JSON.parse(jwkJson) as JsonWebKey;
}

async function importVapidPrivate(jwkJson: string): Promise<CryptoKey> {
  const jwk = parseJwk(jwkJson);
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

/** Creates a VAPID keypair and returns it as a JWK JSON string. */
export async function generateVapidJwk(): Promise<string> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d });
}

/** Uncompressed public point (base64url) that PushManager.subscribe needs. */
export async function vitePublicKey(jwkJson: string): Promise<string> {
  const jwk = parseJwk(jwkJson);
  const x = b64urlToBytes(String(jwk.x));
  const y = b64urlToBytes(String(jwk.y));
  return bytesToB64url(concat(new Uint8Array([4]), x, y));
}

/** VAPID "Authorization" value for one push service origin. */
export async function vapidAuthHeader(jwkJson: string, subject: string, audience: string): Promise<string> {
  const header = bytesToB64url(te.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = bytesToB64url(
    te.encode(
      JSON.stringify({
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
        sub: subject,
      }),
    ),
  );
  const signingInput = te.encode(`${header}.${claims}`);
  const key = await importVapidPrivate(jwkJson);
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, bytes(signingInput)),
  );
  return `vapid t=${header}.${claims}.${bytesToB64url(signature)}, k=${await vitePublicKey(jwkJson)}`;
}

/** HKDF-SHA-256 as used by RFC 8291 (single info block, 16-byte salt). */
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey("raw", bytes(ikm), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: bytes(salt), info: bytes(info) },
    base,
    length * 8,
  );
  return new Uint8Array(bits);
}

/** Encrypts a JSON payload for one subscription (aes128gcm, RFC 8188). */
async function encryptPayload(
  payload: string,
  userPublicKey: Uint8Array,
  userAuthSecret: Uint8Array,
): Promise<Uint8Array> {
  const ephemeral = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const ephemeralPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ephemeral.publicKey));
  const peer = await crypto.subtle.importKey(
    "raw",
    bytes(userPublicKey),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, ephemeral.privateKey, 256),
  );

  const authInfo = te.encode("WebPush: info\0");
  const keyInfo = concat(authInfo, userPublicKey, ephemeralPublic);
  const ikm = await hkdf(userAuthSecret, shared, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);

  // RFC 8188: the record ends with 0x02 (last record) then optional padding.
  const plaintext = concat(te.encode(payload), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", bytes(cek), "AES-GCM", false, ["encrypt"]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: bytes(nonce), tagLength: 128 }, aesKey, bytes(plaintext)),
  );

  // aead128gcm header: salt(16) | rs(4, big endian) | idlen(1) | keyid.
  const recordSize = new Uint8Array([0, 0, 0x10, 0]);
  return concat(salt, recordSize, new Uint8Array([ephemeralPublic.length]), ephemeralPublic, ciphertext);
}

export interface PushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushMessage {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

/** Survives compaction so Console shows exactly what the push service said. */
export const pushTrace: string[] = [];
export function trace(line: string): void {
  pushTrace.push(line);
  if (pushTrace.length > 40) pushTrace.shift();
  console.log("push", line);
}

/**
 * Delivers one notification. Returns "gone" when the push service says the
 * subscription no longer exists, so the caller can prune it.
 */
export async function sendPush(
  subscription: PushSubscriptionRecord,
  message: PushMessage,
  vapidPrivateKey: string,
  subject: string,
): Promise<"sent" | "gone" | "failed"> {
  try {
    const audience = new URL(subscription.endpoint).origin;
    const body = await encryptPayload(
      JSON.stringify(message),
      b64urlToBytes(subscription.p256dh),
      b64urlToBytes(subscription.auth),
    );
    const response = await fetch(subscription.endpoint, {
      method: "POST",
      headers: {
        Authorization: await vapidAuthHeader(vapidPrivateKey, subject, audience),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "3600",
        Urgency: "high",
      },
      body: bytes(body),
    });
    const host = new URL(subscription.endpoint).host;
    // 201 "Created" means the push service queued it. That is NOT the same as
    // the phone showing it: Apple answers 201 even for a subscription that was
    // never really usable, which is how a reminder can vanish silently.
    const received = response.headers.get("location") ?? "";
    trace(`${response.status} from ${host}${received ? ` (received: ${received})` : ""}`);
    if (response.status === 404 || response.status === 410) return "gone";
    if (response.status >= 200 && response.status < 300) return "sent";
    trace(`rejected ${response.status}: ${(await response.text()).slice(0, 300)}`);
    return "failed";
  } catch (error) {
    trace(`error: ${String(error).slice(0, 200)}`);
    return "failed";
  }
}
