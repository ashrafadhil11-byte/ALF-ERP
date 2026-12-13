// Statement of account for an agent / supplier (Accounts → Suppliers & agents → Statement): what we were billed and
// what we paid between two dates, with the opening balance and a running balance, one table per currency.
// Export: a CSV that Excel opens, or Print (save as PDF from the print window).
// Data: GET /api/accounts?view=statement&party=ID&from&to[&branch]
import { useEffect, useState } from 'react';
import { Modal } from './Modal';
import { Icon } from './Icon';
import { api } from '../lib/api';
import { download } from '../lib/manifestColumns';
import { toast } from '../lib/toast';

type Line = { date: string; kind: 'bill' | 'purchase' | 'payment' | 'opening'; ref: string; their_ref: string; branch: string; what: string; billed: number; paid: number; balance: number };
type Cur = { currency: string; opening: number; billed: number; paid: number; closing: number; oldest_unpaid?: string | null; lines: Line[] };
type Statement = { party: { id: number; name: string; kind?: string; phone?: string; email?: string; address?: string; city?: string; country?: string; tax_no?: string }; branch: string | null; from: string; to: string; currencies: Cur[] };

const n3 = (v: number) => (+v || 0).toFixed(3);
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const dmy = (d: string) => (d ? d.split('-').reverse().join('-') : '');
const KIND: Record<string, string> = { bill: 'Bill', purchase: 'Purchase', payment: 'Payment', opening: 'Opening' };
/** positive: we owe them · negative: they owe us (paid in advance) */
const owe = (v: number) => (v > 0.0005 ? 'we owe' : v < -0.0005 ? 'paid in advance' : 'settled');
const owes = (v: number) => v > 0.0005;
const daysSince = (d?: string | null) => (d ? Math.max(0, Math.floor((Date.now() - new Date(`${d}T00:00:00`).getTime()) / 864e5)) : null);
const dLong = (d: string) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const pctPaid = (c: Cur) => (c.billed > 0 ? Math.min(100, Math.round((c.paid / c.billed) * 100)) : c.paid > 0 ? 100 : 0);
const balanceTitle = (c: Cur) => (owes(c.closing) ? 'Balance · we owe them' : c.closing < -0.0005 ? 'Balance · paid in advance' : 'Balance · settled');

export function PartyStatement({ party, branch, from: from0, to: to0, onClose }: { party: { id: number; name: string } | null; branch?: string; from?: string; to?: string; onClose: () => void }) {
    const today = new Date().toISOString().slice(0, 10);
    const [from, setFrom] = useState(from0 || `${today.slice(0, 4)}-01-01`);
    const [to, setTo] = useState(to0 || today);
    const [d, setD] = useState<Statement | null>(null);
    const [err, setErr] = useState('');
    const [busy, setBusy] = useState(false);

    async function load(f = from, t = to) {
        if (!party) return;
        setBusy(true); setErr('');
        try { setD(await api<Statement>(`/api/accounts?${new URLSearchParams({ view: 'statement', party: String(party.id), from: f, to: t, ...(branch ? { branch } : {}) })}`)); }
        catch (e) { setErr((e as Error).message); setD(null); }
        setBusy(false);
    }
    useEffect(() => { if (party) { setD(null); load(); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [party?.id]);

    const scopeText = (s: Statement) => `${dmy(s.from)} to ${dmy(s.to)}${s.branch ? ` · branch ${s.branch}` : ' · all branches'}`;
    const fileBase = (s: Statement) => `Statement ${s.party.name} ${s.from} to ${s.to}`.replace(/[\\/:*?"<>|]+/g, '-');

    function exportCsv() {
        if (!d) return;
        const q = (v: unknown) => { const s0 = String(v ?? ''); const s = /^[=+\-@]/.test(s0) && !/^-?\d+(\.\d+)?$/.test(s0) ? ' ' + s0 : s0; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
        const rows: unknown[][] = [[`Statement of account · ${d.party.name}`], [scopeText(d)], []];
        d.currencies.forEach(c => {
            rows.push([`Currency ${c.currency}`], ['Date', 'Type', 'Our ref.', 'Their ref.', 'Branch', 'Details', 'Billed', 'Paid', 'Balance']);
            rows.push([dmy(d.from), '', '', '', '', 'Opening balance', '', '', n3(c.opening)]);
            c.lines.forEach(l => rows.push([dmy(l.date), KIND[l.kind] || l.kind, l.ref, l.their_ref, l.branch, l.what, l.billed ? n3(l.billed) : '', l.paid ? n3(l.paid) : '', n3(l.balance)]));
            rows.push(['', '', '', '', '', 'Total', n3(c.billed), n3(c.paid), n3(c.closing)], ['', '', '', '', '', `Closing balance (${owe(c.closing)})`, '', '', n3(c.closing)], []);
        });
        download(`${fileBase(d)}.csv`, '﻿' + rows.map(r => r.map(q).join(',')).join('\r\n') + '\r\n');
        toast(true, 'Statement exported.');
    }
    function print() {
        if (!d) return;
        const w = window.open('', '_blank'); if (!w) return toast(false, 'Allow pop-ups to print.');
        const p = d.party;
        const contact = [p.phone, p.email, [p.address, p.city, p.country].filter(Boolean).join(', '), p.tax_no && `Tax no. ${p.tax_no}`].filter(Boolean);
        w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(fileBase(d))}</title><style>
            body{font-family:Arial,sans-serif;margin:24px;color:#111;font-size:11px}h1{font-size:18px;margin:0}h2{font-size:13px;margin:18px 0 6px}
            .top{display:flex;justify-content:space-between;gap:20px;border-bottom:2px solid #111;padding-bottom:10px;margin-bottom:6px}.muted{color:#666}
            table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:5px;text-align:left;vertical-align:top}th{background:#f3f3f3;font-size:10px}
            td.n,th.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}tr.sum td{font-weight:bold;background:#fafafa}tr{page-break-inside:avoid}
            .close{margin-top:6px;font-size:12px;font-weight:bold;text-align:right}@page{margin:12mm}
            .bal{display:flex;justify-content:space-between;align-items:center;gap:16px;border:1.5px solid #D55C48;background:#FDF0ED;color:#B4442F;border-radius:8px;padding:10px 14px;margin:8px 0 10px}
            .bal.ok{border-color:#059669;background:#ECFDF5;color:#047857}.bal .big{font-size:22px;font-weight:bold}.bal .sm{font-size:10px}
            .sums{display:flex;gap:8px;margin-bottom:8px}.sums div{flex:1;border:1px solid #ddd;border-radius:6px;padding:6px 8px}.sums b{display:block;font-size:13px}</style></head><body>
            <div class="top"><div><h1>Statement of account</h1><div style="font-size:14px;font-weight:bold;margin-top:4px">${esc(p.name)}</div>
            ${contact.map(c => `<div class="muted">${esc(c)}</div>`).join('')}</div>
            <div style="text-align:right"><b>Al-Farha Cargo</b><div class="muted">${esc(scopeText(d))}</div><div class="muted">Printed ${esc(new Date().toLocaleString('en-GB'))}</div></div></div>
            ${d.currencies.length ? d.currencies.map(c => `<h2>${esc(c.currency)}</h2>
                <div class="bal${owes(c.closing) ? '' : ' ok'}"><div><div class="sm">${esc(balanceTitle(c))} · on ${esc(dLong(d.to))}</div><div class="big">${esc(c.currency)} ${n3(Math.abs(c.closing))}</div>
                ${owes(c.closing) && daysSince(c.oldest_unpaid) != null ? `<div class="sm">oldest unpaid bill ${daysSince(c.oldest_unpaid)} days</div>` : ''}</div>
                <div class="sm" style="text-align:right">Paid ${n3(c.paid)} of ${n3(c.billed)} billed<br>${pctPaid(c)}% of this period's bills paid</div></div>
                <div class="sums"><div>Opening balance<b>${n3(c.opening)}</b></div><div>Billed<b>${n3(c.billed)}</b></div><div>Paid<b>${n3(c.paid)}</b></div><div>Closing balance<b>${n3(c.closing)}</b></div></div>
                <table><thead><tr><th>Date</th><th>Type</th><th>Our ref.</th><th>Their ref.</th><th>Branch</th><th>Details</th><th class="n">Billed</th><th class="n">Paid</th><th class="n">Balance</th></tr></thead><tbody>
                <tr><td>${esc(dmy(d.from))}</td><td></td><td></td><td></td><td></td><td>Opening balance</td><td></td><td></td><td class="n">${n3(c.opening)}</td></tr>
                ${c.lines.map(l => `<tr><td>${esc(dmy(l.date))}</td><td>${esc(KIND[l.kind] || l.kind)}</td><td>${esc(l.ref)}</td><td>${esc(l.their_ref)}</td><td>${esc(l.branch)}</td><td>${esc(l.what)}</td><td class="n">${l.billed ? n3(l.billed) : ''}</td><td class="n">${l.paid ? n3(l.paid) : ''}</td><td class="n">${n3(l.balance)}</td></tr>`).join('')}
                <tr class="sum"><td colspan="6">Total</td><td class="n">${n3(c.billed)}</td><td class="n">${n3(c.paid)}</td><td class="n">${n3(c.closing)}</td></tr></tbody></table>
                <div class="close">Closing balance ${esc(c.currency)} ${n3(c.closing)} (${owe(c.closing)})</div>`).join('') : '<p class="muted">Nothing billed or paid in this period.</p>'}
            </body></html>`);
        w.document.close();
        w.onload = () => setTimeout(() => w.print(), 300);
    }

    const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
    const p = d?.party;
    const sub = p ? [p.kind === 'agent' ? 'Agent' : p.kind === 'both' ? 'Supplier and agent' : p.kind ? 'Supplier' : '', [p.city, p.country].filter(Boolean).join(', '), p.phone].filter(Boolean).join(' · ') : '';
    return <Modal id="partyStatement" open={Boolean(party)} onClose={onClose} panelClassName="max-w-4xl">
        <div className="flex justify-between items-start pb-4 border-b border-gray-100 gap-4">
            <div className="flex items-center gap-3 min-w-0">
                <span className="w-11 h-11 rounded-full bg-[#FDF0ED] text-[#D55C48] font-extrabold text-sm flex items-center justify-center flex-shrink-0">{initials(party?.name || '?')}</span>
                <div className="min-w-0"><h3 className="text-lg font-extrabold truncate">{party?.name || ''}</h3>
                    <p className="text-xs text-gray-400 mt-0.5 truncate">{`Statement of account${sub ? ` · ${sub}` : ''}${branch ? ` · branch ${branch}` : ''}`}</p></div>
            </div>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="flex flex-wrap items-end gap-2 py-3">
            <div><label className="ui-label" htmlFor="stFrom">From</label><input id="stFrom" type="date" className="field" value={from} max={to} onChange={e => setFrom(e.target.value)} /></div>
            <div><label className="ui-label" htmlFor="stTo">To</label><input id="stTo" type="date" className="field" value={to} min={from} onChange={e => setTo(e.target.value)} /></div>
            <button type="button" id="stShow" className="btn btn-dark" disabled={busy} onClick={() => load()}><Icon name="refresh" />{busy ? 'Loading…' : 'Show'}</button>
            <span className="flex-1"></span>
            <button type="button" id="stCsv" className="btn btn-light" disabled={!d || busy} onClick={exportCsv}><Icon name="download" />Excel (CSV)</button>
            <button type="button" id="stPrint" className="btn btn-light" disabled={!d || busy} onClick={print}><Icon name="receipt" />Print / PDF</button>
        </div>
        {err && <p className="text-sm font-bold text-coral-600 py-3">{err}</p>}
        {!err && !d && <p className="text-sm text-gray-400 py-6 text-center">Loading…</p>}
        {d && !d.currencies.length && <p className="text-sm text-gray-400 py-6 text-center">Nothing billed or paid in this period.</p>}
        {d && d.currencies.map(c => {
            const due = owes(c.closing), days = due ? daysSince(c.oldest_unpaid) : null, pct = pctPaid(c);
            const tone = due ? 'text-[#B4442F]' : 'text-emerald-700';
            return <section key={c.currency} className="mb-6" data-statement={c.currency}>
                <div data-balance className={`rounded-2xl border px-5 py-4 flex flex-wrap items-center justify-between gap-4 ${due ? 'bg-[#FDF0ED] border-[#F5C9BF]' : 'bg-emerald-50 border-emerald-100'}`}>
                    <div className={tone}>
                        <p className="text-xs font-bold">{balanceTitle(c)}</p>
                        <p className="text-3xl font-extrabold money leading-tight mt-0.5">{`${c.currency} ${n3(Math.abs(c.closing))}`}</p>
                        <p className="text-xs mt-0.5">{`on ${dLong(d.to)}${days != null ? ` · oldest unpaid bill ${days} day${days === 1 ? '' : 's'}` : ''}`}</p>
                    </div>
                    <div className={`flex-1 min-w-[12rem] max-w-xs ${tone}`}>
                        <div className="flex justify-between text-[11px] mb-1"><span>{`Paid ${n3(c.paid)}`}</span><span>{`of ${n3(c.billed)} billed`}</span></div>
                        <div className="h-2 rounded-full bg-white overflow-hidden"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} /></div>
                        <p className="text-[11px] text-right mt-1">{`${pct}% of this period's bills paid`}</p>
                    </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 my-3">
                    {([['Opening balance', n3(c.opening), ''], ['Billed', `+ ${n3(c.billed)}`, ''], ['Paid', `− ${n3(c.paid)}`, 'text-emerald-600'], ['Closing balance', n3(c.closing), due ? 'text-[#D55C48]' : 'text-emerald-600']] as const).map(([k, v, cls]) =>
                        <div key={k} className="bg-[#F8F8FA] rounded-xl px-3 py-2.5"><p className="text-[11px] text-gray-400">{k}</p><p className={`text-base font-extrabold money ${cls}`}>{v}</p></div>)}
                </div>
                <div className="table-wrap overflow-x-auto rounded-2xl border border-gray-100">
                    <table className="w-full text-xs">
                        <thead className="bg-[#F8F8FA] text-[10px] uppercase text-gray-400"><tr><th className="p-2 pl-3 text-left">Date</th><th className="p-2 text-left">Type</th><th className="p-2 text-left">Details</th><th className="p-2 text-right">Billed</th><th className="p-2 text-right">Paid</th><th className="p-2 pr-3 text-right">Balance</th></tr></thead>
                        <tbody className="divide-y divide-gray-100">
                            <tr className="bg-[#FCFCFD] text-gray-500"><td className="p-2 pl-3 whitespace-nowrap" data-label="Date">{dmy(d.from)}</td><td className="p-2" colSpan={2} data-label="">Opening balance</td><td className="p-2"></td><td className="p-2"></td><td className="p-2 pr-3 text-right font-bold money" data-label="Balance">{n3(c.opening)}</td></tr>
                            {c.lines.map((l, i) => <tr key={i}>
                                <td className="p-2 pl-3 whitespace-nowrap" data-label="Date">{dmy(l.date)}</td>
                                <td className="p-2" data-label="Type"><span className={`text-[10px] font-bold px-2 py-0.5 rounded-md whitespace-nowrap ${l.kind === 'payment' ? 'bg-emerald-50 text-emerald-700' : l.kind === 'opening' ? 'bg-gray-100 text-gray-600' : 'bg-amber-50 text-amber-700'}`}>{KIND[l.kind] || l.kind}</span></td>
                                <td className="p-2" data-label="Details">{l.what}<span className="block text-[10px] text-gray-400">{[l.ref, l.their_ref && `their ref. ${l.their_ref}`, l.branch].filter(Boolean).join(' · ')}</span></td>
                                <td className="p-2 text-right money" data-label="Billed">{l.billed ? n3(l.billed) : ''}</td>
                                <td className="p-2 text-right money text-emerald-600" data-label="Paid">{l.paid ? n3(l.paid) : ''}</td>
                                <td className={`p-2 pr-3 text-right font-bold money ${l.billed ? 'text-[#D55C48]' : ''}`} data-label="Balance">{n3(l.balance)}</td></tr>)}
                            <tr className="font-extrabold"><td className="p-2 pl-3" colSpan={3} data-label="">Total for the period</td><td className="p-2 text-right money" data-label="Billed">{n3(c.billed)}</td><td className="p-2 text-right money text-emerald-600" data-label="Paid">{n3(c.paid)}</td>
                                <td className="p-2 pr-3 text-right" data-label="Balance"><span className={`money px-2 py-1 rounded-md ${due ? 'bg-[#FDF0ED] text-[#D55C48]' : 'bg-emerald-50 text-emerald-700'}`}>{n3(c.closing)}</span></td></tr>
                        </tbody>
                    </table>
                </div>
            </section>;
        })}
    </Modal>;
}
