// Phase 0 spike helpers. Throwaway code: not imported by the app.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const REGION = process.env.BLIZZARD_REGION ?? "us";
export const API = `https://${REGION}.api.blizzard.com`;
export const ns = (kind) => `${kind}-forever-${REGION}`;
const FIXTURES = new URL("./fixtures/", import.meta.url).pathname;

function required(name) {
  const v = process.env[name];
  if (!v) throw new Error(`missing ${name} in spike/.env`);
  return v;
}

export async function clientToken() {
  // Optional: a pre-issued client-credentials token (24 h) skips the exchange.
  if (process.env.BLIZZARD_ACCESS_TOKEN) return process.env.BLIZZARD_ACCESS_TOKEN;
  const basic = Buffer.from(`${required("BLIZZARD_CLIENT_ID")}:${required("BLIZZARD_CLIENT_SECRET")}`).toString("base64");
  const res = await fetch("https://oauth.battle.net/token", {
    method: "POST",
    headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  if (!res.ok) throw new Error(`token: HTTP ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

/** GET a path verbatim (trailing slashes preserved) and return {status, body, ms}. */
export async function get(token, path, kind, { locale = "en_US" } = {}) {
  const u = new URL(API + path);
  u.searchParams.set("namespace", ns(kind));
  u.searchParams.set("locale", locale);
  const t0 = performance.now();
  const res = await fetch(u, { headers: { Authorization: `Bearer ${token}` } });
  const text = await res.text();
  const ms = Math.round(performance.now() - t0);
  let body = text;
  try { body = JSON.parse(text); } catch { /* keep text */ }
  return { status: res.status, body, ms, bytes: text.length, url: u.pathname + u.search };
}

/** Save a response as a fixture. `private` fixtures are gitignored. */
export async function saveFixture(name, data, { isPrivate = false } = {}) {
  await mkdir(FIXTURES, { recursive: true });
  const file = join(FIXTURES, `${name}${isPrivate ? ".private" : ""}.json`);
  await writeFile(file, JSON.stringify(data, null, 2));
  return file;
}

export function row(label, r) {
  console.log(`${String(r.status).padEnd(4)} ${String(r.ms).padStart(5)}ms ${String(r.bytes).padStart(9)}B  ${label}`);
}
