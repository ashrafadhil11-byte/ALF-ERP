// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { installNoZoom } from './noZoom';

test('two fingers do not zoom the app; ordinary touches are left alone', () => {
    const off = installNoZoom();
    const sent = (name: string) => { const e = new Event(name, { bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return e.defaultPrevented; };
    expect(['gesturestart', 'gesturechange', 'touchstart', 'touchmove'].map(sent)).toEqual([true, true, false, false]);
    off();
    expect(sent('gesturestart')).toBe(false);
});
