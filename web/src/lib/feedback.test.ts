import { describe, expect, it, vi } from 'vitest';
import { beep, nextFeedback, toast } from './toast';

// the phone scanner reads what the page said about a code it typed in
describe('nextFeedback', () => {
    it('takes the next toast, with its text', async () => {
        const p = nextFeedback(3000);
        toast(false, 'AFC-1 is not in this load');
        expect(await p).toEqual({ ok: false, msg: 'AFC-1 is not in this load' });
    });
    it('a beep alone is the answer when no toast follows', async () => {
        vi.useFakeTimers();
        const p = nextFeedback(3000);
        beep(false);
        vi.advanceTimersByTime(800);
        expect(await p).toEqual({ ok: false, msg: 'Not accepted, see the computer' });
        vi.useRealTimers();
    });
    it('a toast right after the beep explains it', async () => {
        const p = nextFeedback(3000);
        beep(true);
        toast(true, 'Added to the batch');
        expect(await p).toEqual({ ok: true, msg: 'Added to the batch' });
    });
    it('nothing at all: null', async () => {
        vi.useFakeTimers();
        const p = nextFeedback(3000);
        vi.advanceTimersByTime(3100);
        expect(await p).toBeNull();
        vi.useRealTimers();
    });
});
