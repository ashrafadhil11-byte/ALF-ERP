// File: api/_routes/push.js — phone / desktop alerts (Web Push).
//   GET  (signed in)                    { public_key, devices }      — the key the browser subscribes with
//   POST { action:'subscribe', subscription: { endpoint, keys: { p256dh, auth } } }   this device gets alerts
//   POST { action:'unsubscribe', endpoint }                                            this device stops
//   POST { action:'test' }                                                             a test alert to my devices
//   GET  with Authorization: Bearer <CRON_SECRET>   the 2-minute run (api/_lib/push.js), from Supabase pg_cron
import { requireSession, serviceHeaders } from '../_lib/auth.js';
import { runPush } from '../_lib/push.js';
import { sendPush, vapidKeys } from '../_lib/webpush.js';

const enc = encodeURIComponent;

export default async function handler(req, res) {
    const secret = process.env.CRON_SECRET;
    if (req.method === 'GET' && secret && req.headers.authorization === `Bearer ${secret}`) {
        try { return res.status(200).json(await runPush()); } catch (e) { console.error('[push] run failed:', e.message); return res.status(500).json({ error: 'Push run failed.' }); }
    }
    const session = await requireSession(req, res);
    if (!session) return;
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    const me = session.user.id;
    const keys = vapidKeys();
    const mine = async () => { const r = await fetch(`${rest}/push_subscriptions?employee_id=eq.${enc(me)}&select=id,endpoint,p256dh,auth`, { headers: serviceHeaders() }); return r.ok ? r.json() : []; };

    if (req.method === 'GET') return res.status(200).json({ public_key: keys?.publicKey || null, devices: (await mine()).length });
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const b = req.body || {};

    if (b.action === 'subscribe') {
        if (!keys) return res.status(400).json({ error: 'Phone alerts are not set up yet.' });
        const s = b.subscription || {};
        const endpoint = String(s.endpoint || ''), p256dh = String(s.keys?.p256dh || ''), auth = String(s.keys?.auth || '');
        if (!/^https:\/\/[^\s]{8,}$/.test(endpoint) || endpoint.length > 1000 || !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,30}$/.test(auth)) {
            return res.status(400).json({ error: 'This browser sent an unusable subscription.' });
        }
        const r = await fetch(`${rest}/push_subscriptions?on_conflict=endpoint`, {
            method: 'POST', headers: { ...serviceHeaders(), Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify({ employee_id: me, endpoint, p256dh, auth, user_agent: String(req.headers['user-agent'] || '').slice(0, 200), last_seen_at: new Date().toISOString() })
        });
        if (!r.ok) return res.status(500).json({ error: 'Could not save this device.' });
        // alerts start from now: nothing old is sent to a new device
        await fetch(`${rest}/employees?id=eq.${enc(me)}&push_sent_at=is.null`, { method: 'PATCH', headers: serviceHeaders(), body: JSON.stringify({ push_sent_at: new Date().toISOString() }) });
        return res.status(200).json({ success: true });
    }
    if (b.action === 'unsubscribe') {
        await fetch(`${rest}/push_subscriptions?employee_id=eq.${enc(me)}&endpoint=eq.${enc(String(b.endpoint || ''))}`, { method: 'DELETE', headers: serviceHeaders() });
        return res.status(200).json({ success: true });
    }
    if (b.action === 'test') {
        const subs = await mine();
        if (!subs.length) return res.status(400).json({ error: 'Turn on phone alerts on this device first.' });
        let sent = 0;
        for (const s of subs) {
            const r = await sendPush({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, { title: 'Phone alerts are on', body: 'You will get new notifications here, like cash on the way and requests.', url: '/app/', tag: 'alf-test' }, { keys });
            if (r.ok) sent++;
            if (r.gone) await fetch(`${rest}/push_subscriptions?id=eq.${enc(s.id)}`, { method: 'DELETE', headers: serviceHeaders() });
        }
        return res.status(200).json({ success: true, sent });
    }
    return res.status(400).json({ error: 'Unknown action.' });
}
