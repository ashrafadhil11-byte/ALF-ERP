import { describe, expect, it } from 'vitest';
import { scanArea } from './scanArea';

describe('the part of the camera picture that is read', () => {
    const phone = { w: 1080, h: 1920 }, box = { w: 350, h: 262 };
    it('is centred on what the screen shows, at the camera’s own sharpness', () => {
        const a = scanArea(phone, box);
        expect(a.sx + a.sw / 2).toBeCloseTo(540);
        expect(a.sy + a.sh / 2).toBeCloseTo(960);
        expect(a.w).toBe(972);   // not 315, the size on the screen
        expect(a.sh).toBeCloseTo(262 * 0.5 * (1080 / 350));
    });
    it('the next turns are the upper and the lower half', () => {
        const [a, up, low] = [0, 1, 2].map(t => scanArea(phone, box, t));
        expect(up.sy).toBeCloseTo(a.sy);
        expect(up.sy + up.sh).toBeCloseTo(low.sy);
        expect(low.sy + low.sh).toBeCloseTo(a.sy + a.sh);
    });
    it('a wide picture in a tall box is cut at the sides; a very large one is made smaller', () => {
        const a = scanArea({ w: 1920, h: 1080 }, { w: 300, h: 400 });
        expect(a.sw).toBeCloseTo(300 * 0.9 * (1080 / 400));
        expect(scanArea({ w: 2160, h: 3840 }, box).w).toBe(1600);
    });
});
