import { describe, expect, it } from 'vitest';
import { splitByWeight } from './ExpenseShipments';

describe('splitByWeight', () => {
    it('splits by chargeable weight like the database (last takes the rounding)', () => {
        const s = splitByWeight([{ awb: '32216415', weight: 28.7 }, { awb: '31216414', weight: 17.7 }], 60);
        expect(s.map(x => [x.awb, x.share])).toEqual([['31216414', 22.888], ['32216415', 37.112]]);
    });
    it('equal shares when no weights', () => {
        const s = splitByWeight([{ awb: 'A', weight: null }, { awb: 'B', weight: 0 }, { awb: 'C', weight: null }], 10);
        expect(s.map(x => x.share)).toEqual([3.333, 3.333, 3.334]);
    });
});
