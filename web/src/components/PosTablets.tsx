// POS → Tablets (branch managers: their branch; head office: the branch chosen in the POS): activate a counter tablet with
// the code it shows, remove one, and the names staff pick under "Who is serving?". Data: /api/pos
import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { Modal, useDismiss } from './Modal';
import { api } from '../lib/api';
import { confirm } from '../lib/dialogs';
import { toast } from '../lib/toast';

type Data = { branch: string; name: string; tablets: { id: string; name: string; activated_at: string; activated_by: string | null; last_seen_at: string | null }[]; staff: { id: number; name: string }[] };
const when = (v: string) => new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

function CloseX() { const dismiss = useDismiss(); return <button type="button" className="icon-btn" aria-label="Close" onClick={dismiss}><Icon name="x" /></button>; }

export function PosTablets({ branch, open, onClose }: { branch: string; open: boolean; onClose: () => void }) {
    const [d, setD] = useState<Data | null>(null);
    const [code, setCode] = useState('');
    const [name, setName] = useState('');
    const [person, setPerson] = useState('');
    const [err, setErr] = useState('');
    const [busy, setBusy] = useState(false);
    const load = () => api<Data>(`/api/pos?view=manage&branch=${encodeURIComponent(branch)}`).then(setD).catch(e => setErr((e as Error).message));
    useEffect(() => { if (open && branch) { setErr(''); setD(null); load(); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [open, branch]);
    const post = async (body: object, ok: (r: any) => string) => {
        if (busy) return false;
        setBusy(true); setErr('');
        try { const r = await api('/api/pos', { method: 'POST', body: { branch, ...body } }); toast(true, ok(r)); await load(); setBusy(false); return true; }
        catch (e) { setErr((e as Error).message); setBusy(false); return false; }
    };
    const activate = async (e: React.FormEvent) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true); setErr('');
        let w: { device: string | null; place: string | null; minutes: number; same_network: boolean };
        try { w = await api('/api/pos', { method: 'POST', body: { branch, action: 'lookup', code } }); } catch (x) { setErr((x as Error).message); setBusy(false); return; }
        setBusy(false);
        const ok = await confirm({ title: 'Is this the tablet in front of you?', warn: true, confirmText: 'Yes, activate', message: <span className="block text-left">
            <b className="block text-gray-900">{w.device || 'Unknown device'}</b>
            <span className="block">{w.place ? `Near ${w.place} · ` : ''}{w.minutes ? `opened ${w.minutes} min ago` : 'opened just now'}</span>
            {!w.same_network && <span className="block mt-2 font-bold text-[#B4432F]">It is on a different internet connection from yours.</span>}
            <span className="block mt-2">Never activate a code that someone sent you by phone or message.</span></span> });
        if (!ok) return;
        if (await post({ action: 'activate', code, name }, r => `${r.name} is now the POS for ${r.branch_name}.`)) { setCode(''); setName(''); }
    };
    const add = async (e: React.FormEvent) => { e.preventDefault(); if (await post({ action: 'staff_add', name: person }, () => `${person.trim()} added.`)) setPerson(''); };
    const remove = async (t: Data['tablets'][0]) => { if (await confirm({ title: `Remove ${t.name}?`, message: 'It stops selling at once. To use it again, activate it with a new code.', confirmText: 'Remove', danger: true })) post({ action: 'remove', id: t.id }, () => `${t.name} removed.`); };

    return <Modal id="posTablets" open={open} onClose={onClose} panelClassName="max-w-lg">
        <div className="flex items-start justify-between gap-3 mb-4"><div><h3 className="text-lg font-extrabold">POS tablets</h3><p className="text-xs text-gray-500 mt-0.5">{d?.name || branch}</p></div><CloseX /></div>
        <div className="overflow-y-auto custom-scrollbar pr-1">
            <form onSubmit={activate} className="rounded-2xl bg-[#F8F8FA] p-4" data-activate>
                <p className="text-sm font-extrabold">Add a tablet</p>
                <p className="text-xs text-gray-600 mt-1 mb-3">On the tablet, open <b className="font-mono">{location.host}/pos</b>. Enter the code it shows.</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div><label className="ui-label" htmlFor="ptCode">Code on the tablet</label><input id="ptCode" className="field font-mono text-lg" inputMode="numeric" autoComplete="off" maxLength={7} required placeholder="000 000" value={code} onChange={e => { setCode(e.target.value); setErr(''); }} /></div>
                    <div><label className="ui-label" htmlFor="ptName">Tablet name</label><input id="ptName" className="field" maxLength={40} placeholder="Front counter" value={name} onChange={e => setName(e.target.value)} /></div>
                </div>
                {err && <p className="text-xs font-bold text-[#B4432F] mt-2" role="alert">{err}</p>}
                <button type="submit" className="btn btn-dark w-full mt-3 !min-h-[44px]" disabled={busy}>Activate for {d?.name || branch}</button>
            </form>
            <p className="sd-label mt-5 mb-1">Active tablets</p>
            <div className="divide-y divide-gray-100">{d?.tablets.length ? d.tablets.map(t => <div key={t.id} className="flex items-center justify-between gap-3 py-2.5" data-tablet={t.id}>
                <div className="min-w-0"><p className="text-sm font-extrabold truncate">{t.name}</p><p className="text-[11px] text-gray-500">{t.last_seen_at ? `Last used ${when(t.last_seen_at)}` : `Added ${when(t.activated_at)}`}{t.activated_by ? ` · added by ${t.activated_by}` : ''}</p></div>
                <button type="button" className="btn btn-light btn-sm !min-h-[44px]" onClick={() => remove(t)}>Remove</button></div>) : <p className="text-xs text-gray-500 py-3">{d ? 'No tablets yet.' : 'Loading…'}</p>}</div>
            <p className="sd-label mt-5 mb-1">Who is serving</p>
            <p className="text-xs text-gray-500 mb-2">Staff tap their name on the tablet. It is saved on the sale and printed on the receipt.</p>
            <div className="flex flex-wrap gap-2 mb-3">{d?.staff.map(s => <span key={s.id} className="inline-flex items-center gap-1 bg-[#F4F4F6] rounded-full pl-4 text-xs font-extrabold">{s.name}<button type="button" className="w-10 h-10 inline-flex items-center justify-center" aria-label={`Remove ${s.name}`} onClick={() => post({ action: 'staff_remove', id: s.id }, () => `${s.name} removed.`)}><Icon name="x" cls="w-3.5 h-3.5" /></button></span>)}</div>
            <form onSubmit={add} className="flex gap-2"><input className="field" aria-label="Name to add" placeholder="Name" maxLength={40} required value={person} onChange={e => setPerson(e.target.value)} /><button type="submit" className="btn btn-light !min-h-[44px]" disabled={busy}>Add</button></form>
        </div>
    </Modal>;
}
