#!/usr/bin/env node
// Generate a VAPID key pair (P-256) for Web Push. Prints the commands to store it;
// the private key goes to `wrangler secret put` only, never into git.
const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const publicKey = Buffer.from(await crypto.subtle.exportKey("raw", kp.publicKey)).toString("base64url");
const { d } = await crypto.subtle.exportKey("jwk", kp.privateKey);
process.stdout.write(`VAPID_PUBLIC_KEY=${publicKey}
VAPID_PRIVATE_KEY=${d}

Store them (paste each value when prompted):
  npx wrangler secret put VAPID_PUBLIC_KEY
  npx wrangler secret put VAPID_PRIVATE_KEY
  npx wrangler secret put VAPID_SUBJECT      # mailto:you@example.com
Rotating the keys invalidates every existing subscription: re-enable notifications on each device.
`);
