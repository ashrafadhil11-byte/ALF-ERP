// Every page: a pill when there is no signal, and the status updates saved meanwhile (lib/scanQueue) go out as soon as it is back.
import { useEffect } from 'react';
import { PageLink } from '../PageLink';
import { flushQueue, useOnline, useScanQueue } from '../../lib/scanQueue';
import { toast } from '../../lib/toast';

export function OfflineBar() {
    const online = useOnline();
    const waiting = useScanQueue().filter(q => !q.error).length;

    useEffect(() => {
        const go = async () => {
            const r = await flushQueue();
            if (r.sent) toast(true, `Back online: ${r.sent} saved update(s) sent.`);
            if (r.refused) toast(false, `${r.refused} saved update(s) were not accepted. Open Scan to see why.`);
        };
        go();
        window.addEventListener('online', go);
        return () => window.removeEventListener('online', go);
    }, []);

    if (online) return null;
    return (
        <div role="status" data-offline className="fixed left-1/2 -translate-x-1/2 z-[60] top-[calc(env(safe-area-inset-top,0px)+0.5rem)] max-w-[calc(100vw-1.5rem)]">
            <PageLink page="status-update.html" className="flex items-center gap-2 rounded-full bg-[#111827] text-white pl-3 pr-4 py-2 text-[11px] font-extrabold shadow-lg">
                <span className="w-2 h-2 rounded-full bg-amber-400 flex-shrink-0"></span>
                <span className="truncate">{waiting ? `No signal · ${waiting} update${waiting === 1 ? '' : 's'} waiting` : 'No signal · scans are saved on this phone'}</span>
            </PageLink>
        </div>
    );
}
