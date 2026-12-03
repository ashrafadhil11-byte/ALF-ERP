// Home on phones and tablets: an app screen, not the desktop widgets.
//   Today card     date, where you work, three numbers (booked today · active · issues), find a shipment
//   Book           big button → the Book popup (new booking, or an order from Al-Farha Online)
//   Your jobs      tiles, only the ones this person may use:
//     Everyone            Update status · Phone scanner
//     Office (not staff)  Counter sale
//     Super admin, cashiers  Main Office cash
//     Drivers, managers   My deliveries / Deliveries · Pickups
//   Recent         the last shipments, tap to open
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

/** The job tiles this person sees (Book is the big button above them). */
export function homeTiles({ role, isCashier, isDriver }: HomeAccess): HomeTile[] {
    const admin = role === 'super_admin' || role === 'head_office';
    const manager = admin || role === 'branch_manager';
    const office = role !== 'staff';
    const t: (HomeTile | false)[] = [
        { id: 'status', label: 'Update status', hint: 'Scan AWBs', icon: 'barcode', tone: 'dark', page: 'status-update.html' },
        office && { id: 'sale', label: 'Counter sale', hint: 'Packing materials', icon: 'storefront', tone: 'coral', page: 'accounts.html', search: '?tab=overview&do=sale' },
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
    const stat = (n: number | undefined, label: string, tone: string) => (
        <PageLink page="shipments.html" className="flex-1 min-w-0 rounded-2xl bg-white/[0.07] border border-white/10 px-3 py-2.5 active:bg-white/15 transition-colors">
            <span className={`block text-[22px] font-extrabold leading-none tabular-nums ${tone}`}>{n == null ? '–' : n.toLocaleString()}</span>
            <span className="block text-[10px] font-bold text-white/50 mt-1.5 truncate">{label}</span>
        </PageLink>
    );

    return (
        <div className="mobile-home flex flex-col gap-5 pb-28" data-mobile-home>
            {/* Today */}
            <section className="relative overflow-hidden rounded-[2rem] bg-[#111827] text-white p-5 shadow-[0_24px_50px_-20px_rgba(17,24,39,0.6)]">
                <span className="absolute -right-16 -top-20 w-56 h-56 rounded-full bg-[#E86D58]/30 blur-3xl" aria-hidden="true"></span>
                <span className="absolute -left-10 -bottom-24 w-48 h-48 rounded-full bg-sky-500/20 blur-3xl" aria-hidden="true"></span>
                <div className="relative">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-white/60">{now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' })}</span>
                        {where && <span className="flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-extrabold max-w-[55%] truncate"><span className="w-1.5 h-1.5 rounded-full bg-emerald-400 flex-shrink-0"></span>{where}</span>}
                    </div>
                    <h1 className="text-[26px] font-extrabold tracking-tight leading-tight mt-2">Today</h1>
                    <div className="flex gap-2 mt-3" data-today>
                        {stat(k?.today_count, 'booked', 'text-white')}
                        {stat(k?.active, 'active', 'text-sky-300')}
                        {stat(k?.exceptions, 'issues', k?.exceptions ? 'text-[#FF9C8A]' : 'text-white')}
                    </div>
                    <form className="mt-4" onSubmit={e => { e.preventDefault(); find(); }}>
                        <ScanInput mode={code => find(code)} inputProps={{ className: 'field !h-12 !rounded-2xl !border-0 !bg-white !text-gray-900 font-mono uppercase placeholder:normal-case placeholder:font-sans placeholder:text-gray-400', placeholder: 'Find a shipment by AWB', value: awb, onChange: e => setAwb(e.target.value), 'aria-label': 'AWB to find', autoComplete: 'off', enterKeyHint: 'search' }} />
                    </form>
                </div>
            </section>

            {/* Book */}
            <button type="button" onClick={openBook} data-tile="book"
                className="relative overflow-hidden text-left rounded-[2rem] bg-gradient-to-br from-[#F07A64] to-[#D9533E] text-white p-5 flex items-center gap-4 shadow-[0_20px_40px_-18px_rgba(232,109,88,0.9)] active:scale-[0.98] transition-transform">
                <span className="absolute right-6 -bottom-10 w-32 h-32 rounded-full border-[18px] border-white/10" aria-hidden="true"></span>
                <span className="w-14 h-14 rounded-[1.25rem] bg-white text-[#E86D58] flex items-center justify-center flex-shrink-0 shadow-lg"><Icon name="plus" duo cls="w-7 h-7" /></span>
                <span className="relative min-w-0 flex-1"><span className="block text-lg font-extrabold leading-tight">Book a shipment</span><span className="block text-xs text-white/80">New booking or Al-Farha Online order</span></span>
                <span className="relative w-9 h-9 rounded-full bg-white/20 flex items-center justify-center"><Icon name="arrowRight" cls="w-4 h-4" /></span>
            </button>

            {/* Your jobs */}
            <section>
                <h2 className="px-1 mb-2.5 text-[13px] font-extrabold text-gray-900">Your jobs</h2>
                <div className="grid grid-cols-2 gap-3">
                    {tiles.map(t => go(t, `relative rounded-[1.75rem] bg-gradient-to-br ${TONES[t.tone].card} border border-white p-4 flex flex-col gap-4 min-h-[8.75rem] shadow-[0_10px_30px_-18px_rgba(17,24,39,0.35)] active:scale-[0.97] transition-transform`, <>
                        <span className="flex items-start justify-between">
                            <span className={`w-12 h-12 rounded-2xl flex items-center justify-center ${TONES[t.tone].chip}`}>{icon(t, 'w-6 h-6')}</span>
                            <Icon name="arrowRight" cls="w-4 h-4 text-gray-300 mt-1 -rotate-45" />
                        </span>
                        <span className="mt-auto"><span className="block text-[15px] font-extrabold text-gray-900 leading-tight">{t.label}</span><span className="block text-[11px] text-gray-500 mt-0.5">{t.hint}</span></span>
                    </>))}
                </div>
            </section>

            {/* Recent */}
            {!!dash?.latest?.length && (
                <section>
                    <div className="flex items-center justify-between px-1 mb-2.5">
                        <h2 className="text-[13px] font-extrabold text-gray-900">Recent shipments</h2>
                        <PageLink page="shipments.html" className="text-[11px] font-extrabold text-[#E86D58]">See all</PageLink>
                    </div>
                    <div className="rounded-[1.75rem] bg-white shadow-[0_10px_30px_-18px_rgba(17,24,39,0.35)] divide-y divide-gray-100 overflow-hidden" data-recent>
                        {dash.latest.slice(0, 4).map(s => (
                            <button key={s.awb} type="button" onClick={() => openShipment(s.awb)} className="w-full text-left flex items-center gap-3 px-4 py-3 active:bg-gray-50">
                                <span className="w-10 h-10 rounded-2xl bg-[#F4F4F6] text-gray-600 flex items-center justify-center flex-shrink-0 text-xs font-extrabold">{(s.consignee || s.awb).trim().charAt(0).toUpperCase()}</span>
                                <span className="flex-1 min-w-0">
                                    <span className="block font-mono text-[13px] font-extrabold truncate">{s.awb}</span>
                                    <span className="block text-[11px] text-gray-400 truncate">{[s.consignee, s.dest_city || s.dest_country].filter(Boolean).join(' · ')}</span>
                                </span>
                                {s.current_status && <span className={`text-[10px] font-extrabold rounded-full px-2.5 py-1 max-w-[38%] truncate ${statusTone(s.current_status_code)}`}>{s.current_status}</span>}
                            </button>))}
                    </div>
                </section>
            )}
        </div>
    );
}
