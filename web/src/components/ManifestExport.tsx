// "Export manifest": the user picks which columns go in the file and in which order (drag, or ↑ ↓), then downloads it
// for Excel or prints it. The last choice is remembered on this device. Columns: lib/manifestColumns.ts
import { useState } from 'react';
import { Modal } from './Modal';
import { Icon } from './Icon';
import { COLUMNS, PRESETS, SEPARATORS, allColumns, cell, customCombos, download, labelOf, newCombo, saveColumns, savedColumns, setCustomCombos, setHeadings, toCsv } from '../lib/manifestColumns';
import { code39Svg } from '../lib/barcode';
import { toast } from '../lib/toast';

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function ManifestExport({ open, onClose, title, fileName, meta = [], rows }: { open: boolean; onClose: () => void; title: string; fileName: string; meta?: [string, unknown][]; rows: Record<string, any>[] }) {
    const [keys, setKeys] = useState<string[]>(savedColumns);
    const [dragging, setDragging] = useState<number | null>(null);
    // combine several fields into one column (e.g. Shipper name & ID, or address, city, state, PIN)
    const [, setVer] = useState(0);
    const [building, setBuilding] = useState(false);
    const [cName, setCName] = useState('');
    const [cParts, setCParts] = useState<string[]>([]);
    const [cSep, setCSep] = useState(', ');
    const unused = allColumns().filter(c => !keys.includes(c.key));
    function saveCombo() {
        if (cParts.length < 2) return toast(false, 'Pick at least two fields to combine.');
        const c = newCombo(cName, cParts, cSep);
        setCustomCombos([...customCombos(), c]); setKeys(k => [...k, c.key]);
        setBuilding(false); setCName(''); setCParts([]); setVer(v => v + 1);
    }
    const dropCombo = (key: string) => { setCustomCombos(customCombos().filter(c => c.key !== key)); setKeys(k => k.filter(x => x !== key)); setVer(v => v + 1); };
    const move = (from: number, to: number) => setKeys(k => { if (to < 0 || to >= k.length) return k; const n = [...k]; const [x] = n.splice(from, 1); n.splice(to, 0, x); return n; });

    function exportCsv() {
        if (!keys.length) return toast(false, 'Choose at least one column.');
        saveColumns(keys);
        download(`${fileName}.csv`, toCsv(rows, keys));
        toast(true, `${rows.length} shipment(s) exported.`);
    }
    function print() {
        if (!keys.length) return toast(false, 'Choose at least one column.');
        saveColumns(keys);
        const w = window.open('', '_blank'); if (!w) return toast(false, 'Allow pop-ups to print.');
        w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
            body{font-family:Arial,sans-serif;margin:24px;color:#111;font-size:11px}h1{font-size:17px;margin:0 0 4px}.meta{display:flex;flex-wrap:wrap;gap:6px 22px;margin:10px 0 14px}
            .meta b{display:block;font-size:9px;color:#666;text-transform:uppercase}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:5px;text-align:left;vertical-align:top}
            th{background:${keys.includes('barcode') ? '#FFF200' : '#f3f3f3'};font-size:10px;text-align:center}td.bc{text-align:center;vertical-align:middle;white-space:nowrap}td.bc svg{height:46px;width:auto}
            tr{page-break-inside:avoid}@page{size:landscape;margin:12mm}</style></head><body>
            <h1>${esc(title)}</h1><div style="color:#666">Al-Farha Cargo · printed ${esc(new Date().toLocaleString())} · ${rows.length} shipment(s)</div>
            <div class="meta">${meta.filter(([, v]) => v).map(([k, v]) => `<div><b>${esc(k)}</b>${esc(v)}</div>`).join('')}</div>
            <table><thead><tr><th>#</th>${keys.map(k => `<th>${esc(labelOf(k))}</th>`).join('')}</tr></thead>
            <tbody>${rows.map((r, i) => `<tr><td>${i + 1}</td>${keys.map(k => k === 'barcode'
                ? `<td class="bc">${code39Svg(r.awb)}</td>`   // a real, scannable Code 39 barcode of the AWB
                : `<td>${esc(cell(r, k)).replace(/\n/g, '<br>')}</td>`).join('')}</tr>`).join('')}</tbody></table></body></html>`);
        w.document.close();
        w.onload = () => setTimeout(() => w.print(), 300);
    }

    return <Modal id="manifestExport" open={open} onClose={onClose} panelClassName="max-w-3xl">
        <div className="flex justify-between items-start pb-4 border-b border-gray-100 gap-4">
            <div><h3 className="text-lg font-extrabold">Export manifest</h3><p className="text-xs text-gray-400 mt-0.5">{`${title} · ${rows.length} shipment(s). Pick the columns and put them in the order you want.`}</p></div>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="flex flex-wrap items-center gap-2 py-3">
            <span className="text-[11px] font-extrabold text-gray-400 uppercase tracking-wider mr-1">Start from</span>
            {PRESETS.map(([name, k, h]) => <button key={name} type="button" data-preset={name} className={`btn btn-sm ${h ? 'btn-dark' : 'btn-light'}`} onClick={() => { setHeadings(h); setKeys(k); }}>{name}</button>)}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <section>
                <p className="sd-label mb-2">{`Columns in your file · ${keys.length}`}</p>
                <ol id="mxChosen" className="space-y-1 max-h-[46vh] overflow-y-auto custom-scrollbar pr-1">
                    {keys.map((k, i) => <li key={k} data-col={k} draggable onDragStart={() => setDragging(i)} onDragEnd={() => setDragging(null)}
                        onDragOver={e => { e.preventDefault(); if (dragging !== null && dragging !== i) { move(dragging, i); setDragging(i); } }}
                        className={`flex items-center gap-2 bg-[#F8F8FA] rounded-xl px-2.5 py-1.5 cursor-grab ${dragging === i ? 'ring-2 ring-[#E86D58]' : ''}`}>
                        <span className="text-gray-300 select-none" aria-hidden>⋮⋮</span>
                        <span className="w-5 text-[10px] font-extrabold text-gray-400">{i + 1}</span>
                        <span className="flex-1 text-xs font-bold">{labelOf(k)}</span>
                        <button type="button" className="icon-btn !w-7 !h-7" aria-label={`Move ${labelOf(k)} up`} disabled={i === 0} onClick={() => move(i, i - 1)}><Icon name="chevUp" cls="w-3.5 h-3.5" /></button>
                        <button type="button" className="icon-btn !w-7 !h-7" aria-label={`Move ${labelOf(k)} down`} disabled={i === keys.length - 1} onClick={() => move(i, i + 1)}><Icon name="chevDown" cls="w-3.5 h-3.5" /></button>
                        <button type="button" className="icon-btn !w-7 !h-7" aria-label={`Remove ${labelOf(k)}`} onClick={() => setKeys(x => x.filter(y => y !== k))}><Icon name="x" cls="w-3.5 h-3.5" /></button>
                    </li>)}
                    {!keys.length && <li className="text-xs text-gray-400 py-4 text-center">Tap a column on the right to add it.</li>}
                </ol>
            </section>
            <section>
                <p className="sd-label mb-2">Add a column</p>
                <div id="mxMore" className="flex flex-wrap gap-1.5">
                    {unused.map(c => <span key={c.key} className="inline-flex">
                        <button type="button" data-add={c.key} className={`btn btn-light btn-sm ${'combo' in c ? '!bg-[#FFF5F3]' : ''}`} onClick={() => setKeys(k => [...k, c.key])}><Icon name="plus" cls="w-3 h-3" />{c.label}</button>
                        {customCombos().some(x => x.key === c.key) && <button type="button" className="icon-btn !w-6 !h-6 -ml-1" aria-label={`Delete ${c.label}`} title="Delete this combined column" onClick={() => dropCombo(c.key)}><Icon name="x" cls="w-3 h-3" /></button>}
                    </span>)}
                    {!unused.length && <p className="text-xs text-gray-400">All columns are in.</p>}
                </div>
                {!building ? <button type="button" id="mxCombine" className="btn btn-dark btn-sm mt-3" onClick={() => setBuilding(true)}><Icon name="layers" cls="w-3.5 h-3.5" />Combine fields in one column</button>
                    : <div id="mxBuilder" className="mt-3 border border-gray-200 rounded-2xl p-3 space-y-2.5">
                        <input className="field !py-2 text-xs" placeholder="Column name, e.g. Shipper & ID" value={cName} maxLength={60} onChange={e => setCName(e.target.value)} aria-label="Combined column name" />
                        <div className="flex flex-wrap gap-1 min-h-[28px] bg-[#F8F8FA] rounded-xl p-1.5" aria-label="Fields in this column">
                            {cParts.length ? cParts.map((k, i) => <span key={k} className="inline-flex items-center gap-1 bg-white rounded-lg px-2 py-1 text-[11px] font-bold">{`${i + 1}. ${labelOf(k)}`}
                                <button type="button" aria-label={`Remove ${labelOf(k)}`} onClick={() => setCParts(x => x.filter(y => y !== k))}><Icon name="x" cls="w-3 h-3" /></button></span>)
                                : <span className="text-[11px] text-gray-400 px-1">Tap the fields below, in the order you want them</span>}
                        </div>
                        <div className="flex flex-wrap gap-1">{COLUMNS.filter(c => !cParts.includes(c.key)).map(c => <button key={c.key} type="button" data-part={c.key} className="rounded-lg bg-[#F8F8FA] hover:bg-gray-200 px-2 py-1 text-[11px] font-bold text-gray-600" onClick={() => setCParts(x => [...x, c.key])}>{c.label}</button>)}</div>
                        <div className="flex flex-wrap items-center gap-2">
                            <label className="text-[11px] font-bold text-gray-500" htmlFor="mxSep">Between them</label>
                            <select id="mxSep" className="field !w-auto !py-1.5 text-xs" value={cSep} onChange={e => setCSep(e.target.value)}>{SEPARATORS.map(([v, l]) => <option key={l} value={v}>{l}</option>)}</select>
                            {rows[0] && cParts.length > 1 && <span className="text-[11px] text-gray-500 truncate max-w-full">{`e.g. ${cParts.map(k => cell(rows[0], k)).filter(Boolean).join(cSep === '\n' ? ' ⏎ ' : cSep)}`}</span>}
                        </div>
                        <div className="flex justify-end gap-2"><button type="button" className="btn btn-light btn-sm" onClick={() => setBuilding(false)}>Cancel</button><button type="button" id="mxComboSave" className="btn btn-coral btn-sm" onClick={saveCombo}><Icon name="check" />Add column</button></div>
                    </div>}
                {rows.length > 0 && keys.length > 0 && <div className="mt-4">
                    <p className="sd-label mb-2">Preview</p>
                    <div className="overflow-x-auto custom-scrollbar border border-gray-100 rounded-xl"><table className="text-[10px] whitespace-nowrap"><thead><tr>{keys.map(k => <th key={k} className="px-2 py-1.5 text-left bg-[#F8F8FA]">{labelOf(k)}</th>)}</tr></thead>
                        <tbody>{rows.slice(0, 3).map((r, i) => <tr key={i}>{keys.map(k => <td key={k} className="px-2 py-1 border-t border-gray-100 max-w-[160px] truncate">{cell(r, k) || '—'}</td>)}</tr>)}</tbody></table></div>
                </div>}
            </section>
        </div>
        <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-4 mt-4 border-t border-gray-100">
            <button type="button" className="btn btn-light" onClick={print}><Icon name="clipboard" />Print</button>
            <button type="button" id="mxCsv" className="btn btn-coral" onClick={exportCsv}><Icon name="download" />Download for Excel</button>
        </div>
    </Modal>;
}
