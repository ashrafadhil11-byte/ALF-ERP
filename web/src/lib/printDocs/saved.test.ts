import { expect, it } from 'vitest';
import { fromSaved } from './saved';
import { invoiceHtml, receiptHtml } from './docs';

const booking = { awb: '311000004', booked_at: '2026-12-22T12:29:44Z', cargo_type_code: '1', shipper: 'Sender', consignee: 'Receiver', consignee_address: 'Bldg 4, Main Rd, Kochi, 682001', pieces: 2,
    boxes: [{ weight: 12 }, { weight: 10 }], receiver_parts: { house: 'Bldg 4', street: 'Main Rd', landmark: '', pin: '682001' } };
const invoice = { invoice_no: 'INV-1', currency: 'OMR', lines: [{ description: 'Freight', qty: 1, rate: 39.7, amount: 39.7 }], total: 39.7, created_by_name: 'Aisha' };

it('a saved booking prints like a new one: street and PIN apart, invoice number and lines', () => {
    const d = fromSaved({ booking, invoice, branch: { branch_name: 'Al-Farha Cargo Salalah' } });
    expect(d.booking.consignee_street).toBe('Bldg 4, Main Rd');
    expect(d.booking.receiver_pin).toBe('682001');
    expect(d.bookedBy).toBe('Aisha');
    const html = invoiceHtml(d.booking, d.invoice!, d.branch, 'office', d.bookedBy);
    for (const t of ['311000004', 'INV-1', 'Freight', '39.700']) expect(html).toContain(t);
});

it('imported orders: mode from the package type, no address parts, no invoice', () => {
    const d = fromSaved({ booking: { ...booking, cargo_type_code: undefined, package_type: 'Sea Freight', receiver_parts: null }, invoice: null, branch: null });
    expect(d.booking.cargo_name).toBe('SEA');
    expect(receiptHtml(d.booking, d.invoice, d.branch)).toContain('SEA');
    expect(() => invoiceHtml(d.booking, { lines: [] }, d.branch, 'pdf')).not.toThrow();
});
