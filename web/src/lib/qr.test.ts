import { describe, expect, it } from 'vitest';
import { qrMatrix, qrSvg } from './qr';

// FNV-1a of the matrix as 0/1 rows
const hash = (t: string) => { let h = 0x811c9dc5; for (const c of qrMatrix(t).map(r => r.map(x => (x ? 1 : 0)).join('')).join('\n')) { h ^= c.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16); };

describe('qr', () => {
    // matrices from the mockup encoder, whose codes were decoded by OpenCV
    it('draws the same codes that scanned', () => {
        expect(hash('HELLO')).toBe('574001af');
        expect(hash('https://track-alf.vercel.app/t/3121048')).toBe('5a80d868');
        expect(hash('x'.repeat(200))).toBe('192b03ab');   // version 10, 16-bit length
    });
    it('picks the smallest version and has the three finder patterns', () => {
        const m = qrMatrix('https://track-alf.vercel.app/t/3220215');
        expect(m.length).toBe(29);
        const finder = (x: number, y: number) => m[y][x] && m[y][x + 6] && m[y + 6][x] && !m[y + 1][x + 1] && m[y + 3][x + 3];
        expect(finder(0, 0) && finder(m.length - 7, 0) && finder(0, m.length - 7)).toBe(true);
    });
    it('refuses text too long for version 10', () => {
        expect(() => qrMatrix('x'.repeat(300))).toThrow();
    });
    it('makes an svg with a quiet zone', () => {
        expect(qrSvg('A')).toMatch(/^<svg[^>]+viewBox="0 0 29 29"/);
        expect(qrSvg('A', { margin: 0, color: '#000' })).toContain('fill="#000"');
    });
});
