import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPlatformProxy } from "wrangler";
import { BlizzardClient } from "../../src/worker/blizzard";

const ROOT = new URL("../../", import.meta.url).pathname;
export const fixture = (name: string) => JSON.parse(readFileSync(join(ROOT, "spike/fixtures", `${name}.json`), "utf8"));

/** Fresh local D1/R2 (Miniflare) with the schema applied. */
export async function createTestEnv() {
  const proxy = await getPlatformProxy<Env>({
    configPath: join(ROOT, "wrangler.jsonc"),
    persist: { path: mkdtempSync(join(tmpdir(), "ruut-ledger-test-")) },
  });
  for (const file of readdirSync(join(ROOT, "migrations")).sort()) {
    const sql = readFileSync(join(ROOT, "migrations", file), "utf8")
      .split("\n")
      .map((l) => l.replace(/--.*$/, "")) // schema has no string literals containing "--"
      .join("\n");
    for (const stmt of sql.split(";").map((s) => s.trim()).filter(Boolean)) await proxy.env.DB.prepare(stmt).run();
  }
  const sent: unknown[] = [];
  const env = {
    ...proxy.env,
    BLIZZARD_CLIENT_ID: "test",
    BLIZZARD_CLIENT_SECRET: "test",
    BLIZZARD_ACCESS_TOKEN: "test-token",
    ACCESS_AUD: "test",
    AUCTION_QUEUE: { sendBatch: async (msgs: unknown[]) => void sent.push(...msgs), send: async (m: unknown) => void sent.push(m) },
  } as unknown as Env;
  return { env, sent, dispose: () => proxy.dispose() };
}

export type Routes = Map<string, () => unknown>;

/** Fake Blizzard API: exact path → body. Unknown paths 404. Records every path requested. */
export function fakeApi(env: Env, routes: Routes) {
  const calls: string[] = [];
  const fetchImpl = (async (input: Request | string | URL) => {
    const u = new URL(String(input));
    calls.push(u.pathname);
    const body = routes.get(u.pathname);
    if (!body) return new Response('{"code":404}', { status: 404 });
    return Response.json(body());
  }) as typeof fetch;
  return { api: new BlizzardClient(env, fetchImpl), calls };
}

/** Routes for ruut-kit built from the phase 0 fixtures. */
export function characterRoutes(): Routes {
  const r: Routes = new Map();
  const base = "/profile/wow/character/ruut-kit";
  r.set(base, () => fixture("character-summary").body);
  r.set(`${base}/equipment`, () => fixture("character-equipment").body);
  r.set(`${base}/reputations`, () => fixture("character-reputations").body);
  r.set(`${base}/professions`, () => fixture("character-professions").body);
  r.set(`${base}/quests/completed`, () => fixture("character-quests-completed").body);
  const recipes = fixture("recipes-known").body as Record<string, unknown>;
  for (const [id, body] of Object.entries(recipes)) r.set(`/data/wow/recipe/${id}`, () => body);
  r.set("/data/wow/item/10041", () => fixture("item-10041").body);
  r.set("/data/wow/media/item/10041", () => fixture("item-media-10041").body);
  return r;
}
