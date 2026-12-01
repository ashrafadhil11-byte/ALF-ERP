// The WhatsApp welcome + "booking confirmed" message to the customer (sender). WhatsApp formatting: *bold*, _italic_.
// Used after an Al-Farha Online order is added, by the shipment card's WhatsApp button and the booking done screen.
type B = { awb: string; shipper?: string | null; consignee?: string | null; dest_city?: string | null; dest_country?: string | null;
    pieces?: number | string | null; weight?: number | string | null; chargeable_weight?: number | string | null };

/** Omani local numbers (8 digits) get +968 */
export const customerPhone = (p?: string | null) => { const d = String(p || '').replace(/\D/g, '').replace(/^00/, ''); return d.length === 8 ? '968' + d : d; };

export function welcomeMessage(b: B, site = typeof location !== 'undefined' ? location.origin : 'https://alf-erp.vercel.app') {
    const first = String(b.shipper || '').trim().split(/\s+/)[0] || 'there';
    const to = [b.dest_city, b.dest_country].filter(Boolean).join(', ');
    const boxes = +(b.pieces || 0) || 1;
    const kg = +(b.chargeable_weight || 0) || +(b.weight || 0);
    return [
        `🌟 *Welcome to Al-Farha Cargo, ${first}!* 🌟`,
        '',
        'Thank you for trusting us with your shipment 🙏',
        'Your booking is *confirmed* ✅🎉',
        '',
        `📦 *Tracking no:* ${b.awb}`,
        b.consignee ? `👤 *Receiver:* ${b.consignee}` : null,
        to ? `📍 *Destination:* ${to}` : null,
        `🧳 *Boxes:* ${boxes}${kg ? `  ·  ⚖️ ${kg} kg` : ''}`,
        '',
        `🔎 *Track it anytime:*`,
        `${site.replace(/\/$/, '')}/app/track?awb=${encodeURIComponent(b.awb)}`,
        '',
        'We will keep you updated at every step of the journey ✈️🚚',
        'Questions? Just reply to this message 💬',
        '',
        '_With care,_',
        '*Al-Farha Cargo* 🧡'
    ].filter(l => l !== null).join('\n');
}
