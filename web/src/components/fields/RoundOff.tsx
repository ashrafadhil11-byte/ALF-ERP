// "Balance left": when a customer pays a little less than the invoice (21.640 billed, 21.500 paid), staff choose to
// round off the 0.140 and mark the invoice fully paid, or keep it pending. Rounding is only offered for small
// differences — the same limit the database checks (payment_record_round / round_off_limit).
import { useEffect, useState } from 'react';

const THREE = ['OMR', 'BHD', 'KWD', 'JOD', 'TND', 'LYD', 'IQD'];
export const roundOffLimit = (currency: string, total: number) =>
    Math.min(THREE.includes(String(currency).toUpperCase()) ? 1 : 10, Math.round((+total || 0) * 0.05 * 1000) / 1000);

type Props = { currency: string; total: number; balance: number; amount: number; value: boolean; onChange: (round: boolean) => void };

/** controlled: value true = round off and mark paid */
export function RoundOff({ currency, total, balance, amount, value, onChange }: Props) {
    const dp = THREE.includes(String(currency).toUpperCase()) ? 3 : 2;
    const left = Math.round((balance - amount) * 1000) / 1000;
    const can = amount > 0 && left > 0 && left <= roundOffLimit(currency, total);
    useEffect(() => { if (!can && value) onChange(false); }, [can, value, onChange]);
    if (!(amount > 0) || left <= 0) return null;
    const due = `${currency} ${left.toFixed(dp)}`;
    if (!can) return <p className="text-[11px] font-bold text-amber-600 mt-1" data-roundoff="none">{`Part payment — ${due} will still be due`}</p>;
    const opt = (round: boolean, title: string, sub: string) =>
        <button type="button" role="radio" aria-checked={value === round} data-roundoff={round ? 'round' : 'pending'} onClick={() => onChange(round)}
            className={`text-left rounded-xl border px-3 py-2.5 ${value === round ? 'bg-[#111827] text-white border-[#111827]' : 'bg-white border-gray-200 text-gray-700'}`}>
            <span className="block text-xs font-extrabold">{title}</span><span className={`block text-[10px] ${value === round ? 'text-gray-300' : 'text-gray-400'}`}>{sub}</span></button>;
    return <div className="mt-2" data-roundoff-pick="">
        <p className="text-[11px] font-bold text-amber-600 mb-1.5">{`${due} left on the invoice`}</p>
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
    return <div id={`${amountId}Round`} data-round={round ? '1' : ''}><RoundOff currency={currency} total={total} balance={balance} amount={amount} value={round} onChange={setRound} /></div>;
}
