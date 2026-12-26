// Package types (Parcel, Document, …): the list staff choose from in New booking. Managers and admins add, rename and
// hide them here; a booking keeps the type it was saved with. Data: /api/codes (type 'package')
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { Modal, useDismiss } from './Modal';
import { api } from '../lib/api';
import { markClean } from '../lib/guard';
import { session } from '../lib/session';
import { toast } from '../lib/toast';

export type PackageType = { id?: number; name: string; active: boolean };
export const DEFAULT_TYPES: PackageType[] = ['Parcel', 'Document', 'Air Freight', 'Sea Freight', 'Freight'].map(name => ({ name, active: true }));
export const canEditTypes = () => ['super_admin', 'head_office', 'branch_manager'].includes(session.role());

/** The names to offer: the ones in use, plus the one already chosen (it may be hidden now, or come from an order). */
export function typeNames(types: PackageType[], current?: string) {
    const names = types.filter(t => t.active).map(t => t.name);
    return current && !names.includes(current) ? [...names, current] : names;
}

export function PackageTypesModal({ open, adding, types, onClose, onChange }: {
    open: boolean; adding: boolean; types: PackageType[]; onClose: () => void; onChange: (types: PackageType[], saved: PackageType, before?: string) => void;
}) {
    return <Modal id="packageTypes" open={open} onClose={onClose} panelClassName="max-w-md" labelledBy="packageTypesTitle">
        {open && <Body adding={adding} types={types} onChange={onChange} />}
    </Modal>;
}

function Body({ adding, types, onChange }: { adding: boolean; types: PackageType[]; onChange: (types: PackageType[], saved: PackageType, before?: string) => void }) {
    const dismiss = useDismiss();
    const [names, setNames] = useState<Record<number, string>>({});
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    const box = useRef<HTMLDivElement>(null), newName = useRef<HTMLInputElement>(null);
    useEffect(() => { if (adding) newName.current?.focus(); }, [adding]);
    const save = async (body: { id?: number; name: string; active: boolean }, before?: PackageType) => {
        if (busy) return false;
        if (!body.name.trim()) { toast(false, 'Enter the package type.'); return false; }
        if (!body.active && types.filter(t => t.active && t.id !== body.id).length === 0) { toast(false, 'Keep at least one package type.'); return false; }
        setBusy(true);
        try {
            const { item } = await api<{ item: PackageType }>('/api/codes', { method: 'POST', body: { type: 'package', ...body } });
            onChange(before ? types.map(t => (t.id === item.id ? item : t)) : [...types, item], item, before?.name);
            markClean(box.current?.closest('.ui-modal'));
            toast(true, before ? 'Package type saved.' : `${item.name} added.`);
            return true;
        } catch (e) { toast(false, (e as Error).message); return false; } finally { setBusy(false); }
    };
    const add = async () => { if (await save({ name, active: true })) { setName(''); newName.current?.focus(); } };
    return <>
        <div className="flex items-start justify-between gap-3 mb-4">
            <div><h2 id="packageTypesTitle" className="text-lg font-extrabold">Package types</h2>
                <p className="text-xs text-gray-400 mt-0.5">Old bookings keep the type they were saved with.</p></div>
            <button type="button" className="icon-btn" aria-label="Close" onClick={dismiss}><Icon name="x" /></button>
        </div>
        <div ref={box} className="space-y-2 p-1 -m-1">
            {types.map(t => {
                const v = names[t.id!] ?? t.name, changed = v.trim() !== t.name;
                return <div key={t.id ?? t.name} className="flex items-center gap-2" data-package-type={t.name}>
                    <input className={`field flex-1 min-w-0${t.active ? '' : ' !text-gray-400'}`} maxLength={40} value={v} aria-label={`Name of ${t.name}`}
                        onChange={e => setNames(n => ({ ...n, [t.id!]: e.target.value }))}
                        onKeyDown={e => { if (e.key === 'Enter' && changed) { e.preventDefault(); save({ id: t.id, name: v, active: t.active }, t); } }} />
                    {changed
                        ? <button type="button" className="btn btn-dark btn-sm !w-20 justify-center" disabled={busy} onClick={() => save({ id: t.id, name: v, active: t.active }, t)}>Save</button>
                        : <button type="button" className="btn btn-light btn-sm !w-20 justify-center" disabled={busy} onClick={() => save({ id: t.id, name: t.name, active: !t.active }, t)} aria-label={`${t.active ? 'Hide' : 'Show'} ${t.name}`}>{t.active ? 'Hide' : 'Show'}</button>}
                </div>;
            })}
            <div className="flex items-center gap-2 pt-3 mt-3 border-t border-gray-100">
                <input id="newPackageType" ref={newName} className="field flex-1 min-w-0" maxLength={40} placeholder="New package type" aria-label="New package type" value={name} onChange={e => setName(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
                <button type="button" className="btn btn-coral btn-sm !w-20 justify-center" disabled={busy} onClick={add}>Add</button>
            </div>
        </div>
    </>;
}
