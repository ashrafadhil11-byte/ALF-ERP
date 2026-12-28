// The alert when a shipment does not match the load: it slides to the load, is stopped and bounces back, then what differs
// is shown side by side. Starts on "Do not add", so Enter (or the next scan) never adds it. Moves: wl-* in index.css.
import { useEffect, useRef } from 'react';
import { Icon } from '../Icon';
import { showDialog } from '../../lib/dialogs';
import { cargoMode, landOf, mismatch, shortLand } from '../../lib/loadBoard';
import { MODES, MODE_NAME, modeOf } from '../../lib/loadModes';
import type { Load } from '../../lib/shipmentRows';

export type Facts = { awb: string; dest_country?: string | null; cargo?: string | null };

/** true = add anyway */
export function wrongLoad(wrong: Facts[], of: number, load: Load): Promise<boolean> {
    navigator.vibrate?.([80, 60, 160]);
    return new Promise(resolve => { const close = showDialog(() => <WrongLoad wrong={wrong} of={of} load={load} done={v => { close(); resolve(v); }} />); });
}

function WrongLoad({ wrong, of, load, done }: { wrong: Facts[]; of: number; load: Load; done: (add: boolean) => void }) {
    const no = useRef<HTMLButtonElement>(null);
    useEffect(() => { no.current?.focus(); }, []);
    const one = of === 1 ? wrong[0] : null, first = wrong[0];
    const iconOf = (m: string | null) => MODES.find(x => x.key === m)?.icon || 'box';
    const goes = landOf(load.dest_country);
    const row = (name: string, theirs: string, ours: string) => { const bad = Boolean(theirs && ours && theirs !== ours);
        return <div data-differs={bad || undefined} className="wl-row first:border-t grid grid-cols-[1fr_auto_1fr] items-center gap-3 min-h-[46px] border-b border-[#ECECF0] text-[16px] font-extrabold"><span className={bad ? 'text-[#B5432F]' : ''}>{theirs || 'Not given'}</span><span className="w-[84px] text-center text-[12px] font-medium text-[#5F6675]">{name}</span><span className="text-right">{ours || 'Any'}</span></div>; };
    return <div className="ui-modal open wl" data-confirm="1" onClick={e => { if (e.target === e.currentTarget) done(false); }}>
        <div className="panel max-w-md" role="alertdialog" aria-modal="true" aria-labelledby="wlTitle" aria-describedby="wlText">
            <h3 id="wlTitle" className="text-[22px] font-extrabold tracking-[-.03em] text-center">{one ? 'Wrong load' : `${wrong.length} of ${of} do not match`}</h3>
            <p id="wlText" className="sr-only">{`${wrong.slice(0, 5).map(w => `${w.awb} ${mismatch(w, load)}`).join('. ')}. ${load.mawb} is ${MODE_NAME[modeOf(load)]}${goes ? ` to ${shortLand(goes)}` : ''}.`}</p>
            <div aria-hidden="true" className="relative flex items-center justify-between h-[92px] mt-3">
                <i className="absolute inset-x-[76px] top-1/2 border-t-2 border-dashed border-[#D9D5E0]" />
                <span className="wl-box relative z-[1] grid place-items-center w-[68px] h-[68px] rounded-[20px] bg-[#FFF1EE] text-[#B5432F]"><Icon name={iconOf(cargoMode(first.cargo))} cls="w-8 h-8" /></span>
                <span className="wl-stop absolute left-1/2 top-1/2 z-[2] grid place-items-center w-11 h-11 -ml-[22px] -mt-[22px] rounded-full bg-[#C94F3A] text-white"><i className="wl-ring absolute inset-0 rounded-full border-2 border-[#C94F3A]" /><Icon name="x" cls="w-5 h-5" /></span>
                <span className="wl-load relative z-[1] grid place-items-center w-[68px] h-[68px] rounded-[20px] bg-[#2F1B4D] text-white"><Icon name={iconOf(modeOf(load))} cls="w-8 h-8" /></span></div>
            <div className="flex justify-between gap-4 text-[13px] font-bold tabular-nums"><span>{one ? one.awb : `${wrong.length} shipments`}</span><span className="text-right break-all">{load.mawb}</span></div>
            {one ? <div className="mt-3">{row('Cargo type', cargoMode(one.cargo) ? MODE_NAME[cargoMode(one.cargo)!] : '', MODE_NAME[modeOf(load)])}{row('Goes to', shortLand(landOf(one.dest_country)), shortLand(goes))}</div>
                : <><p className="text-[12px] text-[#5F6675] text-right">{`${MODE_NAME[modeOf(load)]}${goes ? ` to ${shortLand(goes)}` : ''}`}</p><ul className="mt-2 max-h-[34vh] overflow-y-auto custom-scrollbar">{wrong.map(w => <li key={w.awb} className="wl-row first:border-t flex flex-wrap items-baseline justify-between gap-x-3 py-2.5 border-b border-[#ECECF0] text-[13px]"><b className="text-[15px] font-extrabold tabular-nums">{w.awb}</b><span className="font-bold text-[#B5432F]">{mismatch(w, load)}</span></li>)}</ul></>}
            <div className="grid grid-cols-2 gap-2.5 mt-6"><button type="button" data-v="1" className="btn btn-light justify-center !min-h-[48px]" onClick={() => done(true)}>{one ? 'Add anyway' : 'Add all anyway'}</button>
                <button type="button" data-v="0" ref={no} className="btn btn-dark justify-center !min-h-[48px]" onClick={() => done(false)}>{one ? 'Do not add' : 'Do not add any'}</button></div>
        </div></div>;
}
