// Makes a Web Push key pair for VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY (Vercel → Settings → Environment Variables).
// Run: node scripts/vapid-keys.mjs   — keep the private key secret; never commit it.
import { makeVapidKeys } from '../api/_lib/webpush.js';

const k = makeVapidKeys();
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}\nVAPID_PRIVATE_KEY=${k.privateKey}`);
