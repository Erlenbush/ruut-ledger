import { Hono } from "hono";
import { requireAccess, type AccessIdentity } from "./access";
import { enqueueAuctionHouses, processAuctionHouse, type AuctionJob } from "./jobs/auctions";
import { pollCharacters } from "./jobs/characters";
import { dailyMaintenance } from "./jobs/maintenance";

const app = new Hono<{ Bindings: Env; Variables: { identity: AccessIdentity } }>();

app.use("*", requireAccess);

app.get("/api/health", (c) => c.json({ ok: true, identity: c.get("identity").kind }));

// Per-endpoint health so each panel can show "stale since …" instead of blanking.
app.get("/api/status", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM endpoint_status ORDER BY endpoint").all();
  return c.json(results);
});

// Phase 3: addon upload (zod-validated, 1 MB cap, content-hash dedupe via ingest_log).
app.post("/api/ingest", (c) => c.json({ error: "not implemented (phase 3)" }, 501));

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
