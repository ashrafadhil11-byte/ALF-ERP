// What was sent out lately (or every sending of one shipment), to put a mistake back in stock.
import { useEffect, useState } from 'react';
import { Icon } from '../Icon';
import { Modal } from '../Modal';
import { api } from '../../lib/api';
import { confirm } from '../../lib/dialogs';
import { toast } from '../../lib/toast';

type Sent = { id: number; branch_code?: string; kind: string; agent?: string | null; mawb?: string | null; out_at: string; created_by_name?: string | null; items: { awb: string; consignee?: string; pieces: number[]; back_at?: string | null; current_status?: string }[] };
const when = (v: string) => new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** `find`: null = closed, '' = the last 30 days, an AWB = only that shipment. `nameOf`: given when every branch is shown */
export function SentList({ find, branch, nameOf, onClose, onBack }: { find: string | null; branch: string; nameOf?: (code: string) => string; onClose: () => void; onBack: () => void }) {
    const [list, setList] = useState<Sent[] | null>(null);
    const [error, setError] = useState('');
    const [n, reload] = useState(0);
    useEffect(() => {
        if (find === null) return;
        let old = false;
        setList(null); setError('');
        api<{ sent: Sent[] }>('/api/stock?' + new URLSearchParams({ view: 'sent', branch, ...(find ? { find } : {}) })).then(d => { if (!old) setList(d.sent); }, e => { if (!old) setError((e as Error).message); });
        return () => { old = true; };
    }, [find, branch, n]);
    const back = async (s: Sent, awb: string) => {
        if (!await confirm({ title: `Put ${awb} back in stock?`, message: 'It was not really sent out. It gets the status it had before.', confirmText: 'Put back' })) return;
        try { await api('/api/stock', { method: 'POST', body: { action: 'put_back', id: s.id, awb } }); toast(true, `${awb} is in stock again.`); if (find) onClose(); else reload(x => x + 1); onBack(); }
        catch (e) { toast(false, (e as Error).message); }
    };
    const rows = (list || []).flatMap(s => s.items.map(i => ({ s, i })));
    return <Modal id="sentModal" open={find !== null} onClose={onClose} panelClassName="max-w-xl" labelledBy="sentTitle">
        <div data-nodirty>
            <div className="flex items-start justify-between gap-3"><div><h3 id="sentTitle" className="text-lg font-extrabold">{find ? `${find} is not in stock` : 'Sent out lately'}</h3>
                <p className="text-[12px] text-[#5F6675]">{find ? (nameOf ? 'When it was sent out' : 'When it was sent out from here') : 'The last 30 days. Put back anything sent out by mistake.'}</p></div>
                <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button></div>
            <ul className="mt-3 max-h-[60vh] overflow-y-auto custom-scrollbar" aria-busy={!list && !error}>
                {rows.map(({ s, i }) => <li key={`${s.id}-${i.awb}`} data-sent={i.awb} className="flex items-center gap-3 border-b border-[#ECECF0] py-2.5">
                    <div className="flex-1 min-w-0"><b className="block text-[16px] font-extrabold tabular-nums tracking-[-.01em]">{i.awb}</b>
                        <span className="block text-[12px] text-[#5F6675] break-words">{[when(s.out_at), nameOf && s.branch_code && `from ${nameOf(s.branch_code)}`, s.kind === 'agent' ? s.agent : 'Ourselves', s.mawb && `load ${s.mawb}`, s.created_by_name && `by ${s.created_by_name}`].filter(Boolean).join(', ')}</span></div>
                    {i.back_at ? <span className="text-[12px] text-[#5F6675] flex-none">Back in stock</span>
                        : <button type="button" onClick={() => back(s, i.awb)} className="btn btn-light flex-none">Put back</button>}</li>)}
                {!rows.length && <li className="py-12 text-center text-[13px] text-[#5F6675]">{error || (!list ? 'Loading…' : find ? (nameOf ? 'It was never sent out. Check the number.' : 'It was never sent out from here. Check the number or the branch.') : 'Nothing was sent out yet.')}</li>}
            </ul>
        </div>
    </Modal>;
}
