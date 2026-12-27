// "Sent out": cargo leaves the branch's stock, by ourselves or with an agent. A whole load, or the shipments ticked.
// The status is a separate choice (it may stay as it is). Used by the Stock page and when a load is closed.
import { useEffect, useState } from 'react';
import { Icon } from '../Icon';
import { Modal } from '../Modal';
import { PartyPick, courierOptions } from '../fields/PartyPick';
import { api } from '../../lib/api';
import { markClean } from '../../lib/guard';
import { plural } from '../../lib/shipmentRows';
import { beep, toast } from '../../lib/toast';

export type SendLoad = { id: number; mawb: string; shipments: number; boxes: number; whole: boolean; closed?: boolean };
export type SendItem = { awb: string; boxes: number[]; boxes_total: number };
export type SendJob = { branch?: string; branchName?: string; items?: SendItem[]; load?: SendLoad };
export type SendChoices = { agents: { id?: number; name: string; city?: string | null }[]; statuses: { code: string; label: string }[] };
type Props = SendChoices & { job: SendJob | null; onClose: () => void; onDone: () => void };

const COURIERS = ['Al-Jazeera Cargo', 'Cargo Track', 'SMSA', 'Aramex', 'DHL', 'Delhivery', 'FedEx', 'UPS', 'India Post', 'Nepal Post'];
const USUAL = { self: 'DEPARTED_HUB', agent: 'HANDED_TO_AGENT' };
const localNow = () => { const d = new Date(); return new Date(+d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };

export function SendOut({ job, onClose, onDone, agents, statuses }: Props) {
    const [kind, setKind] = useState<'self' | 'agent'>('self');
    const [agent, setAgent] = useState('');
    const [docket, setDocket] = useState('');
    const [each, setEach] = useState(false);
    const [dockets, setDockets] = useState<Record<string, string>>({});
    const [code, setCode] = useState<string | null>(null);   // null = the usual one for who takes it; '' = keep
    const [at, setAt] = useState('');
    const [now, setNow] = useState('');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    useEffect(() => {
        if (!job) return;
        const t = localNow();
        setKind('self'); setAgent(''); setDocket(job.load?.mawb || ''); setEach(false); setDockets({}); setCode(null); setAt(t); setNow(t); setNote(''); setError('');
    }, [job]);

    const { items = [], load } = job || {};
    const offered = statuses.filter(s => kind === 'agent' || s.code !== 'HANDED_TO_AGENT');
    const status = code !== null && (code === '' || offered.some(s => s.code === code)) ? code : offered.some(s => s.code === USUAL[kind]) ? USUAL[kind] : '';
    const count = load ? load.shipments : items.length;
    const some = (i: SendItem) => (i.boxes.length < i.boxes_total ? `${i.awb} (${i.boxes.length} of ${i.boxes_total} boxes)` : i.awb);
    const perShipment = kind === 'agent' && each && items.length > 1;

    async function send(e: React.FormEvent) {
        e.preventDefault();
        if (busy || !job) return;
        if (kind === 'agent' && !agent.trim()) { setError('Choose the agent.'); return; }
        if (perShipment) { const none = items.find(i => !(dockets[i.awb] || '').trim()); if (none) { setError(`Enter the docket number for ${none.awb}.`); return; } }
        setBusy(true); setError('');
        try {
            const r = await api<{ shipments: number; boxes: number }>('/api/stock', { method: 'POST', body: {
                action: 'send_out', branch: job.branch, kind, code: status || undefined, at: at && at !== now ? new Date(at).toISOString() : undefined, note: note.trim() || undefined,
                ...(load ? { load: load.id } : { items: items.map(i => ({ awb: i.awb, pieces: i.boxes })) }),
                ...(kind === 'agent' ? { agent: agent.trim(), ...(perShipment ? { dockets } : { docket: docket.trim() }) } : {}) } });
            beep(true); toast(true, `${plural(r.shipments, 'shipment')} sent out, ${plural(r.boxes, 'box', 'boxes')}.`);
            markClean(document.getElementById('sendOutModal')); onDone();
        } catch (err) { setError((err as Error).message); beep(false); }
        setBusy(false);
    }

    const who = (k: 'self' | 'agent', name: string, hint: string) => <button type="button" data-kind={k} aria-pressed={kind === k} onClick={() => { setKind(k); setError(''); }}
        className={`flex-1 min-w-0 text-left border-2 rounded-[22px] px-4 py-3.5 transition-colors ${kind === k ? 'border-[#111827]' : 'border-[#ECECF0] hover:border-[#C9CCD3]'}`}>
        <b className="block text-[16px] font-extrabold tracking-[-.01em]">{name}</b><span className="block text-[12px] text-[#5F6675] leading-snug">{hint}</span></button>;

    return <Modal id="sendOutModal" open={Boolean(job)} onClose={onClose} panelClassName="max-w-xl" labelledBy="sendOutTitle">
        <form className="flex flex-col gap-4" onSubmit={send}>
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0"><h3 id="sendOutTitle" className="text-lg font-extrabold">{load ? `Send out ${load.mawb}` : `Send out ${plural(count, 'shipment')}`}</h3>
                    <p className="text-[12px] text-[#5F6675] break-words">{load ? `${plural(load.shipments, 'shipment')}, ${plural(load.boxes, 'box', 'boxes')}${load.whole ? '' : ' of your branch'}`
                        : items.slice(0, 6).map(some).join(', ') + (items.length > 6 ? ` and ${items.length - 6} more` : '')}</p></div>
                <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
            </div>
            <div role="group" aria-label="Who is taking it?"><span className="ui-label">Who is taking it?</span>
                <div className="flex gap-2.5">{who('self', 'Ourselves', 'Our own flight, truck or person')}{who('agent', 'An agent', 'Handed over to them now')}</div></div>
            {kind === 'agent' && <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="min-w-0"><label className="ui-label" htmlFor="soAgent">Agent <span className="req">*</span></label>
                    <PartyPick id="soAgent" title="Agent" placeholder="Choose or type" allowCustom value={agent} onChange={v => { setAgent(v); setError(''); }} options={courierOptions(agents, COURIERS)} /></div>
                {!perShipment && <div><label className="ui-label" htmlFor="soDocket">Docket number</label><input id="soDocket" className="field" autoComplete="off" value={docket} onChange={e => setDocket(e.target.value)} /></div>}
            </div>}
            {kind === 'agent' && items.length > 1 && <label className="flex items-center gap-2 min-h-[44px] -my-2 text-[13px] font-bold">
                <input type="checkbox" id="soEach" className="w-[18px] h-[18px] accent-[#111827]" checked={each} onChange={e => setEach(e.target.checked)} />Different docket for each shipment</label>}
            {perShipment && <ul className="flex flex-col gap-2 max-h-[30vh] overflow-y-auto custom-scrollbar">{items.map(i => <li key={i.awb} className="flex items-center gap-3"><b className="w-[110px] flex-none text-[15px] font-extrabold tabular-nums">{i.awb}</b>
                <input className="field" data-docket={i.awb} aria-label={`Docket number for ${i.awb}`} placeholder="Docket number" autoComplete="off" value={dockets[i.awb] || ''} onChange={e => setDockets(d => ({ ...d, [i.awb]: e.target.value }))} /></li>)}</ul>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="min-w-0"><label className="ui-label" htmlFor="soAt">When</label><input id="soAt" type="datetime-local" className="field" max={now} value={at} onChange={e => setAt(e.target.value)} /></div>
                <div><label className="ui-label" htmlFor="soNote">Note</label><input id="soNote" className="field" placeholder="Optional" value={note} onChange={e => setNote(e.target.value)} /></div>
            </div>
            <div><label className="ui-label" htmlFor="soStatus">Status</label>
                <select id="soStatus" className="field" value={status} onChange={e => setCode(e.target.value)}><option value="">Keep as it is</option>{offered.map(s => <option key={s.code} value={s.code}>{s.label}</option>)}</select>
                <p className="text-[12px] text-[#5F6675] mt-1.5 ml-1">Shipments further along keep their status.</p></div>
            <p className="text-[13px] font-bold">{`${count === 1 && !load ? 'It leaves' : 'They leave'} ${job?.branchName ? `the stock of ${job.branchName}` : 'the stock'} now.${load && load.whole && !load.closed ? ' The load is closed too.' : ''}`}</p>
            {error && <p role="alert" className="text-[13px] font-bold text-[#B42318]">{error}</p>}
            <div className="flex justify-end gap-2"><button type="button" className="btn btn-light" onClick={onClose}>Cancel</button>
                <button id="soSend" className="btn btn-coral max-sm:w-full max-sm:justify-center" disabled={busy}>{busy ? 'Saving…' : 'Sent out'}</button></div>
        </form>
    </Modal>;
}
