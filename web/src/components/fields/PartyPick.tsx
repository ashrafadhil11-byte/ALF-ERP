// The list of agents and suppliers: grouped (Agents, Suppliers), each with initials, city and services, and what we owe
// where the screen knows it. Opens over the form on a computer and as a sheet from the bottom on a phone.
// Used wherever an agent or a supplier is chosen. `allowCustom`: a name not in the list may be typed (delivery and
// forwarding agents). Plain forms read the value by id, like a <select>.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon';

export type PartyOption = { value: string; label: string; group: string; note?: string; amount?: string; tone?: 'agent' | 'supplier' };
type Party = { id?: number | string; name: string; kind?: string | null; city?: string | null; services?: string[] | null };

const SERVICE: Record<string, string> = { air: 'Air', sea: 'Sea', customs: 'Customs', delivery: 'Delivery', trucking: 'Trucking', packing: 'Packing', materials: 'Materials' };
const byName = (a: PartyOption, b: PartyOption) => a.label.localeCompare(b.label);
const noteOf = (p: Party) => [p.city, (p.services || []).map(s => SERVICE[s] || s).join(', ')].filter(Boolean).join(' · ');

/** saved agents and suppliers → options, agents first, each group A–Z */
export function partyOptions(list: Party[], opts: { amount?: (p: Party) => string; byName?: boolean } = {}): PartyOption[] {
    const all = list.map(p => {
        const sup = p.kind === 'supplier';
        return { value: opts.byName ? p.name : String(p.id), label: p.name, group: sup ? 'Suppliers' : 'Agents', tone: sup ? 'supplier' : 'agent', note: noteOf(p), amount: opts.amount?.(p) } as PartyOption;
    });
    return [...all.filter(o => o.tone === 'agent').sort(byName), ...all.filter(o => o.tone !== 'agent').sort(byName)];
}
/** agents chosen by name: the saved ones, then the usual couriers that are not saved */
export function courierOptions(saved: Party[], couriers: string[]): PartyOption[] {
    const known = new Set(saved.map(a => a.name.toLowerCase()));
    return [...partyOptions(saved, { byName: true }).map(o => ({ ...o, group: 'Saved agents' })).sort(byName),
        ...couriers.filter(n => !known.has(n.toLowerCase())).map(n => ({ value: n, label: n, group: 'Other couriers' }))];
}

const fold = (v: unknown) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const initials = (n: string) => n.split(/[\s-]+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const TONE = { agent: 'bg-[#FDF0ED] text-[#B4442F]', supplier: 'bg-[#F3EEF9] text-[#5B2A73]', none: 'bg-gray-100 text-gray-600' };
const Avatar = ({ o, small }: { o: PartyOption; small?: boolean }) =>
    <span aria-hidden="true" className={`${small ? 'w-6 h-6 text-[9px] -my-1' : 'w-9 h-9 text-[11px]'} rounded-full font-extrabold flex items-center justify-center flex-shrink-0 ${TONE[o.tone || 'none']}`}>{initials(o.label)}</span>;

type Props = {
    id: string; options: PartyOption[]; value?: string; onChange?: (v: string) => void;
    title?: string; placeholder?: string; required?: boolean; allowCustom?: boolean;
    /** words for choosing nobody, e.g. "Cash purchase (no supplier)" */
    none?: string;
    'data-extra'?: string;
};

export function PartyPick({ id, options, value: given, onChange, title = 'Agent', placeholder = 'Choose…', required, allowCustom, none, ...data }: Props) {
    const [own, setOwn] = useState('');
    const value = given ?? own;
    const [open, setOpen] = useState(false);
    const [missing, setMissing] = useState(false);
    const btn = useRef<HTMLButtonElement>(null);
    const chosen = options.find(o => o.value === value) || (allowCustom && value ? { value, label: value, group: '' } as PartyOption : null);

    const set = (v: string) => { setOwn(v); setMissing(false); onChange?.(v); };
    const pick = (v: string) => {
        set(v); setOpen(false);
        // same as typing in a field: closing the form without saving asks first
        const box = btn.current?.closest<HTMLElement>('.ui-modal, [data-guard]');
        if (box && v !== value) box.dataset.dirty = '1';
        btn.current?.focus();
    };
    const close = () => { setOpen(false); btn.current?.focus(); };

    return <div className="relative" data-party-pick={id}>
        {/* carries the value: read by id, focused by its label, checked when the form is sent */}
        <input {...data} id={id} value={value} required={required} tabIndex={-1} aria-hidden="true" autoComplete="off" className="sr-only" style={{ bottom: 0, left: '50%' }}
            onChange={e => set(e.target.value)} onFocus={() => btn.current?.focus()} onInvalid={e => { e.preventDefault(); setMissing(true); btn.current?.focus(); }} />
        <button ref={btn} type="button" aria-haspopup="listbox" aria-expanded={open} aria-label={`${title}: ${chosen?.label || none || 'not chosen'}`} onClick={() => setOpen(true)}
            onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); } }}
            className={`field flex items-center gap-2.5 text-left cursor-pointer ${missing ? '!border-[#E86D58]' : ''}`}>
            {chosen && <Avatar o={chosen} small />}
            <span className={`flex-1 min-w-0 truncate ${chosen ? '' : 'text-gray-500'}`}>{chosen?.label || none || placeholder}</span>
            <svg aria-hidden="true" className="w-3.5 h-3.5 text-[#E86D58] flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M19 9l-7 7-7-7" /></svg>
        </button>
        {missing && <p role="alert" className="text-[11px] font-bold text-[#B4442F] mt-1 ml-1">Choose one from the list.</p>}
        {open && <List {...{ options, value, title, allowCustom, none }} anchor={btn.current!} onPick={pick} onClose={close} listId={`${id}List`} />}
    </div>;
}

function List({ options, value, title, allowCustom, none, anchor, onPick, onClose, listId }: {
    options: PartyOption[]; value: string; title: string; allowCustom?: boolean; none?: string; anchor: HTMLElement; onPick: (v: string) => void; onClose: () => void; listId: string;
}) {
    const [q, setQ] = useState('');
    const [active, setActive] = useState(-1);
    const [sheet] = useState(() => !!window.matchMedia?.('(max-width: 639px)').matches);
    const panel = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
    const [pos, setPos] = useState<React.CSSProperties>({ opacity: 0 });   // not visibility: a hidden search box cannot take focus

    const words = fold(q).split(/\s+/).filter(Boolean);
    const hits = options.filter(o => { const t = fold(`${o.label} ${o.note || ''}`); return words.every(w => t.includes(w)); });
    const typed = q.trim();
    // rows in the order shown; the arrow keys walk through them
    const rows: { v: string; o?: PartyOption; kind: 'none' | 'party' | 'custom' }[] = [
        ...(none && !typed ? [{ v: '', kind: 'none' as const }] : []),
        ...hits.map(o => ({ v: o.value, o, kind: 'party' as const })),
        ...(allowCustom && typed && !options.some(o => fold(o.label) === fold(typed)) ? [{ v: typed, kind: 'custom' as const }] : [])
    ];
    const withSearch = allowCustom || options.length > 6;

    useLayoutEffect(() => {
        if (sheet) { setPos({}); return; }
        const place = () => {
            const r = anchor.getBoundingClientRect(), below = window.innerHeight - r.bottom - 16, above = r.top - 16, up = below < 280 && above > below;
            const width = Math.min(Math.max(r.width, 320), window.innerWidth - 24);
            setPos({ width, left: Math.max(12, Math.min(r.left, window.innerWidth - width - 12)), maxHeight: Math.min(420, up ? above : below), ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }) });
        };
        place();
        window.addEventListener('resize', place);
        return () => window.removeEventListener('resize', place);
    }, [sheet, anchor]);
    useEffect(() => {
        // on a phone the keyboard stays down until the search box is tapped
        (withSearch && !sheet ? search.current : panel.current)?.focus({ preventScroll: true });
        panel.current?.querySelector('[data-chosen]')?.scrollIntoView?.({ block: 'nearest' });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    useEffect(() => { panel.current?.querySelector('[data-active]')?.scrollIntoView?.({ block: 'nearest' }); }, [active]);

    const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); onClose(); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(rows.length - 1, a + 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
        else if (e.key === 'Enter') { e.preventDefault(); const r = rows[active] || (typed ? rows[0] : undefined); if (r) onPick(r.v); }
    };

    return createPortal(<div className={`fixed inset-0 z-[70] ${sheet ? 'bg-gray-900/40' : ''}`} onClick={e => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}>
        <div ref={panel} tabIndex={-1} style={pos} onKeyDown={onKey} data-party-list=""
            className={`fixed bg-white flex flex-col outline-none overflow-hidden ${sheet ? 'inset-x-0 bottom-0 max-h-[80dvh] rounded-t-[2rem] pb-[max(.75rem,env(safe-area-inset-bottom))]' : 'rounded-2xl border border-gray-100 shadow-xl'}`}>
            {sheet && <div className="flex items-center justify-between pl-5 pr-3 pt-3 flex-shrink-0"><p className="text-base font-extrabold">{title}</p>
                <button type="button" className="icon-btn" aria-label="Close the list" onClick={onClose}><Icon name="x" /></button></div>}
            {withSearch && <div className={`flex-shrink-0 ${sheet ? 'px-4 pt-2 pb-2' : 'p-2 border-b border-gray-100'}`}>
                <input ref={search} type="search" role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined} aria-label={`Search ${title.toLowerCase()}`} autoComplete="off"
                    className={`field soft ${sheet ? '!text-base' : '!py-2.5'}`} placeholder={allowCustom ? 'Search or type a name' : 'Search name, city or service'} value={q} onChange={e => { setQ(e.target.value); setActive(-1); }} /></div>}
            <div id={listId} role="listbox" aria-label={title} className="overflow-y-auto overscroll-contain custom-scrollbar p-1.5 min-h-0">
                {rows.map((r, i) => {
                    const head = r.o && r.o.group !== rows[i - 1]?.o?.group ? r.o.group : '';
                    const on = r.kind !== 'custom' && r.v === value;
                    return <div key={`${r.kind}|${r.v}|${i}`} role="presentation">
                        {head && <p className="flex justify-between px-3 pt-3 pb-1.5 text-[11px] font-extrabold text-gray-500"><span>{head}</span><span className="tabular-nums">{hits.filter(o => o.group === head).length}</span></p>}
                        <button type="button" id={`${listId}-${i}`} role="option" aria-selected={on} tabIndex={-1} data-value={r.v} {...(on ? { 'data-chosen': '' } : {})} {...(i === active ? { 'data-active': '' } : {})}
                            onClick={() => onPick(r.v)} className={`w-full min-h-[48px] flex items-center gap-3 px-3 py-1.5 rounded-xl text-left ${i === active ? 'bg-[#F1F2F4]' : on ? 'bg-[#F8F8FA]' : 'hover:bg-[#F8F8FA]'}`}>
                            {r.o && <Avatar o={r.o} />}
                            <span className="flex-1 min-w-0">
                                <span className={`block text-[13px] font-bold break-words leading-snug ${r.kind === 'custom' ? 'text-[#B4442F]' : r.kind === 'none' ? 'text-gray-600' : 'text-gray-900'}`}>{r.kind === 'custom' ? `Use “${r.v}”` : r.kind === 'none' ? none : r.o!.label}</span>
                                {r.o?.note && <span className="block text-[11px] text-gray-500 truncate">{r.o.note}</span>}</span>
                            {r.o?.amount && <span className="text-right flex-shrink-0"><span className="block text-[10px] text-gray-500">owed</span><span className="block text-[13px] font-extrabold text-[#B4442F] tabular-nums">{r.o.amount}</span></span>}
                            {on && <Icon name="check" cls="w-4 h-4 text-[#D55C48] flex-shrink-0" />}
                        </button></div>;
                })}
                {!rows.length && <p className="p-5 text-xs text-gray-500 text-center">{typed ? 'No one matches that name.' : 'No one saved yet. Add them in Suppliers & agents.'}</p>}
            </div>
        </div>
    </div>, document.body);
}
