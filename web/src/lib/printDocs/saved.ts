// A booking read back from the database (GET /api/bookings?print=AWB) → what the print documents need.
import type { Booking, Branch, Invoice } from './docs';

type Parts = { house?: string; street?: string; landmark?: string; po?: string; pin?: string };
export type SavedPrint = { booking: Booking & { receiver_parts?: Parts | null; package_type?: string }; invoice: Invoice | null; branch: Branch | null };

/** imported orders carry the cargo mode only in the package type ("Sea Freight") */
const modeOf = (t?: string) => (/\bsea\b/i.test(t || '') ? 'SEA' : /\bair\b/i.test(t || '') ? 'AIR' : /\b(road|land)\b/i.test(t || '') ? 'ROAD' : '');

export function fromSaved({ booking: b, invoice, branch }: SavedPrint): { booking: Booking; invoice: Invoice | null; branch: Branch; bookedBy: string } {
    const p = b.receiver_parts || {};
    return {
        booking: { ...b, cargo_name: b.cargo_name || modeOf(b.package_type), receiver_pin: p.pin || '',
            consignee_street: [p.house, p.street, p.landmark, p.po].map(x => String(x || '').trim()).filter(Boolean).join(', ') },
        invoice, branch: branch || {}, bookedBy: b.created_by_name || invoice?.created_by_name || ''
    };
}
