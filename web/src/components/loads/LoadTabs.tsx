// The open loads as the top edge of the load card: the chosen one grows out of the dark card, the others lie on the light strip.
// Only as many as fit are shown, never half a tab; the rest are in the "2 more" list.
import { useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../Icon';
import { landOf, shortLand } from '../../lib/loadBoard';
import { MODES, MODE_NAME, modeOf } from '../../lib/loadModes';
import { loadTrip } from '../../lib/shipmentRows';
import type { BoardLoad } from './LoadBoard';

const TAB = 144, MORE = 88;   // px one tab / the "2 more" list needs
const curve = (side: 'left' | 'right') => <i aria-hidden="true" className={`absolute bottom-0 w-4 h-4 pointer-events-none ${side === 'left' ? 'right-full' : 'left-full'}`} style={{ background: `radial-gradient(circle at ${side === 'left' ? '0' : '100%'} 0, transparent 15.5px, #2F1B4D 16px)` }} />;

export function LoadTabs({ loads, current, fits, onPick, onNew }: { loads: BoardLoad[]; current?: number; fits: (l: BoardLoad) => boolean; onPick: (l: BoardLoad) => void; onNew: () => void }) {
    const strip = useRef<HTMLDivElement>(null);
    const [wide, setWide] = useState(0);
    useLayoutEffect(() => {
        const el = strip.current!, read = () => setWide(el.clientWidth);
        read();
        const ro = new ResizeObserver(read); ro.observe(el);
        return () => ro.disconnect();
    }, []);
    const room = wide - 52;   // 52 = the plus alone
    const n = loads.length * TAB <= room ? loads.length : Math.max(1, Math.floor((room - MORE) / TAB));
    const named = wide - n * TAB - (n < loads.length ? MORE : 0) >= 122;   // room for the words "New load" too
    const shown = loads.slice(0, n), chosen = loads.find(l => l.id === current);
    if (chosen && !shown.includes(chosen)) shown[n - 1] = chosen;
    const rest = loads.filter(l => !shown.includes(l));
    const says = (l: BoardLoad) => [MODE_NAME[modeOf(l)], shortLand(landOf(l.dest_country)), loadTrip(l)].filter(Boolean).join(', ');
    return <div ref={strip} className="flex-none flex h-12 rounded-t-[28px] overflow-hidden bg-[#EFEBF4] text-[13px] font-bold text-[#4A4258]">
        <div role="group" aria-label="Open loads" className="flex min-w-0">{shown.map((l, i) => {
            const on = l.id === current;
            return <button key={l.id} type="button" data-cons={l.id} aria-pressed={on} title={`${l.mawb}, ${says(l)}`} onClick={() => onPick(l)}
                className={`relative min-w-0 flex items-center gap-2 h-full tabular-nums focus-visible:outline-offset-[-5px] ${i ? 'px-3.5' : 'pl-5 pr-3.5'} ${on ? `z-[1] bg-[#2F1B4D] text-white ${i ? 'rounded-t-[18px]' : 'rounded-tr-[18px]'}` : `hover:text-[#111827] ${fits(l) ? '' : 'text-[#6F6880]'}`}`}>
                {on && i > 0 && curve('left')}{on && curve('right')}<Icon name={MODES.find(m => m.key === modeOf(l))!.icon} cls="w-4 h-4 flex-none" /><span className="truncate">{l.mawb}</span></button>;
        })}</div>
        {rest.length > 0 && <label id="moreLoads" className="relative flex-none flex items-center gap-1 pl-3.5 pr-2 hover:text-[#111827] focus-within:underline underline-offset-4 whitespace-nowrap">{`${rest.length} more`}<Icon name="chevDown" cls="w-3.5 h-3.5" />
            <select aria-label="More open loads" className="absolute inset-0 w-full h-full opacity-0 cursor-pointer text-[16px] text-[#111827]" value="" onChange={e => { const l = rest.find(x => String(x.id) === e.target.value); if (l) onPick(l); }}>
                <option value="" disabled>Choose a load</option>{rest.map(l => <option key={l.id} value={l.id}>{`${l.mawb}, ${says(l)}`}</option>)}</select></label>}
        <button id="newCons" type="button" title="New load" aria-label="New load" onClick={onNew} className={`ml-auto flex-none flex items-center justify-center gap-1.5 h-full whitespace-nowrap text-[#B5432F] hover:text-[#8F3323] focus-visible:outline-offset-[-5px] ${named ? 'pl-3 pr-5' : 'w-[52px] pr-1'}`}><Icon name="plus" cls="w-4 h-4" />{named && 'New load'}</button>
    </div>;
}
