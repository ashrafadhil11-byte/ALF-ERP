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
type Cur = { currency: string; opening: number; billed: number; paid: number; closing: number; lines: Line[] };
type Statement = { party: { id: number; name: string; kind?: string; phone?: string; email?: string; address?: string; city?: string; country?: string; tax_no?: string }; branch: string | null; from: string; to: string; currencies: Cur[] };

const n3 = (v: number) => (+v || 0).toFixed(3);
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const dmy = (d: string) => (d ? d.split('-').reverse().join('-') : '');
const KIND: Record<string, string> = { bill: 'Bill', purchase: 'Purchase', payment: 'Payment', opening: 'Opening' };
/** positive: we owe them · negative: they owe us (paid in advance) */
const owe = (v: number) => (v > 0.0005 ? 'we owe' : v < -0.0005 ? 'paid in advance' : 'settled');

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
            .close{margin-top:6px;font-size:12px;font-weight:bold;text-align:right}@page{margin:12mm}</style></head><body>
            <div class="top"><div><h1>Statement of account</h1><div style="font-size:14px;font-weight:bold;margin-top:4px">${esc(p.name)}</div>
            ${contact.map(c => `<div class="muted">${esc(c)}</div>`).join('')}</div>
            <div style="text-align:right"><b>Al-Farha Cargo</b><div class="muted">${esc(scopeText(d))}</div><div class="muted">Printed ${esc(new Date().toLocaleString('en-GB'))}</div></div></div>
            ${d.currencies.length ? d.currencies.map(c => `<h2>${esc(c.currency)}</h2><table><thead><tr><th>Date</th><th>Type</th><th>Our ref.</th><th>Their ref.</th><th>Branch</th><th>Details</th><th class="n">Billed</th><th class="n">Paid</th><th class="n">Balance</th></tr></thead><tbody>
                <tr><td>${esc(dmy(d.from))}</td><td></td><td></td><td></td><td></td><td>Opening balance</td><td></td><td></td><td class="n">${n3(c.opening)}</td></tr>
                ${c.lines.map(l => `<tr><td>${esc(dmy(l.date))}</td><td>${esc(KIND[l.kind] || l.kind)}</td><td>${esc(l.ref)}</td><td>${esc(l.their_ref)}</td><td>${esc(l.branch)}</td><td>${esc(l.what)}</td><td class="n">${l.billed ? n3(l.billed) : ''}</td><td class="n">${l.paid ? n3(l.paid) : ''}</td><td class="n">${n3(l.balance)}</td></tr>`).join('')}
                <tr class="sum"><td colspan="6">Total</td><td class="n">${n3(c.billed)}</td><td class="n">${n3(c.paid)}</td><td class="n">${n3(c.closing)}</td></tr></tbody></table>
                <div class="close">Closing balance ${esc(c.currency)} ${n3(c.closing)} (${owe(c.closing)})</div>`).join('') : '<p class="muted">Nothing billed or paid in this period.</p>'}
            </body></html>`);
        w.document.close();
        w.onload = () => setTimeout(() => w.print(), 300);
    }

    return <Modal id="partyStatement" open={Boolean(party)} onClose={onClose} panelClassName="max-w-4xl">
        <div className="flex justify-between items-start pb-4 border-b border-gray-100 gap-4">
            <div className="min-w-0"><h3 className="text-lg font-extrabold truncate">{`Statement · ${party?.name || ''}`}</h3>
                <p className="text-xs text-gray-400 mt-0.5">{`What we were billed and what we paid${branch ? ` · branch ${branch}` : ''}. Balance = what we owe them.`}</p></div>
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
        {d && d.currencies.map(c => <section key={c.currency} className="mb-4" data-statement={c.currency}>
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                <p className="text-sm font-extrabold">{c.currency}</p>
                <p className="text-xs text-gray-500">{'Opening '}<b className="money">{n3(c.opening)}</b>{' · billed '}<b className="money">{n3(c.billed)}</b>{' · paid '}<b className="money">{n3(c.paid)}</b>{' · closing '}
                    <b className={`money ${c.closing > 0.0005 ? 'text-[#D55C48]' : 'text-emerald-600'}`}>{`${n3(c.closing)} (${owe(c.closing)})`}</b></p>
            </div>
            <div className="table-wrap overflow-x-auto rounded-2xl border border-gray-100">
                <table className="w-full text-xs">
                    <thead className="bg-[#F8F8FA] text-[10px] uppercase text-gray-400"><tr><th className="p-2 pl-3 text-left">Date</th><th className="p-2 text-left">Type</th><th className="p-2 text-left">Ref.</th><th className="p-2 text-left">Details</th><th className="p-2 text-right">Billed</th><th className="p-2 text-right">Paid</th><th className="p-2 pr-3 text-right">Balance</th></tr></thead>
                    <tbody className="divide-y divide-gray-100">
                        <tr className="text-gray-500"><td className="p-2 pl-3" data-label="Date">{dmy(d.from)}</td><td className="p-2" colSpan={3} data-label="">Opening balance</td><td className="p-2"></td><td className="p-2"></td><td className="p-2 pr-3 text-right font-bold money" data-label="Balance">{n3(c.opening)}</td></tr>
                        {c.lines.map((l, i) => <tr key={i}>
                            <td className="p-2 pl-3 whitespace-nowrap" data-label="Date">{dmy(l.date)}</td>
                            <td className="p-2" data-label="Type"><span className={`pill-tag ${l.kind === 'payment' ? 'pill-gray' : l.kind === 'opening' ? 'pill-coral' : 'pill-dark'}`}>{KIND[l.kind] || l.kind}</span></td>
                            <td className="p-2 font-mono whitespace-nowrap" data-label="Ref.">{l.ref}{l.their_ref && <span className="block text-[10px] text-gray-400 font-sans">{`their ref. ${l.their_ref}`}</span>}</td>
                            <td className="p-2" data-label="Details">{l.what}{l.branch && <span className="block text-[10px] text-gray-400">{l.branch}</span>}</td>
                            <td className="p-2 text-right money" data-label="Billed">{l.billed ? n3(l.billed) : ''}</td>
                            <td className="p-2 text-right money" data-label="Paid">{l.paid ? n3(l.paid) : ''}</td>
                            <td className="p-2 pr-3 text-right font-bold money" data-label="Balance">{n3(l.balance)}</td></tr>)}
                    </tbody>
                </table>
            </div>
        </section>)}
    </Modal>;
}
