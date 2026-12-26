// Print for one or more ticked shipments: labels, invoices or receipts, all in one print window (lib/printMany.ts).
import { useEffect, useState } from 'react';
import { Icon } from '../Icon';
import { Modal } from '../Modal';
import { labelStyle, type LabelStyle } from '../../lib/printDocs';
import { printMany, type InvoiceSet, type PrintDoc } from '../../lib/printMany';
import { boxesOf, plural, type Row } from '../../lib/shipmentRows';
import { toast } from '../../lib/toast';

const DOCS: Record<PrintDoc, { name: string; word: string; heading: string; sizes: [LabelStyle | InvoiceSet, string, string][] }> = {
    labels: { name: 'Labels', word: 'label', heading: 'Size', sizes: [['tag', 'Tag', '100 × 150 mm'], ['stub', 'Stub', '100 × 150 mm'], ['mini', 'Small', '50 × 25 mm']] },
    invoices: { name: 'Invoices', word: 'page', heading: 'Copies', sizes: [['set', 'Customer + office', '2 pages each'], ['sheet', 'Customer', 'Pre-printed sheet'], ['pdf', 'Customer, colour', 'Plain A4'], ['office', 'Office', 'Plain A4']] },
    receipts: { name: 'Receipts', word: 'receipt', heading: 'Size', sizes: [['tag', 'Receipt', '80 mm roll']] }
};

export function PrintManyModal({ ask, onClose }: { ask: { doc: PrintDoc; rows: Row[] } | null; onClose: () => void }) {
    const [doc, setDoc] = useState<PrintDoc>('labels'), [size, setSize] = useState<LabelStyle | InvoiceSet>('tag'), [rows, setRows] = useState<Row[]>([]);
    const pick = (d: PrintDoc) => { setDoc(d); setSize(d === 'labels' ? labelStyle() : DOCS[d].sizes[0][0]); };
    useEffect(() => { if (ask) { setRows(ask.rows); pick(ask.doc); } }, [ask]);
    const D = DOCS[doc], count = doc === 'labels' ? boxesOf(rows) : rows.length * (size === 'set' ? 2 : 1), first = rows[0];
    const print = () => { if (printMany(rows.map(r => r.awb), doc, size)) onClose(); else toast(false, 'Allow pop-ups to print.'); };
    const grey = 'text-[#5F6675]';
    return (
        <Modal id="printMany" open={Boolean(ask)} onClose={onClose} panelClassName="max-w-[760px]" labelledBy="printManyTitle">
            <div className="flex items-center justify-between gap-3"><h2 id="printManyTitle" className="text-[24px] font-extrabold tracking-tight">Print</h2><button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button></div>
            <div className="flex gap-6 mt-1 mb-4" role="group" aria-label="What to print">{(Object.keys(DOCS) as PrintDoc[]).map(d => <button key={d} type="button" data-doc={d} aria-pressed={doc === d} onClick={() => pick(d)} className={`py-2 text-[14px] font-bold border-b-[3px] ${doc === d ? 'border-coral-500 text-[#111827]' : `border-transparent hover:text-[#111827] ${grey}`}`}>{DOCS[d].name}</button>)}</div>
            <div className="grid grid-cols-[minmax(0,1fr)_260px] gap-6 min-h-0 overflow-hidden">
                <div className="min-w-0 flex flex-col overflow-hidden">
                    <p className={`text-[12px] font-bold mb-2 ${grey}`}>{D.heading}</p>
                    <div className="grid grid-cols-3 gap-2" role="group" aria-label={D.heading}>{D.sizes.map(([k, t, note]) => <button key={k} type="button" data-size={k} aria-pressed={size === k} onClick={() => setSize(k)} className={`text-left rounded-2xl px-3.5 py-2.5 min-h-[56px] ${size === k ? 'bg-[#111827] text-white' : 'bg-[#F7F6F9] hover:bg-[#ECEAF0]'}`}><b className="block text-[13px]">{t}</b><span className={`text-[12px] ${size === k ? 'text-[#C5CAD4]' : grey}`}>{note}</span></button>)}</div>
                    <p className={`text-[12px] font-bold mt-4 mb-1 ${grey}`}>{plural(rows.length, 'shipment')}</p>
                    <ul className="overflow-y-auto custom-scrollbar max-h-[34vh] text-[13px]">{rows.map(r => <li key={r.awb} className="flex items-center gap-3 min-h-[44px] border-t border-[#ECECF0]"><b className="whitespace-nowrap">{r.awb}</b><span className={`truncate flex-1 ${grey}`}>{[r.consignee, r.dest_city || r.dest_country].filter(Boolean).join(', ')}</span>
                        {doc === 'labels' && <span className="whitespace-nowrap tabular-nums font-semibold">{plural(Number(r.pieces) || 1, 'box', 'boxes')}</span>}
                        {rows.length > 1 && <button type="button" aria-label={`Leave out ${r.awb}`} title="Leave out" onClick={() => setRows(rows.filter(x => x !== r))} className={`grid place-items-center w-9 h-9 rounded-full hover:bg-[#ECEAF0] flex-none ${grey}`}><Icon name="x" cls="w-4 h-4" /></button>}</li>)}</ul>
                </div>
                <div className="bg-[#F7F6F9] rounded-[22px] p-4 flex flex-col items-center justify-center gap-3 min-h-[300px]" aria-hidden="true">{first && <Sample doc={doc} size={size} r={first} />}<span className={`text-[12px] ${grey}`}>Example only</span></div>
            </div>
            <div className="flex justify-end gap-2.5 mt-5"><button type="button" className="btn btn-light" onClick={onClose}>Cancel</button><button type="button" data-print-go className="btn btn-coral" disabled={!rows.length} onClick={print}><Icon name="barcode" />{`Print ${plural(count, D.word)}`}</button></div>
        </Modal>
    );
}

function Sample({ doc, size, r }: { doc: PrintDoc; size: LabelStyle | InvoiceSet; r: Row }) {
    const bars = { background: 'repeating-linear-gradient(90deg,#111 0 2px,#fff 2px 4px,#111 4px 5px,#fff 5px 9px,#111 9px 12px,#fff 12px 14px)' }, to = r.dest_city || r.dest_country || '—';
    if (doc === 'labels' && size === 'mini') return <div className="w-[206px] h-[103px] bg-white border border-[#D9D6E0] rounded p-2.5 flex flex-col gap-1 text-[10px]"><p className="flex justify-between font-extrabold"><span>AL-FARHA CARGO</span><span className="truncate max-w-[80px]">{r.dest_country || ''}</span></p><i className="flex-1" style={bars} /><p className="flex justify-between font-bold"><span>{r.awb}</span><span>{`Box 1/${Number(r.pieces) || 1}`}</span></p></div>;
    const roll = doc === 'receipts';
    return <div className={`${roll ? 'w-[140px]' : 'w-[176px]'} h-[250px] bg-white border border-[#D9D6E0] rounded p-3.5 flex flex-col gap-1 text-[11px] overflow-hidden ${size === 'stub' ? 'border-l-[26px] border-l-[#111827]' : ''}`}>
        <p className="flex justify-between gap-2 text-[9px] font-bold border-b-[1.5px] border-[#111] pb-1.5"><span>AL-FARHA CARGO</span><span>{doc === 'labels' ? `Box 1 of ${Number(r.pieces) || 1}` : roll ? 'Receipt' : 'Invoice'}</span></p>
        <b className="text-[20px] leading-tight tracking-tight mt-2 break-words">{to}</b><span className="truncate">{r.consignee}</span><i className="h-[52px] mt-auto flex-none" style={bars} /><b>{r.awb}</b><span>{doc === 'labels' ? `${r.weight ?? '—'} kg` : r.pay ? `${r.pay.currency} ${r.pay.total.toFixed(3)}` : ''}</span></div>;
}
