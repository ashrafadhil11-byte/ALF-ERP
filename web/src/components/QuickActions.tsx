// The "+" button at the top right (every page) opens this popup: the everyday jobs as big buttons, chosen by role.
// Jobs that need a shipment (record payment, find) ask for its number first (type or scan).
import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { ScanInput } from './fields/Scan';
import { PageLink } from './PageLink';
import { openPayment } from './PaymentDialog';
import { openShipment } from './ShipmentDrawer';
import { openHelp } from './Guide';
import { openBook } from './BookChoice';
import { openShortcuts } from './Shortcuts';
import { type PageFile } from '../lib/pages';
import { session } from '../lib/session';
import type { IconName } from '../lib/icons';

type Tile = { id: string; group: 'ship' | 'money' | 'help'; label: string; hint: string; icon: IconName; tone: string; page?: PageFile; search?: string; ask?: 'pay' | 'track'; farah?: boolean; guide?: boolean; keys?: boolean };

const TONES: Record<string, string> = {
    coral: 'bg-[#FFF5F3] text-[#E86D58]', dark: 'bg-[#111827] text-white', green: 'bg-emerald-50 text-emerald-600',
    sky: 'bg-sky-50 text-sky-600', amber: 'bg-amber-50 text-amber-600', violet: 'bg-violet-50 text-violet-600'
};

/** the buttons for this person */
export function tilesFor({ role, isCashier = false }: { role: string; isCashier?: boolean }): Tile[] {
    const admin = role === 'super_admin' || role === 'head_office';
    const manager = admin || role === 'branch_manager';
    const office = role !== 'staff';          // may use Accounts
    const t: (Tile | false)[] = [
        { id: 'book', group: 'ship', label: 'Book a shipment', hint: 'new booking', icon: 'plus', tone: 'coral', page: 'booking.html' },
        { id: 'scan', group: 'ship', label: 'Update status', hint: 'scan boxes', icon: 'barcode', tone: 'dark', page: 'status-update.html' },
        { id: 'track', group: 'ship', label: 'Find a shipment', hint: 'by AWB number', icon: 'search', tone: 'sky', ask: 'track' },
        { id: 'pickups', group: 'ship', label: 'Pickups', hint: 'collect from customers', icon: 'truck', tone: 'amber', page: 'pickups.html' },
        { id: 'deliver', group: 'ship', label: 'Deliveries', hint: 'deliver and take proof', icon: 'moped', tone: 'green', page: 'delivery.html' },
        admin && { id: 'plan', group: 'ship', label: 'Plan a load', hint: 'MAWB up to a weight', icon: 'scale', tone: 'dark', page: 'consolidation.html', search: '?tab=mawb&plan=1' },
        { id: 'pay', group: 'money', label: 'Record payment', hint: 'money for a shipment', icon: 'cash', tone: 'green', ask: 'pay' },
        { id: 'sale', group: 'money', label: 'Counter sale', hint: 'sell packing materials', icon: 'storefront', tone: 'coral', ...(office ? { page: 'accounts.html' as const, search: '?tab=overview&do=sale' } : { page: 'pos.html' as const }) },
        office && { id: 'invoice', group: 'money', label: 'New invoice', hint: 'bill a customer', icon: 'receipt', tone: 'sky', page: 'accounts.html', search: '?tab=invoices&do=invoice' },
        office && { id: 'expense', group: 'money', label: 'Add expense', hint: 'rent, fuel, salary…', icon: 'coins', tone: 'amber', page: 'accounts.html', search: '?tab=expenses&do=expense' },
        manager && { id: 'cash', group: 'money', label: "Close today's cash", hint: 'end of the day', icon: 'cashRegister', tone: 'violet', page: 'accounts.html', search: '?tab=cash' },
        (role === 'super_admin' || isCashier) && { id: 'approvals', group: 'money', label: 'Approvals', hint: 'payment requests', icon: 'sealCheck', tone: 'amber', page: 'main-office.html', search: '?tab=approvals' },
        { id: 'help', group: 'help', label: 'How do I…?', hint: 'step-by-step guides', icon: 'question', tone: 'sky', guide: true },
        { id: 'keys', group: 'help', label: 'Keyboard shortcuts', hint: 'press ? any time', icon: 'key', tone: 'dark', keys: true },
        { id: 'farah', group: 'help', label: 'Ask Farah', hint: 'AI helper', icon: 'sparkles', tone: 'violet', farah: true }
    ];
    return t.filter(Boolean) as Tile[];
}

export function QuickMenu({ open, onClose }: { open: boolean; onClose: () => void }) {
    const tiles = tilesFor({ role: session.role(), isCashier: session.isCashier() });
    const [ask, setAsk] = useState<Tile['ask'] | null>(null);
    const [awb, setAwb] = useState('');
    // the keyboard shortcuts F and P (components/Shortcuts.tsx)
    useEffect(() => {
        const on = (e: Event) => { setAwb(''); setAsk((e as CustomEvent).detail); };
        window.addEventListener('alf:ask', on);
        return () => window.removeEventListener('alf:ask', on);
    }, []);
    const go = (e?: React.FormEvent) => {
        e?.preventDefault();
        const a = awb.trim().toUpperCase();
        if (!a) return;
        if (ask === 'pay') openPayment(a); else openShipment(a);
        setAsk(null); setAwb('');
    };
    const inner = (t: Tile): ReactNode => <>
        <span className={`w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0 ${TONES[t.tone]}`}><Icon name={t.icon} duo cls="w-6 h-6" /></span>
        <span className="min-w-0 text-left"><span className="block text-[13px] font-extrabold text-gray-900 leading-tight">{t.label}</span><span className="block text-[11px] text-gray-400 truncate">{t.hint}</span></span>
    </>;
    const cls = 'quick-tile flex items-center gap-3 bg-white border border-gray-100 hover:border-gray-300 hover:shadow-md rounded-2xl p-3 transition no-underline';
    const pick = (t: Tile) => { onClose(); if (t.guide) openHelp(); else if (t.keys) openShortcuts(); else setAsk(t.ask!); };

    return <>
        <Modal id="quickMenu" open={open} onClose={onClose} panelClassName="max-w-3xl">
            <div className="flex items-center justify-between mb-4">
                <div><h3 className="text-lg font-extrabold">What do you want to do?</h3><p className="text-xs text-gray-400 mt-0.5">Tap a job to start.</p></div>
                <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
            </div>
            {([['ship', 'Shipments'], ['money', 'Money'], ['help', 'Help']] as const).map(([g, name]) => <div key={g} className="mb-3 last:mb-0">
            <p className="sd-label mb-1.5 px-1">{name}</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {tiles.filter(t => t.group === g).map(t => t.page
                    ? <PageLink key={t.id} page={t.page} search={t.search || ''} className={cls} data-quick={t.id}
                        onClick={t.id === 'book' ? (e => { e.preventDefault(); onClose(); openBook(); }) : onClose}>{inner(t)}</PageLink>
                    : t.farah ? <PageLink key={t.id} page="messages.html" search="?farah=1" className={cls} data-quick={t.id} onClick={onClose}>{inner(t)}</PageLink>
                        : <button key={t.id} type="button" className={`${cls}${t.keys ? ' max-lg:!hidden' : ''}`} data-quick={t.id} onClick={() => pick(t)}>{inner(t)}</button>)}
            </div></div>)}
        </Modal>
        <Modal id="quickAsk" open={ask != null} onClose={() => setAsk(null)} panelClassName="max-w-sm" form={{ onSubmit: go, noValidate: true }}>
            <h3 className="text-lg font-extrabold">{ask === 'pay' ? 'Record payment' : 'Find a shipment'}</h3>
            <p className="text-xs text-gray-400 mt-1 mb-4">Type or scan the AWB number.</p>
            <ScanInput mode="fill" inputProps={{ id: 'quickAwb', className: 'field font-mono uppercase', value: awb, autoFocus: true, placeholder: 'e.g. 311000045', 'aria-label': 'AWB number',
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => setAwb(e.target.value) }} />
            <div className="flex justify-end gap-2 mt-4"><button type="button" className="btn btn-light" onClick={() => setAsk(null)}>Cancel</button><button type="submit" className="btn btn-coral" disabled={!awb.trim()}><Icon name="arrowRight" />Next</button></div>
        </Modal>
    </>;
}
