// Phase 0 step 2: one interactive OAuth sign-in (wow.profile) → /profile/user/wow
// → follow protected_character links → does Forever return money?
// The user token is used only in this process and never written to disk.
// Output is saved as *.private.json (gitignored): it lists every character on the account.
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { API, get, ns, saveFixture } from "./lib.mjs";

const clientId = process.env.BLIZZARD_CLIENT_ID;
const secret = process.env.BLIZZARD_CLIENT_SECRET;
const redirect = new URL(process.env.OAUTH_REDIRECT_URI ?? "http://localhost:8788/callback");
const state = randomBytes(16).toString("hex");

const authorize = new URL("https://oauth.battle.net/authorize");
authorize.search = new URLSearchParams({
  client_id: clientId, scope: "wow.profile", state, redirect_uri: redirect.href, response_type: "code",
}).toString();

const server = createServer(async (req, res) => {
  const u = new URL(req.url, redirect.origin);
  if (u.pathname !== redirect.pathname) return res.writeHead(404).end();
  if (u.searchParams.get("state") !== state) return res.writeHead(400).end("state mismatch");
  const code = u.searchParams.get("code");
  res.writeHead(200, { "Content-Type": "text/plain" }).end("Got the code. You can close this tab; see the terminal.");
  server.close();

  const basic = Buffer.from(`${clientId}:${secret}`).toString("base64");
  const tokRes = await fetch("https://oauth.battle.net/token", {
    method: "POST",
    headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirect.href }),
  });
  if (!tokRes.ok) return console.error(`token exchange failed: HTTP ${tokRes.status} ${await tokRes.text()}`);
  const tok = await tokRes.json();
  console.log(`user token: expires_in=${tok.expires_in}s, refresh_token=${tok.refresh_token ? "PRESENT (contradicts brief!)" : "absent"}`);

  const account = await get(tok.access_token, "/profile/user/wow", "profile");
  console.log(`/profile/user/wow -> ${account.status}`);
  await saveFixture("account-profile", account, { isPrivate: true });

  // Collect every protected-character href anywhere in the response.
  const hrefs = new Set();
  JSON.stringify(account.body, (k, v) => {
    if (k === "href" && typeof v === "string" && v.includes("protected-character")) hrefs.add(v);
    return v;
  });
  if (hrefs.size === 0) console.log("No protected_character links found.");
  for (const href of hrefs) {
    const path = new URL(href).pathname;
    const r = await get(tok.access_token, path, "profile");
    const money = r.body && typeof r.body === "object" ? r.body.money : undefined;
    console.log(`${r.status} ${path} money=${money ?? "absent"}`);
    await saveFixture(`protected${path.replaceAll("/", "-")}`, r, { isPrivate: true });
  }
  console.log(`\nRecord the money result in docs/phase0-findings.md. Namespace used: ${ns("profile")} @ ${API}`);
});

server.listen(Number(redirect.port), redirect.hostname, () => {
  console.log(`Open this URL in your browser and sign in:\n\n${authorize}\n`);
});
