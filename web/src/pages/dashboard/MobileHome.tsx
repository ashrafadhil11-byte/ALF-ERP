// Home on phones and tablets: an app screen, not the desktop widgets.
//   Today card     date, where you work, three numbers (booked today · active · issues), find a shipment
//   Your jobs      Book first (the Book popup: new booking, or an order from Al-Farha Online), then the tiles this person may use:
//     Everyone            Update status · Counter sale (staff: the POS, office: inside Accounts) · Phone scanner
//     Super admin, cashiers  Main Office cash
//     Drivers, managers   My deliveries / Deliveries · Pickups
//   Recent         the last shipments, tap to open
import { Bone } from '../../components/Skeleton';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Icon, Svg } from '../../components/Icon';
import { PageLink } from '../../components/PageLink';
import { ScanInput } from '../../components/fields/Scan';
import { openShipment } from '../../components/ShipmentDrawer';
import { PHONE_ICON } from '../../components/fields/PhoneScan';
import { openBook } from '../../components/BookChoice';
import type { IconName } from '../../lib/icons';
import type { PageFile } from '../../lib/pages';
import type { Dash } from './ui';

export type HomeAccess = { role: string; isCashier: boolean; isDriver: boolean };
export type HomeTile = { id: string; label: string; hint: string; icon: IconName | 'phone-scan'; tone: string; page?: PageFile; search?: string; to?: string };

// soft colour per tile: card wash, icon chip
const TONES: Record<string, { card: string; chip: string }> = {
    dark:   { card: 'from-slate-100 to-white', chip: 'bg-[#111827] text-white shadow-[0_8px_20px_-6px_rgba(17,24,39,0.5)]' },
    coral:  { card: 'from-[#FFEDE9] to-white', chip: 'bg-[#E86D58] text-white shadow-[0_8px_20px_-6px_rgba(232,109,88,0.6)]' },
    violet: { card: 'from-violet-100/80 to-white', chip: 'bg-violet-500 text-white shadow-[0_8px_20px_-6px_rgba(139,92,246,0.6)]' },
    green:  { card: 'from-emerald-100/80 to-white', chip: 'bg-emerald-500 text-white shadow-[0_8px_20px_-6px_rgba(16,185,129,0.6)]' },
    amber:  { card: 'from-amber-100/80 to-white', chip: 'bg-amber-400 text-white shadow-[0_8px_20px_-6px_rgba(251,191,36,0.7)]' },
    sky:    { card: 'from-sky-100/80 to-white', chip: 'bg-sky-500 text-white shadow-[0_8px_20px_-6px_rgba(14,165,233,0.6)]' }
};

/** The job tiles this person sees (after the Book tile). */
export function homeTiles({ role, isCashier, isDriver }: HomeAccess): HomeTile[] {
    const admin = role === 'super_admin' || role === 'head_office';
    const manager = admin || role === 'branch_manager';
    const office = role !== 'staff';
    const t: (HomeTile | false)[] = [
        { id: 'status', label: 'Update status', hint: 'Scan AWBs', icon: 'barcode', tone: 'dark', page: 'status-update.html' },
        { id: 'sale', label: 'Counter sale', hint: 'Packing materials', icon: 'storefront', tone: 'coral', ...(office ? { page: 'accounts.html' as const, search: '?tab=overview&do=sale' } : { page: 'pos.html' as const }) },
        (role === 'super_admin' || isCashier) && { id: 'mocash', label: 'Main Office cash', hint: 'Count · close the day', icon: 'cashRegister', tone: 'violet', page: 'main-office.html', search: '?tab=cash' },
        (isDriver || manager) && { id: 'driver', label: isDriver && !manager ? 'My deliveries' : 'Deliveries', hint: isDriver && !manager ? 'Your run · proof' : 'Dispatch · on the road', icon: 'moped', tone: 'green', page: 'delivery.html' },
        (isDriver || manager) && { id: 'pickup', label: 'Pickups', hint: 'Collect from customers', icon: 'truck', tone: 'amber', page: 'pickups.html' },
        { id: 'phone', label: 'Phone scanner', hint: 'Scan for a computer', icon: 'phone-scan', tone: 'sky', to: '/phone-scan' }
    ];
    return t.filter(Boolean) as HomeTile[];
}

const statusTone = (code?: string) => /DELIVERED/.test(code || '') && !/FAILED/.test(code || '') ? 'bg-emerald-50 text-emerald-600'
    : /FAIL|HOLD|RETURN|EXCEPT/.test(code || '') ? 'bg-[#FFF5F3] text-[#E86D58]' : 'bg-gray-100 text-gray-600';

export function MobileHome({ access, dash }: { access: HomeAccess; dash: Dash | null }) {
    const tiles = homeTiles(access);
    const [awb, setAwb] = useState('');
    const [now, setNow] = useState(() => new Date());
    useEffect(() => { const t = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(t); }, []);
    const find = (v = awb) => { const a = v.trim().toUpperCase(); if (a) { openShipment(a); setAwb(''); } };

    const k = dash?.kpis;
    const where = !dash ? '' : dash.scope === 'ALL' ? 'All branches' : (dash.branches?.[0]?.branch_name || dash.scope);
    const icon = (t: HomeTile, cls: string) => t.icon === 'phone-scan' ? <Svg d={PHONE_ICON} cls={cls} /> : <Icon name={t.icon} duo cls={cls} />;
    const go = (t: HomeTile, cls: string, body: ReactNode) => t.to
        ? <Link key={t.id} to={t.to} className={cls} data-tile={t.id}>{body}</Link>
        : <PageLink key={t.id} page={t.page!} search={t.search} className={cls} data-tile={t.id}>{body}</PageLink>;
    const stat = (n: number | undefined, label: string) => (
        <PageLink page="shipments.html" className="flex-1 min-w-0 active:opacity-70 transition-opacity">
            <span className="block text-[24px] font-extrabold leading-none tabular-nums">{n == null ? <Bone className="h-6 w-10 !bg-none !bg-white/25" /> : n.toLocaleString()}</span>
            <span className="block text-[11px] font-semibold text-white/80 mt-1 truncate">{label}</span>
        </PageLink>
    );
    const chip = (tone: string) => TONES[tone].chip.split(' shadow')[0];

    return (
        <div className="mobile-home flex flex-col gap-5 pb-28" data-mobile-home>
            {/* Today */}
            <section className="relative overflow-hidden rounded-[1.75rem] bg-gradient-to-br from-[#E86D58] to-[#D14F3B] text-white p-4 shadow-[0_20px_40px_-20px_rgba(213,92,72,0.9)]">
                <span className="absolute -right-10 -top-14 w-40 h-40 rounded-full border-[22px] border-white/10" aria-hidden="true"></span>
                <div className="relative">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-white/85">
                        <span className="truncate">{where ? `Today · ${where}` : 'Today'}</span>
                        <span className="flex-shrink-0">{now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</span>
                    </div>
                    <div className="flex gap-2 mt-3" data-today>
                        {stat(k?.today_count, 'Booked today')}
                        {stat(k?.active, 'Active')}
                        {stat(k?.exceptions, 'Issues')}
                    </div>
                    <form className="mt-3.5" onSubmit={e => { e.preventDefault(); find(); }}>
                        <ScanInput mode={code => find(code)} inputProps={{ className: 'field !h-12 !rounded-2xl !border-0 !bg-white !text-gray-900 font-mono uppercase placeholder:normal-case placeholder:font-sans placeholder:text-gray-400', placeholder: 'Find a shipment by AWB', value: awb, onChange: e => setAwb(e.target.value), 'aria-label': 'AWB to find', autoComplete: 'off', enterKeyHint: 'search' }} />
                    </form>
                </div>
            </section>

            {/* Your jobs: Book first, then what this person may use */}
            <section>
                <h2 className="px-1 mb-2.5 text-[13px] font-extrabold text-gray-900">Your jobs</h2>
                <div className="grid grid-cols-4 gap-2">
                    <button type="button" onClick={() => openBook()} data-tile="book" className="rounded-2xl bg-white border border-gray-100 px-1 py-2.5 flex flex-col items-center gap-1.5 active:scale-95 transition-transform">
                        <span className="w-11 h-11 rounded-[0.9rem] flex items-center justify-center bg-[#E86D58] text-white"><Icon name="plus" duo cls="w-[22px] h-[22px]" /></span>
                        <span className="text-[11px] font-bold text-gray-800 leading-tight text-center">Book</span>
                    </button>
                    {tiles.map(t => go(t, 'rounded-2xl bg-white border border-gray-100 px-1 py-2.5 flex flex-col items-center gap-1.5 active:scale-95 transition-transform', <>
                        <span className={`w-11 h-11 rounded-[0.9rem] flex items-center justify-center ${chip(t.tone)}`}>{icon(t, 'w-[22px] h-[22px]')}</span>
                        <span className="text-[11px] font-bold text-gray-800 leading-tight text-center line-clamp-2">{t.label}</span>
                    </>))}
                </div>
            </section>

            {/* Recent */}
            {!dash && (
                <section aria-hidden="true">
                    <Bone className="h-4 w-36 mb-2.5 mx-1" />
                    <div className="rounded-[1.5rem] bg-white border border-gray-100 divide-y divide-gray-100 overflow-hidden">
                        {Array.from({ length: 4 }, (_, i) => (
                            <div key={i} className="flex items-center gap-3 px-3.5 py-3" data-skeleton>
                                <Bone className="w-10 h-10 rounded-xl" />
                                <span className="flex-1 space-y-1.5"><Bone className="h-3.5 w-28" /><Bone className="h-3 w-40" /></span>
                                <Bone className="h-5 w-16 rounded-full" />
                            </div>))}
                    </div>
                </section>
            )}
            {!!dash?.latest?.length && (
                <section>
                    <div className="flex items-center justify-between px-1 mb-2.5">
                        <h2 className="text-[13px] font-extrabold text-gray-900">Recent shipments</h2>
                        <PageLink page="shipments.html" className="text-[11px] font-extrabold text-[#E86D58]">See all</PageLink>
                    </div>
                    <div className="rounded-[1.5rem] bg-white border border-gray-100 divide-y divide-gray-100 overflow-hidden" data-recent>
                        {dash.latest.slice(0, 5).map(s => (
                            <button key={s.awb} type="button" onClick={() => openShipment(s.awb)} className="w-full text-left flex items-center gap-3 px-3.5 py-3 active:bg-gray-50">
                                <span className="w-10 h-10 rounded-xl bg-[#FFF0EC] text-[#E86D58] flex items-center justify-center flex-shrink-0"><Icon name="box" duo cls="w-5 h-5" /></span>
                                <span className="flex-1 min-w-0">
                                    <span className="block font-mono text-[13px] font-extrabold truncate">{s.awb}</span>
                                    <span className="block text-[11px] text-gray-400 truncate">{[s.consignee, s.dest_city || s.dest_country].filter(Boolean).join(' · ')}</span>
                                </span>
                                {s.current_status && <span className={`text-[10px] font-extrabold rounded-full px-2.5 py-1 max-w-[40%] truncate ${statusTone(s.current_status_code)}`}>{s.current_status}</span>}
                            </button>))}
                    </div>
                </section>
            )}
        </div>
    );
}
