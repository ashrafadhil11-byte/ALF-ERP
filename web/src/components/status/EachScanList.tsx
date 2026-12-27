// "Save each scan" on Update status: the last shipment very large (readable from a distance), the earlier ones under it.
import { Icon } from '../Icon';
import { PageLink } from '../PageLink';
import type { EachRow } from '../../lib/eachScan';

const secs = (r: EachRow) => Math.max(1, Math.ceil((r.until - Date.now()) / 1000));
const boxes = (r: EachRow) => (r.boxes || 0) > 1 ? `all ${r.boxes} boxes` : r.boxes ? '1 box' : '';
const time = (r: EachRow) => new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const SAYS: Record<EachRow['state'], string> = { checking: 'Checking…', pending: 'Saving…', saving: 'Saving…', saved: 'Saved', waiting: 'Waiting for signal', error: 'Not changed' };
const TONE = (r: EachRow) => r.state === 'error' ? 'text-[#B42318]' : r.state === 'saved' ? 'text-[#0B7A53]' : 'text-[#5F6675]';

function Undo({ r, onUndo, big }: { r: EachRow; onUndo: (r: EachRow) => void; big?: boolean }) {
    return <button type="button" data-undo={r.awb} onClick={() => onUndo(r)} aria-label={`Undo ${r.awb}`}
        className={big ? 'btn btn-dark flex-none tabular-nums !px-5 lg:!px-7 !min-h-[48px]' : 'min-h-[44px] px-2 font-bold underline underline-offset-4 decoration-[#C9CCD3] tabular-nums'}>{`Undo, ${secs(r)} s`}</button>;
}

export function EachScanList({ rows, ready, onUndo }: { rows: EachRow[]; ready: boolean; onUndo: (r: EachRow) => void }) {
    const [last, ...rest] = rows;
    if (!last) return <p className="py-10 text-center text-[14px] text-[#5F6675]" data-each-empty>{ready ? 'Scan the first shipment. It is saved a few seconds later, all its boxes together.' : 'Choose the status first, then scan. Every scan gets that status.'}</p>;
    const bad = last.state === 'error';
    return (
        <>
            <div data-last={last.awb} data-state={last.state} className={`rounded-[24px] px-[18px] py-3.5 lg:px-7 lg:py-4 mt-3 lg:mt-4 flex items-center gap-3 ${bad ? 'bg-[#FEF2F0]' : last.state === 'checking' ? 'bg-[#F7F6F9]' : 'bg-[#E9F6F0]'}`}>
                <div className="flex-1 min-w-0">
                    <p role="status" className={`flex items-center gap-2 font-extrabold text-[13px] ${bad ? 'text-[#B42318]' : last.state === 'checking' ? 'text-[#5F6675]' : 'text-[#0B7A53]'}`}>
                        {last.state !== 'checking' && <Icon name={bad ? 'x' : 'check'} cls="w-[18px] h-[18px] flex-none" />}<span className="break-words min-w-0">{bad ? last.error : last.state === 'checking' ? 'Checking…' : last.state === 'waiting' ? `${last.label}, waiting for signal` : last.label}</span></p>
                    <PageLink page="shipments.html" search={`?awb=${encodeURIComponent(last.awb)}`} className="block font-extrabold tabular-nums tracking-[-.025em] leading-[1.15] text-[clamp(30px,10vw,40px)] lg:text-[54px] break-all">{last.awb}</PageLink>
                    <p className="text-[13px] lg:text-[15px] truncate">{[[last.name, last.city].filter(Boolean).join(', '), boxes(last)].filter(Boolean).join(' · ')}</p>
                </div>
                {last.state === 'pending' && <Undo r={last} onUndo={onUndo} big />}
                {last.state === 'saved' && <span className="font-extrabold text-[#0B7A53]">Saved</span>}
            </div>
            <ul data-each-rows className="mt-1.5">
                {rest.map(r => (
                    <li key={r.id} data-each={r.awb} data-state={r.state} className="flex items-center gap-3 min-h-[50px] py-1 border-b border-[#ECECF0] text-[13px]">
                        <b className="text-[16px] tabular-nums tracking-[-.01em] lg:w-[130px] flex-none">{r.awb}</b>
                        <span className="flex-1 min-w-0 truncate max-lg:hidden">{r.name} <span className="text-[#5F6675]">{boxes(r)}</span></span>
                        <span className={`ml-auto min-w-0 text-right font-bold ${TONE(r)}`}>{r.state === 'error' ? r.error : r.state === 'saved' ? <>{'Saved'}<span className="font-semibold text-[#5F6675]">{` ${time(r)}`}</span></> : SAYS[r.state]}</span>
                        {r.state === 'pending' && <Undo r={r} onUndo={onUndo} />}
                    </li>))}
            </ul>
        </>
    );
}
