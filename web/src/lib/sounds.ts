// The app's sounds, made in the browser (no sound files). Each one is different, so staff know what happened
// without looking:
//   chat message   two soft rising notes (lib/alerts.ts chime)
//   notification   "ding-dong": a bell note falling to a lower one — something new in the bell
//   check in / out a bright three-note rise for check in, the same falling for check out, one soft note for breaks
//   barcode scan   one short high scanner beep; a problem = two low buzzes
// Notification sounds follow the sound switch in chat (alf_chat_sound); scan and check-in feedback always play.
import { soundOn } from './alerts';

type Note = { f: number; at: number; len: number; type?: OscillatorType; vol?: number };
let ctx: AudioContext | null = null;

function play(notes: Note[]) {
    try {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AC) return;
        ctx = ctx || new AC();
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        const t = ctx.currentTime + 0.01;
        for (const n of notes) {
            const o = ctx.createOscillator(), g = ctx.createGain();
            o.type = n.type || 'sine'; o.frequency.value = n.f;
            const v = n.vol ?? 0.18;
            g.gain.setValueAtTime(0.0001, t + n.at);
            g.gain.exponentialRampToValueAtTime(v, t + n.at + 0.01);
            g.gain.exponentialRampToValueAtTime(0.0001, t + n.at + n.len);
            o.connect(g).connect(ctx.destination);
            o.start(t + n.at); o.stop(t + n.at + n.len + 0.02);
        }
    } catch { /* no audio */ }
}

/** something new in the bell: ding-dong (E6 → C6, bell-like, with a quiet overtone) */
export function notifySound() {
    if (!soundOn()) return;
    play([
        { f: 1318.5, at: 0, len: 0.6, type: 'triangle', vol: 0.2 }, { f: 2637, at: 0, len: 0.25, vol: 0.04 },
        { f: 1046.5, at: 0.22, len: 0.9, type: 'triangle', vol: 0.2 }, { f: 2093, at: 0.22, len: 0.3, vol: 0.04 }
    ]);
}

/** check in (up), check out (down), break / back (one note) */
export function checkInSound(kind: string) {
    const up = [523.25, 659.25, 783.99];          // C5 E5 G5
    if (kind === 'in' || kind === 'out') {
        const fs = kind === 'in' ? up : [...up].reverse();
        play(fs.map((f, i) => ({ f, at: i * 0.11, len: i === 2 ? 0.45 : 0.18, type: 'sine', vol: 0.22 })));
    } else play([{ f: 659.25, at: 0, len: 0.3, vol: 0.18 }]);
}

/** barcode scan: one short high beep (ok) or two low buzzes (not found / not allowed) */
export function scanSound(ok: boolean) {
    if (ok) play([{ f: 2350, at: 0, len: 0.08, type: 'square', vol: 0.08 }]);
    else play([{ f: 196, at: 0, len: 0.14, type: 'sawtooth', vol: 0.12 }, { f: 196, at: 0.2, len: 0.14, type: 'sawtooth', vol: 0.12 }]);
}
