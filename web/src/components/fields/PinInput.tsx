// PIN box for Main Office and the warehouse (4–6 digits).
// Desktop: one wide field. Phones: six boxes like a one-time code — one real (invisible) input lies over them, so
// tapping opens the number pad and each digit fills the next box as a dot. Boxes 5 and 6 are dashed: optional.
import { forwardRef, useState } from 'react';
import { usePhone } from '../../lib/usePhone';

type Props = { id: string; value: string; onChange: (v: string) => void; label: string; placeholder: string; hidden?: boolean; caption?: string };

export const PinInput = forwardRef<HTMLInputElement, Props>(function PinInput({ id, value, onChange, label, placeholder, hidden, caption }, ref) {
    const phone = usePhone();
    const [focus, setFocus] = useState(false);
    if (!phone) {
        return <input id={id} ref={ref} className={`field pin-box${hidden ? ' hidden' : ''}`} type="password" inputMode="numeric" pattern="\d*" maxLength={6} placeholder={placeholder} aria-label={label} autoComplete="off"
            value={value} onChange={e => onChange(e.target.value)} />;
    }
    const len = value.length;
    return (
        <div className={hidden ? 'hidden' : ''} data-pin-boxes={id}>
            {caption && <p className="text-[11px] font-extrabold text-gray-500 mb-2">{caption}</p>}
            <div className="relative">
                <input id={id} ref={ref} type="password" inputMode="numeric" pattern="\d*" maxLength={6} aria-label={label} autoComplete="off"
                    className="absolute inset-0 w-full h-full opacity-0 text-base caret-transparent z-10 cursor-pointer"
                    value={value} onChange={e => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} />
                <div className="grid grid-cols-6 gap-2" aria-hidden="true">
                    {[0, 1, 2, 3, 4, 5].map(i => {
                        const filled = i < len, current = focus && (i === len || (len === 6 && i === 5));
                        return <span key={i} className={`h-14 rounded-2xl border-2 flex items-center justify-center text-2xl font-extrabold transition-colors
                            ${current ? 'border-[#E86D58] bg-white shadow-[0_0_0_4px_rgba(232,109,88,0.15)]' : filled ? 'border-[#111827] bg-white' : 'border-gray-200 bg-[#F8F8FA]'}
                            ${i >= 4 && !filled && !current ? 'border-dashed' : ''}`}>{filled ? '•' : ''}</span>;
                    })}
                </div>
            </div>
        </div>
    );
});
