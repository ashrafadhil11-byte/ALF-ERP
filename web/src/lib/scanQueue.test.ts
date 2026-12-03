import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
vi.mock('./api', () => {
    class ApiError extends Error { constructor(m: string, public status: number) { super(m); } }
    return { ApiError, api: (...a: unknown[]) => post(...a) };
});
vi.mock('./session', () => ({ jwtPayload: () => ({ sub: 'u1' }) }));

const load = async () => { vi.resetModules(); return import('./scanQueue'); };

describe('offline scan queue', () => {
    beforeEach(() => { localStorage.clear(); post.mockReset(); Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true }); });

    it('keeps the scan time and sends in order', async () => {
        const q = await load();
        q.enqueue('Departed Origin', ['A1'], { awbs: ['A1'], code: 'DEPARTED_ORIGIN' });
        q.enqueue('Arrived', ['A2'], { awbs: ['A2'], code: 'ARRIVED' });
        expect(q.queued()[0].body.event_at).toBe(q.queued()[0].at);
        post.mockResolvedValue({ updated: 1 });
        expect(await q.flushQueue()).toEqual({ sent: 2, refused: 0 });
        expect(post.mock.calls.map(c => (c[1] as { body: { code: string } }).body.code)).toEqual(['DEPARTED_ORIGIN', 'ARRIVED']);
        expect(q.queued()).toEqual([]);
    });

    it('keeps a refused update with the reason, and stops when the signal drops', async () => {
        const q = await load();
        const { ApiError } = await import('./api');
        q.enqueue('Departed Origin', ['BAD'], { awbs: ['BAD'] });
        q.enqueue('Departed Origin', ['A3'], { awbs: ['A3'] });
        post.mockRejectedValueOnce(new ApiError('Not found: BAD', 400)).mockRejectedValueOnce(new TypeError('Failed to fetch'));
        expect(await q.flushQueue()).toEqual({ sent: 0, refused: 1 });
        expect(q.queued().map(x => x.error)).toEqual(['Not found: BAD', undefined]);
        post.mockResolvedValue({});
        expect(await q.flushQueue()).toEqual({ sent: 1, refused: 0 });   // the refused one waits for staff
        expect(q.queued().map(x => x.awbs[0])).toEqual(['BAD']);
    });

    it('does not send another user\'s saved updates', async () => {
        localStorage.setItem('alf_scan_queue', JSON.stringify([{ id: 'x', at: '', user: 'u2', status: 'S', awbs: ['Z'], body: {} }]));
        const q = await load();
        expect(q.queued()).toEqual([]);
        expect(await q.flushQueue()).toEqual({ sent: 0, refused: 0 });
        expect(post).not.toHaveBeenCalled();
    });
});
