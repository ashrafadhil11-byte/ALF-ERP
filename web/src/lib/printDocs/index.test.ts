import { describe, expect, it } from 'vitest';
import { invoiceHtml, signImage } from './docs';
import { esignForPrint } from './index';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const signed = { state: 'signed' as const, signed_at: '2026-12-22T11:10:00Z', signer_name: 'Mohammed Rafeeq', signature: PNG, signed_phone: '+968 •••• 5432', print_line: 'Accepted online · 22 Dec 2026, 15:10 · OTP +968 •••• 5432' };
const b = { awb: '3121048', cargo_type_code: '1', shipper: 'M', consignee: 'F', dest_country: 'India', boxes: [{ weight: 5 }] };
const inv = { lines: [], total: 1 };

describe('online signature on the invoice', () => {
    it('prints only a signature that still matches the booking', () => {
        expect(esignForPrint(signed)).toMatchObject({ line: signed.print_line, image: PNG });
        expect(esignForPrint({ ...signed, state: 'changed' })).toBeNull();
        expect(esignForPrint({ state: 'waiting' })).toBeNull();
        expect(esignForPrint(null)).toBeNull();
    });
    it('shows the stamp, the picture and the server line', () => {
        const h = invoiceHtml({ ...b, esign: esignForPrint(signed) }, inv, {}, 'office');
        expect(h).toContain('SIGNED ONLINE');
        expect(h).toContain(`<img src="${PNG}"`);
        expect(h).toContain('OTP +968 •••• 5432');
    });
    it('accepts only a drawn picture as the signature image', () => {
        expect(signImage(PNG)).toBe(true);
        expect(signImage('https://example.com/x.png')).toBe(false);
        expect(signImage('data:text/html;base64,PHNjcmlwdD4=')).toBe(false);
        const h = invoiceHtml({ ...b, esign: { line: 'x', image: 'javascript:alert(1)' } }, inv, {}, 'pdf');
        expect(h).not.toContain('javascript:');
    });
});
