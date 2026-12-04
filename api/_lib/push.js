// File: api/_lib/push.js — phone / desktop alerts for the bell's notifications.
// Every 2 minutes (Supabase pg_cron → /api/push, migration 048) each person who turned alerts on gets what is new in
// their bell since the last alert (employees.push_sent_at): the same list as the bell, so nothing is set up twice.
// Up to 3 alerts per run; more than that becomes one "N new notifications". A device that is gone is removed.
import { serviceHeaders, sessionForEmployee } from './auth.js';
import { notificationItems } from '../_routes/notifications.js';
import { sendPush, vapidKeys } from './webpush.js';

const enc = encodeURIComponent;
const MAX = 3;
const CONCURRENCY = 4;

/** "accounts.html?tab=money" (the bell's old page names) → "/app/accounts?tab=money" */
export const appUrl = (href) => {
    const m = /^([a-z-]+)\.html(.*)$/.exec(String(href || ''));
    return m ? `/app/${m[1]}${m[2]}` : String(href || '/app/').startsWith('/') ? href : '/app/';
};

/** what is new for one person, as the alerts to send (newest first) */
export function alertsFor(items, since) {
    const t0 = new Date(since).getTime();
    const fresh = items.filter(n => n.at && new Date(n.at).getTime() > t0).sort((a, b) => new Date(b.at) - new Date(a.at));
    const one = (n) => ({ title: n.title, body: n.body || '', url: appUrl(n.href), tag: `alf-${n.id}` });
    if (fresh.length <= MAX) return { alerts: fresh.map(one), last: fresh[0]?.at || null };
    return {
        alerts: [...fresh.slice(0, MAX - 1).map(one), { title: `${fresh.length - (MAX - 1)} more notifications`, body: fresh.slice(MAX - 1, MAX + 2).map(n => n.title).join(' · '), url: '/app/?notifications=1', tag: 'alf-more' }],
        last: fresh[0].at
    };
}

export async function runPush() {
    const keys = vapidKeys();
    if (!keys) return { skipped: 'Push keys are not set.' };
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    const get = async (path) => { const r = await fetch(`${rest}/${path}`, { headers: serviceHeaders() }); return r.ok ? r.json() : []; };
    const subs = await get('push_subscriptions?select=id,employee_id,endpoint,p256dh,auth&limit=2000');
    const byEmp = {};
    for (const s of subs) (byEmp[s.employee_id] = byEmp[s.employee_id] || []).push(s);
    const ids = Object.keys(byEmp);
    if (!ids.length) return { people: 0, sent: 0 };
    const marks = Object.fromEntries((await get(`employees?id=in.(${ids.map(enc).join(',')})&select=id,push_sent_at`)).map(e => [e.id, e.push_sent_at]));
    const out = { people: ids.length, sent: 0, failed: 0, removed: 0 };

    async function one(id) {
        const session = await sessionForEmployee(id);
        if (!session) return;
        const since = marks[id] || new Date(Date.now() - 15 * 60e3).toISOString();
        const { alerts, last } = alertsFor(await notificationItems(session), since);
        if (!alerts.length) return;
        for (const s of byEmp[id]) {
            for (const a of alerts) {
                let r;
                try { r = await sendPush({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, a, { keys, topic: a.tag }); } catch (e) { r = { ok: false, gone: false }; }
                if (r.ok) out.sent++; else out.failed++;
                if (r.gone) { out.removed++; await fetch(`${rest}/push_subscriptions?id=eq.${enc(s.id)}`, { method: 'DELETE', headers: serviceHeaders() }); break; }
            }
        }
        await fetch(`${rest}/employees?id=eq.${enc(id)}`, { method: 'PATCH', headers: serviceHeaders(), body: JSON.stringify({ push_sent_at: last }) });
    }
    const queue = [...ids];
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
        while (queue.length) { const id = queue.shift(); try { await one(id); } catch (e) { out.failed++; console.error('[push]', e.message); } }
    }));
    return out;
}
