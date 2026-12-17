// Secrets set with `wrangler secret put` (and .dev.vars locally).
// `wrangler types` only sees these if .dev.vars exists, so declare them here.
interface Env {
  BLIZZARD_CLIENT_ID: string;
  BLIZZARD_CLIENT_SECRET: string;
  ACCESS_AUD: string;
  VAPID_PUBLIC_KEY?: string;
  /** VAPID private key: the base64url `d` of a P-256 key (scripts/vapid-keys.mjs). */
  VAPID_PRIVATE_KEY?: string;
  /** VAPID contact, "mailto:you@example.com" or an https URL (RFC 8292 sub claim). */
  VAPID_SUBJECT?: string;
  /** Optional: pin the uploader's service-token client id (Access `common_name`). */
  INGEST_CLIENT_ID?: string;
  /** Local dev only: pre-issued client-credentials token; skips the OAuth exchange. */
  BLIZZARD_ACCESS_TOKEN?: string;
  /** Pin auction house ids to price (comma-separated); overrides AUCTION_HOUSE_MATCH. */
  AUCTION_HOUSE_IDS?: string;
  /** Local dev only; honored only for localhost requests. */
  DEV_BYPASS_ACCESS?: string;
}
