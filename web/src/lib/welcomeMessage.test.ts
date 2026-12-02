import { describe, expect, it } from 'vitest';
import { welcomeMessage } from './welcomeMessage';

describe('welcome & booking-confirmed WhatsApp message', () => {
    it('matches the approved wording', () => {
        const text = welcomeMessage({ awb: '0650105', shipper: 'Sajidali Kunnath', consignee: 'Sakthivel Beeman', dest_city: 'Rabigh', dest_country: 'Saudi Arabia', pieces: 1, weight: 28.4 });
        expect(text).toBe([
            "*Hello Sajidali! You're in good hands.* 🧡", '',
            "Welcome to *Al-Farha Cargo*! Your booking is confirmed, and we're ready to take it from here.", '',
            '*📦 SHIPMENT SUMMARY*', '────────────────',
            '*Tracking:* 0650105', '*To:* Sakthivel Beeman', '📍 Rabigh, Saudi Arabia', '*Cargo:* 1 Box · 28.4 kg', '────────────────', '',
            '*🔗 Track your shipment*', 'https://track-alf.vercel.app/t/0650105', '',
            "We'll keep you posted. Need us? Just reply!", '',
            '*Team Al-Farha Cargo*', '_More than parcels. We deliver happiness._'
        ].join('\n'));
    });
    it('skips missing details and counts boxes', () => {
        const text = welcomeMessage({ awb: 'X1', pieces: 3 });
        expect(text).toContain('*Hello there!');
        expect(text).toContain('*Cargo:* 3 Boxes\n');
        expect(text).not.toContain('*To:*');
        expect(text).not.toContain('📍');
    });
});
