// Enter or scan an Al-Farha Online order number, and how the parcel arrives. Used in the Book popup and as a page of its
// own (booking.html?fetch=1), which is where staff come back to after saving an order.
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { hrefFor } from '../../lib/pages';
import { AppFrame } from '../frame/AppFrame';
import { ScanInput } from '../fields/Scan';
import { PageLink } from '../PageLink';

/** booking.html with this search (React route or old page) */
export function useBooking() {
    const nav = useNavigate();
    return (search = '') => { const t = hrefFor('booking.html'); if ('to' in t) nav(t.to + search); else location.href = t.href + search; };
}

export function FetchForm({ start = 'drop_off', onGo }: { start?: string; onGo?: () => void }) {
    const go = useBooking();
    const [order, setOrder] = useState('');
    const [intake, setIntake] = useState(start === 'pickup' ? 'pickup' : 'drop_off');
    const box = useRef<HTMLInputElement>(null);
    useEffect(() => { const t = setTimeout(() => box.current?.focus(), 50); return () => clearTimeout(t); }, []);
    const fetchOrder = (v = order) => {
        const no = v.replace(/\s+/g, '').toUpperCase();
        if (!no) return;
        onGo?.();
        go(`?order=${encodeURIComponent(no)}&intake=${intake}`);
    };
    return <form id="fetchForm" className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); fetchOrder(); }}>
        <div className="seg w-full" role="group" aria-label="How the parcel arrives">
            <button type="button" aria-pressed={intake === 'drop_off'} className="flex-1" onClick={() => setIntake('drop_off')}>Drop-off</button>
            <button type="button" aria-pressed={intake === 'pickup'} className="flex-1" onClick={() => setIntake('pickup')}>Pickup</button>
        </div>
        <ScanInput ref={box} mode={code => fetchOrder(code)} inputProps={{ className: 'field font-mono uppercase placeholder:normal-case placeholder:font-sans', placeholder: 'Order number', value: order, onChange: e => setOrder(e.target.value), 'aria-label': 'Al-Farha Online order number', autoComplete: 'off' }} />
        <button className="btn btn-dark w-full" disabled={!order.trim()}>Fetch &amp; review</button>
    </form>;
}

export function FetchPage({ intake, last }: { intake: string; last: string }) {
    return <AppFrame>
        <div id="fetchPage" className="w-full max-w-md mx-auto pt-4 lg:pt-14 pb-10" data-nodirty>
            <h2 className="text-2xl font-extrabold tracking-tight">Fetch an Al-Farha Online order</h2>
            <p className="text-[13px] text-[#5F6675] mt-1 mb-6">Scan or type the order number. You check the details before it is added.</p>
            <FetchForm start={intake} />
            <div className="flex flex-wrap justify-between gap-x-6 gap-y-2 mt-6 text-[13px]">
                {last ? <p className="text-[#5F6675]">Last saved: <PageLink page="shipments.html" search={`?awb=${encodeURIComponent(last)}`} className="font-bold text-[#703280] hover:underline">{last}</PageLink></p> : <span></span>}
                <PageLink page="booking.html" className="font-bold text-[#703280] hover:underline">New booking instead</PageLink>
            </div>
        </div>
    </AppFrame>;
}
