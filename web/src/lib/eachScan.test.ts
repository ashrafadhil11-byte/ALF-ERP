import { describe, expect, it } from 'vitest';
import { whyNot } from './eachScan';

const ofd = { code: 'OUT_FOR_DELIVERY', label: 'Out for Delivery', stage: 7, sort: 20 };
const at = (current_status: string, current_status_code: string, current_stage: number | null, current_sort = 0) => ({ awb: '1', current_status, current_status_code, current_stage, current_sort });

describe('whyNot (Save each scan never moves a shipment back)', () => {
    it('lets a shipment move forward', () => {
        expect(whyNot(at('Arrived at Destination Hub', 'ARRIVED_HUB', 6, 90), ofd)).toBe('');
        expect(whyNot(at('Assigned Delivery Agent', 'ASSIGNED', 7, 10), ofd)).toBe('');
    });
    it('refuses going back, also within the same stage', () => {
        expect(whyNot(at('Delivered', 'DELIVERED', 8), ofd)).toBe('Already Delivered');
        expect(whyNot(at('Partially Delivered', 'PARTIAL', 7, 40), ofd)).toBe('Already Partially Delivered');
    });
    it('refuses the same status again and a cancelled shipment', () => {
        expect(whyNot(at('Out for Delivery', 'OUT_FOR_DELIVERY', 7, 20), ofd)).toBe('Already Out for Delivery');
        expect(whyNot(at('Cancelled', 'CANCELLED', 3), ofd)).toBe('This shipment is cancelled');
    });
    it('allows a hold on the way, not after delivery; and moving on after a hold', () => {
        const hold = { code: 'ON_HOLD', label: 'On Hold', stage: null, is_exception: true };
        expect(whyNot(at('In Transit', 'IN_TRANSIT', 5), hold)).toBe('');
        expect(whyNot(at('Delivered', 'DELIVERED', 8), hold)).toBe('Already Delivered');
        expect(whyNot(at('On Hold', 'ON_HOLD', 6), ofd)).toBe('');
    });
});
