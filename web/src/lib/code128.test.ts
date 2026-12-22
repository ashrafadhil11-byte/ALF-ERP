import { describe, expect, it } from 'vitest';
import { C128, code128Svg, code128Values } from './code128';

describe('code128', () => {
    it('every symbol is 11 modules wide, the stop 13', () => {
        C128.slice(0, 106).forEach(p => expect([...p].reduce((s, w) => s + +w, 0)).toBe(11));
        expect([...C128[106]].reduce((s, w) => s + +w, 0)).toBe(13);
    });
    it('adds start B, the checksum and stop', () => {
        // 104 + 19·1 + 17·2 + 18·3 + 17·4 + 16·5 + 20·6 + 24·7 = 647; 647 mod 103 = 29
        expect(code128Values('3121048')).toEqual([104, 19, 17, 18, 17, 16, 20, 24, 29, 106]);
    });
    it('draws bars sized to the symbols', () => {
        const svg = code128Svg('3121048');
        const width = 10 + 11 * 9 + 13 + 10;
        expect(svg).toContain(`viewBox="0 0 ${width} 60"`);
        expect(svg.match(/<rect /g)?.length).toBe(9 * 3 + 4);
    });
});
