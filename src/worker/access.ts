import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import type { MiddlewareHandler } from "hono";

/**
 * Defense in depth behind the Cloudflare Access edge: verify the
 * Cf-Access-Jwt-Assertion on every request (assets included, see
 * wrangler.jsonc run_worker_first).
 *
 * Identity tokens (your browser) carry `email`. Service tokens (the uploader)
 * carry `common_name` = the client id and no email; they may only reach
 * /api/ingest, matching the Access Service Auth policy scope.
 */

export interface AccessIdentity {
  kind: "user" | "service";
  subject: string;
}

const jwksByTeam = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function jwks(teamDomain: string) {
  let set = jwksByTeam.get(teamDomain);
  if (!set) {
    set = createRemoteJWKSet(new URL(`${teamDomain}/cdn-cgi/access/certs`));
    jwksByTeam.set(teamDomain, set);
  }
  return set;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export const requireAccess: MiddlewareHandler<{ Bindings: Env; Variables: { identity: AccessIdentity } }> = async (
  c,
  next,
) => {
  const url = new URL(c.req.url);
  if (c.env.DEV_BYPASS_ACCESS === "1" && LOCAL_HOSTS.has(url.hostname)) {
    c.set("identity", { kind: "user", subject: "dev@localhost" });
    return next();
  }

  const token = c.req.header("Cf-Access-Jwt-Assertion");
  if (!token) return c.text("Forbidden", 403);

  let payload: JWTPayload & { email?: string; common_name?: string };
  try {
    ({ payload } = await jwtVerify(token, jwks(c.env.ACCESS_TEAM_DOMAIN), {
      issuer: c.env.ACCESS_TEAM_DOMAIN,
      audience: c.env.ACCESS_AUD,
    }));
  } catch {
    return c.text("Forbidden", 403);
  }

  if (payload.email) {
    c.set("identity", { kind: "user", subject: payload.email });
    return next();
  }

  if (payload.common_name) {
    if (url.pathname !== "/api/ingest") return c.text("Forbidden", 403);
    if (c.env.INGEST_CLIENT_ID && payload.common_name !== c.env.INGEST_CLIENT_ID) return c.text("Forbidden", 403);
    c.set("identity", { kind: "service", subject: payload.common_name });
    return next();
  }

  return c.text("Forbidden", 403);
};
