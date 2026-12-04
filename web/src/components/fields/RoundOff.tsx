// "Balance left": when a customer pays a little less than the invoice (21.640 billed, 21.500 paid), staff choose to
// round off the 0.140 and mark the invoice fully paid, or keep it pending. Above the small-difference limit (the
// database's round_off_limit) Round off asks "are you sure? there is a big difference" and is sent as round_off_big.
import { useEffect, useState } from 'react';
import { confirm } from '../../lib/dialogs';

const THREE = ['OMR', 'BHD', 'KWD', 'JOD', 'TND', 'LYD', 'IQD'];
export const roundOffLimit = (currency: string, total: number) =>
    Math.min(THREE.includes(String(currency).toUpperCase()) ? 1 : 10, Math.round((+total || 0) * 0.05 * 1000) / 1000);

type Props = { currency: string; total: number; balance: number; amount: number; value: boolean; onChange: (round: boolean) => void };

/** the leftover is above the small-difference limit: rounding it off needs a confirmation (sent as round_off_big) */
export const isBigRoundOff = (currency: string, total: number, balance: number, amount: number) => {
    const left = Math.round((balance - amount) * 1000) / 1000;
    return amount > 0 && left > roundOffLimit(currency, total);
};

/** controlled: value true = round off and mark paid. A big difference asks "are you sure?" first. */
export function RoundOff({ currency, total, balance, amount, value, onChange }: Props) {
    const dp = THREE.includes(String(currency).toUpperCase()) ? 3 : 2;
    const left = Math.round((balance - amount) * 1000) / 1000;
    const big = isBigRoundOff(currency, total, balance, amount);
    const [okFor, setOkFor] = useState<number | null>(null);   // the big leftover staff confirmed
    // nothing left, or a big leftover that was not confirmed (the amount changed): back to Keep pending
    useEffect(() => {
        if (value && (!(amount > 0) || left <= 0 || (big && okFor !== left))) onChange(false);
    }, [amount, left, big, okFor, value, onChange]);
    if (!(amount > 0) || left <= 0) return null;
    const due = `${currency} ${left.toFixed(dp)}`;
    const pickRound = async () => {
        if (!big) return onChange(true);
        const yes = await confirm({ warn: true, danger: true, title: 'Are you sure? There is a big difference',
            message: <>{`The customer paid ${currency} ${amount.toFixed(dp)} of ${currency} ${balance.toFixed(dp)}. `}
                <b className="text-gray-900">{`${due} will be written off`}</b>{' and the invoice marked fully paid. Usually only small differences are rounded off '}
                {`(up to ${currency} ${roundOffLimit(currency, total).toFixed(dp)} here).`}</>,
            confirmText: `Yes, write off ${due}` });
        if (yes) { setOkFor(left); onChange(true); }
    };
    const opt = (round: boolean, title: string, sub: string) =>
        <button type="button" role="radio" aria-checked={value === round} data-roundoff={round ? 'round' : 'pending'} onClick={() => (round ? pickRound() : onChange(false))}
            className={`text-left rounded-xl border px-3 py-2.5 ${value === round ? 'bg-[#111827] text-white border-[#111827]' : 'bg-white border-gray-200 text-gray-700'}`}>
            <span className="block text-xs font-extrabold">{title}</span><span className={`block text-[10px] ${value === round ? 'text-gray-300' : 'text-gray-400'}`}>{sub}</span></button>;
    return <div className="mt-2" data-roundoff-pick="" data-big={big ? '1' : ''}>
        <p className="text-[11px] font-bold text-amber-600 mb-1.5">{big ? `Part payment — ${due} left on the invoice (a big difference)` : `${due} left on the invoice`}</p>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Balance left">
            {opt(true, 'Round off', `Write off ${due} · mark fully paid`)}
            {opt(false, 'Keep pending', `${due} stays due`)}
        </div>
    </div>;
}

/** for the plain (uncontrolled) Accounts form: follows the amount input by id; the choice is read from data-round on the wrapper */
export function RoundOffFor({ amountId, currency, total, balance }: { amountId: string; currency: string; total: number; balance: number }) {
    const [amount, setAmount] = useState(() => +((document.getElementById(amountId) as HTMLInputElement | null)?.value || balance));
    const [round, setRound] = useState(false);
    useEffect(() => {
        const on = (e: Event) => { const t = e.target as HTMLInputElement; if (t.id === amountId) setAmount(+t.value || 0); };
        document.addEventListener('input', on, true);
        return () => document.removeEventListener('input', on, true);
    }, [amountId]);
    return <div id={`${amountId}Round`} data-round={round ? '1' : ''} data-round-big={round && isBigRoundOff(currency, total, balance, amount) ? '1' : ''}><RoundOff currency={currency} total={total} balance={balance} amount={amount} value={round} onChange={setRound} /></div>;
}
