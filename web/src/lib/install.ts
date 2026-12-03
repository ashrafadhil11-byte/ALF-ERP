// "Install the app": /pwa.js catches the browser's install prompt (Android Chrome, Edge, desktop Chrome) and exposes it
// as window.ALF_PWA; iPhone Safari has no prompt, so it gets the Share → Add to Home Screen steps instead.
import { useEffect, useState } from 'react';

type Pwa = { canInstall: () => boolean; install: () => Promise<boolean> };
declare global { interface Window { ALF_PWA?: Pwa } }

const SNOOZE_KEY = 'alf_install_snooze';
const SNOOZE_DAYS = 14;

export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const isIOSSafari = () => /iphone|ipad|ipod/i.test(navigator.userAgent) && /safari/i.test(navigator.userAgent) && !/crios|fxios|edgios/i.test(navigator.userAgent);

/** 'prompt': the browser can install it in one tap · 'ios': show the Share steps · null: installed already, or this browser cannot */
export type InstallWay = 'prompt' | 'ios' | null;

export function useInstall() {
    const way = (): InstallWay => isStandalone() ? null : window.ALF_PWA?.canInstall() ? 'prompt' : isIOSSafari() ? 'ios' : null;
    const [w, setW] = useState<InstallWay>(way);
    const [snoozed, setSnoozed] = useState(() => { try { return Number(localStorage.getItem(SNOOZE_KEY) || 0) > Date.now(); } catch { return false; } });
    useEffect(() => {
        const update = () => setW(way());
        window.addEventListener('alf:installable', update); window.addEventListener('alf:installed', update);
        const t = setTimeout(update, 1500);   // /pwa.js loads alongside the app
        return () => { window.removeEventListener('alf:installable', update); window.removeEventListener('alf:installed', update); clearTimeout(t); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return {
        way: w,
        snoozed,
        install: async () => { const ok = await (window.ALF_PWA?.install() ?? Promise.resolve(false)); setW(way()); return ok; },
        snooze: () => { try { localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_DAYS * 864e5)); } catch { /* private mode */ } setSnoozed(true); }
    };
}
