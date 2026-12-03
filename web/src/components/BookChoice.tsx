// "Book a shipment" (bottom bar, side menu, + menu, phone home, Shipments) opens this popup first:
//   New booking                 → the counter booking form
//   From Al-Farha Online        → type or scan the order number, Drop-off / Pickup → Shipments fetches it and opens
//                                 the review form (same as "Quick add from Al-Farha Online" there)
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { showDialog } from '../lib/dialogs';
import { hrefFor, type PageFile } from '../lib/pages';
import { Icon } from './Icon';
import { ScanInput } from './fields/Scan';

export function openBook() {
    const close = showDialog(() => <BookChoice close={() => close()} />);
}

/** go to an ERP page (React route or old page) */
function useGo() {
    const nav = useNavigate();
    return (page: PageFile, search = '') => {
        const t = hrefFor(page);
        if ('to' in t) nav(t.to + search); else location.href = t.href + search;
    };
}

function BookChoice({ close }: { close: () => void }) {
    const go = useGo();
    const [step, setStep] = useState<'pick' | 'online'>('pick');
    const [order, setOrder] = useState('');
    const [intake, setIntake] = useState<'drop_off' | 'pickup'>('drop_off');
    const box = useRef<HTMLInputElement>(null);
    useEffect(() => {
        const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
        window.addEventListener('keydown', k);
        return () => window.removeEventListener('keydown', k);
    }, [close]);
    useEffect(() => { if (step === 'online') setTimeout(() => box.current?.focus(), 50); }, [step]);

    const fetchOrder = (v = order) => {
        const no = v.trim().toUpperCase();
        if (!no) return;
        close();
        go('shipments.html', `?order=${encodeURIComponent(no)}&intake=${intake}`);
    };

    const option = (tone: string, icon: Parameters<typeof Icon>[0]['name'], title: string, hint: string, onClick: () => void, id: string) => (
        <button type="button" onClick={onClick} data-book={id}
            className="w-full text-left flex items-center gap-4 rounded-[1.5rem] bg-[#F8F8FA] hover:bg-[#F1F1F4] p-4 active:scale-[0.98] transition-all">
            <span className={`w-14 h-14 rounded-[1.25rem] flex items-center justify-center flex-shrink-0 ${tone}`}><Icon name={icon} duo cls="w-7 h-7" /></span>
            <span className="flex-1 min-w-0"><span className="block text-[15px] font-extrabold text-gray-900">{title}</span><span className="block text-xs text-gray-400 leading-snug">{hint}</span></span>
            <Icon name="arrowRight" cls="w-5 h-5 text-gray-300" />
        </button>
    );

    return (
        <div className="ui-modal open !items-end sm:!items-center" data-nodirty onClick={e => { if (e.target === e.currentTarget) close(); }}>
            <div className="panel max-w-md w-full !p-5 !rounded-b-none sm:!rounded-b-[2rem] pb-[max(1.25rem,env(safe-area-inset-bottom))]" role="dialog" aria-modal="true" aria-label="Book a shipment">
                <div className="sm:hidden w-10 h-1.5 rounded-full bg-gray-200 mx-auto -mt-1 mb-4" aria-hidden="true"></div>
                <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-2">
                        {step === 'online' && <button type="button" onClick={() => setStep('pick')} className="icon-btn bg-[#F8F8FA]" aria-label="Back"><Icon name="arrowLeft" /></button>}
                        <div><p className="text-lg font-extrabold tracking-tight">{step === 'pick' ? 'Book a shipment' : 'From Al-Farha Online'}</p>
                            <p className="text-xs text-gray-400">{step === 'pick' ? 'How is this shipment coming in?' : 'Scan or type the order number. You check the details before it is added.'}</p></div>
                    </div>
                    <button type="button" onClick={close} className="icon-btn bg-[#F8F8FA]" aria-label="Close"><Icon name="x" /></button>
                </div>

                {step === 'pick' ? (
                    <div className="flex flex-col gap-2.5">
                        {option('bg-[#E86D58] text-white', 'plus', 'Create a new booking', 'Walk-in or phone customer: sender, receiver, boxes, price', () => { close(); go('booking.html'); }, 'new')}
                        {option('bg-[#111827] text-white', 'globe', 'Add from Al-Farha Online', 'An order the customer already placed online', () => setStep('online'), 'online')}
                    </div>
                ) : (
                    <form className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); fetchOrder(); }}>
                        <div className="seg w-full" role="group" aria-label="How the parcel arrives">
                            <button type="button" aria-pressed={intake === 'drop_off'} className="flex-1" onClick={() => setIntake('drop_off')}>Drop-off</button>
                            <button type="button" aria-pressed={intake === 'pickup'} className="flex-1" onClick={() => setIntake('pickup')}>Pickup</button>
                        </div>
                        <ScanInput ref={box} mode={code => fetchOrder(code)} inputProps={{ className: 'field font-mono uppercase placeholder:normal-case placeholder:font-sans', placeholder: 'Order number', value: order, onChange: e => setOrder(e.target.value), 'aria-label': 'Al-Farha Online order number', autoComplete: 'off', enterKeyHint: 'go' }} />
                        <button className="btn btn-dark w-full" disabled={!order.trim()}>Fetch &amp; review</button>
                    </form>
                )}
            </div>
        </div>
    );
}
