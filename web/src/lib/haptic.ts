// A small buzz you can feel: Android vibrates; an iPhone on iOS 18+ gives the system "tick" by toggling a hidden
// switch (Safari has no vibrate). Older iPhones get nothing. Only works inside a tap, which is when we call it.
type Kind = 'tap' | 'error' | 'ok';
const PATTERN: Record<Kind, number | number[]> = { tap: 10, error: [40, 50, 40], ok: 18 };
let sw: HTMLLabelElement | null = null;

function iosTick() {
    if (!sw) {
        sw = document.createElement('label');
        sw.setAttribute('aria-hidden', 'true');
        sw.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none';
        const input = document.createElement('input');
        input.type = 'checkbox'; input.setAttribute('switch', ''); input.tabIndex = -1;
        sw.appendChild(input); document.body.appendChild(sw);
    }
    sw.click();
}

export function buzz(kind: Kind = 'tap') {
    try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') { navigator.vibrate(PATTERN[kind]); return; }
        if (/iP(hone|ad|od)/.test(navigator.userAgent)) { iosTick(); if (kind === 'error') setTimeout(iosTick, 90); }
    } catch { /* never let a buzz break sign-in */ }
}
