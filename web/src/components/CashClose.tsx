// Close today's cash — shared by Accounts (branches) and Main Office: the daybook of one currency, the note / coin
// count, the close button, and the report dialog (print, or send on WhatsApp to a group or one person).
import { Fragment, useState, type ReactNode } from 'react';
import { Modal } from './Modal';
import { EmptyRow } from './Empty';
import { Icon } from './Icon';
import { toast } from '../lib/toast';
import { whatsapp } from '../lib/whatsapp';
import { cashReport, cashReportHtml } from '../lib/cashReport';
import { usePhone } from '../lib/usePhone';

const THREE = ['OMR', 'BHD', 'KWD', 'JOD', 'TND', 'LYD', 'IQD'];
const money = (cur: string | undefined | null, v: unknown) => `${cur ? cur + ' ' : ''}${(Number(v) || 0).toLocaleString('en', { minimumFractionDigits: THREE.includes(cur || '') ? 3 : 2, maximumFractionDigits: THREE.includes(cur || '') ? 3 : 2 })}`;
const fmt = (cur: string | undefined | null, v: unknown) => money(cur, v).replace(/^[A-Z]{3} /, '');
const day = (v?: string | null) => v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const METHOD_LABEL: Record<string, string> = { cash: 'Cash', card: 'Card', bank: 'Bank' };

/** the report for one closed (or just closed) day, ready for CashReportDialog */
export function cashReportOpen(d: { branch?: string; branch_name?: string; date: string; days: any[] }, cur: string, closing: any, split: boolean, justClosed = false): ReportOpen | null {
    const c = d.days.find((x: any) => x.currency === cur);
    if (!c) return null;
    const input = { branch: d.branch_name || d.branch || '', date: d.date, currency: cur, daybook: c.daybook, closing, split };
    const diff = +(closing?.difference || 0);
    return { title: justClosed ? `${cur} closed for ${day(d.date)}` : `Cash report · ${day(d.date)}`,
        sub: `${input.branch} · ${diff ? `${diff > 0 ? 'over' : 'short'} by ${fmt(cur, Math.abs(diff))}` : 'cash matches'}`,
        text: cashReport(input), html: cashReportHtml(input) };
}

/** "Combined / Cargo & packing" — remembered on this device */
export function useCashSplit() {
    const [split, setS] = useState(() => { try { return localStorage.getItem('alf_cash_split') !== 'combined'; } catch { return true; } });
    const set = (v: boolean) => { setS(v); try { localStorage.setItem('alf_cash_split', v ? 'split' : 'combined'); } catch { /* private mode */ } };
    return [split, set] as const;
}

// ---------- Close today's cash: the daybook of one currency, the note / coin count and the close button ----------
const hhmm = (v?: string | null) => v ? new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
export type CashClose = (cur: string, counted: string, notes: string, denominations: Record<string, number> | null) => void;
export function CashDay({ c, date, done, split, onClose, onReport, onReopen }: { c: any; date: string; done: any; split: boolean; onClose: CashClose; onReport: () => void; onReopen?: () => void }) {
    const b = c.daybook || {}, cur = c.currency, r = b.received || {};
    const sp = b.split;   // one closing for the whole drawer: cargo cash and packing materials cash shown apart (047)
    const notes: number[] = c.notes_coins || [];
    const [count, setCount] = useState<Record<string, string>>({});
    const [counted, setCounted] = useState('');
    const [note, setNote] = useState('');
    const n = (v: number) => Math.floor(+count[String(v)] || 0);
    const denTotal = Math.round(notes.reduce((s, v) => s + v * n(v), 0) * 1000) / 1000;
    const usingDen = notes.some(v => n(v) > 0);
    const shown = usingDen ? String(denTotal) : counted;
    const diff = shown === '' ? null : Math.round((+shown - +b.expected) * 1000) / 1000;
    const row = (label: ReactNode, v: unknown, cls = '', sub = false) => <div className={`flex justify-between ${sub ? 'pl-3 text-[11px]' : ''}`}><span className={sub ? 'text-gray-400' : 'text-gray-500'}>{label}</span><span className={`money ${sub ? '' : 'font-bold'} ${cls}`}>{fmt(cur, v)}</span></div>;
    const head = (t: string) => <p className="sd-label mt-4 mb-2">{t}</p>;
    const tbl = (h: [string, string?][], rows: ReactNode[], empty: string) => (
        <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden"><table className="rtable w-full text-xs">
            <thead><tr className="text-[10px] text-gray-400 uppercase text-left border-b border-gray-100">{h.map((x, i) => <th key={i} className={`p-2.5 ${i === 0 ? 'pl-4' : ''} font-extrabold ${x[1] === 'right' ? 'text-right' : ''}`}>{x[0]}</th>)}</tr></thead>
            <tbody className="divide-y divide-gray-100">{rows.length ? rows : <EmptyRow cols={h.length} title={empty} />}</tbody></table></div>);
    const savedDen = Object.entries(done?.denominations || {}).sort((a, z) => +z[0] - +a[0]);
    const splitCols: [string, string][] = split ? [['Cargo', 'right'], ['Packing', 'right']] : [];
    const phone = usePhone();
    const submit = (e: React.FormEvent) => { e.preventDefault(); onClose(cur, shown, note, usingDen ? Object.fromEntries(notes.filter(v => n(v) > 0).map(v => [String(v), n(v)])) : null); };

    // Phones: what should be in the drawer first, then the count and the close button, then the day's list.
    if (phone) {
        const notInDrawer = (+r.card?.amount || 0) + (+r.bank?.amount || 0);
        const stat = (label: string, v: unknown, tone = 'text-white') => <div className="min-w-0 rounded-2xl bg-white/[0.07] border border-white/10 px-2.5 py-2.5">
            <span className={`block text-[14px] font-extrabold leading-none tabular-nums truncate ${tone}`}>{fmt(cur, v)}</span>
            <span className="block text-[10px] font-bold text-white/55 mt-1.5 truncate">{label}</span></div>;
        const list = (title: string, items: any[], line: (x: any) => [ReactNode, string, unknown, string, string?], tone: string, empty: string) => <div>
            <h3 className="px-1 mb-2 text-[13px] font-extrabold text-gray-900">{`${title} · ${items.length}`}</h3>
            {items.length ? <ul className="bg-white rounded-[1.5rem] border border-gray-100 divide-y divide-gray-100 overflow-hidden">{items.map((x, i) => {
                const [main, sub, amount, right, dim] = line(x);
                return <li key={i} className={`flex items-center gap-3 px-4 py-3 ${dim || ''}`}>
                    <div className="min-w-0 flex-1"><p className="text-[12px] font-extrabold text-gray-900 truncate">{main}</p><p className="text-[10px] text-gray-400 truncate">{sub}</p></div>
                    <div className="text-right flex-shrink-0 max-w-[45%]"><p className={`money text-[13px] font-extrabold ${+(amount as number) < 0 ? 'text-[#D55C48]' : tone}`}>{fmt(cur, amount)}</p><p className="text-[10px] text-gray-400 truncate">{right}</p></div>
                </li>;
            })}</ul> : <p className="rounded-[1.5rem] border-2 border-dashed border-gray-200 p-4 text-center text-xs text-gray-400">{empty}</p>}
        </div>;
        return <section className="flex flex-col gap-4" data-close={cur}>
            <div className="relative overflow-hidden rounded-[2rem] bg-[#111827] text-white p-5 shadow-[0_24px_50px_-20px_rgba(17,24,39,0.6)]" data-drawer>
                <span className="absolute -right-16 -top-20 w-56 h-56 rounded-full bg-[#E86D58]/30 blur-3xl" aria-hidden="true"></span>
                <span className="absolute -left-10 -bottom-24 w-48 h-48 rounded-full bg-emerald-500/20 blur-3xl" aria-hidden="true"></span>
                <div className="relative">
                    <div className="flex items-center justify-between gap-2"><span className="text-[11px] font-bold text-white/60">{day(date)}</span><span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-extrabold">{cur}</span></div>
                    <p className="text-[11px] font-bold text-white/60 mt-3">Should be in the drawer</p>
                    <p className="text-[30px] font-extrabold tracking-tight leading-tight tabular-nums break-all">{money(cur, b.expected)}</p>
                    {sp && <div className="grid grid-cols-2 gap-2 mt-3" data-split-drawer>
                        {stat('Cargo cash', sp.cargo?.expected, 'text-white')}
                        {stat('Packing materials cash', sp.materials?.expected, 'text-amber-200')}
                    </div>}
                    <div className="grid grid-cols-3 gap-2 mt-3">
                        {stat(b.last_closed ? 'Opening' : 'Opening', b.opening)}
                        {stat('Cash in', (+r.cash?.amount || 0) + (+b.other_in_total || 0), 'text-emerald-300')}
                        {stat('Paid out', b.cash_out_total, 'text-[#FF9C8A]')}
                    </div>
                    {(split || sp) && +r.cash?.amount > 0 && <p className="text-[10px] text-white/55 mt-2.5">{`Cash in · cargo ${fmt(cur, r.cash?.cargo)} · packing ${fmt(cur, r.cash?.materials)}`}</p>}
                    {notInDrawer > 0 && <p className="text-[10px] text-white/55 mt-1">{`Card & bank (not in the drawer) ${fmt(cur, notInDrawer)}`}</p>}
                </div>
            </div>

            {done ? <div className="bg-white border border-gray-100 rounded-[1.75rem] p-4 text-xs space-y-1.5 shadow-[0_10px_30px_-18px_rgba(17,24,39,0.35)]">
                <span className={`pill-tag ${+done.difference === 0 ? 'pill-green' : 'pill-amber'}`}>{`Closed by ${done.closed_by_name || ''}`}</span>
                {row('Counted', done.counted)}
                {sp && done.cargo_counted != null && <>{row('Cargo cash', done.cargo_counted, '', true)}{row('Packing materials cash', done.materials_counted, '', true)}</>}
                <div className="flex justify-between"><span className="text-gray-500">Difference</span><span className={`money font-extrabold ${+done.difference ? 'text-[#D55C48]' : 'text-emerald-600'}`}>{fmt(cur, done.difference)}</span></div>
                {savedDen.length > 0 && <div className="border-t border-gray-100 pt-1.5">{savedDen.map(([v, k]) => <div key={v} className="flex justify-between text-[11px] text-gray-500"><span>{`${v} × ${k}`}</span><span className="money">{fmt(cur, +v * +(k as number))}</span></div>)}</div>}
                {done.notes && <p className="text-gray-500">{done.notes}</p>}
                <button type="button" className="btn btn-dark w-full !mt-3" onClick={onReport}><Icon name="clipboard" />Print / send report</button>
                {onReopen && <button type="button" className="btn btn-light w-full" data-reopen onClick={onReopen}><Icon name="refresh" />Reopen closing</button>}
            </div>
            : <form className="bg-white border border-gray-100 rounded-[1.75rem] p-4 space-y-3 shadow-[0_10px_30px_-18px_rgba(17,24,39,0.35)]" onSubmit={submit}>
                <p className="text-[15px] font-extrabold text-gray-900">Count the drawer</p>
                {notes.length > 0 && <div className="flex flex-col gap-2" data-den>{notes.map(v => <div key={v} className="flex items-center gap-2">
                    <span className="w-16 h-11 rounded-xl bg-[#F4F4F6] flex items-center justify-center text-xs font-extrabold money flex-shrink-0">{String(v)}</span>
                    <span className="text-gray-300 text-xs">×</span>
                    <input type="number" min="0" step="1" inputMode="numeric" className="field !h-11 !py-1 flex-1 min-w-0 text-center font-extrabold" placeholder="0" aria-label={`${v} count`} value={count[String(v)] || ''} onChange={e => setCount({ ...count, [String(v)]: e.target.value })} />
                    <span className="money text-xs font-bold text-gray-600 w-[4.5rem] text-right flex-shrink-0">{fmt(cur, v * n(v))}</span></div>)}</div>}
                <div><label className="ui-label" htmlFor={`counted-${cur}`}>{usingDen ? 'Counted (from the notes and coins)' : 'Counted cash'}</label>
                    <input id={`counted-${cur}`} name="counted" type="number" step="0.001" min="0" inputMode="decimal" className="field !h-12 text-lg font-extrabold" placeholder="0.000" required aria-label="Counted cash" readOnly={usingDen} value={shown} onChange={e => setCounted(e.target.value)} /></div>
                {diff !== null && <p className={`rounded-2xl px-4 py-3 text-sm font-extrabold ${diff ? 'bg-[#FFF5F3] text-[#D55C48]' : 'bg-emerald-50 text-emerald-600'}`} data-diff>{diff ? `${diff > 0 ? 'Over' : 'Short'} by ${money(cur, Math.abs(diff))}` : 'Matches the drawer'}</p>}
                <input name="notes" className="field" placeholder="Note (optional)" aria-label="Note" value={note} onChange={e => setNote(e.target.value)} />
                <button className="btn btn-coral w-full !py-4 !text-sm"><Icon name="check" />{`Close ${cur} for ${day(date)}`}</button>
                <p className="text-[10px] text-gray-400 text-center">After closing you can print the report or send it on WhatsApp.</p>
            </form>}

            {list('Receipts', b.receipts || [], x => [x.customer || '—', [hhmm(x.at), x.ref, x.branch, x.by && `by ${x.by}`].filter(Boolean).join(' · '), x.amount, [METHOD_LABEL[x.method] || x.method, x.bank].filter(Boolean).join(' · '), x.method === 'cash' ? '' : 'opacity-60'], 'text-gray-900', 'No receipts this day.')}
            {list('Cash paid out', b.cash_out || [], x => [x.label + (x.detail ? ` · ${x.detail}` : ''), [hhmm(x.at), x.ref, x.by && `by ${x.by}`].filter(Boolean).join(' · '), x.amount, ''], 'text-[#D55C48]', 'No cash paid out this day.')}
            {(b.other_in || []).length > 0 && list('Other cash in', b.other_in, x => [x.label + (x.detail ? ` · ${x.detail}` : ''), hhmm(x.at), x.amount, ''], 'text-emerald-600', '')}
        </section>;
    }

    return <section className="bg-[#F8F8FA] rounded-[2rem] p-5 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-5" data-close={cur}>
        <div className="min-w-0">
            <div className="flex items-center gap-2"><span className="pill-tag pill-dark">{cur}</span><span className="text-sm font-extrabold">{`Daybook · ${day(date)}`}</span></div>
            {head(`Receipts (${(b.receipts || []).length})`)}
            {tbl([['Time'], ['Receipt'], ['Customer'], ['Method'], ...splitCols, ['Amount', 'right']],
                (b.receipts || []).map((x: any, i: number) => <tr key={i} className={x.method === 'cash' ? '' : 'text-gray-400'}>
                    <td className="p-2.5 pl-4" data-label="Time">{hhmm(x.at)}</td>
                    <td className="p-2.5 font-mono" data-label="Receipt">{x.ref}{x.invoice && <span className="block text-[10px] text-gray-400">{x.invoice}</span>}</td>
                    <td className="p-2.5" data-label="Customer">{x.customer || '—'}{(x.by || x.branch) && <span className="block text-[10px] text-gray-400">{[x.branch, x.by && `by ${x.by}`].filter(Boolean).join(' · ')}</span>}</td>
                    <td className="p-2.5" data-label="Method">{METHOD_LABEL[x.method] || x.method}{x.bank && <span className="block text-[10px] text-gray-400">{x.bank}</span>}</td>
                    {split && <><td className="p-2.5 text-right money" data-label="Cargo">{fmt(cur, x.cargo)}</td><td className="p-2.5 text-right money" data-label="Packing">{fmt(cur, x.materials)}</td></>}
                    <td className={`p-2.5 pr-4 text-right money font-bold ${+x.amount < 0 ? 'text-[#D55C48]' : ''}`} data-label="Amount">{fmt(cur, x.amount)}</td></tr>), 'No receipts this day.')}
            {head(`Cash paid out (${(b.cash_out || []).length})`)}
            {tbl([['Time'], ['Type'], ['Ref'], ['Details'], ['Amount', 'right']], (b.cash_out || []).map((x: any, i: number) => <tr key={i}>
                <td className="p-2.5 pl-4" data-label="Time">{hhmm(x.at)}</td><td className="p-2.5" data-label="Type">{x.label}</td>
                <td className="p-2.5 font-mono" data-label="Ref">{x.ref || ''}</td>
                <td className="p-2.5" data-label="Details">{x.detail || ''}{x.by && <span className="block text-[10px] text-gray-400">{`by ${x.by}`}</span>}</td>
                <td className="p-2.5 pr-4 text-right money font-bold text-[#D55C48]" data-label="Amount">{fmt(cur, x.amount)}</td></tr>), 'No cash paid out this day.')}
            {(b.other_in || []).length > 0 && <>{head('Other cash in')}
                {tbl([['Time'], ['Type'], ['Details'], ['Amount', 'right']], b.other_in.map((x: any, i: number) => <tr key={i}>
                    <td className="p-2.5 pl-4" data-label="Time">{hhmm(x.at)}</td><td className="p-2.5" data-label="Type">{x.label}</td><td className="p-2.5" data-label="Details">{x.detail || ''}</td>
                    <td className="p-2.5 pr-4 text-right money font-bold text-emerald-600" data-label="Amount">{fmt(cur, x.amount)}</td></tr>), '')}</>}
        </div>
        <div className="space-y-3">
            <div className="bg-white rounded-2xl p-4 text-xs space-y-1.5">
                {row(`Opening balance${b.last_closed ? ` (count ${day(b.last_closed)})` : ''}`, b.opening)}
                {row('+ Cash receipts', r.cash?.amount, 'text-emerald-600')}
                {split && <>{row('Cargo', r.cash?.cargo, '', true)}{row('Packing materials', r.cash?.materials, '', true)}</>}
                {+b.other_in_total > 0 && row('+ Other cash in', b.other_in_total, 'text-emerald-600')}
                {row('− Cash paid out', b.cash_out_total, 'text-[#D55C48]')}
                {Object.entries(b.cash_out_groups || {}).map(([g, v]) => <Fragment key={g}>{row(g, v, '', true)}</Fragment>)}
                <div className="flex justify-between border-t border-gray-100 pt-1.5"><span className="font-extrabold">Should be in the drawer</span><span className="money font-extrabold">{money(cur, b.expected)}</span></div>
                {sp && <div data-split-drawer>{row('Cargo cash', sp.cargo?.expected, '', true)}{row('Packing materials cash', sp.materials?.expected, '', true)}</div>}
                {(+r.card?.amount > 0 || +r.bank?.amount > 0) && <div className="border-t border-gray-100 pt-1.5 space-y-1">
                    <p className="text-[10px] text-gray-400 uppercase font-extrabold">Not in the drawer</p>
                    {(b.by_bank || []).length ? b.by_bank.map((x: any) => <Fragment key={x.method + x.bank}>{row(`${x.method === 'card' ? 'Card' : 'Bank transfer'}${x.bank ? ' · ' + x.bank : ''}`, x.amount, '', true)}</Fragment>)
                        : <>{+r.card?.amount > 0 && row('Card', r.card.amount, '', true)}{+r.bank?.amount > 0 && row('Bank transfer', r.bank.amount, '', true)}</>}</div>}
                {split && +r.all?.amount > 0 && <p className="text-[10px] text-gray-400 pt-1">{`All receipts ${fmt(cur, r.all.amount)} · cargo ${fmt(cur, r.all.cargo)} · packing ${fmt(cur, r.all.materials)}`}</p>}
            </div>
            {done ? <div className="bg-white rounded-2xl p-4 text-xs space-y-1.5">
                <span className={`pill-tag ${+done.difference === 0 ? 'pill-green' : 'pill-amber'}`}>{`Closed by ${done.closed_by_name || ''}`}</span>
                {row('Counted', done.counted)}
                {sp && done.cargo_counted != null && <>{row('Cargo cash', done.cargo_counted, '', true)}{row('Packing materials cash', done.materials_counted, '', true)}</>}
                <div className="flex justify-between"><span className="text-gray-500">Difference</span><span className={`money font-extrabold ${+done.difference ? 'text-[#D55C48]' : 'text-emerald-600'}`}>{fmt(cur, done.difference)}</span></div>
                {savedDen.length > 0 && <div className="border-t border-gray-100 pt-1.5">{savedDen.map(([v, k]) => <div key={v} className="flex justify-between text-[11px] text-gray-500"><span>{`${v} × ${k}`}</span><span className="money">{fmt(cur, +v * +(k as number))}</span></div>)}</div>}
                {done.notes && <p className="text-gray-500">{done.notes}</p>}
                <button type="button" className="btn btn-light w-full !mt-3" onClick={onReport}><Icon name="clipboard" />Print / send report</button>
                {onReopen && <button type="button" className="btn btn-light w-full" data-reopen onClick={onReopen}><Icon name="refresh" />Reopen closing</button>}
            </div>
            : <form className="bg-white rounded-2xl p-4 space-y-3" onSubmit={submit}>
                {notes.length > 0 && <><p className="sd-label">Notes and coins</p>
                    <div className="grid grid-cols-[auto_1fr_auto] gap-x-2 gap-y-1.5 items-center text-xs">{notes.map(v => <Fragment key={v}>
                        <span className="font-bold money w-14">{String(v)}</span>
                        <input type="number" min="0" step="1" inputMode="numeric" className="field !py-1.5" aria-label={`${v} count`} value={count[String(v)] || ''} onChange={e => setCount({ ...count, [String(v)]: e.target.value })} />
                        <span className="money text-gray-500 w-20 text-right">{fmt(cur, v * n(v))}</span></Fragment>)}</div></>}
                <div className="grid grid-cols-2 gap-2">
                    <input name="counted" type="number" step="0.001" min="0" className="field" placeholder="Counted" required aria-label="Counted cash" readOnly={usingDen} value={shown} onChange={e => setCounted(e.target.value)} />
                    <input name="notes" className="field" placeholder="Note (optional)" aria-label="Note" value={note} onChange={e => setNote(e.target.value)} /></div>
                {diff !== null && <p className={`text-xs font-bold ${diff ? 'text-[#D55C48]' : 'text-emerald-600'}`}>{diff ? `${diff > 0 ? 'Over' : 'Short'} by ${fmt(cur, Math.abs(diff))}` : 'Matches the drawer'}</p>}
                <button className="btn btn-dark w-full"><Icon name="check" />{`Close ${cur} for ${day(date)}`}</button>
                <p className="text-[10px] text-gray-400">After closing you can print the report or send it on WhatsApp.</p>
            </form>}
        </div>
    </section>;
}

// After a day is closed (and for days already closed): print the report, or send it on WhatsApp to a group or one person.
export type ReportOpen = { title: string; sub: string; text: string; html: string };
export function CashReportDialog({ r, onClose }: { r: ReportOpen; onClose: () => void }) {
    const [step, setStep] = useState<'main' | 'send'>('main');
    const [num, setNum] = useState(() => { try { return localStorage.getItem('alf_cash_report_to') || ''; } catch { return ''; } });
    const print = () => {
        const w = window.open('', '_blank'); if (!w) return toast(false, 'Allow pop-ups to print.');
        w.document.write(r.html); w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
    };
    const toGroup = () => {
        navigator.clipboard?.writeText(r.text).catch(() => { /* not allowed here */ });
        toast(true, 'Pick the Accounts group in WhatsApp and tap Send. (The report is also copied.)');
        whatsapp('', r.text);
    };
    const toPerson = () => {
        if (!num.replace(/\D/g, '')) return toast(false, 'Enter the WhatsApp number.');
        try { localStorage.setItem('alf_cash_report_to', num); } catch { /* private mode */ }
        whatsapp(num, r.text);
    };
    return <Modal id="cashReport" open onClose={onClose} panelClassName="max-w-lg">
        <div className="flex justify-between items-start pb-3 border-b border-gray-100 gap-4">
            <div><h3 className="text-lg font-extrabold">{r.title}</h3><p className="text-xs text-gray-400 mt-0.5">{r.sub}</p></div>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
        </div>
        <pre className="mt-4 bg-[#F8F8FA] rounded-2xl p-4 text-[11px] leading-relaxed whitespace-pre-wrap font-mono max-h-[45vh] overflow-y-auto" data-report-text="">{r.text.replace(/\*|```/g, '')}</pre>
        {step === 'main' ? <div className="grid grid-cols-2 gap-2 pt-4">
            <button type="button" className="btn btn-light justify-center" data-report-print="" onClick={print}><Icon name="clipboard" />Print report</button>
            <button type="button" className="btn btn-dark justify-center" data-report-send="" onClick={() => setStep('send')}><Icon name="message" />Send report</button>
        </div> : <div className="pt-4 space-y-3">
            <p className="sd-label">Send to</p>
            <button type="button" className="w-full text-left bg-[#F8F8FA] hover:bg-gray-100 rounded-2xl p-4" data-send-group="" onClick={toGroup}>
                <span className="block text-sm font-extrabold">Group</span><span className="block text-[11px] text-gray-500">WhatsApp opens with the report written — pick the Accounts group and tap Send.</span></button>
            <div className="bg-[#F8F8FA] rounded-2xl p-4 space-y-2">
                <span className="block text-sm font-extrabold">Personal chat</span>
                <div className="flex gap-2"><input type="tel" className="field flex-1" placeholder="WhatsApp number, e.g. +968 9123 4567" aria-label="WhatsApp number" value={num} onChange={e => setNum(e.target.value)} />
                    <button type="button" className="btn btn-dark" data-send-person="" onClick={toPerson}>Send</button></div></div>
            <button type="button" className="btn btn-light btn-sm" onClick={() => setStep('main')}>Back</button>
        </div>}
    </Modal>;
}

