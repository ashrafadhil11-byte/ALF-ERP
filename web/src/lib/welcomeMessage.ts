import { trackLink } from './trackLink';
// The WhatsApp welcome + "booking confirmed" message to the customer (sender). WhatsApp formatting: *bold*, _italic_.
// Used after an Al-Farha Online order is added, by the shipment card's WhatsApp button and the booking done screen.
type B = { awb: string; shipper?: string | null; consignee?: string | null; dest_city?: string | null; dest_country?: string | null;
    pieces?: number | string | null; weight?: number | string | null; chargeable_weight?: number | string | null };

/** Omani local numbers (8 digits) get +968 */
export const customerPhone = (p?: string | null) => { const d = String(p || '').replace(/\D/g, '').replace(/^00/, ''); return d.length === 8 ? '968' + d : d; };

export function welcomeMessage(b: B) {
    const first = String(b.shipper || '').trim().split(/\s+/)[0] || 'there';
    const to = [b.dest_city, b.dest_country].filter(Boolean).join(', ');
    const boxes = +(b.pieces || 0) || 1;
    const kg = +(b.chargeable_weight || 0) || +(b.weight || 0);
    return [
        `*Hello ${first}! You're in good hands.* 🧡`,
        '',
        "Welcome to *Al-Farha Cargo*! Your booking is confirmed, and we're ready to take it from here.",
        '',
        '*📦 SHIPMENT SUMMARY*',
        '────────────────',
        `*Tracking:* ${b.awb}`,
        b.consignee ? `*To:* ${b.consignee}` : null,
        to ? `📍 ${to}` : null,
        `*Cargo:* ${boxes} ${boxes === 1 ? 'Box' : 'Boxes'}${kg ? ` · ${kg} kg` : ''}`,
        '────────────────',
        '',
        '*🔗 Track your shipment*',
        trackLink(b.awb),   // the customer tracking site, never the ERP
        '',
        "We'll keep you posted. Need us? Just reply!",
        '',
        '*Team Al-Farha Cargo*',
        '_More than parcels. We deliver happiness._'
    ].filter(l => l !== null).join('\n');
}
