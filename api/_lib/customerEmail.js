// File: api/_lib/customerEmail.js — automatic shipment-update emails to the customer (the sender).
// Sent through a Google Apps Script web app in the company's Google account (Integrations → "Customer emails").
// Only the updates switched on there (send_on: status codes), each at most once per shipment (table customer_emails).
// customerUpdates(awbs) is called after every status change (Update status, Deliveries, carrier sync, new booking);
// it never throws — an email problem must never stop the work itself.
import { serviceHeaders } from './auth.js';
import { callApi } from './integrations/http.js';

export const TRACK_SITE = 'https://track-alf.vercel.app';
export const DEFAULT_SEND_ON = ['BOOKED', 'IMPORT_CUSTOMS', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const rest = () => `${process.env.SUPABASE_URL}/rest/v1`;
const enc = encodeURIComponent;
const get = async (path) => { const r = await fetch(`${rest()}/${path}`, { headers: serviceHeaders() }); return r.ok ? r.json() : []; };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const validEmail = (e) => /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/i.test(String(e || '').trim());
export const sendOnOf = (v) => {
    const list = String(v ?? '').split(/[\s,]+/).map(s => s.trim().toUpperCase()).filter(s => /^[A-Z_]{3,40}$/.test(s));
    return v == null || v === '' ? DEFAULT_SEND_ON : list;
};
const day = (d) => d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Muscat' }) : '';

// the customer's journey shown in every email (the step reached is filled)
const STEPS = [['Booked', 1], ['On the way', 4], ['In customs', 6], ['Out for delivery', 7], ['Delivered', 8]];
const STAGE = { BOOKED: 1, IMPORT_CUSTOMS: 6, CUSTOMS_HOLD: 6, IMPORT_CLEARED: 6, DEPARTED_ORIGIN: 4, IN_TRANSIT: 5, ARRIVED_DEST_PORT: 6,
    ASSIGNED_DELIVERY_AGENT: 7, OUT_FOR_DELIVERY: 7, READY_FOR_COLLECTION: 7, DELIVERED: 8 };

/** headline + sentence for each update */
export function wording(code, b) {
    const to = [b.dest_city, b.dest_country].filter(Boolean).join(', ') || 'its destination';
    const W = {
        BOOKED: ['Your shipment is booked ✅', `Thank you for shipping with Al-Farha Cargo. We have received your shipment to ${to} and will keep you updated at every important step.`],
        DEPARTED_ORIGIN: ['Your shipment is on its way ✈️', `Your shipment has left Oman and is on its way to ${to}.`],
        IMPORT_CUSTOMS: ['Your shipment is in customs', `Your shipment has arrived in ${b.dest_country || 'the destination country'} and is now being cleared by customs. This usually takes a few days — we will tell you when it is out for delivery.`],
        CUSTOMS_HOLD: ['Your shipment is held at customs', `Customs in ${b.dest_country || 'the destination country'} has held your shipment for checks. Our team is on it — we may contact you if documents are needed.`],
        ASSIGNED_DELIVERY_AGENT: ['With our delivery partner', `Your shipment is with our delivery partner${b.delivery_agent ? ` ${b.delivery_agent}` : ''} for the last mile to ${to}.`],
        OUT_FOR_DELIVERY: ['Out for delivery today 🚚', `Good news — your shipment is out for delivery to ${b.consignee || 'the receiver'} in ${to}. Please make sure someone is available to receive it.`],
        READY_FOR_COLLECTION: ['Ready for collection', `Your shipment is ready to be collected in ${to}.`],
        DELIVERED: ['Delivered 🎉', `Your shipment was delivered to ${b.consignee || 'the receiver'} in ${to}. Thank you for choosing Al-Farha Cargo!`]
    };
    return W[code] || [b.status_label || 'Shipment update', `Your shipment's status is now: ${b.status_label || code}.`];
}

/** the email: subject, a beautiful HTML version and a plain-text version */
export function buildEmail(b, code, opts = {}) {
    const [head, line] = wording(code, b);
    // the customer tracking site (its own address; customers never get the ERP's)
    const track = `${String(opts.track_url || TRACK_SITE).replace(/\/$/, '')}/t/${enc(b.awb)}`;
    const stage = STAGE[code] || 1;
    const name = String(b.shipper || '').trim().split(/\s+/)[0] || 'there';
    const rows = [
        ['Shipment no. (AWB)', `<span style="font-family:'Courier New',monospace;font-weight:800;letter-spacing:.5px">${esc(b.awb)}</span>`],
        ['From', esc([b.origin_city, 'Oman'].filter(Boolean).join(', '))],
        ['To', esc([b.consignee, [b.dest_city, b.dest_country].filter(Boolean).join(', ')].filter(Boolean).join(' — '))],
        ['Boxes · weight', esc(`${b.pieces || 1} box${(b.pieces || 1) > 1 ? 'es' : ''} · ${+b.chargeable_weight || +b.weight || 0} kg`)],
        (code === 'OUT_FOR_DELIVERY' || code === 'ASSIGNED_DELIVERY_AGENT') && b.delivery_docket ? ['Delivery partner', esc(`${b.delivery_agent || ''} · ${b.delivery_docket}`)] : null,
        ['Booked on', esc(day(b.booked_at))]
    ].filter(Boolean);
    const steps = STEPS.map(([label, s], i) => {
        const done = stage >= s, now = done && (i === STEPS.length - 1 || stage < STEPS[i + 1][1]);
        return `<td align="center" valign="top" style="width:20%;padding:0 2px">
            <div style="width:${now ? 26 : 18}px;height:${now ? 26 : 18}px;line-height:${now ? 26 : 18}px;border-radius:50%;margin:0 auto;background:${done ? '#E86D58' : '#E5E7EB'};color:#fff;font-size:12px;font-weight:800;${now ? 'box-shadow:0 0 0 5px #FDE2DC;' : ''}">${done ? '✓' : ''}</div>
            <div style="margin-top:8px;font-size:11px;line-height:1.3;font-weight:${now ? 800 : 600};color:${done ? '#111827' : '#9CA3AF'}">${label}</div></td>`;
    }).join('');
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(head)}</title></head>
<body style="margin:0;padding:0;background:#F3F4F6;font-family:'Plus Jakarta Sans','Segoe UI',Helvetica,Arial,sans-serif;color:#111827">
<div style="display:none;max-height:0;overflow:hidden">${esc(head)} — ${esc(b.awb)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3F4F6;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:28px;overflow:hidden;box-shadow:0 20px 50px -20px rgba(17,24,39,.25)">
  <tr><td style="background:#111827;background-image:linear-gradient(135deg,#111827 0%,#2a1f2d 60%,#E86D58 140%);padding:28px 32px">
    <div style="font-size:13px;font-weight:800;letter-spacing:3px;color:#F5A25D;text-transform:uppercase">Al-Farha Cargo</div>
    <div style="margin-top:14px;font-size:26px;line-height:1.25;font-weight:800;color:#ffffff">${esc(head)}</div>
    <div style="margin-top:8px;font-size:13px;color:rgba(255,255,255,.7)">Shipment <b style="color:#fff;font-family:'Courier New',monospace">${esc(b.awb)}</b></div>
  </td></tr>
  <tr><td style="padding:28px 32px 8px">
    <p style="margin:0 0 6px;font-size:15px;font-weight:700">Hello ${esc(name)},</p>
    <p style="margin:0;font-size:15px;line-height:1.6;color:#374151">${esc(line)}</p>
  </td></tr>
  <tr><td style="padding:22px 24px 6px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${steps}</tr></table></td></tr>
  <tr><td style="padding:18px 32px 4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F8F8FA;border-radius:18px">
    ${rows.map(([k, v], i) => `<tr><td style="padding:12px 18px;font-size:12px;color:#6B7280;${i ? 'border-top:1px solid #EEF0F3;' : ''}">${k}</td><td align="right" style="padding:12px 18px;font-size:13px;font-weight:700;color:#111827;${i ? 'border-top:1px solid #EEF0F3;' : ''}">${v}</td></tr>`).join('')}
  </table></td></tr>
  <tr><td align="center" style="padding:26px 32px 30px">
    <a href="${esc(track)}" style="display:inline-block;background:#E86D58;color:#ffffff;text-decoration:none;font-size:15px;font-weight:800;padding:15px 34px;border-radius:999px">Track your shipment →</a>
  </td></tr>
  <tr><td style="background:#F8F8FA;padding:20px 32px;font-size:12px;line-height:1.6;color:#6B7280">
    Questions? Just reply to this email${opts.branch_phone ? ` or call us on <b style="color:#111827">${esc(opts.branch_phone)}</b>` : ''}.<br>
    You receive these updates because you sent a shipment with <b style="color:#111827">Al-Farha Cargo</b>${opts.branch_name ? `, ${esc(opts.branch_name)}` : ''}.
  </td></tr>
</table></td></tr></table></body></html>`;
    const text = [`Hello ${name},`, '', head.replace(/[^\x20-\x7E]/g, '').trim(), line, '',
        ...rows.map(([k, v]) => `${k}: ${String(v).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&')}`), '', `Track: ${track}`, '', 'Al-Farha Cargo'].join('\n');
    return { subject: `${head.replace(/[^\x20-\x7E]/g, '').trim()} — ${b.awb}`, html, text };
}

/** which of these bookings need an email now: status switched on, a good email address, not sent before */
export function dueEmails(bookings, sendOn, alreadySent = new Set()) {
    return bookings.map(b => ({ b, code: b.current_status_code, to: String(b.shipper_email || b.customers?.email || '').trim() }))
        .filter(x => sendOn.includes(x.code) && validEmail(x.to) && !alreadySent.has(`${x.b.awb}|${x.code}`));
}

async function emailRow() {
    return (await get('integrations?adapter=eq.email_gas&active=is.true&select=*&limit=1'))[0] || null;
}

/** after a status change: email the customer when it is one of the chosen updates. Never throws. */
export async function customerUpdates(awbs) {
    try {
        const list = [...new Set((Array.isArray(awbs) ? awbs : [awbs]).map(a => String(a || '').trim()).filter(Boolean))].slice(0, 200);
        if (!list.length) return { sent: 0 };
        const row = await emailRow();
        if (!row) return { sent: 0, off: true };
        const sendOn = sendOnOf(row.config?.send_on);
        const inList = list.map(a => `"${a.replace(/"/g, '')}"`).join(',');
        const bookings = await get(`bookings?awb=in.(${enc(inList)})&select=awb,current_status_code,current_status,shipper,shipper_email,consignee,origin_city,dest_city,dest_country,pieces,weight,chargeable_weight,delivery_agent,delivery_docket,booked_at,branch_code,customers(email)`);
        const due = dueEmails(bookings, sendOn);
        if (!due.length) return { sent: 0 };
        // claim each (awb, update) first: a second run (another tab, carrier sync) never sends it again
        const r = await fetch(`${rest()}/customer_emails?on_conflict=awb,code`, {
            method: 'POST', headers: { ...serviceHeaders(), Prefer: 'resolution=ignore-duplicates,return=representation' },
            body: JSON.stringify(due.map(x => ({ awb: x.b.awb, code: x.code, to_email: x.to })))
        });
        const claimed = r.ok ? await r.json() : [];
        const mine = due.filter(x => claimed.some(c => c.awb === x.b.awb && c.code === x.code));
        if (!mine.length) return { sent: 0 };
        const branches = await get(`branches?branch_code=in.(${enc([...new Set(mine.map(x => `"${x.b.branch_code}"`))].join(','))})&select=branch_code,branch_name,phone_number`);
        const messages = mine.map(x => {
            const br = branches.find(y => y.branch_code === x.b.branch_code) || {};
            const m = buildEmail({ ...x.b, status_label: x.b.current_status }, x.code, { track_url: row.config?.track_url, branch_phone: br.phone_number, branch_name: br.branch_name });
            return { to: x.to, ...m };
        });
        let results = [];
        try {
            const out = await callApi('email_gas', 'send', { messages }, row);
            results = Array.isArray(out?.results) ? out.results : messages.map(() => ({ ok: true }));
        } catch (e) { results = messages.map(() => ({ ok: false, error: String(e.message || e).slice(0, 300) })); }
        await Promise.all(mine.map((x, i) => fetch(`${rest()}/customer_emails?awb=eq.${enc(x.b.awb)}&code=eq.${enc(x.code)}`, {
            method: 'PATCH', headers: { ...serviceHeaders(), Prefer: 'return=minimal' },
            body: JSON.stringify({ ok: !!results[i]?.ok, error: results[i]?.ok ? null : String(results[i]?.error || 'not sent').slice(0, 300), sent_at: new Date().toISOString() })
        }).catch(() => {})));
        const sent = results.filter(x => x?.ok).length;
        if (sent < mine.length) console.error(`[customer-email] ${mine.length - sent} of ${mine.length} not sent: ${results.find(x => !x?.ok)?.error || ''}`);
        return { sent };
    } catch (e) {
        console.error('[customer-email]', e.message);
        return { sent: 0, error: e.message };
    }
}
