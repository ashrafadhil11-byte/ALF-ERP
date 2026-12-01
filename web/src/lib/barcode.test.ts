import { describe, expect, it } from 'vitest';
import { CODE39, code39Svg, code39Text } from './barcode';
import { goodsOf, PRESETS, cell } from './manifestColumns';

describe('Code 39 barcode', () => {
    it('every character: 9 elements, exactly 3 wide, all different', () => {
        for (const [ch, p] of Object.entries(CODE39)) {
            expect(p, ch).toMatch(/^[nw]{9}$/);
            expect(p.split('w').length - 1, ch).toBe(3);
        }
        expect(new Set(Object.values(CODE39)).size).toBe(Object.keys(CODE39).length);
    });
    it('draws start/stop and the AWB: (2 + digits) characters × 5 bars', () => {
        const svg = code39Svg('32216127');
        expect((svg.match(/<rect x=/g) || []).length).toBe((8 + 2) * 5);
        expect(svg).toContain('*32216127*');
        expect(code39Text('ab-12_x')).toBe('AB-12X');
        expect(code39Svg('')).toBe('');
    });
});

describe('Cargo manifest preset', () => {
    const r = { awb: '32216127', consignee: 'RAHIM ISMAIL SAYYAD', consignee_address: 'BOUDDHA NAGAR', dest_city: 'NALDURG', receiver_parts: { pin: '413602', state: 'MAHARASHTRA' },
        consignee_phone: '9890268859', receiver_whatsapp: '9730931764', packing: 'Box 1: 3 cloths, 1 blanket set · Box 2: 2 food items, 1 cloths',
        booking_pieces: [{ piece_no: 2, weight: 37.9 }, { piece_no: 1, weight: 49 }], booked_at: '2026-10-15T08:00:00Z', cargo_type_code: '2' };
    it('description: items once, upper case, then box weights', () => {
        expect(goodsOf(r)).toBe('CLOTHS, BLANKET SET, FOOD ITEMS, (49+37.9=86.9)');
        expect(goodsOf({ contents: 'Clothes', booking_pieces: [{ piece_no: 1, weight: 5 }] })).toBe('CLOTHES');
    });
    it('columns like the sample sheet', () => {
        const p = PRESETS.find(x => x[0] === 'Cargo manifest')!;
        expect(p[1]).toEqual(['box_no', 'awb', 'barcode', 'pieces', 'c:consignee_full', 'goods', 'weight', 'value', 'shipper', 'date_short', 'mode']);
        expect(cell(r, 'barcode')).toBe('*32216127*');
        expect(cell(r, 'c:consignee_full')).toBe('RAHIM ISMAIL SAYYAD, BOUDDHA NAGAR, NALDURG, 413602, MAHARASHTRA, 9890268859, 9730931764');
        expect(cell(r, 'date_short')).toBe('15-Oct');
        expect(cell(r, 'mode')).toBe('SEA');
        expect(cell({ load_kind: 'container' }, 'mode')).toBe('SEA');
    });
});
