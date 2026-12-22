import { describe, expect, it } from 'vitest';
import { statusMessage } from './statusMessage';

const view = {
    awb: 'AFC-849231', status: 'Last mile', headline: 'Your parcel has arrived and is with our delivery team.',
    milestones: [
        { key: 'booked', title: 'Booked', done: true, at: '2026-12-14T06:00:00Z' },
        { key: 'origin', title: 'Origin', done: true, at: '2026-12-15T09:00:00Z', place: 'Salalah' },
        { key: 'transit', title: 'In transit', done: true, at: '2026-12-16T10:00:00Z', place: 'Muscat' },
        { key: 'lastmile', title: 'Last mile', done: true, current: true, at: '2026-12-22T06:40:00Z', place: 'Kochi, India' },
        { key: 'delivered', title: 'Delivered' }
    ]
};

describe('WhatsApp status update', () => {
    it('shows the current customer step, place and Oman time, and the steps passed', () => {
        const t = statusMessage({ awb: 'AFC-849231', shipper: 'Abdul Rahman', consignee: 'Fathima S.' }, view);
        expect(t).toContain("*Hello Abdul! Here's your shipment update* 🧡");
        expect(t).toContain('*📦 AFC-849231* · to Fathima S.');
        expect(t).toContain('*🚚 Last mile*\n📍 Kochi, India\n🕒 22 Dec 2026, 10:40 AM');
        expect(t).toContain('_Booked 14 Dec · Origin 15 Dec · In transit 16 Dec_');
        expect(t).toContain('https://track-alf.vercel.app/t/AFC-849231');
    });
    it('lists boxes moving separately, and a notice gets the warning sign', () => {
        const t = statusMessage({ awb: 'X1' }, { ...view, status: 'On hold', notice: { title: 'On hold' },
            boxes: { total: 3, groups: [{ boxes: [1], title: 'Delivered', place: 'Kochi' }, { boxes: [2, 3], title: 'In transit', place: null }] } });
        expect(t).toContain('*Hello there!');
        expect(t).toContain('*⚠️ On hold*');
        expect(t).toContain('• Box 1: Delivered · Kochi\n• Boxes 2–3: In transit');
    });
});
