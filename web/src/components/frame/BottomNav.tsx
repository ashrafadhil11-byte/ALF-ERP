// Phones / tablets: app-style bottom navigation (hidden on desktop, where the sidebar shows).
// Home · Shipments · Scan · Book · Chat. The full menu is the ☰ at the top left, so it is not repeated here.
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import type { PageFile } from '../../lib/pages';
import { PageLink } from '../PageLink';
import { Svg } from '../Icon';
import { openBook } from '../BookChoice';

type It = { page?: PageFile; label: string; d: string; primary?: boolean; chat?: boolean; book?: boolean };
const ITEMS: It[] = [
    { page: 'super-dashboard.html', label: 'Home', d: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>' },
    { page: 'shipments.html', label: 'Shipments', d: '<path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"/><path d="M3.3 7L12 12l8.7-5M12 22V12"/>' },
    { page: 'status-update.html', label: 'Scan', d: '<path d="M3 7V5a2 2 0 012-2h2M17 3h2a2 2 0 012 2v2M21 17v2a2 2 0 01-2 2h-2M7 21H5a2 2 0 01-2-2v-2M7 12h10"/>', primary: true },
    { page: 'booking.html', label: 'Book', d: '<path d="M12 5v14M5 12h14"/>', book: true },
    { page: 'messages.html', label: 'Chat', d: '<path d="M14 9a2 2 0 01-2 2H6l-4 4V4a2 2 0 012-2h8a2 2 0 012 2z"/><path d="M18 9h2a2 2 0 012 2v11l-4-4h-6a2 2 0 01-2-2v-1"/>', chat: true }
];

const ic = (d: string) => <Svg d={d} cls="w-[22px] h-[22px]" />;

export function BottomNav({ current }: { current: PageFile | undefined }) {
    // same query as the chat popup (shared cache): unread badge on the Chat tab
    const q = useQuery({ queryKey: ['chat-unread'], queryFn: () => api<{ unread: number }>('/api/chat?view=unread'), refetchInterval: 15_000, staleTime: 0, retry: false });
    const unread = q.data?.unread || 0;
    const [chatOpen, setChatOpen] = useState(false);
    useEffect(() => {
        const o = new MutationObserver(() => setChatOpen(document.body.hasAttribute('data-chat-open')));
        o.observe(document.body, { attributes: true, attributeFilter: ['data-chat-open'] });
        return () => o.disconnect();
    }, []);
    // the keyboard is open while a text box has focus: body[data-typing] hides this bar (index.css),
    // and --vv-h / --vv-top give the part of the screen above the keyboard (for the chat popup)
    useEffect(() => {
        const NOT_TEXT = ['button', 'checkbox', 'radio', 'file', 'submit', 'reset', 'range', 'color', 'image', 'hidden'];
        const isField = (el: EventTarget | null) => el instanceof HTMLElement
            && (el.matches('textarea, select, [contenteditable]:not([contenteditable="false"])') || (el instanceof HTMLInputElement && !NOT_TEXT.includes(el.type)));
        const vv = window.visualViewport;
        let up = false;   // the on-screen keyboard is open
        const sync = () => {
            if (!vv) return;
            const s = document.documentElement.style;
            s.setProperty('--vv-h', `${Math.round(vv.height)}px`);
            s.setProperty('--vv-top', `${Math.round(vv.offsetTop)}px`);
        };
        // iPhones say nothing when the text box disappears with its page, and can leave the page shifted after the keyboard closes
        // (this bar then sits too low, its labels cut): show the bar again, and scroll one step and back so it returns to its place
        const settle = () => {
            document.body.removeAttribute('data-typing');
            requestAnimationFrame(() => { const y = window.scrollY; window.scrollTo(window.scrollX, y + 1); window.scrollTo(window.scrollX, y); sync(); });
        };
        const resized = () => {
            sync();
            if (!vv || vv.scale > 1.05) return;
            const now = window.innerHeight - vv.height > 120;
            if (up && !now) settle();
            up = now;
        };
        const check = () => { if (document.body.hasAttribute('data-typing') && !isField(document.activeElement)) settle(); };
        const on = (e: FocusEvent) => { if (isField(e.target)) { document.body.setAttribute('data-typing', ''); sync(); } };
        // focus moving from one box to the next keeps the keyboard up
        const off = () => setTimeout(check, 60);
        // a tap on a box that still has the cursor opens the keyboard again without a new focus
        const tap = (e: Event) => { if (isField(e.target) && e.target === document.activeElement) document.body.setAttribute('data-typing', ''); else setTimeout(check, 60); };
        document.addEventListener('focusin', on);
        document.addEventListener('focusout', off);
        document.addEventListener('pointerup', tap);
        vv?.addEventListener('resize', resized);
        vv?.addEventListener('scroll', sync);
        return () => {
            document.removeEventListener('focusin', on);
            document.removeEventListener('focusout', off);
            document.removeEventListener('pointerup', tap);
            vv?.removeEventListener('resize', resized);
            vv?.removeEventListener('scroll', sync);
            document.body.removeAttribute('data-typing');
        };
    }, []);
    // another page: the text box that had the cursor is gone
    const { key } = useLocation();
    useEffect(() => {
        const t = setTimeout(() => { const a = document.activeElement; if (!a || a === document.body) document.body.removeAttribute('data-typing'); }, 80);
        return () => clearTimeout(t);
    }, [key]);
    return (
        <nav id="bottom-nav" aria-label="Main" style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
            className="lg:hidden fixed bottom-0 inset-x-0 z-50 bg-white/95 backdrop-blur border-t border-gray-100 shadow-[0_-10px_30px_-12px_rgba(0,0,0,0.12)]">
            <div className="grid grid-cols-5 max-w-lg mx-auto h-16 items-center">
                {ITEMS.map(it => {
                    const active = it.chat ? chatOpen || current === 'messages.html' : !chatOpen && !!it.page && it.page === current;
                    if (it.primary) {
                        return (
                            <PageLink key={it.label} page={it.page!} className="flex flex-col items-center justify-center gap-0.5 -mt-6" aria-label={it.label}>
                                <span className={`w-14 h-14 rounded-full ${active ? 'bg-coral-500' : 'bg-[#111827]'} text-white flex items-center justify-center shadow-lg ring-4 ring-white`}>{ic(it.d)}</span>
                                <span className={`text-[10px] font-extrabold ${active ? 'text-coral-500' : 'text-gray-500'}`}>{it.label}</span>
                            </PageLink>
                        );
                    }
                    const cls = `flex flex-col items-center justify-center gap-1 h-full text-[10px] font-extrabold ${active ? 'text-coral-500' : 'text-gray-500'}`;
                    if (it.chat && current !== 'messages.html') {
                        return (
                            <button key={it.label} type="button" onClick={() => window.dispatchEvent(new Event('alf:chat-toggle'))} className={cls} aria-expanded={chatOpen} data-nav="chat"
                                aria-label={unread ? `Chat, ${unread} unread` : 'Chat'}>
                                <span className="relative">{ic(it.d)}{unread > 0 && !chatOpen && <span className="absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-coral-500 text-white text-[9px] font-extrabold flex items-center justify-center ring-2 ring-white" data-chat-badge>{unread > 99 ? '99+' : unread}</span>}</span>
                                {it.label}
                            </button>);
                    }
                    return it.book
                        ? <button key={it.label} type="button" onClick={() => openBook()} className={cls}>{ic(it.d)}{it.label}</button>
                        : <PageLink key={it.label} page={it.page!} className={cls} aria-current={active ? 'page' : undefined}>{ic(it.d)}{it.label}</PageLink>;
                })}
            </div>
        </nav>
    );
}
