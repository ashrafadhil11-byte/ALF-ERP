// Keyboard shortcuts, on every page: one letter when no text box has the cursor (? shows the list).
// In an open popup the letters belong to its own buttons: any button or link with data-key="L".
// A barcode scanner types a whole code in a moment, so a letter only counts when nothing else is typed around it.
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { showDialog } from '../lib/dialogs';
import { allowClose } from '../lib/guard';
import { hrefFor, type PageFile } from '../lib/pages';
import { openBook } from './BookChoice';
import { Icon } from './Icon';

export const askShipment = (what: 'track' | 'pay') => window.dispatchEvent(new CustomEvent('alf:ask', { detail: what }));

type Go = (page: PageFile, search?: string) => void;
const KEYS: [key: string, label: string, run: (go: Go) => void][] = [
    ['N', 'New booking', go => go('booking.html')],
    ['O', 'Fetch an Al-Farha Online order', () => openBook('online')],
    ['F', 'Find a shipment', () => askShipment('track')],
    ['P', 'Record a payment', () => askShipment('pay')],
    ['U', 'Update status', go => go('status-update.html')],
    ['S', 'All shipments', go => go('shipments.html')],
    ['L', 'Loads', go => go('consolidation.html')],
    ['D', 'Deliveries', go => go('delivery.html')],
    ['H', 'Home', go => go('super-dashboard.html')]
];
const QUIET = 160;   // ms with no other key before and after

const topPopup = () => { const open = [...document.querySelectorAll<HTMLElement>('.ui-modal.open, .sx-modal.open')]; return open[open.length - 1] || null; };
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function ShortcutHost() {
    const nav = useNavigate();
    const go = useRef<Go>(() => {});
    go.current = async (page, search = '') => {
        if (!await allowClose(document.querySelector('[data-guard][data-dirty="1"]'))) return;
        const t = hrefFor(page);
        if ('to' in t) nav(t.to + search); else location.href = t.href + search;
    };
    useEffect(() => {
        let last = -1e9, wait: ReturnType<typeof setTimeout> | undefined;
        const on = (e: KeyboardEvent) => {
            if (e.key === 'Shift') return;
            const burst = e.timeStamp - last < QUIET;
            last = e.timeStamp; clearTimeout(wait);
            if (burst || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || typing(e.target)) return;
            const key = e.key.toUpperCase(), box = topPopup();
            const act = box ? (() => { const b = [...box.querySelectorAll<HTMLElement>('[data-key]')].find(x => x.dataset.key === key && x.offsetParent); return b && (() => b.click()); })()
                : key === '?' ? openShortcuts : (() => { const k = KEYS.find(x => x[0] === key); return k && (() => k[2](go.current)); })();
            if (act) wait = setTimeout(() => { if (topPopup() === box && !typing(document.activeElement)) act(); }, QUIET);
        };
        document.addEventListener('keydown', on);
        return () => { document.removeEventListener('keydown', on); clearTimeout(wait); };
    }, []);
    return null;
}

/** the key of a button, shown beside it on a computer */
export const Key = ({ k }: { k: string }) => <kbd className="kbd" aria-hidden="true">{k}</kbd>;

export function openShortcuts() {
    const close = showDialog(() => <List close={() => close()} />);
}

function List({ close }: { close: () => void }) {
    useEffect(() => {
        const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
        window.addEventListener('keydown', k);
        return () => window.removeEventListener('keydown', k);
    }, [close]);
    const row = (k: string[], label: string) => <li key={label} className="flex items-center justify-between gap-4 py-2 border-b border-gray-100 last:border-0"><span>{label}</span><span className="flex gap-1">{k.map(x => <Key key={x} k={x} />)}</span></li>;
    return <div className="ui-modal open" id="shortcuts" onClick={e => { if (e.target === e.currentTarget) close(); }}>
        <div className="panel max-w-2xl" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
            <div className="flex items-center justify-between mb-3"><div><h3 className="text-lg font-extrabold">Keyboard shortcuts</h3><p className="text-xs text-gray-500 mt-0.5">Press one letter when the cursor is not in a text box.</p></div>
                <button type="button" className="icon-btn" aria-label="Close" onClick={close}><Icon name="x" /></button></div>
            <div className="grid sm:grid-cols-2 gap-x-10 gap-y-4 text-[13px] font-semibold text-gray-900">
                <div><p className="text-xs font-bold text-[#703280] mb-1">Anywhere</p><ul>{KEYS.map(([k, label]) => row([k], label))}{row(['?'], 'This list')}</ul></div>
                <div><p className="text-xs font-bold text-[#703280] mb-1">While booking</p><ul>{row(['Enter'], 'Next box')}{row(['Ctrl', 'Enter'], 'Next section, or save')}</ul>
                    <p className="text-xs font-bold text-[#703280] mb-1 mt-4">After saving</p><ul>{row(['L'], 'Print the label')}{row(['I'], 'Print the invoice')}{row(['R'], 'Print the receipt')}{row(['W'], 'Send on WhatsApp')}{row(['P'], 'Record payment')}{row(['N'], 'Next booking or order')}</ul>
                    <p className="text-xs font-bold text-[#703280] mb-1 mt-4">Always</p><ul>{row(['Ctrl', 'K'], 'Search this page')}{row(['Esc'], 'Close a popup')}</ul></div>
            </div>
        </div>
    </div>;
}
