// The dark bar at the bottom of All shipments while shipments are ticked: print, update status, add to a load, more.
import { Icon } from '../Icon';
import { openMenu } from '../RowMenu';
import { PageLink } from '../PageLink';
import { boxesOf, kgOf, plural, rowsCsv, toCollect, type Row } from '../../lib/shipmentRows';
import type { PrintDoc } from '../../lib/printMany';
import { toast } from '../../lib/toast';

export function SelectionBar({ rows, onClear, onPrint }: { rows: Row[]; onClear: () => void; onPrint: (doc: PrintDoc) => void }) {
    const awbs = encodeURIComponent(rows.map(r => r.awb).join(',')), due = toCollect(rows);
    const csv = () => {
        const a = document.createElement('a'), url = URL.createObjectURL(new Blob(['\ufeff', rowsCsv(rows)], { type: 'text/csv;charset=utf-8' }));
        a.href = url; a.download = `shipments-${new Date().toLocaleDateString('en-CA')}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    const copy = () => navigator.clipboard.writeText(rows.map(r => r.awb).join('\n')).then(() => toast(true, `${plural(rows.length, 'AWB number')} copied.`), () => toast(false, 'Could not copy. Allow the clipboard for this site.'));
    const btn = 'inline-flex items-center gap-2 min-h-[44px] px-3.5 rounded-full font-bold whitespace-nowrap hover:bg-[#2B3445]';
    return (
        <div data-selection-bar role="region" aria-label="Selected shipments" className="absolute bottom-2 inset-x-0 z-10 mx-auto max-w-[940px] flex items-center gap-1.5 bg-[#111827] text-white text-[13px] rounded-full px-2.5 py-2 shadow-[0_18px_40px_-16px_rgba(17,24,39,.55)]">
            <button type="button" aria-label="Clear selection" title="Clear selection" onClick={onClear} className="grid place-items-center w-11 h-11 rounded-full hover:bg-[#2B3445] flex-none"><Icon name="x" /></button>
            <p className="mr-auto leading-tight min-w-0" aria-live="polite"><b className="block text-[14px] whitespace-nowrap">{`${rows.length} selected`}</b><span className="block truncate text-[12px] text-[#C5CAD4]">{`${plural(boxesOf(rows), 'box', 'boxes')}, ${kgOf(rows)} kg${due ? `, ${due} to collect` : ''}`}</span></p>
            <button type="button" className="btn btn-coral" onClick={() => onPrint('labels')}><Icon name="barcode" />Print labels</button>
            <PageLink page="status-update.html" search={`?awbs=${awbs}`} className={btn}><Icon name="refresh" />Update status</PageLink>
            <PageLink page="consolidation.html" search={`?tab=mawb&add=${awbs}`} className={btn}><Icon name="plane" />Add to load</PageLink>
            <button type="button" aria-haspopup="menu" data-menu-root="" className={btn} onClick={e => openMenu(e.currentTarget, <>
                <button type="button" onClick={() => onPrint('invoices')}><Icon name="receipt" />{' Print invoices'}</button>
                <button type="button" onClick={() => onPrint('receipts')}><Icon name="clipboard" />{' Print receipts'}</button>
                <button type="button" onClick={csv}><Icon name="download" />{' Download list (CSV)'}</button>
                <button type="button" onClick={copy}><Icon name="copy" />{' Copy AWB numbers'}</button></>)}><Icon name="more" />More</button>
        </div>
    );
}
