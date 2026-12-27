// From the Stock page: put the ticked cargo into an open load, or send it to another branch (it is on the way until they receive it).
import { useEffect, useState } from 'react';
import { Icon } from '../Icon';
import { Modal } from '../Modal';
import { PageLink } from '../PageLink';
import { api } from '../../lib/api';
import { markClean } from '../../lib/guard';
import { loadTrip, plural, type Load } from '../../lib/shipmentRows';
import { beep, toast } from '../../lib/toast';
import type { SendItem } from './SendOut';

export type MoveJob = { to: 'load' | 'branch'; branch: string; items: SendItem[] };
type Props = { job: MoveJob | null; branches: { branch_code: string; branch_name: string }[]; onClose: () => void; onDone: () => void };

export function StockMove({ job, branches, onClose, onDone }: Props) {
    const [loads, setLoads] = useState<Load[] | null>(null);
    const [pick, setPick] = useState('');
    const [vehicle, setVehicle] = useState('');
    const [driver, setDriver] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    useEffect(() => {
        setPick(''); setVehicle(''); setDriver(''); setError(''); setLoads(null);
        if (job?.to !== 'load') return;
        let old = false;
        api<{ consolidations: Load[] }>('/api/consolidation').then(d => { if (!old) setLoads(d.consolidations.filter(c => !c.closed)); }, e => { if (!old) { setLoads([]); setError((e as Error).message); } });
        return () => { old = true; };
    }, [job]);
    const toLoad = job?.to === 'load', items = job?.items || [];

    async function save(e: React.FormEvent) {
        e.preventDefault();
        if (busy || !job) return;
        if (!pick) { setError(toLoad ? 'Choose the load.' : 'Choose the branch.'); return; }
        setBusy(true); setError('');
        const awbs = items.map(i => i.awb), pieces = Object.fromEntries(items.filter(i => i.boxes.length < i.boxes_total).map(i => [i.awb, i.boxes]));
        try {
            if (toLoad) {
                await api('/api/consolidation', { method: 'POST', body: { action: 'add', id: Number(pick), awbs, pieces } });
                toast(true, `${plural(awbs.length, 'shipment')} added to ${loads!.find(l => String(l.id) === pick)?.mawb}.`);
            } else {
                const r = await api<{ manifest_no: string }>('/api/transfers', { method: 'POST', body: { action: 'outbound', branch: job.branch, to_branch: pick, awbs, pieces, vehicle: vehicle.trim(), driver: driver.trim() } });
                toast(true, `${plural(awbs.length, 'shipment')} on the way to ${pick}, ${r.manifest_no}.`);
            }
            beep(true); markClean(document.getElementById('stockMoveModal')); onDone();
        } catch (err) { setError((err as Error).message); beep(false); }
        setBusy(false);
    }

    return <Modal id="stockMoveModal" open={Boolean(job)} onClose={onClose} panelClassName="max-w-lg" labelledBy="stockMoveTitle">
        <form className="flex flex-col gap-4" onSubmit={save}>
            <div className="flex items-start justify-between gap-3"><div><h3 id="stockMoveTitle" className="text-lg font-extrabold">{toLoad ? 'Add to a load' : 'Move to a branch'}</h3>
                <p className="text-[12px] text-[#5F6675]">{`${plural(items.length, 'shipment')}, ${plural(items.reduce((n, i) => n + i.boxes.length, 0), 'box', 'boxes')}. ${toLoad ? 'They stay in stock until the load is sent out.' : 'They are on the way until that branch receives them.'}`}</p></div>
                <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button></div>
            {toLoad ? <div><label className="ui-label" htmlFor="smLoad">Load</label>
                <select id="smLoad" className="field" value={pick} onChange={e => { setPick(e.target.value); setError(''); }}><option value="">{loads ? (loads.length ? 'Choose an open load…' : 'No open load') : 'Loading…'}</option>
                    {(loads || []).map(l => <option key={l.id} value={l.id}>{[l.mawb, loadTrip(l)].filter(Boolean).join(', ')}</option>)}</select>
                <PageLink page="consolidation.html" search={`?tab=mawb&add=${encodeURIComponent(items.map(i => i.awb).join(','))}`} className="inline-flex items-center min-h-[44px] ml-1 text-[13px] font-bold text-[#B5432F]">Make a new load</PageLink></div>
                : <><div><label className="ui-label" htmlFor="smBranch">Branch</label>
                    <select id="smBranch" className="field" value={pick} onChange={e => { setPick(e.target.value); setError(''); }}><option value="">Choose the branch…</option>
                        {branches.filter(b => b.branch_code !== job?.branch).map(b => <option key={b.branch_code} value={b.branch_code}>{`${b.branch_name} (${b.branch_code})`}</option>)}</select></div>
                    <div className="grid grid-cols-2 gap-3"><div><label className="ui-label" htmlFor="smVehicle">Vehicle</label><input id="smVehicle" className="field" placeholder="Optional" value={vehicle} onChange={e => setVehicle(e.target.value)} /></div>
                        <div><label className="ui-label" htmlFor="smDriver">Driver</label><input id="smDriver" className="field" placeholder="Optional" value={driver} onChange={e => setDriver(e.target.value)} /></div></div></>}
            {error && <p role="alert" className="text-[13px] font-bold text-[#B42318]">{error}</p>}
            <button id="smSave" className="btn btn-coral self-end max-sm:w-full max-sm:justify-center" disabled={busy}>{busy ? 'Saving…' : toLoad ? 'Add to the load' : 'Send to the branch'}</button>
        </form>
    </Modal>;
}
