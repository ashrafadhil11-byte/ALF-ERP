// "Save each scan" on Update status: every scan is saved by itself a few seconds after it is read, with Undo until then.
// Undo has to come before the save: a saved status can email the customer straight away.
// Leaving the page (or locking the phone) during those seconds never loses a scan: it goes to the waiting list (scanQueue).
import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { clean } from './format';
import { enqueue, flushQueue, isOffline, queued, useScanQueue, type Queued } from './scanQueue';
import { beep, toast } from './toast';

export const UNDO_MS = 5000;
export type NextStatus = { code: string; label: string; stage: number | null; sort?: number; is_exception?: boolean };
type Booking = { awb: string; consignee?: string; dest_city?: string; pieces?: number; current_status?: string; current_status_code?: string; current_stage?: number | null; current_sort?: number | null };
export type EachRow = {
    id: number; awb: string; code: string; label: string; at: string; body: Record<string, unknown>;
    state: 'checking' | 'pending' | 'saving' | 'saved' | 'waiting' | 'error';
    until: number; name?: string; city?: string; boxes?: number; error?: string;
};

/** Why this shipment must stay as it is, or ''. Nobody confirms these saves, so none may move a shipment back (managers' accounts could). */
export function whyNot(b: Booking, next: NextStatus): string {
    const now = b.current_status || 'further on', stage = b.current_stage ?? 0;
    if (b.current_status_code === next.code) return `Already ${now}`;
    if (b.current_status_code === 'CANCELLED') return 'This shipment is cancelled';
    if (next.is_exception) return stage >= 8 ? `Already ${now}` : '';
    const to = next.stage ?? 0;
    return to < stage || (to === stage && (next.sort ?? 0) < (b.current_sort ?? 0)) ? `Already ${now}` : '';
}

const sameUpdate = (q: Queued, r: EachRow) => q.awbs[0] === r.awb && q.body.code === r.code && q.body.event_at === r.at;

export function useEachScan() {
    const rows = useRef<EachRow[]>([]);
    const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
    const seq = useRef(0), gone = useRef(false);
    const [, force] = useState(0);
    const rerender = () => { if (!gone.current) force(n => n + 1); };
    const waiting = useScanQueue();

    const stopTimer = (r: EachRow) => { clearTimeout(timers.current.get(r.id)); timers.current.delete(r.id); };
    const fail = (r: EachRow, msg: string) => { r.state = 'error'; r.error = msg; rerender(); toast(false, `${r.awb}: ${msg}`); beep(false); };
    const keep = (r: EachRow) => { r.state = 'waiting'; enqueue(r.label, [r.awb], r.body); };

    async function save(r: EachRow) {
        if (r.state !== 'pending') return;
        stopTimer(r);
        if (!navigator.onLine) { keep(r); rerender(); return; }
        r.state = 'saving'; rerender();
        try { await api('/api/status', { method: 'POST', body: r.body }); r.state = 'saved'; rerender(); }
        catch (e) { if (isOffline(e)) { keep(r); rerender(); } else fail(r, (e as Error).message); }
    }
    /** the page is going away: hand what is still counting down to the waiting list, which sends it */
    function handOver() {
        const left = rows.current.filter(r => r.state === 'pending');
        if (!left.length) return;
        left.forEach(r => { stopTimer(r); keep(r); });
        flushQueue().then(() => flushQueue());   // a run already going may have started before these were added
        rerender();
    }

    async function scan(raw: string, next: NextStatus, body: Record<string, unknown>) {
        const typed = clean(raw);
        if (!typed) return;
        const done = (awb: string, not?: EachRow) => rows.current.find(r => r !== not && r.awb === awb && r.code === next.code && r.state !== 'error');
        // every box of a shipment carries the same AWB: scanning the second box is normal, not a mistake
        const again = (awb: string) => { toast(true, `${awb} is already done.`); beep(true); };
        if (done(typed)) return again(typed);
        const at = new Date().toISOString();
        const r: EachRow = { id: ++seq.current, awb: typed, code: next.code, label: next.label, at, body: {}, state: 'checking', until: 0 };
        rows.current = [r, ...rows.current.filter(x => !(x.awb === typed && x.state === 'error'))]; rerender();
        try {
            const { booking: b } = await api<{ booking: Booking }>('/api/bookings?awb=' + encodeURIComponent(typed));
            r.awb = b.awb; r.name = b.consignee; r.city = b.dest_city; r.boxes = Number(b.pieces) || 1;
            if (done(b.awb, r)) { rows.current = rows.current.filter(x => x !== r); rerender(); return again(b.awb); }
            const no = whyNot(b, next);
            if (no) return fail(r, `${no}, not changed`);
        } catch (e) {
            // no signal: keep it; the server checks the AWB when the update goes out
            if (!isOffline(e)) {
                const load = await api(`/api/consolidation?for=status&mawb=${encodeURIComponent(raw.trim())}`).then(() => true, () => false);
                return fail(r, load ? 'This is a load number. Use "Make a list" to update a whole load.' : (e as Error).message);
            }
        }
        r.body = { ...body, awbs: [r.awb], code: next.code, event_at: at };
        r.state = 'pending'; r.until = Date.now() + UNDO_MS;
        beep(true);
        if (gone.current) return handOver();
        timers.current.set(r.id, setTimeout(() => save(r), UNDO_MS));
        rerender();
    }
    const undo = (r: EachRow) => { if (r.state !== 'pending') return; stopTimer(r); rows.current = rows.current.filter(x => x !== r); rerender(); };
    /** saves what is still counting down and empties the screen; rows with a problem stay. Returns what was saved. */
    async function finish() {
        await Promise.all(rows.current.filter(r => r.state === 'pending').map(save));
        const ok = rows.current.filter(r => r.state !== 'error');
        rows.current = ok.length ? rows.current.filter(r => r.state === 'error') : [];
        rerender();
        return ok;
    }

    // waiting rows: sent by the waiting list (saved), or refused by the server
    useEffect(() => {
        let changed = false;
        rows.current.filter(r => r.state === 'waiting').forEach(r => {
            const q = queued().find(x => sameUpdate(x, r));
            if (!q) { r.state = 'saved'; changed = true; } else if (q.error) { r.state = 'error'; r.error = q.error; changed = true; }
        });
        if (changed) rerender();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [waiting]);
    /** taken off the waiting list by hand: it was never saved */
    const forget = (q: Queued) => { rows.current = rows.current.filter(r => !sameUpdate(q, r)); rerender(); };

    const counting = rows.current.some(r => r.state === 'pending');
    useEffect(() => { if (!counting) return; const t = setInterval(rerender, 500); return () => clearInterval(t); }, [counting]);
    useEffect(() => {
        gone.current = false;
        const hidden = () => { if (document.visibilityState === 'hidden') handOver(); };
        window.addEventListener('pagehide', handOver); document.addEventListener('visibilitychange', hidden);
        return () => { gone.current = true; window.removeEventListener('pagehide', handOver); document.removeEventListener('visibilitychange', hidden); handOver(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return { rows: rows.current, scan, undo, finish, forget };
}
