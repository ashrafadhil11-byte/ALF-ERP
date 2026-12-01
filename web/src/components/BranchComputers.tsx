// Attendance → Branch computers (managers): make this office PC a branch computer, see and remove the others.
import { useState } from 'react';
import { Icon } from './Icon';
import { api } from '../lib/api';
import { confirm } from '../lib/dialogs';
import { toast } from '../lib/toast';
import { session } from '../lib/session';
import { branchPc, setBranchPc } from '../lib/branchPc';

type Row = { id: number; branch: string; name: string; created_by_name?: string; created_at: string; last_used_at?: string | null };
const when = (v?: string | null) => v ? new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'not yet';

export function BranchComputers({ rows, branches, reload }: { rows: Row[]; branches: { branch_code: string; branch_name?: string }[]; reload: () => void }) {
    const admin = ['super_admin', 'head_office'].includes(session.role());
    const mine = branchPc();
    const here = mine && rows.find(r => r.id === mine.id);
    const [name, setName] = useState('');
    const [branch, setBranch] = useState('');
    const [busy, setBusy] = useState(false);
    const add = async () => {
        if (admin && !branch) return toast(false, 'Choose the branch this computer belongs to.');
        setBusy(true);
        try {
            const r = await api<{ token: string; device: { id: number; branch: string; name: string } }>('/api/attendance', { method: 'POST', body: { action: 'device_add', name: name.trim() || 'Office computer', branch: admin ? branch : undefined } });
            setBranchPc({ token: r.token, ...r.device });
            toast(true, `This computer is now a ${r.device.branch} branch computer. Staff of that branch can check in here without GPS.`);
            setName(''); reload();
        } catch (e) { toast(false, (e as Error).message); }
        setBusy(false);
    };
    const remove = async (r: Row) => {
        if (!(await confirm({ title: `Remove "${r.name}"?`, message: 'Check-in on that computer will need location again.', confirmText: 'Remove' }))) return;
        try {
            await api('/api/attendance', { method: 'POST', body: { action: 'device_remove', id: r.id } });
            if (mine?.id === r.id) setBranchPc(null);
            reload();
        } catch (e) { toast(false, (e as Error).message); }
    };
    return (
        <div className="space-y-5">
            <section id="thisPc" className={`rounded-[1.5rem] p-5 border ${here ? 'bg-emerald-50 border-emerald-100' : 'bg-[#F8F8FA] border-gray-100'}`}>
                <div className="flex items-start gap-3">
                    <span className={`w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0 ${here ? 'bg-emerald-500 text-white' : 'bg-white text-gray-500'}`}><Icon name="building" duo cls="w-6 h-6" /></span>
                    <div className="min-w-0 flex-1">
                        <p className="text-sm font-extrabold">{here ? `This computer is a branch computer of ${here.branch}` : 'This computer is not a branch computer'}</p>
                        <p className="text-xs text-gray-500 mt-1 leading-relaxed">Office computers have no GPS — they guess their place from the internet line, often many km off.
                            On a <b>branch computer</b>, staff of that branch check in and out without location. Mark only computers that stay inside the branch.</p>
                        {!here && <div className="flex flex-wrap items-end gap-2 mt-4">
                            <div><label className="ui-label" htmlFor="pcName">Name of this computer</label><input id="pcName" className="field !w-56" placeholder="e.g. Front desk PC" value={name} onChange={e => setName(e.target.value)} /></div>
                            {admin && <div><label className="ui-label" htmlFor="pcBranch">Branch</label><select id="pcBranch" className="field !w-56" value={branch} onChange={e => setBranch(e.target.value)}>
                                <option value="">Choose…</option>{branches.map(b => <option key={b.branch_code} value={b.branch_code}>{b.branch_name || b.branch_code}</option>)}</select></div>}
                            <button type="button" id="pcAdd" className="btn btn-dark" disabled={busy} onClick={add}><Icon name="check" />Make this a branch computer</button>
                        </div>}
                    </div>
                </div>
            </section>
            <div className="bg-white rounded-[1.5rem] border border-gray-100 overflow-hidden">
                <table className="rtable w-full text-xs">
                    <thead><tr className="text-[10px] text-gray-400 uppercase text-left border-b border-gray-100"><th className="p-3 pl-4 font-extrabold">Computer</th><th className="p-3 font-extrabold">Branch</th><th className="p-3 font-extrabold">Added</th><th className="p-3 font-extrabold">Last check-in</th><th className="p-3 pr-4"></th></tr></thead>
                    <tbody className="divide-y divide-gray-100">
                        {rows.map(r => <tr key={r.id}>
                            <td className="p-3 pl-4" data-label="Computer"><b>{r.name}</b>{mine?.id === r.id && <span className="pill-tag pill-green ml-2">this one</span>}</td>
                            <td className="p-3" data-label="Branch">{r.branch}</td>
                            <td className="p-3" data-label="Added">{`${when(r.created_at)}${r.created_by_name ? ' · ' + r.created_by_name : ''}`}</td>
                            <td className="p-3" data-label="Last check-in">{when(r.last_used_at)}</td>
                            <td className="p-3 pr-4 text-right" data-label=""><button type="button" className="btn btn-light btn-sm" onClick={() => remove(r)}>Remove</button></td>
                        </tr>)}
                        {!rows.length && <tr><td colSpan={5} className="p-8 text-center text-gray-400">No branch computers yet.</td></tr>}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
