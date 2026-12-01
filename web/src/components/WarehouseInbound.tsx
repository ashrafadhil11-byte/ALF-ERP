// Warehouse → Cargo → Inbound: what is on the way to this warehouse, and a scan box to receive it.
// Same receiving as a branch (transfer manifests); the warehouse operator does it after unlocking with their PIN.
import { useRef, useState } from 'react';
import { Icon } from './Icon';
import { ScanInput } from './fields/Scan';
import { beep, toast } from '../lib/toast';

const RESULT: Record<string, [boolean, string]> = {
    received: [true, 'Received'], received_short: [true, 'Received — boxes missing'], no_boxes: [false, 'No boxes ticked'],
    already_here: [false, 'Already in the warehouse'], not_found: [false, 'AWB not found'],
    not_expected: [false, 'Not on any manifest to this warehouse'], wrong_branch: [false, 'Going to another branch']
};
type Manifest = { manifest_no: string; from_branch: string; created_at: string; transfers: { status: string; bookings?: { awb: string } }[] };
type Call = <T = any>(path: string, opts?: { method?: string; body?: unknown }) => Promise<T>;

export function WarehouseInbound({ incoming, wh, reload }: { incoming: Manifest[]; wh: Call; reload: () => void }) {
    const [log, setLog] = useState<{ k: number; awb: string; ok: boolean; text: string }[]>([]);
    const [busy, setBusy] = useState(false);
    const key = useRef(0);
    const scan = useRef<HTMLInputElement>(null);
    const waiting = incoming.reduce((n, m) => n + m.transfers.filter(t => t.status === 'pending').length, 0);
    const receive = async (raw: string) => {
        const awb = raw.trim().toUpperCase();
        if (!awb || busy) return;
        setBusy(true);
        try {
            const r = await wh<{ results: any[] }>('/api/warehouse', { method: 'POST', body: { action: 'receive', awbs: [awb] } });
            const lines = r.results.map((x: any) => {
                const [ok, label] = RESULT[x.result] || [false, x.result];
                beep(ok);
                return { k: ++key.current, awb: x.awb, ok, text: label + (x.missing ? `: box ${x.missing.join(', ')}` : '') };
            });
            setLog(l => [...lines, ...l].slice(0, 30));
            if (lines.some(l => l.ok)) reload();
        } catch (e) { beep(false); toast(false, (e as Error).message); }
        setBusy(false);
        scan.current?.focus();
    };
    return (
        <section id="whInbound" className="bg-white rounded-[1.5rem] border border-gray-100 p-5 mb-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <p className="text-sm font-extrabold flex items-center gap-2"><Icon name="download" duo cls="w-5 h-5 text-sky-600" />Inbound — receive shipments</p>
                <span className={`pill-tag ${waiting ? 'pill-amber' : 'pill-gray'}`}>{waiting ? `${waiting} shipment${waiting === 1 ? '' : 's'} on the way` : 'Nothing on the way'}</span>
            </div>
            <form className="flex gap-2" onSubmit={e => { e.preventDefault(); const v = scan.current?.value || ''; if (scan.current) scan.current.value = ''; receive(v); }}>
                <ScanInput ref={scan} mode="submit" continuous inputProps={{ id: 'whScan', className: 'field scan', placeholder: 'Scan or type the AWB of each arriving shipment, press Enter', autoComplete: 'off', 'aria-label': 'AWB' }} />
                <button className="btn btn-dark" disabled={busy}>Receive</button>
            </form>
            {log.length > 0 && <ul id="whLog" className="mt-3 space-y-1">{log.map(l => <li key={l.k} className={`text-xs flex items-center gap-2 ${l.ok ? 'text-emerald-700' : 'text-[#D55C48]'}`}>
                <Icon name={l.ok ? 'checkCircle' : 'alert'} cls="w-4 h-4" /><b className="font-mono">{l.awb}</b>{l.text}</li>)}</ul>}
            {incoming.length > 0 && <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2">
                {incoming.map(m => { const left = m.transfers.filter(t => t.status === 'pending'); return (
                    <div key={m.manifest_no} className="bg-[#F8F8FA] rounded-2xl p-3 text-xs">
                        <div className="flex justify-between gap-2"><b>{m.manifest_no}</b><span className="text-gray-400">{`from ${m.from_branch}`}</span></div>
                        <p className="text-gray-500 mt-1">{`${left.length} of ${m.transfers.length} still to receive`}{left.length ? ': ' : ''}<span className="font-mono">{left.slice(0, 6).map(t => t.bookings?.awb).filter(Boolean).join(', ')}{left.length > 6 ? '…' : ''}</span></p>
                    </div>); })}
            </div>}
        </section>
    );
}
