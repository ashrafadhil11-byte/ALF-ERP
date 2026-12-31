// All shipments on phones: a short list with the AWB first; a tap opens one shipment for the rest and its buttons.
import { useState, type ReactNode } from 'react';
import { Icon } from '../Icon';
import { PageLink } from '../PageLink';
import { CardsSkeleton } from '../Skeleton';
import { categoryOf, type Status } from '../../lib/shipmentCategories';
import { money, payText, plural, shortDate, type Row } from '../../lib/shipmentRows';
import { LoadNo, Via } from './ShipmentTable';

// dark enough to read as small text on white
const TONE: Record<string, string> = { origin: '#703280', transit: '#B8462F', destination: '#A34A07', lastmile: '#0E7490', delivered: '#047857', issues: '#B42318' };
const GREY = 'text-[12px] text-[#5F6675]';

type Props = { rows: Row[] | null; statuses: Record<string, Status>; onDetails: (awb: string) => void; onWhatsApp: (awb: string) => void; onMenu: (btn: Element, awb: string) => void; empty: ReactNode };

export function PhoneShipmentList({ rows, statuses, onDetails, onWhatsApp, onMenu, empty }: Props) {
    const [open, setOpen] = useState('');
    if (!rows) return <ul className="flex flex-col gap-2.5 mt-5"><CardsSkeleton /></ul>;
    if (!rows.length) return <p className="mt-5 rounded-[1.5rem] border-2 border-dashed border-gray-200 p-6 text-center text-[12px] text-[#5F6675]">{empty}</p>;
    const act = 'flex-auto px-2 inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-full bg-white text-[13px] font-bold active:bg-[#ECEAF0]';
    return (
        <ul className="mt-5 rounded-[1.625rem] bg-white overflow-hidden shadow-[0_12px_30px_-20px_rgba(17,24,39,0.4)] divide-y divide-[#ECECF0]" data-find-list>
            {rows.map(r => {
                const on = open === r.awb, tone = TONE[categoryOf(statuses[r.current_status_code || ''])] || '#5F6675', load = r.loads?.[0], more = (r.loads?.length || 0) - 1;
                // the branch that booked it, and where it is now when it moved to another
                const booked = r.booked_branch || r.branch_code, branch = booked && r.branch_code && booked !== r.branch_code ? `${booked}, now ${r.branch_code}` : booked || '—';
                return (
                    <li key={r.awb} data-find={r.awb} className={on ? 'bg-[#F8F7FA]' : ''}>
                        <button type="button" aria-expanded={on} onClick={() => setOpen(on ? '' : r.awb)} className="w-full flex items-center justify-between gap-3 min-h-[66px] px-4 py-3 text-left active:bg-[#F8F7FA]">
                            <span className="min-w-0 flex-1">
                                <span className="block text-[20px] leading-tight font-semibold tracking-[-.02em] tabular-nums text-[#6B7280] truncate">{r.awb.slice(0, -4)}<b className="font-extrabold text-[#111827]">{r.awb.slice(-4)}</b></span>
                                <span className={`block truncate mt-0.5 ${GREY}`}>{[r.consignee, r.dest_city || r.dest_country].filter(Boolean).join(', ') || 'No receiver'}</span>
                                <span className={`block truncate mt-0.5 ${GREY}`} data-row-branch>{branch}</span>
                                <Via via={r.via} cls="mt-0.5" />
                            </span>
                            <span className="text-right max-w-[46%] flex-none">
                                <span className="inline-flex items-baseline gap-1.5 text-[12px] font-bold leading-tight" style={{ color: tone }}><i className="w-2 h-2 rounded-full flex-none" style={{ background: tone }} />{r.current_status || 'New'}</span>
                                <span className={`block mt-0.5 ${GREY}`}>{r.pieces == null ? '' : plural(Number(r.pieces), 'box', 'boxes')}{r.pay && r.pay.balance > 0.0005 && <>{r.pieces == null ? '' : ', '}<b className="text-[#A34A07]">{payText(r.pay).toLowerCase()}</b></>}</span>
                                <span className={`block mt-0.5 whitespace-nowrap ${GREY}`} data-row-date>{r.booked_at ? `Booked ${shortDate(r.booked_at)}` : ''}</span>
                            </span>
                        </button>
                        {on && <div className="px-4 pb-4">
                            <button type="button" onClick={() => onDetails(r.awb)} aria-label={`Full details of ${r.awb}`} className="w-full flex items-center gap-2 min-h-[44px] text-left text-[13px]">
                                <span className="min-w-0 flex-1"><span className="block truncate">from <b>{r.shipper || '—'}</b></span>
                                    <span className={`block ${GREY}`}>{[`${r.weight ?? '—'} kg`, r.delivered_on && `delivered ${shortDate(r.delivered_on)}`, r.intake_mode === 'pickup' && 'pickup'].filter(Boolean).join(', ')}</span></span>
                                <span className="text-right flex-none max-w-[55%]">
                                    {r.pay ? <span className="block whitespace-nowrap tabular-nums"><b>{`${r.pay.currency} ${money(r.pay.total, r.pay.currency)}`}</b> <b className={`text-[12px] ${r.pay.balance <= 0.0005 ? 'text-[#047857]' : 'text-[#A34A07]'}`}>{payText(r.pay)}</b></span> : r.pay === null && <span className={`block ${GREY}`}>No invoice</span>}
                                    {load ? <span className="block truncate text-[12px] font-bold text-[#703280]"><LoadNo load={load} />{more > 0 && ` +${more}`}</span> : r.loads && <span className={`block ${GREY}`}>Not in a load yet</span>}</span>
                                <Icon name="arrowRight" cls="w-4 h-4 flex-none text-[#5F6675]" />
                            </button>
                            <div className="flex gap-2 mt-3" data-menu-root="">
                                {r.shipper_phone && <button type="button" className={`${act} text-[#047857]`} aria-label={`WhatsApp the sender of ${r.awb}`} onClick={() => onWhatsApp(r.awb)}><Icon name="message" cls="w-4 h-4 max-[374px]:hidden" />WhatsApp</button>}
                                <PageLink page="status-update.html" search={`?awb=${encodeURIComponent(r.awb)}`} className={act} aria-label={`Update status of ${r.awb}`}><Icon name="refresh" cls="w-4 h-4" />Update</PageLink>
                                <button type="button" className={act} aria-haspopup="menu" aria-label={`Actions for ${r.awb}`} onClick={e => onMenu(e.currentTarget, r.awb)}><Icon name="more" cls="w-4 h-4" />More</button>
                            </div>
                        </div>}
                    </li>);
            })}
        </ul>
    );
}
