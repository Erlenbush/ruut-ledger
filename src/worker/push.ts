import { buildPushPayload } from "@block65/webcrypto-web-push";
import { formatCopper } from "../shared/money";
import { nowSec } from "./db";

/**
 * Web Push (RFC 8030) with aes128gcm payload encryption (RFC 8291) and VAPID
 * (RFC 8292), via @block65/webcrypto-web-push (Web Crypto only, verified by an
 * independent decrypt in test/worker/push.test.ts). aes128gcm matters: Apple's
 * push service accepts nothing else.
 */

export const ALERT_COOLDOWN_SECONDS = 6 * 3600;

export type PushNote = {
  title: string;
  body: string;
  /** Replaces an earlier notification with the same tag on the device. */
  tag?: string;
  url?: string;
};

export interface StoredSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export function vapidConfigured(env: Env): boolean {
  return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT);
}

type Fetch = typeof fetch;

/** Send to every stored device. Expired subscriptions (404/410) are removed. Returns devices delivered to. */
export async function pushAll(env: Env, note: PushNote, fetchImpl: Fetch = (i, init) => fetch(i, init)): Promise<number> {
  if (!vapidConfigured(env)) {
    console.warn("push skipped: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT not set");
    return 0;
  }
  const { results } = await env.DB.prepare("SELECT endpoint, keys FROM push_subscriptions").all<{ endpoint: string; keys: string }>();
  const vapid = { subject: env.VAPID_SUBJECT!, publicKey: env.VAPID_PUBLIC_KEY!, privateKey: env.VAPID_PRIVATE_KEY! };
  let sent = 0;
  for (const row of results) {
    const sub = { endpoint: row.endpoint, expirationTime: null, keys: JSON.parse(row.keys) as StoredSubscription["keys"] };
    try {
      const req = await buildPushPayload({ data: { ...note }, options: { ttl: 6 * 3600, urgency: "normal", topic: note.tag?.slice(0, 32) } }, sub, vapid);
      const res = await fetchImpl(sub.endpoint, { method: "POST", headers: req.headers, body: req.body });
      if (res.ok) sent++;
      else if (res.status === 404 || res.status === 410) {
        await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(sub.endpoint).run();
        console.log(`push: removed expired subscription (${res.status}) ${new URL(sub.endpoint).host}`);
      } else console.warn(`push to ${new URL(sub.endpoint).host} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
    } catch (e) {
      console.error(`push to ${new URL(sub.endpoint).host} threw`, e);
    }
  }
  return sent;
}

interface Triggered {
  item_id: number;
  rule: "below" | "above";
  price: number;
  min_buyout: number;
  quantity: number;
  name: string | null;
}

/**
 * After a house's prices are stored: fire 'below'/'above' rules whose condition
 * holds on this hour's cheapest listing (min_buyout, the price you could buy at
 * now, or would compete with), at most once per rule per cooldown.
 */
export async function evaluateAlerts(env: Env, houseId: number, hour: number, now = nowSec(), fetchImpl?: Fetch): Promise<number> {
  const db = env.DB;
  const { results } = await db
    .prepare(
      `SELECT w.item_id, w.rule, w.price, p.min_buyout, p.quantity, i.name
       FROM watchlist w
       JOIN price_hourly p ON p.item_id = w.item_id AND p.house_id = ?1 AND p.hour = ?2
       LEFT JOIN items i ON i.item_id = w.item_id
       WHERE p.min_buyout IS NOT NULL
         AND ((w.rule = 'below' AND p.min_buyout <= w.price) OR (w.rule = 'above' AND p.min_buyout >= w.price))
         AND (w.last_alert_ts IS NULL OR w.last_alert_ts <= ?3)`,
    )
    .bind(houseId, hour, now - ALERT_COOLDOWN_SECONDS)
    .all<Triggered>();
  for (const t of results) {
    // Claim the cooldown first, so two house consumers can't both send for one rule.
    const claim = await db
      .prepare("UPDATE watchlist SET last_alert_ts = ?1 WHERE item_id = ?2 AND rule = ?3 AND (last_alert_ts IS NULL OR last_alert_ts <= ?4)")
      .bind(now, t.item_id, t.rule, now - ALERT_COOLDOWN_SECONDS)
      .run();
    if (!claim.meta.changes) continue;
    const name = t.name ?? `Item #${t.item_id}`;
    const word = t.rule === "below" ? "at or below" : "at or above";
    const sent = await pushAll(
      env,
      {
        title: `${name}: ${formatCopper(t.min_buyout)}`,
        body: `Cheapest listing is ${word} your ${formatCopper(t.price)} alert (${t.quantity} up, house #${houseId}).`,
        tag: `alert-${t.item_id}-${t.rule}`,
        url: `/#/item/${t.item_id}`,
      },
      fetchImpl,
    );
    await db
      .prepare("INSERT INTO alert_log (item_id, rule, price, house_id, ts, sent) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(t.item_id, t.rule, t.min_buyout, houseId, now, sent)
      .run();
  }
  return results.length;
}
