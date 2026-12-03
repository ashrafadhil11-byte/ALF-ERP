// Home on phones and tablets: no desktop widgets, just the everyday jobs as big tiles, and only the ones this person
// may use. The widget dashboard stays on the computer.
//   Everyone           Book a shipment · Update status · Find a shipment · Phone scanner (Connect to computer)
//   Office (not staff) Counter sale
//   Super admin, cashiers   Main Office cash
//   Drivers, managers  My deliveries · Pickups
import { useEffect, useState } from 'react';
import { Icon, Svg } from '../../components/Icon';
import { PageLink } from '../../components/PageLink';
import { ScanInput } from '../../components/fields/Scan';
import { openShipment } from '../../components/ShipmentDrawer';
import { PHONE_ICON } from '../../components/fields/PhoneScan';
import type { IconName } from '../../lib/icons';
import type { PageFile } from '../../lib/pages';
import { Link } from 'react-router-dom';

export type HomeAccess = { role: string; isCashier: boolean; isDriver: boolean };
export type HomeTile = { id: string; label: string; hint: string; icon: IconName | 'phone-scan'; tone: string; page?: PageFile; search?: string; to?: string };

const TONES: Record<string, string> = {
    coral: 'bg-[#FFF5F3] text-[#E86D58]', dark: 'bg-[#111827] text-white', green: 'bg-emerald-50 text-emerald-600',
    sky: 'bg-sky-50 text-sky-600', amber: 'bg-amber-50 text-amber-600', violet: 'bg-violet-50 text-violet-600'
};

/** The tiles this person sees (the first one is the big one). */
export function homeTiles({ role, isCashier, isDriver }: HomeAccess): HomeTile[] {
    const admin = role === 'super_admin' || role === 'head_office';
    const manager = admin || role === 'branch_manager';
    const office = role !== 'staff';
    const t: (HomeTile | false)[] = [
        { id: 'book', label: 'Book a shipment', hint: 'new booking at the counter', icon: 'plus', tone: 'coral', page: 'booking.html' },
        { id: 'status', label: 'Update status', hint: 'scan AWBs, change status', icon: 'barcode', tone: 'dark', page: 'status-update.html' },
        office && { id: 'sale', label: 'Counter sale', hint: 'sell packing materials', icon: 'storefront', tone: 'coral', page: 'accounts.html', search: '?tab=overview&do=sale' },
        (role === 'super_admin' || isCashier) && { id: 'mocash', label: 'Main Office cash', hint: 'cash in hand · close the day', icon: 'cashRegister', tone: 'violet', page: 'main-office.html', search: '?tab=cash' },
        (isDriver || manager) && { id: 'driver', label: isDriver && !manager ? 'My deliveries' : 'Deliveries', hint: isDriver && !manager ? 'your run · proof of delivery' : 'dispatch · out for delivery', icon: 'moped', tone: 'green', page: 'delivery.html' },
        (isDriver || manager) && { id: 'pickup', label: 'Pickups', hint: 'collect from customers', icon: 'truck', tone: 'amber', page: 'pickups.html' },
        { id: 'phone', label: 'Phone scanner', hint: 'scan for a computer', icon: 'phone-scan', tone: 'sky', to: '/phone-scan' }
    ];
    return t.filter(Boolean) as HomeTile[];
}

export function MobileHome({ access }: { access: HomeAccess }) {
    const tiles = homeTiles(access);
    const [hero, ...rest] = tiles;
    const [awb, setAwb] = useState('');
    const [now, setNow] = useState(() => new Date());
    useEffect(() => { const t = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(t); }, []);
    const find = (v = awb) => { const a = v.trim().toUpperCase(); if (a) { openShipment(a); setAwb(''); } };

    const icon = (t: HomeTile, cls: string) => t.icon === 'phone-scan' ? <Svg d={PHONE_ICON} cls={cls} /> : <Icon name={t.icon} duo cls={cls} />;
    const go = (t: HomeTile, cls: string, body: React.ReactNode) => t.to
        ? <Link key={t.id} to={t.to} className={cls} data-tile={t.id}>{body}</Link>
        : <PageLink key={t.id} page={t.page!} search={t.search} className={cls} data-tile={t.id}>{body}</PageLink>;

    return (
        <div className="mobile-home flex flex-col gap-4 pb-24" data-mobile-home>
            <div className="px-1">
                <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wide">{now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</p>
                <h1 className="text-[24px] font-extrabold tracking-tight leading-tight">What would you like to do?</h1>
            </div>

            <form className="flex gap-2 bg-white rounded-[1.5rem] p-2 shadow-sm" onSubmit={e => { e.preventDefault(); find(); }}>
                <ScanInput mode={code => find(code)} inputProps={{ className: 'field !border-0 !bg-[#F4F4F6] font-mono uppercase placeholder:normal-case placeholder:font-sans', placeholder: 'Find a shipment (AWB)', value: awb, onChange: e => setAwb(e.target.value), 'aria-label': 'AWB to find', autoComplete: 'off', enterKeyHint: 'search' }} />
            </form>

            {hero && go(hero, 'relative overflow-hidden rounded-[2rem] bg-[#111827] text-white p-5 flex items-center gap-4 shadow-lg active:scale-[0.98] transition-transform', <>
                <span className="w-14 h-14 rounded-[1.25rem] bg-[#E86D58] flex items-center justify-center flex-shrink-0">{icon(hero, 'w-7 h-7')}</span>
                <span className="min-w-0 flex-1"><span className="block text-lg font-extrabold leading-tight">{hero.label}</span><span className="block text-xs text-white/60">{hero.hint}</span></span>
                <Icon name="arrowRight" cls="w-5 h-5 text-white/70" />
                <span className="absolute -right-8 -top-8 w-28 h-28 rounded-full bg-white/5" aria-hidden="true"></span>
            </>)}

            <div className="grid grid-cols-2 gap-3">
                {rest.map(t => go(t, 'rounded-[1.75rem] bg-white p-4 flex flex-col gap-3 min-h-[8.5rem] shadow-sm active:scale-[0.97] transition-transform', <>
                    <span className={`w-12 h-12 rounded-2xl flex items-center justify-center ${TONES[t.tone]}`}>{icon(t, 'w-6 h-6')}</span>
                    <span className="mt-auto"><span className="block text-[15px] font-extrabold text-gray-900 leading-tight">{t.label}</span><span className="block text-[11px] text-gray-400 leading-snug mt-0.5">{t.hint}</span></span>
                </>))}
            </div>
        </div>
    );
}
