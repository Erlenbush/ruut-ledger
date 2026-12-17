import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AlertRow, PushStatus } from "../../src/shared/api";
import worker from "../../src/worker/index";
import { ALERT_COOLDOWN_SECONDS, evaluateAlerts } from "../../src/worker/push";
import { createTestEnv } from "./harness";

let t: Awaited<ReturnType<typeof createTestEnv>>;
let env: Env;
const HOUR = 1_797_465_600;

async function call<T = any>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const res = await worker.fetch!(new Request(`http://localhost${path}`, init) as any, env, {} as ExecutionContext);
  return { status: res.status, body: (await res.json()) as T };
}
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });

async function subscription(endpoint: string) {
  const ua = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const p256dh = Buffer.from((await crypto.subtle.exportKey("raw", ua.publicKey)) as ArrayBuffer).toString("base64url");
  return { endpoint, keys: { p256dh, auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url") } };
}

/** Fake push services: endpoint path decides the status. Records each POST. */
const pushed: { url: string; headers: Record<string, string> }[] = [];
const fakePush = (async (url: string | URL | Request, init?: RequestInit) => {
  pushed.push({ url: String(url), headers: init?.headers as Record<string, string> });
  return new Response(null, { status: String(url).includes("/gone") ? 410 : 201 });
}) as typeof fetch;

beforeAll(async () => {
  t = await createTestEnv();
  const vk = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])) as CryptoKeyPair;
  env = {
    ...t.env,
    DEV_BYPASS_ACCESS: "1",
    VAPID_PUBLIC_KEY: Buffer.from((await crypto.subtle.exportKey("raw", vk.publicKey)) as ArrayBuffer).toString("base64url"),
    VAPID_PRIVATE_KEY: ((await crypto.subtle.exportKey("jwk", vk.privateKey)) as JsonWebKey).d!,
    VAPID_SUBJECT: "mailto:test@example.com",
  };
  await env.DB.prepare("INSERT INTO items (item_id, name, source, api_status, fetched_at) VALUES (2447, 'Peacebloom', 'blizzard', 'ok', 0)").run();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO price_hourly (house_id, item_id, hour, min_buyout, p10, median, quantity) VALUES (111, 2447, ?, 18, 20, 22, 50)").bind(HOUR),
    env.DB.prepare("INSERT INTO price_hourly (house_id, item_id, hour, min_buyout, p10, median, quantity) VALUES (111, 765, ?, 40, 45, 50, 9)").bind(HOUR),
  ]);
}, 120_000);
afterAll(() => t?.dispose());

describe("push subscription API", () => {
  it("reports the public key and stores, updates and validates subscriptions", async () => {
    const status = await call<PushStatus>("/api/push");
    expect(status.body).toEqual({ publicKey: env.VAPID_PUBLIC_KEY, devices: 0 });

    const ok = await subscription("https://push.example.net/ok/1");
    expect((await call("/api/push/subscription", json("PUT", ok))).status).toBe(200);
    expect((await call("/api/push/subscription", json("PUT", ok))).status).toBe(200); // idempotent
    expect((await call("/api/push/subscription", json("PUT", await subscription("https://push.example.net/gone/2")))).status).toBe(200);
    expect((await call<PushStatus>("/api/push")).body.devices).toBe(2);

    expect((await call("/api/push/subscription", json("PUT", { ...ok, endpoint: "http://insecure.example/x" }))).status).toBe(400);
    expect((await call("/api/push/subscription", json("PUT", { endpoint: ok.endpoint }))).status).toBe(400);
  });

  it("reports no public key when VAPID is not configured", async () => {
    const saved = env;
    env = { ...env, VAPID_PRIVATE_KEY: undefined };
    expect((await call<PushStatus>("/api/push")).body.publicKey).toBeNull();
    expect((await call("/api/push/test", { method: "POST" })).status).toBe(503);
    env = saved;
  });
});

describe("evaluateAlerts", () => {
  it("fires matching rules once per cooldown, logs them and drops expired devices", async () => {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO watchlist (item_id, rule, price, created_at) VALUES (2447, 'below', 20, 0)"), // 18 <= 20: fires
      env.DB.prepare("INSERT INTO watchlist (item_id, rule, price, created_at) VALUES (2447, 'above', 30, 0)"), // 18 < 30: no
      env.DB.prepare("INSERT INTO watchlist (item_id, rule, price, created_at) VALUES (765, 'above', 40, 0)"), // 40 >= 40: fires
      env.DB.prepare("INSERT INTO watchlist (item_id, rule, price, created_at) VALUES (765, 'track', 0, 0)"), // never fires
    ]);
    const now = HOUR + 1500;
    expect(await evaluateAlerts(env, 111, HOUR, now, fakePush)).toBe(2);
    // Two alerts x two devices; the 410 device is removed after the first alert.
    expect(pushed.filter((p) => p.url.includes("/ok/"))).toHaveLength(2);
    expect(pushed.filter((p) => p.url.includes("/gone/"))).toHaveLength(1);
    expect(pushed[0]!.headers["content-encoding"]).toBe("aes128gcm");
    expect((await call<PushStatus>("/api/push")).body.devices).toBe(1);

    const log = await call<AlertRow[]>("/api/alerts");
    expect(log.body.map((a) => [a.item_id, a.rule, a.price, a.sent]).sort()).toEqual([
      [2447, "below", 18, 1],
      [765, "above", 40, 1],
    ].sort());
    expect(log.body.find((a) => a.item_id === 2447)!.name).toBe("Peacebloom");

    // Another house's consumer an hour later, inside the cooldown: nothing new.
    pushed.length = 0;
    expect(await evaluateAlerts(env, 111, HOUR, now + 3600, fakePush)).toBe(0);
    expect(pushed).toHaveLength(0);
    // After the cooldown it fires again.
    expect(await evaluateAlerts(env, 111, HOUR, now + ALERT_COOLDOWN_SECONDS, fakePush)).toBe(2);
  });
});
