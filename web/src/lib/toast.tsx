// Same as UI.toast / UI.beep: bottom-right messages, green for success (4.5 s), coral for problems (8 s).
import { createStore, useStore } from './store';
import { scanSound } from './sounds';

type Toast = { id: number; ok: boolean; msg: string };
const toasts = createStore<Toast[]>([]);
let seq = 0;

// Scan feedback, for the phone scanner (components/fields/PhoneScan.tsx): it waits for what the page said
// about a code it typed in, a toast or a beep.
type Feedback = { ok: boolean; msg?: string };
const listeners = new Set<(f: Feedback) => void>();
const emit = (f: Feedback) => listeners.forEach(l => { try { l(f); } catch { /* ignore */ } });

/** The page's answer to what just happened: the next toast (with its text), or a beep alone; null if nothing in `ms`. */
export function nextFeedback(ms = 3000): Promise<{ ok: boolean; msg: string } | null> {
    return new Promise(resolve => {
        let beeped: boolean | null = null, after: ReturnType<typeof setTimeout> | undefined;
        const done = (v: { ok: boolean; msg: string } | null) => { listeners.delete(l); clearTimeout(timer); clearTimeout(after); resolve(v); };
        const l = (f: Feedback) => {
            if (f.msg != null) return done({ ok: f.ok, msg: f.msg });
            // a beep: give the page a moment to explain it with a toast
            beeped = f.ok; clearTimeout(after);
            after = setTimeout(() => done({ ok: beeped!, msg: beeped ? 'OK' : 'Not accepted, see the computer' }), 700);
        };
        const timer = setTimeout(() => done(beeped == null ? null : { ok: beeped, msg: beeped ? 'OK' : 'Not accepted, see the computer' }), ms);
        listeners.add(l);
    });
}

export function toast(ok: boolean, msg: string) {
    emit({ ok, msg });
    const id = ++seq;
    toasts.set(list => [...list, { id, ok, msg }]);
    setTimeout(() => toasts.set(list => list.filter(t => t.id !== id)), ok ? 4500 : 8000);
}

/** Scanner feedback tone (lib/sounds.ts): a short high beep, or two low buzzes for a problem. */
export function beep(ok: boolean) { scanSound(ok); emit({ ok }); }

export function Toaster() {
    const list = useStore(toasts);
    if (!list.length) return null;
    return (
        <div id="ui-toast" aria-live="polite">
            {list.map(t => (
                <div key={t.id} className={t.ok ? 'bg-emerald-50 text-emerald-700 border-emerald-100' : 'bg-[#FFF5F3] text-[#D55C48] border-[#FFE8E3]'}>{t.msg}</div>
            ))}
        </div>
    );
}
