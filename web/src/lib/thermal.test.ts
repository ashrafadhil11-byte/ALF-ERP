import { describe, expect, it } from 'vitest';
import { amount, escpos, saveReceipt, savedReceipts, subtotal, type Receipt } from './thermal';

describe('58 mm receipts', () => {
    it('ESC/POS: reset, strips of one bit per dot, feed', () => {
        // 16 x 3 dots, white, with the first dot of row 1 and the last dot of row 3 black
        const px = new Uint8ClampedArray(16 * 3 * 4).fill(255);
        px.set([0, 0, 0, 255], 0); px.set([0, 0, 0, 255], (2 * 16 + 15) * 4);
        expect([...escpos(px, 16, 3, 2)]).toEqual([0x1b, 0x40,
            0x1d, 0x76, 0x30, 0, 2, 0, 2, 0, 0x80, 0, 0, 0,
            0x1d, 0x76, 0x30, 0, 2, 0, 1, 0, 0, 0x01,
            0x1b, 0x64, 4]);
    });
    it('amounts: three decimals for OMR, two for INR; no float dust', () => {
        expect(amount('OMR', 1.7)).toBe('1.700');
        expect(amount('INR', 1.7)).toBe('1.70');
        expect(subtotal([{ qty: 3, rate: 1.1 }, { qty: 1, rate: 0.2 }])).toBe(3.5);
    });
    it('reprint list: today only, this branch only, newest first', () => {
        localStorage.clear();
        const r = (no: string, code: string, at = new Date().toISOString()): Receipt => ({ no, at, branch: { code, name: code }, who: 'Walk-in customer', lines: [], currency: 'OMR', total: 1, paid: 'Paid: Cash' });
        saveReceipt(r('A', 'SLL', '2020-01-01T10:00:00Z')); saveReceipt(r('B', 'SLL')); saveReceipt(r('C', 'SNY')); saveReceipt(r('D', 'SLL'));
        expect(savedReceipts('SLL').map(x => x.no)).toEqual(['D', 'B']);
    });
});
