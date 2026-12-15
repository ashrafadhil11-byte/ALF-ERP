// Grey shapes of the page while its data loads (a soft shimmer; still for people who turn on "reduce motion").
// .skel is in index.css.
export const Bone = ({ className = '' }: { className?: string }) => <span className={`skel block ${className}`} aria-hidden="true" />;

/** phone list: shipment cards */
export function CardsSkeleton({ rows = 5 }: { rows?: number }) {
    return (<>
        {Array.from({ length: rows }, (_, i) => (
            <li key={i} className="rounded-[1.5rem] bg-white p-4 shadow-[0_10px_30px_-18px_rgba(17,24,39,0.35)]" data-skeleton aria-hidden="true">
                <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 space-y-2"><Bone className="h-4 w-32" /><Bone className="h-3 w-24" /></div>
                    <Bone className="h-6 w-20 rounded-full" />
                </div>
                <Bone className="h-3 w-3/4 mt-3" />
            </li>
        ))}
        <li className="sr-only" role="status">Loading shipments</li>
    </>);
}

/** table rows */
export function RowsSkeleton({ rows = 8, cols }: { rows?: number; cols: number }) {
    return (<>
        {Array.from({ length: rows }, (_, i) => (
            <tr key={i} data-skeleton aria-hidden="true">
                {Array.from({ length: cols }, (_, c) => (
                    <td key={c} className={`p-3 ${c === 0 ? 'pl-4' : ''}`}><Bone className={`h-3.5 ${c === 0 ? 'w-24' : c === cols - 1 ? 'w-6' : 'w-[70%]'}`} />{c === 0 && <Bone className="h-2.5 w-14 mt-1.5" />}</td>
                ))}
            </tr>
        ))}
    </>);
}

/** a dashboard widget */
export function WidgetSkeleton() {
    return (
        <div className="h-full bg-white rounded-[2rem] border border-gray-100/80 p-5 flex flex-col gap-3" data-skeleton role="status" aria-label="Loading">
            <div className="flex items-center gap-2.5"><Bone className="w-9 h-9 rounded-xl" /><Bone className="h-3.5 w-28" /></div>
            <Bone className="h-8 w-20 mt-1" />
            <Bone className="flex-1 min-h-[2rem] w-full rounded-2xl" />
        </div>
    );
}

/** the whole page while its code downloads (the first open of the app) */
export function PageSkeleton() {
    return (
        <main className="flex-1 min-w-0 flex flex-col gap-4 p-1" data-skeleton role="status" aria-label="Loading">
            <Bone className="h-36 w-full rounded-[1.75rem]" />
            <div className="grid grid-cols-4 gap-2">{Array.from({ length: 8 }, (_, i) => <Bone key={i} className="h-[4.75rem] rounded-2xl" />)}</div>
            <Bone className="h-4 w-36 mt-1" />
            <div className="flex flex-col gap-2.5">{Array.from({ length: 4 }, (_, i) => <Bone key={i} className="h-16 rounded-2xl" />)}</div>
        </main>
    );
}
