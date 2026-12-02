// WhatsApp: every "WhatsApp" button in the ERP goes through whatsapp(phone, text).
//  * Phones: the WhatsApp app opens (wa.me).
//  * Computers: each person chooses once (remembered on this computer, changeable in the profile menu):
//      'app' — the WhatsApp desktop app (whatsapp:// link): the chat opens instantly in the running app, nothing reloads.
//      'web' — WhatsApp Web in one window docked to the right, reused for every chat (it reloads for each new chat).
//    Not chosen yet → the chooser (components/WhatsAppChooser.tsx) asks, then carries on with the same chat.
// WhatsApp Web cannot be shown inside another site (WhatsApp blocks it), and the staff member always taps Send —
// the ERP never sends by itself (that would break WhatsApp's rules and risk the number).
import { toast } from './toast';

export type WaMode = 'app' | 'web';
const KEY = 'alf_wa_mode';
export const waMode = (): WaMode | null => { try { const v = localStorage.getItem(KEY); return v === 'app' || v === 'web' ? v : null; } catch { return null; } };
export function setWaMode(m: WaMode) { try { localStorage.setItem(KEY, m); } catch { /* private mode */ } window.dispatchEvent(new Event('alf:wa-mode')); }
export const isPhone = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

let waWin: Window | null = null;
export const whatsappOpen = () => Boolean(waWin && !waWin.closed);

let pending: (() => void) | null = null;
/** the chooser calls this after a choice: open the chat that was waiting */
export function runPendingWhatsapp() { const p = pending; pending = null; p?.(); }

const digitsOf = (phone?: string) => String(phone || '').replace(/\D/g, '').replace(/^00/, '');
/** the link for a chat: 'app' (desktop app), 'web' (WhatsApp Web) or 'phone' (wa.me → the app on a phone).
 *  Text with no number: WhatsApp opens with the message written and the person picks the chat (a group too). */
export function waLink(kind: WaMode | 'phone', phone?: string, text?: string) {
    const d = digitsOf(phone), t = text ? encodeURIComponent(text) : '';
    if (!d && t) return kind === 'phone' ? `https://wa.me/?text=${t}` : kind === 'app' ? `whatsapp://send?text=${t}` : `https://web.whatsapp.com/send?text=${t}`;
    if (kind === 'phone') return d ? `https://wa.me/${d}${t ? `?text=${t}` : ''}` : 'https://wa.me/';
    if (kind === 'app') return d ? `whatsapp://send?phone=${d}${t ? `&text=${t}` : ''}` : 'whatsapp://';
    return d ? `https://web.whatsapp.com/send?phone=${d}${t ? `&text=${t}` : ''}` : 'https://web.whatsapp.com/';
}

function openWeb(digits: string, text?: string) {
    const url = waLink('web', digits, text);
    const s = screen as Screen & { availLeft?: number; availTop?: number };
    const w = Math.min(980, Math.round(s.availWidth * 0.5)), h = s.availHeight;
    const left = (s.availLeft || 0) + s.availWidth - w, top = s.availTop || 0;
    if (!whatsappOpen() || digits || text) waWin = window.open(url, 'alf_whatsapp', `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
    if (!waWin) { toast(false, 'Allow pop-ups for this site to open WhatsApp.'); return null; }
    try { waWin.focus(); } catch { /* ignore */ }
    return waWin;
}

let warned = 0;
function openApp(digits: string, text?: string) {
    const url = waLink('app', digits, text);
    // the app taking over takes focus away from this page; if nothing happened, the app is probably not installed
    let left = false;
    const away = () => { left = true; };
    window.addEventListener('blur', away, { once: true });
    window.location.href = url;
    setTimeout(() => {
        window.removeEventListener('blur', away);
        if (!left && document.hasFocus() && warned++ < 2) toast(false, 'If WhatsApp did not open: install the WhatsApp app for this computer, or switch to WhatsApp Web in your profile (top right).');
    }, 4000);
    return null;
}

/** open a chat with this number (and the message typed in, ready to send) */
export function whatsapp(phone?: string, text?: string) {
    const digits = digitsOf(phone);
    if (isPhone()) {
        window.open(waLink('phone', digits, text), '_blank', 'noopener');
        return null;
    }
    const mode = waMode();
    if (!mode) { pending = () => whatsapp(phone, text); window.dispatchEvent(new Event('alf:wa-choose')); return null; }
    return mode === 'app' ? openApp(digits, text) : openWeb(digits, text);
}
