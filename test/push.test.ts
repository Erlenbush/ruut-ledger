import { buildPushPayload } from "@block65/webcrypto-web-push";
import { describe, expect, it } from "vitest";

/**
 * An independent RFC 8291 (aes128gcm) decryptor, written from the RFC, playing
 * the browser's part. It is checked against the RFC's Appendix A vector, then
 * used to decrypt what the push library produces.
 */

const b64u = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
const enc = (s: string) => new TextEncoder().encode(s);
const cat = (...parts: Uint8Array<ArrayBuffer>[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) out.set(p, (o += p.length) - p.length);
  return out;
};

async function hmac(key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}
/** HKDF with a single expand block (all outputs here are <= 32 bytes). */
async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, len: number) {
  const prk = await hmac(salt, ikm);
  return (await hmac(prk, cat(info, new Uint8Array([1])))).slice(0, len);
}

async function decrypt(message: Uint8Array<ArrayBuffer>, uaPrivateD: string, uaPublic: Uint8Array<ArrayBuffer>, authSecret: Uint8Array<ArrayBuffer>): Promise<string> {
  // RFC 8188 header: salt(16) | rs(4) | idlen(1) | keyid(idlen = 65, the sender's public key)
  const salt = message.slice(0, 16);
  const idlen = message[20]!;
  const asPublic = message.slice(21, 21 + idlen);
  const ciphertext = message.slice(21 + idlen);

  const jwk = { kty: "EC", crv: "P-256", d: uaPrivateD, x: Buffer.from(uaPublic.slice(1, 33)).toString("base64url"), y: Buffer.from(uaPublic.slice(33, 65)).toString("base64url") };
  const priv = await crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const pub = await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, priv, 256));

  // RFC 8291 §3.3-3.4
  const ikm = await hkdf(authSecret, ecdh, cat(enc("WebPush: info\0"), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const padded = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, ciphertext));
  // Last (only) record: content, then 0x02, then zero padding.
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end--;
  expect(padded[end]).toBe(2);
  return new TextDecoder().decode(padded.slice(0, end));
}

describe("RFC 8291 decryptor (test oracle)", () => {
  it("decrypts the RFC 8291 Appendix A example", async () => {
    const message = b64u(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    );
    const text = await decrypt(
      message,
      "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
      b64u("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
      b64u("BTBZMqHH6r4Tts7J_aSIgg"),
    );
    expect(text).toBe("When I grow up, I want to be a watermelon");
  });
});

describe("push library output", () => {
  it("is RFC 8291 aes128gcm that a browser can decrypt, with a valid VAPID header", async () => {
    // Browser subscription keys
    const ua = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as { publicKey: CryptoKey; privateKey: CryptoKey };
    const uaPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey));
    const uaJwk = await crypto.subtle.exportKey("jwk", ua.privateKey);
    const auth = crypto.getRandomValues(new Uint8Array(16));
    // Server VAPID keys, in the format scripts/vapid-keys.mjs prints
    const vk = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as { publicKey: CryptoKey; privateKey: CryptoKey };
    const vapidPublic = Buffer.from(await crypto.subtle.exportKey("raw", vk.publicKey)).toString("base64url");
    const vapidPrivate = (await crypto.subtle.exportKey("jwk", vk.privateKey)).d!;

    const note = { title: "Peacebloom: 18c", body: "below your alert", url: "/#/item/2447" };
    const req = await buildPushPayload(
      { data: note, options: { ttl: 3600, urgency: "normal", topic: "alert-2447-below" } },
      { endpoint: "https://push.example.net/send/abc", expirationTime: null, keys: { p256dh: Buffer.from(uaPublic).toString("base64url"), auth: Buffer.from(auth).toString("base64url") } },
      { subject: "mailto:test@example.com", publicKey: vapidPublic, privateKey: vapidPrivate },
    );

    expect(req.headers["content-encoding"]).toBe("aes128gcm");
    expect(req.headers.ttl).toBe("3600");
    expect(req.body.byteLength).toBeLessThanOrEqual(4096);
    expect(JSON.parse(await decrypt(req.body, uaJwk.d!, uaPublic, auth))).toEqual(note);

    // RFC 8292: "vapid t=<ES256 JWT>, k=<public key>"; JWT aud = push service origin, exp <= 24 h.
    const m = /^vapid t=([^,]+), k=(.+)$/.exec(req.headers.authorization)!;
    expect(m[2]).toBe(vapidPublic);
    const [h, p, sig] = m[1]!.split(".");
    const claims = JSON.parse(Buffer.from(p!, "base64url").toString());
    expect(claims.aud).toBe("https://push.example.net");
    expect(claims.sub).toBe("mailto:test@example.com");
    expect(claims.exp - Date.now() / 1000).toBeLessThanOrEqual(24 * 3600);
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, vk.publicKey, b64u(sig!), enc(`${h}.${p}`));
    expect(ok).toBe(true);
  });
});
