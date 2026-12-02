// "Plan a load" (head office / super admin): one MAWB / bag / container up to a weight, for one destination, from the
// boxes waiting at the chosen branches — first come first go, an AWB's boxes never split, actual weight.
// Untick what should stay, then create it and load the boxes in one go (with box numbers). Data: /api/consolidation
import { useEffect, useMemo, useState } from 'react';
import { Modal } from './Modal';
import { Icon } from './Icon';
import { api } from '../lib/api';
import { toast } from '../lib/toast';
import { MODES, KINDS, numberLabel, numberHint, type Mode, type Kind } from '../lib/loadModes';

type Cand = { awb: string; consignee?: string; dest_city?: string; booked_at: string; at_branches: string[]; boxes: number[]; boxes_total: number; weight: number; reason?: string };
type Plan = { dest: string; max_kg: number; total_kg: number; free_kg: number; shipments: number; boxes: number; picked: Cand[]; waiting: Cand[]; too_heavy: Cand[]; split: Cand[] };
type Options = { branches: { branch_code: string; branch_name: string; branch_type?: string; shipments: number }[]; destinations: { dest: string; shipments: number; kg: number }[] };

const day = (v: string) => new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });

export function LoadPlanner({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: number) => void }) {
    const [opts, setOpts] = useState<Options | null>(null);
    const [maxKg, setMaxKg] = useState('399');
    const [dest, setDest] = useState('');
    const [picked, setPicked] = useState<string[] | null>(null);    // null = all branches
    const [plan, setPlan] = useState<Plan | null>(null);
    const [drop, setDrop] = useState<Set<string>>(new Set());
    const [busy, setBusy] = useState(false);
    const [mode, setMode] = useState<Mode>('air');
    const [kind, setKind] = useState<Kind>('mawb');
    const pickMode = (m: Mode) => { setMode(m); setKind(KINDS[m][0][0]); };
    const [no, setNo] = useState('');
    const [boxStart, setBoxStart] = useState('');

    useEffect(() => {
        if (!open) return;
        setPlan(null); setDrop(new Set());
        api<Options>('/api/consolidation?view=plan_options').then(o => { setOpts(o); setDest(d => d || o.destinations[0]?.dest || ''); }).catch(e => toast(false, (e as Error).message));
    }, [open]);

    async function makePlan(e?: React.FormEvent) {
        e?.preventDefault();
        if (!dest) return toast(false, 'Choose the destination.');
        setBusy(true);
        try {
            const q = new URLSearchParams({ view: 'plan', max_kg: maxKg, dest, ...(picked ? { branches: picked.join(',') } : {}) });
            setPlan(await api<Plan>(`/api/consolidation?${q}`)); setDrop(new Set());
        } catch (err) { toast(false, (err as Error).message); }
        finally { setBusy(false); }
    }
    const chosen = useMemo(() => (plan?.picked || []).filter(p => !drop.has(p.awb)), [plan, drop]);
    const kg = Math.round(chosen.reduce((s, p) => s + p.weight, 0) * 100) / 100;
    const boxes = chosen.reduce((s, p) => s + p.boxes.length, 0);

    async function create() {
        if (!chosen.length) return toast(false, 'Nothing chosen to load.');
        if (!no.trim()) return toast(false, `Enter the ${numberLabel(kind).toLowerCase().replace('mawb', 'MAWB')}.`);
        setBusy(true);
        try {
            const r = await api<{ consolidation: { id: number; mawb: string } }>('/api/consolidation', { method: 'POST', body: { action: 'create', mode, kind, mawb: no, dest_country: plan!.dest, box_start: boxStart || undefined } });
            const add = await api<{ added: number; numbered?: number }>('/api/consolidation', { method: 'POST', body: { action: 'add', id: r.consolidation.id, awbs: chosen.map(p => p.awb), pieces: Object.fromEntries(chosen.map(p => [p.awb, p.boxes])) } });
            toast(true, `${r.consolidation.mawb}: ${add.added} shipments loaded${add.numbered ? `, boxes numbered from ${boxStart.toUpperCase()}` : ''}.`);
            onClose(); onCreated(r.consolidation.id);
        } catch (err) { toast(false, (err as Error).message); }
        finally { setBusy(false); }
    }

    const toggleBranch = (code: string) => setPicked(p => { const all = (opts?.branches || []).map(b => b.branch_code); const cur = p || all; const next = cur.includes(code) ? cur.filter(x => x !== code) : [...cur, code]; return next.length === all.length ? null : next; });
    const rest = plan ? [...plan.waiting, ...plan.split, ...plan.too_heavy] : [];

    return <Modal id="loadPlanner" open={open} onClose={onClose} panelClassName="max-w-4xl">
        <div className="flex justify-between items-start pb-4 border-b border-gray-100 gap-4">
            <div><h3 className="text-lg font-extrabold flex items-center gap-2"><Icon name="sparkles" />Plan a load</h3>
                <p className="text-xs text-gray-400 mt-0.5">First come, first go · an AWB's boxes always together · actual box weight. Farah can do this too: "plan 399 kg to India".</p></div>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto custom-scrollbar pr-1">
        <form id="lpForm" onSubmit={makePlan} className="grid grid-cols-1 md:grid-cols-[140px_1fr_auto] gap-3 items-end py-4">
            <div><label className="ui-label" htmlFor="lpMax">Max weight (kg)</label><input id="lpMax" className="field num" type="number" min="1" step="0.1" value={maxKg} onChange={e => setMaxKg(e.target.value)} /></div>
            <div><label className="ui-label" htmlFor="lpDest">Destination</label>
                <select id="lpDest" className="field" value={dest} onChange={e => setDest(e.target.value)}>
                    {!opts?.destinations.length && <option value="">No stock waiting</option>}
                    {opts?.destinations.map(d => <option key={d.dest} value={d.dest}>{`${d.dest} — ${d.shipments} shipments, ${d.kg} kg waiting`}</option>)}</select></div>
            <button type="submit" id="lpMake" className="btn btn-coral" disabled={busy || !dest}><Icon name="sparkles" />{busy && !plan ? 'Planning…' : 'Make the plan'}</button>
            <div className="md:col-span-3"><p className="ui-label">From branches</p>
                <div id="lpBranches" className="flex flex-wrap gap-1.5">
                    <button type="button" onClick={() => setPicked(null)} className={`rounded-full px-3 py-1.5 text-[11px] font-extrabold border ${!picked ? 'bg-[#111827] text-white border-[#111827]' : 'bg-white border-gray-200 text-gray-600'}`}>All branches</button>
                    {opts?.branches.filter(b => b.shipments > 0 || picked?.includes(b.branch_code)).map(b => { const on = !picked || picked.includes(b.branch_code);
                        return <button key={b.branch_code} type="button" data-branch={b.branch_code} aria-pressed={on} onClick={() => toggleBranch(b.branch_code)}
                            className={`rounded-full px-3 py-1.5 text-[11px] font-bold border ${on ? 'bg-[#FFF5F3] border-[#E86D58] text-[#D55C48]' : 'bg-white border-gray-200 text-gray-400'}`}>{`${b.branch_name} · ${b.shipments}`}</button>; })}
                </div></div>
        </form>

        {plan && <div id="lpPlan" className="space-y-4 pb-2">
            <div className="bg-[#F8F8FA] rounded-2xl p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2"><p className="font-extrabold">{`${chosen.length} shipments · ${boxes} boxes · ${kg} kg`}<span className="text-gray-400 font-bold">{` of ${plan.max_kg} kg`}</span></p>
                    <p className="text-xs font-bold text-gray-500">{`${Math.round((plan.max_kg - kg) * 100) / 100} kg free`}</p></div>
                <div className="h-2.5 rounded-full bg-white mt-2 overflow-hidden"><div className={`h-full rounded-full ${kg > plan.max_kg ? 'bg-[#D55C48]' : 'bg-emerald-500'}`} style={{ width: `${Math.min(100, kg / plan.max_kg * 100)}%` }} /></div>
            </div>
            <div className="border border-gray-100 rounded-2xl overflow-hidden"><table className="w-full text-xs">
                <thead><tr className="text-[10px] text-gray-400 uppercase text-left border-b border-gray-100"><th className="p-2.5 pl-3 w-8"></th><th className="p-2.5">AWB</th><th className="p-2.5">Receiver</th><th className="p-2.5">At</th><th className="p-2.5 text-right">Boxes</th><th className="p-2.5 text-right">Kg</th><th className="p-2.5 pr-3 text-right">Booked</th></tr></thead>
                <tbody className="divide-y divide-gray-100">{plan.picked.map(p => { const on = !drop.has(p.awb);
                    return <tr key={p.awb} data-plan-awb={p.awb} className={on ? '' : 'opacity-40'}>
                        <td className="p-2.5 pl-3"><input type="checkbox" checked={on} aria-label={`Load ${p.awb}`} onChange={() => setDrop(d => { const n = new Set(d); if (n.has(p.awb)) n.delete(p.awb); else n.add(p.awb); return n; })} /></td>
                        <td className="p-2.5 font-mono font-extrabold">{p.awb}</td><td className="p-2.5 truncate max-w-[160px]">{p.consignee || '—'}</td>
                        <td className="p-2.5">{p.at_branches.join(' / ')}</td><td className="p-2.5 text-right">{p.boxes.length}</td><td className="p-2.5 text-right tabular-nums">{p.weight}</td><td className="p-2.5 pr-3 text-right text-gray-400">{day(p.booked_at)}</td></tr>; })}
                    {!plan.picked.length && <tr><td colSpan={7} className="p-6 text-center text-gray-400">Nothing fits this load.</td></tr>}</tbody></table></div>
            {rest.length > 0 && <details className="text-xs"><summary className="cursor-pointer font-bold text-gray-500">{`Left for the next load · ${rest.length}`}</summary>
                <ul className="mt-2 space-y-1">{rest.map(p => <li key={p.awb} className="flex flex-wrap gap-x-3"><b className="font-mono">{p.awb}</b><span>{`${p.weight} kg · ${p.boxes.length} box${p.boxes.length > 1 ? 'es' : ''} · ${day(p.booked_at)}`}</span><span className="text-gray-400">{p.reason}</span></li>)}</ul></details>}
            {chosen.length > 0 && <div className="border-t border-gray-100 pt-4 space-y-3">
                <div><p className="ui-label">Shipping by</p>
                    <div id="lpMode" role="radiogroup" aria-label="Shipping by" className="grid grid-cols-3 gap-1.5 bg-[#F8F8FA] p-1.5 rounded-full max-w-sm">
                        {MODES.map(m => <button key={m.key} type="button" role="radio" aria-checked={mode === m.key} data-mode={m.key} onClick={() => pickMode(m.key)}
                            className={`py-2 rounded-full text-xs font-extrabold inline-flex items-center justify-center gap-1.5 ${mode === m.key ? 'bg-[#111827] text-white' : 'text-gray-500'}`}><Icon name={m.icon} cls="w-4 h-4" />{m.label}</button>)}
                    </div></div>
                <div className="grid grid-cols-1 sm:grid-cols-[150px_1fr_140px_auto] gap-3 items-end">
                <div><label className="ui-label" htmlFor="lpKind">Load type</label><select id="lpKind" className="field" value={kind} onChange={e => setKind(e.target.value as Kind)}>{KINDS[mode].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
                <div><label className="ui-label" htmlFor="lpNo">{numberLabel(kind)}</label><input id="lpNo" className="field font-mono uppercase" value={no} onChange={e => setNo(e.target.value)} placeholder={numberHint(kind)} /></div>
                <div><label className="ui-label" htmlFor="lpStart">Box numbers from</label><input id="lpStart" className="field font-mono uppercase" value={boxStart} maxLength={12} onChange={e => setBoxStart(e.target.value)} placeholder="401 or D1" /></div>
                <button type="button" id="lpCreate" className="btn btn-dark" disabled={busy} onClick={create}><Icon name="check" />Create &amp; load</button>
            </div></div>}
        </div>}
        </div>
    </Modal>;
}
