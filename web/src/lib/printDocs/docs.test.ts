import { describe, expect, it } from 'vitest';
import { boxRows, cargoMode, country, invoiceHtml, labelHtml, receiptHtml, type Booking, type Invoice } from './docs';

const br = { branch_name: 'Al Khuwair', address: 'Way 3021, Muscat', phone_number: '+968 9123 4567', currency: 'OMR', location: 'Muscat', country: 'Oman' };
const inv: Invoice = { invoice_no: 'INV-ALK-0481', currency: 'OMR', lines: [{ description: 'Freight', qty: 50, rate: 1.3, amount: 65 }], subtotal: 65, total: 65 };
const bk = (n: number, extra: Partial<Booking> = {}): Booking => ({
    awb: '3121048', cargo_type_code: '1', shipper: 'Mohammed Rafeeq', shipper_phone: '+968 9876 5432', consignee: 'Fathima <Rafeeq>', consignee_phone: '+91 98470 12345',
    dest_country: 'India', dest_country_code: 'IN', dest_city: 'Ernakulam', weight: 43.2, contents: 'Clothes',
    boxes: Array.from({ length: n }, (_, i) => ({ weight: 10 + i, l: 50, w: 40, h: 40 })), ...extra
});
const pages = (html: string) => html.split('class="page"').length - 1;

describe('print docs', () => {
    it('maps the cargo type to the mode', () => {
        expect(cargoMode({ awb: '1', cargo_type_code: '2' }).en).toBe('SEA');
        expect(cargoMode({ awb: '1', cargo_type_code: '3' }).en).toBe('ROAD');
        expect(cargoMode({ awb: '1', cargo_name: 'Courier' }).en).toBe('COURIER');
    });
    it('gives 3-letter country codes and Arabic names', () => {
        expect(country('United Arab Emirates')).toEqual({ code: 'ARE', ar: 'الإمارات العربية المتحدة' });
        expect(country('', 'BD').code).toBe('BGD');
        expect(country('Atlantis').code).toBe('ATL');
    });
    it('works out volume weight per box', () => {
        expect(boxRows(bk(1))[0]).toEqual({ w: 10, d: '50×40×40', v: 16 });
        expect(boxRows({ awb: '1', pieces: 2 })).toHaveLength(2);
    });
    it('customer copies have the QR, never paid or balance', () => {
        for (const copy of ['pdf', 'sheet'] as const) {
            const h = invoiceHtml(bk(3), inv, br, copy);
            expect(h).toContain('class="qrb"');
            expect(h).not.toMatch(/Balance|Paid/);
        }
        expect(invoiceHtml(bk(3), inv, br, 'pdf')).toContain('class="cdecl"');      // colour Declaration on the PDF
        expect(invoiceHtml(bk(3), inv, br, 'sheet')).not.toMatch(/cdecl|class="decl/); // already printed on the sheet
    });
    it('office copy: stub, printed Declaration, no QR', () => {
        const h = invoiceHtml(bk(3), inv, br, 'office');
        expect(h).toContain('OFFICE COPY');
        expect(h).toContain('class="decl st"');
        expect(h).not.toContain('class="qrb"');
    });
    it('escapes names', () => {
        expect(invoiceHtml(bk(3), inv, br, 'pdf')).toContain('Fathima &lt;Rafeeq&gt;');
    });
    it('box panel: rows, 3-column list, then grouped with a page 2', () => {
        expect(invoiceHtml(bk(12), inv, br, 'pdf')).not.toContain('class="bgrid"');
        expect(invoiceHtml(bk(30), inv, br, 'pdf')).toContain('class="bgrid"');
        const big = invoiceHtml(bk(45), inv, br, 'sheet');
        expect(big).toContain('Every box is listed on page 2');
        expect(pages(big)).toBe(2);
    });
    it('signed online shows the stamp and keeps the other two signatures', () => {
        const h = invoiceHtml(bk(3, { esign: { at: '22 Dec 2026, 15:10', phone: '+968 •••• 5432' } }), inv, br, 'pdf');
        expect(h).toContain('SIGNED ONLINE');
        expect(h.split('class="sg"').length - 1).toBe(3);
    });
    it('one label per box, in both styles', () => {
        const tag = labelHtml(bk(3), br, 'tag'), stub = labelHtml(bk(3), br, 'stub');
        expect(pages(tag)).toBe(3);
        expect(tag).toContain('3121048-02');
        expect(stub).toContain('class="lab t2"');
        expect(tag).not.toMatch(/agent/i);
    });
    it('receipt lists boxes up to 8, groups above, and has no payment line', () => {
        expect(receiptHtml(bk(3), inv, br)).toContain('>03<');
        expect(receiptHtml(bk(9), inv, br)).toContain('<b>9</b> ×');
        expect(receiptHtml(bk(3), inv, br)).not.toMatch(/Payment|Paid/);
        expect(receiptHtml(bk(3), inv, br)).toContain('65.000 OMR');
    });
});

describe('print docs with real booking data', () => {
    it('does not repeat Al-Farha Cargo or the city in the address', () => {
        const h = invoiceHtml(bk(2, { consignee_address: 'House 1, Aluva, Ernakulam, Kerala, 683101', consignee_street: 'House 1, Aluva' }), inv, { ...br, branch_name: 'Al-Farha Cargo Salalah' }, 'pdf');
        expect(h).toContain('Al-Farha Cargo · Salalah');
        expect(h).not.toContain('Kerala, 683101');
        expect(labelHtml(bk(1, { consignee_address: 'Full, Kerala', consignee_street: 'House 1' }), br, 'tag')).toContain('<div class="ad">House 1</div>');
    });
});
