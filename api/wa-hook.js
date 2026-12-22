// File: api/wa-hook.js — WhatsApp messages coming in from Meta (public address: /api/wa-hook).
//   GET   Meta's check when the webhook is saved: answers hub.challenge when hub.verify_token is ours
//   POST  signed messages. Only "VERIFY <ref> <code>" (customer portal sign-in) is used; everything else is ignored.
// It never replies on WhatsApp. Settings: Integrations → WhatsApp Cloud API; switched off = 404.
// Its own Vercel function (not in router.js): the signature is over the exact bytes Meta sent, and the router only
// sees the body after it was parsed.
import { activeSettings } from './_lib/integrations/http.js';
import { codeHash, incomingTexts, metaSigned, readSignIn, rpc, safeEqual } from './_lib/portalAuth.js';

const MAX_BODY = 1024 * 1024;
const answer = (text, status = 200) => new Response(text, { status, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });

export async function GET(request) {
    const q = new URL(request.url, 'https://x').searchParams;
    const s = await activeSettings('whatsapp_cloud');
    if (!s) return answer('Not found', 404);
    const ok = q.get('hub.mode') === 'subscribe' && s.secrets.verify_token && safeEqual(q.get('hub.verify_token') || '', s.secrets.verify_token);
    return ok ? answer(q.get('hub.challenge') || '') : answer('Forbidden', 403);
}

export async function POST(request) {
    const signature = request.headers.get('x-hub-signature-256');
    if (!signature || Number(request.headers.get('content-length') || 0) > MAX_BODY) return answer('Forbidden', 403);
    const raw = Buffer.from(await request.arrayBuffer());
    const s = await activeSettings('whatsapp_cloud');
    if (!s) return answer('Not found', 404);
    if (!metaSigned(raw, signature, s.secrets.app_secret)) return answer('Forbidden', 403);
    let payload = null;
    try { payload = JSON.parse(raw.toString('utf8')); } catch { return answer('ok'); }
    try {
        for (const m of incomingTexts(payload)) {
            const v = readSignIn(m.text);
            if (!v) continue;
            const result = await rpc('portal_verify', { p_ref: v.ref, p_code_hash: codeHash(v.ref, v.code), p_phone: m.from });
            if (result !== 'ok') console.log(`[wa-hook] sign-in code not accepted: ${result}`);   // never the number or the code
        }
    } catch (e) {
        console.error(`[wa-hook] could not save a sign-in: ${e.message}`);
        return answer('Try again', 500);                                                          // Meta sends it again
    }
    return answer('ok');
}
