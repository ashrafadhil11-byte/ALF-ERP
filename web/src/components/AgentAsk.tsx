// A new delivery / forwarding agent name: "Can 17TRACK track them?" Yes = choose the courier on 17TRACK, No = by hand.
//   - after a save that used a new name (lib/api.ts sends the event 'alf:new-agents'): managers get the question, staff a note
//   - from the bell: any page opened with ?agent=KEY
//   - Integrations → "How agents are tracked" (AgentList), where an answer can be changed
// Data: GET /api/agents (?key= | ?find=) · POST /api/agents
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { session } from '../lib/session';
import { toast } from '../lib/toast';
import { Icon } from './Icon';
import { Modal, useDismiss } from './Modal';

type Agent = { key: string; name: string; kind: 'delivery' | 'forwarding'; method?: '17track' | 'manual' | null; carrier_code?: number | null; carrier_name?: string | null; decided_by_name?: string | null; open?: number };
type Courier = { code: number; name: string; site?: string | null; exact?: boolean };
const canAnswer = () => session.role() !== 'staff';

export function AgentAskHost() {
    const [queue, setQueue] = useState<string[]>([]);
    const [params, setParams] = useSearchParams();
    const fromBell = params.get('agent');
    useEffect(() => {
        const on = (e: Event) => {
            const list = ((e as CustomEvent).detail || []) as Agent[];
            if (!list.length) return;
            if (canAnswer()) setQueue(q => [...new Set([...q, ...list.map(a => a.key)])]);
            else toast(true, `${list.map(a => a.name).join(', ')} is a new agent. Your manager will choose how to track it.`);
        };
        window.addEventListener('alf:new-agents', on);
        return () => window.removeEventListener('alf:new-agents', on);
    }, []);
    useEffect(() => {
        if (!fromBell) return;
        if (canAnswer()) setQueue(q => [...new Set([...q, fromBell])]);
        setParams(p => { p.delete('agent'); return p; }, { replace: true });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fromBell]);
    return queue[0] ? <AgentQuestion key={queue[0]} id={queue[0]} onDone={() => setQueue(q => q.slice(1))} /> : null;
}

export function AgentQuestion({ id, onDone }: { id: string; onDone: (saved?: boolean) => void }) {
    const [data, setData] = useState<{ agent: Agent; open: number; sample: { awb: string; docket: string | null } | null } | null>(null);
    const [step, setStep] = useState<'ask' | 'courier'>('ask');
    const [find, setFind] = useState('');
    const [list, setList] = useState<Courier[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [code, setCode] = useState<number | null>(null);
    const [busy, setBusy] = useState(false);
    const seq = useRef(0);
    const done = useRef(onDone); done.current = onDone;

    useEffect(() => {
        api(`/api/agents?key=${encodeURIComponent(id)}`).then(d => { setData(d); setFind(d.agent.carrier_name || d.agent.name); }).catch(e => { toast(false, (e as Error).message); done.current(); });
    }, [id]);
    const look = useCallback(async (q: string) => {
        const n = ++seq.current;
        if (!q.trim()) { setList([]); setCode(null); return; }
        const r = await api<{ couriers: Courier[]; failed?: boolean }>(`/api/agents?find=${encodeURIComponent(q.trim())}`).catch(() => ({ couriers: [], failed: true }));
        if (n !== seq.current) return;
        setList(r.couriers); setFailed(Boolean(r.failed)); setCode(r.couriers.find(c => c.exact)?.code ?? null);
    }, []);
    useEffect(() => {
        if (step !== 'courier') return;
        const t = setTimeout(() => look(find), list ? 300 : 0);
        return () => clearTimeout(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [step, find]);

    const save = async (method: '17track' | 'manual') => {
        if (busy || !data) return;
        setBusy(true);
        try {
            const { agent } = await api('/api/agents', { method: 'POST', body: { key: id, method, carrier_code: method === '17track' ? code : null } });
            toast(true, method === 'manual' ? `${agent.name}: updated by hand.` : `${agent.name}: tracked with 17TRACK. The first updates can take up to 30 minutes.`);
            onDone(true);
        } catch (e) { toast(false, (e as Error).message); setBusy(false); }
    };
    if (!data) return null;
    const { agent, open, sample } = data;
    const own = sample?.docket && sample.docket.toUpperCase() === sample.awb.toUpperCase();
    const line = 'flex items-center gap-3 w-full min-h-[48px] px-3 py-1.5 rounded-xl text-left';

    return <Modal id="agentAsk" open onClose={() => onDone()} panelClassName="max-w-md" labelledBy="agentAskTitle">
        {step === 'ask' ? <>
            <Head title={agent.method ? `How is ${agent.name} tracked?` : `Can 17TRACK track ${agent.name}?`}
                sub={agent.method ? 'The answer counts for every branch.' : `This is a new ${agent.kind} agent. The answer counts for every branch.`} />
            {sample && <dl className="mt-5 text-[13px] grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5">
                <dt className="text-[#5F6675]">Shipment</dt><dd className="font-bold tabular-nums">{sample.awb}{open > 1 && <span className="font-semibold text-[#5F6675]">{` and ${open - 1} more`}</span>}</dd>
                <dt className="text-[#5F6675]">Their number</dt><dd className="font-bold break-all">{sample.docket || 'Not entered'}</dd></dl>}
            {own && <p className="mt-3 text-[13px] text-[#8A4B08] bg-[#FFF7E8] rounded-xl px-3.5 py-2.5">That is our own AWB. 17TRACK needs the tracking number the agent gave.</p>}
            <div className="grid gap-2 mt-6">
                <button type="button" data-answer="17track" disabled={busy} onClick={() => setStep('courier')} className="btn btn-dark !justify-start !text-left !h-auto !py-3.5 !px-5 !rounded-2xl"><span><b className="block text-[14px]">Yes, use 17TRACK</b><span className="block text-[12px] font-medium text-[#C5CAD4] mt-0.5">Updates come by themselves</span></span></button>
                <button type="button" data-answer="manual" disabled={busy} onClick={() => save('manual')} className="btn btn-light !justify-start !text-left !h-auto !py-3.5 !px-5 !rounded-2xl"><span><b className="block text-[14px]">No, update by hand</b><span className="block text-[12px] font-medium text-[#5F6675] mt-0.5">They have no tracking page</span></span></button>
            </div>
        </> : <>
            <Head title={`Which courier is ${agent.name}?`} sub="Choose its name in 17TRACK's list." />
            <input type="search" aria-label="Search 17TRACK's couriers" className="field mt-5" value={find} onChange={e => setFind(e.target.value)} placeholder="Courier name" autoComplete="off" />
            <div role="radiogroup" aria-label="Courier" className="mt-2 min-h-[150px] max-h-[290px] overflow-y-auto custom-scrollbar">
                {list === null ? <p className="py-6 text-center text-[13px] text-[#5F6675]">Looking…</p> : <>
                    {list.map(c => <button key={c.code} type="button" role="radio" aria-checked={code === c.code} data-courier={c.code} onClick={() => setCode(c.code)} className={`${line} ${code === c.code ? 'bg-[#F1F2F4]' : 'hover:bg-[#F8F8FA]'}`}>
                        <span className="flex-1 min-w-0"><b className="block text-[13px] truncate">{c.name}</b>{c.site && <span className="block text-[12px] text-[#5F6675] truncate">{c.site}</span>}</span>{code === c.code && <Icon name="check" cls="w-4 h-4 text-[#D55C48] flex-none" />}</button>)}
                    {!list.length && <p className="px-3 pt-4 pb-2 text-[13px] text-[#5F6675]">{failed ? "17TRACK's list did not open. Try again later, or let 17TRACK find the courier." : 'No courier with this name. Try part of the name.'}</p>}
                    <button type="button" role="radio" aria-checked={code === null} onClick={() => setCode(null)} className={`${line} ${code === null ? 'bg-[#F1F2F4]' : 'hover:bg-[#F8F8FA]'}`}>
                        <span className="flex-1 min-w-0"><b className="block text-[13px]">Not sure, let 17TRACK find it</b><span className="block text-[12px] text-[#5F6675]">Works for most numbers, not all</span></span>{code === null && <Icon name="check" cls="w-4 h-4 text-[#D55C48] flex-none" />}</button></>}
            </div>
            <div className="flex justify-end gap-2 mt-5">
                <button type="button" className="btn btn-light" onClick={() => setStep('ask')}>Back</button>
                <button type="button" data-save="17track" className="btn btn-dark" disabled={busy || list === null} onClick={() => save('17track')}>{busy ? 'Saving…' : 'Use 17TRACK'}</button>
            </div>
        </>}
    </Modal>;
}
function Head({ title, sub }: { title: string; sub: string }) {
    const close = useDismiss();
    return <div className="flex items-start justify-between gap-4"><div className="min-w-0"><h3 id="agentAskTitle" className="text-lg font-extrabold break-words leading-snug">{title}</h3><p className="text-[13px] text-[#5F6675] mt-1">{sub}</p></div>
        <button type="button" className="icon-btn flex-none" aria-label="Decide later" title="Decide later" onClick={close}><Icon name="x" /></button></div>;
}

/** Integrations: every agent we have no own connection to, and its answer */
export function AgentList() {
    const [list, setList] = useState<Agent[] | null>(null);
    const [edit, setEdit] = useState('');
    const load = useCallback(() => { api<{ agents: Agent[] }>('/api/agents').then(d => setList(d.agents)).catch(() => setList([])); }, []);
    useEffect(load, [load]);
    if (!list?.length) return null;
    return <section id="agentList" className="mt-8">
        <h2 className="text-[17px] font-extrabold tracking-[-.02em]">How agents are tracked</h2>
        <p className="text-[13px] text-[#5F6675] mt-0.5">SMSA, DHL, Aramex, Delhivery, Cargo Track and Al-Jazeera have their own connection and are not in this list.</p>
        <ul className="mt-3 border-t border-[#ECECF0]">{list.map(a => <li key={a.key} data-agent={a.key} className="flex items-center gap-4 py-2 border-b border-[#ECECF0]">
            <div className="flex-1 min-w-0 sm:flex sm:items-center sm:gap-4"><span className="block sm:flex-1 min-w-0"><b className="block text-[14px] truncate">{a.name}</b><span className="block text-[12px] text-[#5F6675]">{`${a.kind === 'delivery' ? 'Delivery' : 'Forwarding'} agent${a.open ? `, ${a.open} on the way` : ''}`}</span></span>
            <span className={`block sm:flex-1 min-w-0 text-[13px] break-words ${a.method ? '' : 'font-bold text-[#B5432F]'}`}>{a.method === '17track' ? `17TRACK${a.carrier_name ? `, ${a.carrier_name}` : ''}` : a.method === 'manual' ? 'By hand' : 'Waiting for an answer'}</span></div>
            <button type="button" onClick={() => setEdit(a.key)} className="min-h-[44px] px-2 text-[13px] font-bold hover:text-[#B5432F]">{a.method ? 'Change' : 'Answer'}</button></li>)}</ul>
        {edit && <AgentQuestion key={edit} id={edit} onDone={saved => { setEdit(''); if (saved) load(); }} />}
    </section>;
}
