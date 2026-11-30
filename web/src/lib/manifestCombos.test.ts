import { describe, expect, it } from 'vitest';
import { allColumns, cell, customCombos, labelOf, newCombo, setCustomCombos, toCsv } from './manifestColumns';

const ROW = { awb: '311000045', shipper: 'Ravi Kumar', shipper_id_no: '102868438', consignee: 'Anu', consignee_phone: '+91 98470', consignee_address: 'Rose Villa, MG Road',
    dest_city: 'Kochi', receiver_parts: { state: 'Kerala', pin: '682001' }, box_labels: '401–403' };

describe('combined manifest columns', () => {
    it('ready-made: Shipper name & ID, full address — empty parts are left out', () => {
        expect(cell(ROW, 'c:shipper_id')).toBe('Ravi Kumar - 102868438');
        expect(cell(ROW, 'c:full_address')).toBe('Rose Villa, MG Road, Kochi, Kerala, 682001');
        expect(cell({ ...ROW, shipper_id_no: null }, 'c:shipper_id')).toBe('Ravi Kumar');
        expect(labelOf('c:full_address')).toBe('Receiver full address');
        expect(cell(ROW, 'box_no')).toBe('401–403');
    });
    it('your own: chosen fields, your order, your separator (a new line stays inside the cell in Excel)', () => {
        const c = newCombo('Receiver block', ['consignee', 'consignee_phone', 'city'], '\n');
        setCustomCombos([...customCombos(), c]);
        expect(allColumns().some(x => x.key === c.key)).toBe(true);
        expect(cell(ROW, c.key)).toBe('Anu\n+91 98470\nKochi');
        const csv = toCsv([ROW], ['awb', c.key]);
        expect(csv).toContain('"Anu\n+91 98470\nKochi"');
        expect(csv.split('\r\n')[0]).toContain('Receiver block');
        setCustomCombos([]);
        expect(labelOf(c.key)).toBe(c.key);
    });
});
