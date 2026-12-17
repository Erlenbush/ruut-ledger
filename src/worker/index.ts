import { Hono } from "hono";
import { requireAccess, type AccessIdentity } from "./access";
import { ingest, IngestError, readCapped } from "./ingest";
import { api } from "./routes";
import { enqueueAuctionHouses, processAuctionHouse, type AuctionJob } from "./jobs/auctions";
import { pollCharacters } from "./jobs/characters";
import { dailyMaintenance } from "./jobs/maintenance";

const app = new Hono<{ Bindings: Env; Variables: { identity: AccessIdentity } }>();

// Hardening headers on every response (HTML, assets and API).
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://render.worldofwarcraft.com",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

app.use("*", async (c, next) => {
  await next();
  // Asset responses have immutable headers: copy before editing.
  c.res = new Response(c.res.body, c.res);
  const h = c.res.headers;
  h.set("Content-Security-Policy", CSP);
  h.set("X-Content-Type-Options", "nosniff");
  h.set("Referrer-Policy", "no-referrer");
  h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  if (c.req.path.startsWith("/api/")) h.set("Cache-Control", "no-store");
});

app.use("*", requireAccess);

// CSRF: browsers send Origin on every cross-site POST/PUT/DELETE, and the Access
// cookie may ride along. Refuse writes from any other origin. (The uploader sends no Origin.)
app.use("/api/*", async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    const origin = c.req.header("Origin");
    if (origin && origin !== new URL(c.req.url).origin) return c.json({ error: "cross-origin request refused" }, 403);
    if (c.req.header("Sec-Fetch-Site") === "cross-site") return c.json({ error: "cross-origin request refused" }, 403);
  }
  return next();
});

app.get("/api/health", (c) => c.json({ ok: true, identity: c.get("identity").kind }));


app.route("/api", api);

// Addon upload from the uploader (service token) or a browser session. See ingest.ts.
app.post("/api/ingest", async (c) => {
  const type = c.req.header("Content-Type") ?? "";
  if (!type.startsWith("application/json")) return c.json({ error: "Content-Type must be application/json" }, 415);
  try {
    const raw = await readCapped(c.req.raw);
    return c.json(await ingest(c.env, raw));
  } catch (e) {
    if (e instanceof IngestError) return c.json({ error: e.message }, e.status);
    throw e;
  }
});

// Phase 0 decides whether these ship: Battle.net OAuth for account discovery + gold probe.
app.get("/auth/*", (c) => c.json({ error: "not implemented (phase 0/1)" }, 501));

app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

// Everything else: the React SPA, served only after the Access check above.
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch: app.fetch,

  // Await (not waitUntil) so a failed job marks the cron run as failed.
  async scheduled(controller, env) {
    switch (controller.cron) {
      case "5 * * * *":
        await pollCharacters(env);
        break;
      case "20 * * * *":
        await enqueueAuctionHouses(env);
        break;
      case "40 3 * * *":
        await dailyMaintenance(env);
        break;
      default:
        console.warn(`unknown cron: ${controller.cron}`);
    }
  },

  async queue(batch, env) {
    for (const msg of batch.messages) {
      try {
        await processAuctionHouse(env, msg.body);
        msg.ack();
      } catch (e) {
        console.error(`auction house ${msg.body.houseId} failed`, e);
        msg.retry({ delaySeconds: 120 });
      }
    }
  },
} satisfies ExportedHandler<Env, AuctionJob>;
