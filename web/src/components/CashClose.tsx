// Close today's cash — shared by Accounts (branches) and Main Office: the daybook of one currency, the note / coin
// count, the close button, and the report dialog (print, or send on WhatsApp to a group or one person).
import { Fragment, useState, type ReactNode } from 'react';
import { Modal } from './Modal';
import { EmptyRow } from './Empty';
import { Icon } from './Icon';
import { toast } from '../lib/toast';
import { whatsapp } from '../lib/whatsapp';
import { cashReport, cashReportHtml } from '../lib/cashReport';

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
export function CashDay({ c, date, done, split, onClose, onReport }: { c: any; date: string; done: any; split: boolean; onClose: CashClose; onReport: () => void }) {
    const b = c.daybook || {}, cur = c.currency, r = b.received || {};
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
                {(+r.card?.amount > 0 || +r.bank?.amount > 0) && <div className="border-t border-gray-100 pt-1.5 space-y-1">
                    <p className="text-[10px] text-gray-400 uppercase font-extrabold">Not in the drawer</p>
                    {(b.by_bank || []).length ? b.by_bank.map((x: any) => <Fragment key={x.method + x.bank}>{row(`${x.method === 'card' ? 'Card' : 'Bank transfer'}${x.bank ? ' · ' + x.bank : ''}`, x.amount, '', true)}</Fragment>)
                        : <>{+r.card?.amount > 0 && row('Card', r.card.amount, '', true)}{+r.bank?.amount > 0 && row('Bank transfer', r.bank.amount, '', true)}</>}</div>}
                {split && +r.all?.amount > 0 && <p className="text-[10px] text-gray-400 pt-1">{`All receipts ${fmt(cur, r.all.amount)} · cargo ${fmt(cur, r.all.cargo)} · packing ${fmt(cur, r.all.materials)}`}</p>}
            </div>
            {done ? <div className="bg-white rounded-2xl p-4 text-xs space-y-1.5">
                <span className={`pill-tag ${+done.difference === 0 ? 'pill-green' : 'pill-amber'}`}>{`Closed by ${done.closed_by_name || ''}`}</span>
                {row('Counted', done.counted)}
                <div className="flex justify-between"><span className="text-gray-500">Difference</span><span className={`money font-extrabold ${+done.difference ? 'text-[#D55C48]' : 'text-emerald-600'}`}>{fmt(cur, done.difference)}</span></div>
                {savedDen.length > 0 && <div className="border-t border-gray-100 pt-1.5">{savedDen.map(([v, k]) => <div key={v} className="flex justify-between text-[11px] text-gray-500"><span>{`${v} × ${k}`}</span><span className="money">{fmt(cur, +v * +(k as number))}</span></div>)}</div>}
                {done.notes && <p className="text-gray-500">{done.notes}</p>}
                <button type="button" className="btn btn-light w-full !mt-3" onClick={onReport}><Icon name="clipboard" />Print / send report</button>
            </div>
            : <form className="bg-white rounded-2xl p-4 space-y-3" onSubmit={e => { e.preventDefault(); onClose(cur, shown, note, usingDen ? Object.fromEntries(notes.filter(v => n(v) > 0).map(v => [String(v), n(v)])) : null); }}>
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
        <pre className="mt-4 bg-[#F8F8FA] rounded-2xl p-4 text-[11px] leading-relaxed whitespace-pre-wrap font-mono max-h-[45vh] overflow-y-auto" data-report-text="">{r.text.replace(/\*/g, '')}</pre>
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

