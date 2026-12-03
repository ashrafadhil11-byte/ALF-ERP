// File: api/_routes/scanner.js — the phone as a wireless barcode scanner for the computer (migration 044).
// Same login on both. No QR, no typing: the computer waits, the phone lists the waiting computers and joins one.
//   Computer
//     POST { action:'open', label, branch }       → { id }            "Use phone as scanner"
//     GET  ?view=pull&id&after=<scan id>          → { open, phone, scans:[{ id, code }] }   ~every second
//     POST { action:'answer', id, scan_id, ok, msg }                  result of its normal checks
//     POST { action:'close', id }                                     page closed / Stop
//   Phone
//     GET  ?view=waiting                          → { items:[{ id, label, branch_code, joined }] }
//     POST { action:'join', id }  /  { action:'leave', id }
//     POST { action:'scan', id, code }            → { scan_id }
//     GET  ?view=results&id                       → { open, label, count, recent:[{ id, code, ok, msg }] }
// A pair ends when the computer closes it, stops polling (~90 s), or after 8 hours.
import { requireSession, serviceHeaders } from '../_lib/auth.js';

const enc = encodeURIComponent;
const SEEN_S = 90;           // not heard from for this long = gone (background tabs poll slower)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function handler(req, res) {
    const session = await requireSession(req, res);
    if (!session) return;
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    const me = session.user.id;
    const now = () => new Date().toISOString();
    const ago = (s) => new Date(Date.now() - s * 1000).toISOString();
    const call = async (path, method = 'GET', body, prefer) => {
        const headers = serviceHeaders();
        if (prefer) headers.Prefer = prefer;
        const r = await fetch(`${rest}/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
        if (!r.ok) throw new Error((await r.text().catch(() => '')) || `HTTP ${r.status}`);
        return method === 'GET' || prefer ? r.json() : null;
    };
    const bad = (msg, code = 400) => res.status(code).json({ error: msg });
    // the pair, only if it is this user's and still open
    const pairOf = async (id) => {
        if (!UUID.test(String(id || ''))) return null;
        const p = (await call(`scan_pairs?id=eq.${enc(id)}&user_id=eq.${enc(me)}&select=*`))[0];
        if (!p) return null;
        p.open = !p.closed_at && new Date(p.expires_at) > new Date();
        return p;
    };

    try {
        if (req.method === 'GET') {
            const q = req.query || {};
            if (q.view === 'waiting') {
                const rows = await call(`scan_pairs?user_id=eq.${enc(me)}&closed_at=is.null&expires_at=gt.${enc(now())}&desktop_seen_at=gt.${enc(ago(SEEN_S))}&select=id,label,branch_code,created_at,phone_joined_at&order=created_at.desc&limit=10`);
                return res.status(200).json({ items: rows.map(p => ({ id: p.id, label: p.label, branch_code: p.branch_code, created_at: p.created_at, joined: !!p.phone_joined_at })) });
            }
            const p = await pairOf(q.id);
            if (!p) return bad('This scanner link has ended.', 404);
            if (q.view === 'pull') {
                if (p.open) await call(`scan_pairs?id=eq.${enc(p.id)}`, 'PATCH', { desktop_seen_at: now() });
                const after = Math.max(0, parseInt(q.after, 10) || 0);
                const scans = p.open ? await call(`scan_relay?pair_id=eq.${enc(p.id)}&id=gt.${after}&ok=is.null&select=id,code&order=id&limit=20`) : [];
                const phone = !!p.phone_joined_at && !!p.phone_seen_at && new Date(p.phone_seen_at) > new Date(Date.now() - SEEN_S * 1000);
                return res.status(200).json({ open: p.open, phone, scans });
            }
            if (q.view === 'results') {
                if (p.open) await call(`scan_pairs?id=eq.${enc(p.id)}`, 'PATCH', { phone_seen_at: now() });
                const recent = await call(`scan_relay?pair_id=eq.${enc(p.id)}&select=id,code,ok,msg&order=id.desc&limit=5`);
                const all = await call(`scan_relay?pair_id=eq.${enc(p.id)}&ok=is.true&select=id`);
                const desk = new Date(p.desktop_seen_at) > new Date(Date.now() - SEEN_S * 1000);
                return res.status(200).json({ open: p.open && desk, label: p.label, count: all.length, recent });
            }
            return bad('Unknown view.');
        }
        if (req.method !== 'POST') return bad('Method not allowed', 405);

        const b = req.body || {};
        if (b.action === 'open') {
            const label = String(b.label || '').trim().slice(0, 80) || 'Computer';
            const branch = String(b.branch || session.branch || '').trim().toUpperCase().slice(0, 20) || null;
            // tidy: finished pairs (and their scans) go after a day
            await call(`scan_pairs?expires_at=lt.${enc(ago(864e2))}`, 'DELETE').catch(() => {});
            const row = (await call('scan_pairs', 'POST', { user_id: me, branch_code: branch, label }, 'return=representation'))[0];
            return res.status(200).json({ id: row.id, label: row.label, expires_at: row.expires_at });
        }
        const p = await pairOf(b.id);
        if (!p) return bad('This scanner link has ended.', 404);
        if (b.action === 'close') {
            if (!p.closed_at) await call(`scan_pairs?id=eq.${enc(p.id)}`, 'PATCH', { closed_at: now() });
            return res.status(200).json({ success: true });
        }
        if (!p.open) return bad('The computer stopped waiting for the phone.', 410);
        if (b.action === 'join') {
            await call(`scan_pairs?id=eq.${enc(p.id)}`, 'PATCH', { phone_joined_at: now(), phone_seen_at: now() });
            return res.status(200).json({ success: true, label: p.label });
        }
        if (b.action === 'leave') {
            await call(`scan_pairs?id=eq.${enc(p.id)}`, 'PATCH', { phone_joined_at: null, phone_seen_at: null });
            return res.status(200).json({ success: true });
        }
        if (b.action === 'scan') {
            const code = String(b.code || '').trim().slice(0, 200);
            if (!code) return bad('Nothing was read.');
            const row = (await call('scan_relay', 'POST', { pair_id: p.id, code }, 'return=representation'))[0];
            await call(`scan_pairs?id=eq.${enc(p.id)}`, 'PATCH', { phone_seen_at: now() });
            return res.status(200).json({ scan_id: row.id });
        }
        if (b.action === 'answer') {
            const sid = parseInt(b.scan_id, 10);
            if (!sid) return bad('Which scan?');
            await call(`scan_relay?id=eq.${sid}&pair_id=eq.${enc(p.id)}`, 'PATCH', { ok: b.ok === true, msg: String(b.msg || '').slice(0, 200) || null, answered_at: now() });
            return res.status(200).json({ success: true });
        }
        return bad('Unknown action.');
    } catch (e) {
        return bad(e.message || 'Scanner error', 500);
    }
}
