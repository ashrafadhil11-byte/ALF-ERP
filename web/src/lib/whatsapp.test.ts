import { describe, expect, it } from 'vitest';
import { waLink } from './whatsapp';

describe('WhatsApp links', () => {
    it('desktop app: whatsapp:// with number and message', () => {
        expect(waLink('app', '+968 9123 4567', 'Hi Ali & co')).toBe('whatsapp://send?phone=96891234567&text=Hi%20Ali%20%26%20co');
        expect(waLink('app')).toBe('whatsapp://');
    });
    it('web and phone links; a 00 prefix is dropped', () => {
        expect(waLink('web', '0091 98765 43210')).toBe('https://web.whatsapp.com/send?phone=919876543210');
        expect(waLink('phone', '96891234567', 'ok')).toBe('https://wa.me/96891234567?text=ok');
    });
});
