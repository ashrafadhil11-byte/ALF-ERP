// "Balance left": when a customer pays less than the invoice, staff choose what happens to the rest: keep it pending,
// give it as a discount (with the reason), or round it off. Above the small-difference limit (the database's
// round_off_limit) Round off asks "are you sure? there is a big difference" and is sent as round_off_big.
import { useEffect, useState } from 'react';
import { confirm } from '../../lib/dialogs';

const THREE = ['OMR', 'BHD', 'KWD', 'JOD', 'TND', 'LYD', 'IQD'];
export const roundOffLimit = (currency: string, total: number) =>
    Math.min(THREE.includes(String(currency).toUpperCase()) ? 1 : 10, Math.round((+total || 0) * 0.05 * 1000) / 1000);

export type Rest = '' | 'round' | 'discount';   // '' = stays due
type Props = { currency: string; total: number; balance: number; amount: number; value: Rest; onChange: (rest: Rest) => void; reason: string; onReason: (why: string) => void };

/** the leftover is above the small-difference limit: rounding it off needs a confirmation (sent as round_off_big) */
export const isBigRoundOff = (currency: string, total: number, balance: number, amount: number) => {
    const left = Math.round((balance - amount) * 1000) / 1000;
    return amount > 0 && left > roundOffLimit(currency, total);
};

/** what the choice adds to a payment sent to the server */
export const restBody = (rest: Rest, reason: string, big: boolean) => rest === 'discount' ? { discount_rest: true, discount_reason: reason.trim() || undefined }
    : rest === 'round' ? { round_off: true, round_off_big: big || undefined } : {};

/** controlled. A big round-off asks "are you sure?" first. */
export function RoundOff({ currency, total, balance, amount, value, onChange, reason, onReason }: Props) {
    const dp = THREE.includes(String(currency).toUpperCase()) ? 3 : 2;
    const left = Math.round((balance - amount) * 1000) / 1000;
    const big = isBigRoundOff(currency, total, balance, amount);
    const [okFor, setOkFor] = useState<number | null>(null);   // the big leftover staff confirmed
    // nothing left, or a big round-off that was not confirmed (the amount changed): back to Keep pending
    useEffect(() => {
        if (value && (!(amount > 0) || left <= 0 || (value === 'round' && big && okFor !== left))) onChange('');
    }, [amount, left, big, okFor, value, onChange]);
    if (!(amount > 0) || left <= 0) return null;
    const due = `${currency} ${left.toFixed(dp)}`;
    const pickRound = async () => {
        if (!big) return onChange('round');
        const yes = await confirm({ warn: true, danger: true, title: 'Are you sure? There is a big difference',
            message: <>{`The customer paid ${currency} ${amount.toFixed(dp)} of ${currency} ${balance.toFixed(dp)}. `}
                <b className="text-gray-900">{`${due} will be written off`}</b>{' and the invoice marked fully paid. Usually only small differences are rounded off '}
                {`(up to ${currency} ${roundOffLimit(currency, total).toFixed(dp)} here).`}</>,
            confirmText: `Yes, write off ${due}` });
        if (yes) { setOkFor(left); onChange('round'); }
    };
    const opt = (rest: Rest, title: string, sub: string) =>
        <button type="button" role="radio" aria-checked={value === rest} data-roundoff={rest || 'pending'} onClick={() => (rest === 'round' ? pickRound() : onChange(rest))}
            className={`text-left rounded-xl border px-3 py-2.5 ${value === rest ? 'bg-[#111827] text-white border-[#111827]' : 'bg-white border-gray-200 text-gray-700'}`}>
            <span className="block text-xs font-extrabold">{title}</span><span className={`block text-[11px] leading-snug ${value === rest ? 'text-gray-300' : 'text-gray-500'}`}>{sub}</span></button>;
    return <div className="mt-2" data-roundoff-pick="" data-big={big ? '1' : ''}>
        <p className="text-[11px] font-bold text-amber-700 mb-1.5">{big ? `Part payment — ${due} left on the invoice (a big difference)` : `${due} left on the invoice`}</p>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Balance left">
            {opt('', 'Keep pending', 'It stays due')}
            {opt('discount', 'Give as discount', 'Nothing left to pay')}
            {opt('round', 'Round off', 'Mark fully paid')}
        </div>
        {value === 'discount' && <input className="field mt-2" aria-label="Why the discount" placeholder="Why? e.g. regular customer (optional)" maxLength={200} value={reason} onChange={e => onReason(e.target.value)} />}
    </div>;
}

/** for the plain (uncontrolled) Accounts form: follows the amount input by id; the choice is read from the wrapper's data-rest / data-round-big / data-reason */
export function RoundOffFor({ amountId, currency, total, balance }: { amountId: string; currency: string; total: number; balance: number }) {
    const [amount, setAmount] = useState(() => +((document.getElementById(amountId) as HTMLInputElement | null)?.value || balance));
    const [rest, setRest] = useState<Rest>('');
    const [reason, setReason] = useState('');
    useEffect(() => {
        const on = (e: Event) => { const t = e.target as HTMLInputElement; if (t.id === amountId) setAmount(+t.value || 0); };
        document.addEventListener('input', on, true);
        return () => document.removeEventListener('input', on, true);
    }, [amountId]);
    return <div id={`${amountId}Round`} data-rest={rest} data-reason={reason} data-round-big={rest === 'round' && isBigRoundOff(currency, total, balance, amount) ? '1' : ''}>
        <RoundOff currency={currency} total={total} balance={balance} amount={amount} value={rest} onChange={setRest} reason={reason} onReason={setReason} /></div>;
}
