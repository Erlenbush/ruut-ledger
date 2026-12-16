import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BlizzardClient, resetTokenCache } from "../../src/worker/blizzard";

const env = { BLIZZARD_CLIENT_ID: "id", BLIZZARD_CLIENT_SECRET: "secret", BLIZZARD_REGION: "us" } as const;

function mockFetch(responses: Array<(url: string) => Response>) {
  const calls: string[] = [];
  const fn = vi.fn(async (input: Request | string | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.startsWith("https://oauth.battle.net/token")) {
      return Response.json({ access_token: `tok${calls.length}`, expires_in: 86399 });
    }
    const next = responses.shift();
    if (!next) throw new Error(`unexpected call ${url}`);
    return next(url);
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

beforeEach(() => resetTokenCache());
afterEach(() => vi.useRealTimers());

describe("BlizzardClient", () => {
  it("keeps trailing slashes and sets the Forever namespace", async () => {
    const { fn, calls } = mockFetch([() => Response.json({ auctions: [] })]);
    const r = await new BlizzardClient(env, fn).get("/data/wow/ruleset/1/auctions/", "dynamic");
    expect(r.ok).toBe(true);
    const u = new URL(calls[1]!);
    expect(u.host).toBe("us.api.blizzard.com");
    expect(u.pathname).toBe("/data/wow/ruleset/1/auctions/");
    expect(u.searchParams.get("namespace")).toBe("dynamic-forever-us");
  });

  it("returns a Result on 404 instead of throwing", async () => {
    const { fn } = mockFetch([() => new Response("Not Found", { status: 404 })]);
    const r = await new BlizzardClient(env, fn).get("/profile/wow/character/ruut-kit", "profile");
    expect(r).toMatchObject({ ok: false, status: 404 });
  });

  it("retries once with a fresh token on 401", async () => {
    const { fn, calls } = mockFetch([
      () => new Response("", { status: 401 }),
      () => Response.json({ id: 1 }),
    ]);
    const r = await new BlizzardClient(env, fn).get("/x", "static");
    expect(r.ok).toBe(true);
    expect(calls.filter((c) => c.includes("oauth.battle.net"))).toHaveLength(2);
  });

  it("backs off on 429 honoring Retry-After", async () => {
    vi.useFakeTimers();
    const { fn } = mockFetch([
      () => new Response("", { status: 429, headers: { "Retry-After": "2" } }),
      () => Response.json({ ok: 1 }),
    ]);
    const p = new BlizzardClient(env, fn).get("/x", "static");
    await vi.advanceTimersByTimeAsync(1999);
    expect(fn).toHaveBeenCalledTimes(2); // token + first attempt
    await vi.advanceTimersByTimeAsync(1);
    expect((await p).ok).toBe(true);
  });

  it("reports network failures as status 0", async () => {
    const fn = (async () => {
      throw new Error("boom");
    }) as unknown as typeof fetch;
    const r = await new BlizzardClient(env, fn).get("/x", "static");
    expect(r).toEqual({ ok: false, status: 0, message: "boom" });
  });
});
