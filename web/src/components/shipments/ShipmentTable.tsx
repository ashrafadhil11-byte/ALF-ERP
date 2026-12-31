// All shipments on computers: the list (tick boxes, load and payment in columns of their own) and the card of a load found by its number.
import { useRef, type ReactNode } from 'react';
import { Icon } from '../Icon';
import { PageLink } from '../PageLink';
import { RowsSkeleton } from '../Skeleton';
import { categoryOf, type Status } from '../../lib/shipmentCategories';
import { modeOf } from '../../lib/loadModes';
import { loadKind, loadNumber, loadTotals, loadTrip, money, payText, plural, shortDate, type Load, type Row } from '../../lib/shipmentRows';

export const DOT: Record<string, string> = { origin: '#703280', transit: '#E86D58', destination: '#D97706', lastmile: '#0E7490', delivered: '#047857', issues: '#B42318' };
const GREY = 'text-[#5F6675]';

export function LoadNo({ load }: { load: Pick<Load, 'kind' | 'mawb'> }) {
    const { prefix, rest } = loadNumber(load);
    return <span className="tabular-nums tracking-[.02em]">{prefix && <span className="font-semibold opacity-75">{`${prefix} `}</span>}{rest}</span>;
}

/** a search by an agent's name or tracking number: which agent and number the shipment has */
export function Via({ via, cls = '' }: { via: Row['via']; cls?: string }) {
    if (!via) return null;
    return <span data-via className={`block text-[12px] break-words ${GREY} ${cls}`}>{via.agent}{via.docket && <b className="block font-bold text-[#111827] tabular-nums break-all">{via.docket}{via.box ? `, box ${via.box}` : ''}</b>}</span>;
}

type Props = { rows: Row[] | null; statuses: Record<string, Status>; selected: Set<string>; onSelect: (rows: Row[], on: boolean) => void; onOpen: (awb: string) => void; onLoad: (l: Load) => void; onLabel: (r: Row) => void;
    onMenu: (btn: Element, awb: string) => void; delivered: boolean; focusLoads?: number[]; empty: ReactNode };

export function ShipmentTable({ rows, statuses, selected, onSelect, onOpen, onLoad, onLabel, onMenu, delivered, focusLoads = [], empty }: Props) {
    const last = useRef(''), shift = useRef(false);
    const ticked = (rows || []).filter(r => selected.has(r.awb)).length, all = Boolean(rows?.length) && ticked === rows!.length;
    // Shift + click ticks everything between the last ticked row and this one
    const tick = (r: Row, on: boolean) => {
        const i = rows!.indexOf(r), j = shift.current ? rows!.findIndex(x => x.awb === last.current) : -1;
        onSelect(j < 0 ? [r] : rows!.slice(Math.min(i, j), Math.max(i, j) + 1), on);
        last.current = r.awb;
    };
    const th = 'px-1.5 min-[1340px]:px-2.5 py-2 font-semibold whitespace-nowrap';
    return (
        <table className="w-full text-[13px] leading-[1.45] border-collapse" data-shipment-table>
            <thead className="sticky top-0 z-[1] bg-white after:content-[''] after:absolute after:inset-x-0 after:-bottom-px after:h-px after:bg-[#ECECF0]"><tr className={`text-[11px] text-left ${GREY}`}>
                <th className="w-11"><label className="grid place-items-center w-10 h-11 -ml-2.5 cursor-pointer"><input type="checkbox" aria-label="Select all shown" className="w-[18px] h-[18px] accent-[#111827] cursor-pointer" checked={all} disabled={!rows?.length}
                    ref={el => { if (el) el.indeterminate = ticked > 0 && !all; }} onChange={e => onSelect(rows || [], e.target.checked)} /></label></th>
                <th className={`${th} pl-0`}>AWB</th><th className={th}>Sender and receiver</th><th className={th}>Destination</th><th className={th}>Status</th><th className={th}>Load</th>
                <th className={`${th} text-right`}>Payment</th><th className={`${th} text-right hidden min-[1340px]:table-cell`}>{delivered ? 'Delivered' : 'Booked'}</th><th className="w-11 min-[1340px]:w-[84px]"><span className="sr-only">Actions</span></th>
            </tr></thead>
            <tbody id="rows">
                {!rows ? <RowsSkeleton cols={9} /> : rows.length ? rows.map(r => {
                    const on = selected.has(r.awb), td = `border-t border-[#ECECF0] px-1.5 min-[1340px]:px-2.5 py-3 align-top ${on ? 'bg-[#FEF5F2]' : 'group-hover:bg-[#FBFAFC]'}`;
                    // found by a load's number: that load is the one to show when a shipment is split
                    const load = r.loads?.find(l => focusLoads.includes(l.id)) || r.loads?.[0], more = (r.loads?.length || 0) - 1;
                    return (
                        <tr key={r.awb} data-awb={r.awb} aria-selected={on} className="group cursor-pointer" onClick={() => onOpen(r.awb)}>
                            <td className={`${td} !p-0`} onClick={e => { e.stopPropagation(); shift.current = e.shiftKey; }}><label className="grid place-items-center w-10 h-11 mt-1 -ml-2.5 cursor-pointer"><input type="checkbox" data-tick={r.awb} aria-label={`Select ${r.awb}`} className="w-[18px] h-[18px] accent-[#111827] cursor-pointer" checked={on} onChange={e => tick(r, e.target.checked)} /></label></td>
                            <td className={`${td} pl-0`}><button type="button" className="font-extrabold text-[14px] whitespace-nowrap hover:text-[#B5432F]" onClick={e => { e.stopPropagation(); onOpen(r.awb); }}>{r.awb}</button>
                                <span className={`block text-[12px] ${GREY}`}>{[r.branch_code || '—', r.intake_mode === 'pickup' && 'Pickup', r.source === 'manual' && 'Manual'].filter(Boolean).join(', ')}</span>
                                {r.booked_branch && r.branch_code && r.booked_branch !== r.branch_code && <span className={`block text-[11px] ${GREY}`}>{`Booked at ${r.booked_branch}`}</span>}</td>
                            <td className={`${td} max-w-[115px] min-[1340px]:max-w-[210px]`}><b className="block truncate" title={r.consignee || ''}>{r.consignee || '—'}</b><span className={`block truncate text-[12px] ${GREY}`} title={r.shipper || ''}>{`from ${r.shipper || '—'}`}</span></td>
                            <td className={`${td} max-w-[100px] min-[1340px]:max-w-[170px]`}><span className="block truncate" title={[r.dest_city, r.dest_country].filter(Boolean).join(', ')}>{[r.dest_city, r.dest_country].filter(Boolean).join(', ') || '—'}</span>
                                <span className={`block text-[12px] whitespace-nowrap ${GREY}`}>{`${r.weight ?? '—'} kg, ${r.pieces == null ? '—' : plural(Number(r.pieces), 'box', 'boxes')}`}</span></td>
                            <td className={`${td} max-w-[190px]`}><span className="inline-flex items-baseline gap-2 font-semibold"><i className="w-2 h-2 rounded-full flex-none" style={{ background: DOT[categoryOf(statuses[r.current_status_code || ''])] || '#6B7280' }} />{r.current_status || 'New'}</span><Via via={r.via} cls="pl-4" /></td>
                            <td className={`${td} whitespace-nowrap`} data-load-cell>{load
                                ? <><button type="button" className="font-bold text-[#703280] hover:underline underline-offset-[3px]" title={`Show everything in ${loadKind(load)} ${load.mawb}`} onClick={e => { e.stopPropagation(); onLoad(load); }}><LoadNo load={load} /></button>
                                    <span className={`block text-[12px] max-[1339px]:max-w-[130px] max-[1339px]:whitespace-normal ${GREY}`}>{[loadTrip(load), more > 0 && `+${plural(more, 'load')}`].filter(Boolean).join(' · ')}</span></>
                                : r.loads && <span className={`text-[12px] ${GREY}`}>Not in a load yet</span>}</td>
                            <td className={`${td} text-right whitespace-nowrap`} data-pay-cell>{r.pay
                                ? <><b className="block tabular-nums font-extrabold"><span className={`text-[11px] font-semibold ${GREY}`}>{`${r.pay.currency} `}</span>{money(r.pay.total, r.pay.currency)}</b><span className={`text-[12px] font-semibold tabular-nums ${r.pay.balance <= 0.0005 ? 'text-[#047857]' : 'text-[#B45309]'}`}>{payText(r.pay)}</span></>
                                : r.pay === null && <span className={GREY}>—</span>}</td>
                            <td className={`${td} text-right whitespace-nowrap hidden min-[1340px]:table-cell ${GREY}`}>{shortDate(delivered && r.delivered_on ? r.delivered_on : r.booked_at)}</td>
                            <td className={`${td} cell-menu !p-0 text-right whitespace-nowrap`} data-menu-root="" onClick={e => e.stopPropagation()}>
                                <button type="button" title="Print label" aria-label={`Print label for ${r.awb}`} onClick={() => onLabel(r)} className={`hidden min-[1340px]:inline-grid place-items-center w-10 h-10 mt-1.5 rounded-full align-middle hover:bg-[#ECEAF0] hover:text-[#111827] ${GREY}`}><Icon name="barcode" cls="w-[18px] h-[18px]" /></button>
                                <button type="button" title="More" aria-haspopup="menu" aria-label={`Actions for ${r.awb}`} onClick={e => onMenu(e.currentTarget, r.awb)} className={`icon-btn mt-1.5 align-middle ${GREY}`}><Icon name="more" cls="w-5 h-5" /></button></td>
                        </tr>);
                }) : empty}
            </tbody>
        </table>
    );
}

/** the load a search found, over its shipments; several loads → one line each, to pick from */
export function LoadCards({ loads, rows, branchName, onPick, onSelectAll }: { loads: Load[]; rows: Row[]; branchName: (code?: string | null) => string; onPick: (l: Load) => void; onSelectAll: (rows: Row[]) => void }) {
    if (loads.length > 1) return <div className="grid gap-1.5 mb-3" data-load-list>{loads.map(l => {
        const t = loadTotals(l, rows);
        return <button key={l.id} type="button" onClick={() => onPick(l)} className="grid grid-cols-[20px_170px_1fr_auto] gap-3 items-center w-full min-h-[48px] px-[18px] text-left bg-[#F6F1F8] hover:bg-[#EEE5F2] rounded-2xl text-[13px] text-[#703280]">
            <Icon name={modeIcon(l)} cls="w-[18px] h-[18px]" /><b className="text-[#111827]"><LoadNo load={l} /></b><span className={GREY}>{[loadKind(l), loadTrip(l)].filter((x, i, a) => x && a.indexOf(x) === i).join(', ')}</span><span className={GREY}>{`${plural(l.shipments ?? t.rows.length, 'shipment')}, ${plural(t.boxes, 'box', 'boxes')}`}</span></button>;
    })}</div>;
    const l = loads[0], t = loadTotals(l, rows);
    const fact = (n: ReactNode, word: string) => <div><dd className="text-[20px] font-extrabold leading-tight tabular-nums">{n}</dd><dt className={`text-[12px] ${GREY}`}>{word}</dt></div>;
    return (
        <section data-load-card className="flex flex-wrap items-center gap-x-8 gap-y-4 bg-[#F6F1F8] rounded-[26px] px-6 py-5 mt-1 mb-3">
            <div><p className="text-[12px] font-bold text-[#703280]">{`${loadKind(l)}${l.closed ? ', closed' : ', still open'}`}</p>
                <p className="text-[26px] font-extrabold tracking-[-.02em] leading-tight whitespace-nowrap"><LoadNo load={l} /></p><p className={`text-[13px] ${GREY}`}>{[l.carrier, loadTrip(l)].filter((x, i, a) => x && x !== loadKind(l) && a.indexOf(x) === i).join(', ')}</p></div>
            <div className="flex-1 min-w-[190px] flex items-center gap-3 text-[15px] font-extrabold"><span>{branchName(l.origin_branch) || 'Origin'}</span>
                <span className="flex-1 relative border-t-2 border-dashed border-[#CDB9D5]"><span className="absolute left-1/2 -translate-x-1/2 -top-[13px] px-1.5 bg-[#F6F1F8] text-[#703280]"><Icon name={modeIcon(l)} cls="w-6 h-6" /></span></span><span>{l.dest_country || 'Destination'}</span></div>
            <dl className="flex gap-5">{fact(t.rows.length, t.rows.length === 1 ? 'shipment' : 'shipments')}{fact(t.boxes, t.boxes === 1 ? 'box' : 'boxes')}{t.kg != null && fact(t.kg, 'kg')}</dl>
            <div className="flex gap-2">{t.rows.length > 0 && <button type="button" className="btn btn-dark" onClick={() => onSelectAll(t.rows)}>Select all</button>}
                {l.can_open && <PageLink page="consolidation.html" search={`?tab=mawb&load=${l.id}`} className="btn btn-light !bg-white">Open load</PageLink>}</div>
        </section>
    );
}
const modeIcon = (l: Load) => ({ air: 'plane', sea: 'ship', road: 'truck' } as const)[modeOf(l)];
