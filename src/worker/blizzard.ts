/**
 * Thin typed wrapper for the (undocumented) WoW Forever API.
 *
 * Quirks handled here, per docs/brief.md:
 *  - realmless paths; some paths REQUIRE a trailing slash
 *    (`/data/wow/ruleset/1/auctions/`) — paths are passed through verbatim,
 *    never normalized.
 *  - namespaces: static-/dynamic-/profile-forever-{region}
 *  - every call can 404 at any time: callers get a Result, never a throw,
 *    so each dashboard panel degrades on its own.
 */

export type Namespace = "static" | "dynamic" | "profile";

export type ApiResult<T> =
  | { ok: true; status: number; data: T; raw: string }
  | { ok: false; status: number; message: string };

interface CachedToken {
  token: string;
  expiresAt: number; // epoch ms
}

// Module scope survives across requests within one isolate.
let cachedToken: CachedToken | null = null;

/** Test hook. */
export function resetTokenCache(): void {
  cachedToken = null;
}

const OAUTH_TOKEN_URL = "https://oauth.battle.net/token";
const MAX_429_RETRIES = 3;

export class BlizzardClient {
  constructor(
    private readonly env: Pick<Env, "BLIZZARD_CLIENT_ID" | "BLIZZARD_CLIENT_SECRET" | "BLIZZARD_REGION"> & {
      BLIZZARD_ACCESS_TOKEN?: string;
    },
    // Wrap rather than store `fetch` itself: calling the global as a method
    // (`this.fetchImpl(...)`) throws "Illegal invocation" in workerd.
    private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  get region(): string {
    return this.env.BLIZZARD_REGION;
  }

  namespace(ns: Namespace): string {
    return `${ns}-forever-${this.region}`;
  }

  async token(): Promise<string> {
    // Local dev only: a pre-issued client-credentials token (valid 24 h).
    if (this.env.BLIZZARD_ACCESS_TOKEN) return this.env.BLIZZARD_ACCESS_TOKEN;
    if (cachedToken && cachedToken.expiresAt - 60_000 > Date.now()) return cachedToken.token;
    const basic = btoa(`${this.env.BLIZZARD_CLIENT_ID}:${this.env.BLIZZARD_CLIENT_SECRET}`);
    const res = await this.fetchImpl(OAUTH_TOKEN_URL, {
      method: "POST",
      headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: "grant_type=client_credentials",
    });
    if (!res.ok) throw new Error(`Blizzard token request failed: HTTP ${res.status}`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    cachedToken = { token: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
    return cachedToken.token;
  }

  url(path: string, ns: Namespace, locale = "en_US"): string {
    const u = new URL(`https://${this.region}.api.blizzard.com${path}`);
    u.searchParams.set("namespace", this.namespace(ns));
    u.searchParams.set("locale", locale);
    return u.toString();
  }

  /** Raw fetch with auth and 429 backoff. Caller owns the body (for streaming). */
  async fetchRaw(path: string, ns: Namespace): Promise<Response> {
    const url = this.url(path, ns);
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetchImpl(url, {
        headers: { Authorization: `Bearer ${await this.token()}`, "Accept-Encoding": "gzip" },
      });
      if (res.status === 401 && attempt === 0) {
        cachedToken = null; // token revoked or expired early; retry once
        continue;
      }
      if (res.status !== 429 || attempt >= MAX_429_RETRIES) return res;
      const retryAfter = Number(res.headers.get("Retry-After"));
      const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2 ** attempt * 1000;
      await res.body?.cancel();
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }

  async get<T = unknown>(path: string, ns: Namespace): Promise<ApiResult<T>> {
    let res: Response;
    try {
      res = await this.fetchRaw(path, ns);
    } catch (e) {
      return { ok: false, status: 0, message: e instanceof Error ? e.message : String(e) };
    }
    const raw = await res.text();
    if (!res.ok) return { ok: false, status: res.status, message: raw.slice(0, 500) };
    try {
      return { ok: true, status: res.status, data: JSON.parse(raw) as T, raw };
    } catch {
      return { ok: false, status: res.status, message: "invalid JSON body" };
    }
  }
}

/** Record per-endpoint health so the UI can say which panel is stale and why. */
export async function recordEndpoint(db: D1Database, endpoint: string, r: { ok: boolean; status: number; message?: string }) {
  const now = Math.floor(Date.now() / 1000);
  if (r.ok) {
    await db
      .prepare(
        `INSERT INTO endpoint_status (endpoint, last_ok, last_status) VALUES (?1, ?2, ?3)
         ON CONFLICT(endpoint) DO UPDATE SET last_ok = ?2, last_status = ?3`,
      )
      .bind(endpoint, now, r.status)
      .run();
  } else {
    await db
      .prepare(
        `INSERT INTO endpoint_status (endpoint, last_error, last_status, last_message) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(endpoint) DO UPDATE SET last_error = ?2, last_status = ?3, last_message = ?4`,
      )
      .bind(endpoint, now, r.status, r.message?.slice(0, 500) ?? null)
      .run();
  }
}

export async function sha256Hex(data: string | Uint8Array<ArrayBuffer>): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", typeof data === "string" ? new TextEncoder().encode(data) : data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
