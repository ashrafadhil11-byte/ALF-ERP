import { trackLink } from './trackLink';
// The WhatsApp "here's your shipment update" message (shipment card's WhatsApp button). Built from what the customer
// sees on the tracking site (api/bookings?customer_status → _lib/customerView.js): the five customer steps, their
// place and time. Never the forwarding / delivery agent, dockets, remarks or internal status names.
type Milestone = { key: string; title: string; done?: boolean; current?: boolean; at?: string | null; place?: string | null };
export type CustomerView = { awb: string; status: string; headline?: string; milestones: Milestone[]; notice?: { title?: string } | null;
    boxes?: { total: number; delivered?: number; groups: { boxes: number[]; title: string; place?: string | null }[] } };
type B = { awb: string; shipper?: string | null; consignee?: string | null; dest_city?: string | null; dest_country?: string | null };

const ICON: Record<string, string> = { booked: '📝', origin: '🏬', transit: '✈️', lastmile: '🚚', delivered: '✅' };
const TZ = 'Asia/Muscat';
const when = (iso?: string | null) => {
    if (!iso) return null;
    const d = new Date(iso); if (isNaN(+d)) return null;
    const day = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ });
    const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ });
    return /T00:00:00(\.0+)?(Z|\+00:00)?$/.test(iso) || /^\d{4}-\d{2}-\d{2}$/.test(iso) ? day : `${day}, ${time}`;
};
const short = (iso?: string | null) => { if (!iso) return null; const d = new Date(iso); return isNaN(+d) ? null : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: TZ }); };
const range = (n: number[]) => n.length === 1 ? `Box ${n[0]}` : n.every((x, i) => !i || x === n[i - 1] + 1) ? `Boxes ${n[0]}–${n[n.length - 1]}` : `Boxes ${n.join(', ')}`;

export function statusMessage(b: B, v: CustomerView) {
    const first = String(b.shipper || '').trim().split(/\s+/)[0] || 'there';
    const now = v.milestones.find(m => m.current) || v.milestones[0];
    const icon = v.notice ? '⚠️' : ICON[now?.key] || '📦';
    const trail = v.milestones.filter(m => m.done && !m.current && m.at).map(m => `${m.title} ${short(m.at)}`).join(' · ');
    return [
        `*Hello ${first}! Here's your shipment update* 🧡`,
        '',
        `*📦 ${v.awb || b.awb}*${b.consignee ? ` · to ${b.consignee}` : ''}`,
        '────────────────',
        `*${icon} ${v.status}*`,
        now?.place ? `📍 ${now.place}` : null,
        when(now?.at) ? `🕒 ${when(now?.at)}` : null,
        v.headline ? `_${v.headline}_` : null,
        ...(v.boxes?.groups?.length ? ['', ...v.boxes.groups.map(g => `• ${range(g.boxes)}: ${g.title}${g.place ? ` · ${g.place}` : ''}`)] : []),
        '────────────────',
        trail ? `_${trail}_` : null,
        trail ? '' : null,
        '*🔗 Live tracking*',
        trackLink(v.awb || b.awb),
        '',
        'Need us? Just reply!',
        '*Team Al-Farha Cargo*'
    ].filter(l => l !== null).join('\n');
}
