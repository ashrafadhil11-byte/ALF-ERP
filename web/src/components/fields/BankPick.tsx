// "Into which bank" for card and bank-transfer receipts. The list is the company's banks this branch can take money
// into (Main Office's and its own); card shows only banks with a card machine (set in Main Office → Accounts).
// Card: the bank's charge % on this payment (prefilled from the machine, editable): the customer is credited in full,
// the bank pays in the amount less the charge. Sent as card_fee_pct; plain forms read it from #<id>Fee.
// Data: GET /api/accounts?view=pay_accounts&branch=
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';

export type PayAccount = { account_code: string; name: string; bank_name?: string | null; pos: boolean; main_office: boolean; card_fee_pct?: number | string | null };
const cache: Record<string, Promise<PayAccount[]>> = {};
export function payAccounts(branch: string) {
    const k = branch || '-';
    if (!cache[k]) cache[k] = api<{ accounts: PayAccount[] }>(`/api/accounts?view=pay_accounts${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`)
        .then(r => r.accounts || []).catch(() => { delete cache[k]; return []; });
    return cache[k];
}
const kindOf = (method?: string) => method === 'card' ? 'card' : method === 'bank' || method === 'bank_transfer' ? 'bank' : null;

/** controlled: shows itself only for card / bank transfer */
export function BankPick({ branch, method, value, onChange, id = 'payBank', fee: feeIn, onFee, amount, accounts }: {
    branch: string; method?: string; value: string; onChange: (v: string) => void; id?: string;
    fee?: string; onFee?: (v: string) => void; amount?: number | string;
    accounts?: PayAccount[];      // the banks, when the screen already has them (POS tablets have no ERP sign-in)
}) {
    const [loaded, setList] = useState<PayAccount[] | null>(null);
    const list = accounts || loaded;
    const [feeOwn, setFeeOwn] = useState('');
    const fee = feeIn ?? feeOwn;
    const setFee = (v: string) => { setFeeOwn(v); onFee?.(v); };
    useEffect(() => { if (accounts) return; let on = true; payAccounts(branch).then(l => on && setList(l)); return () => { on = false; }; /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [branch, !accounts]);
    const kind = kindOf(method);
    const ok = (list || []).filter(a => kind === 'bank' || a.pos);
    // method changed: one choice → chosen, otherwise staff choose again (never carried over from card to transfer)
    useEffect(() => {
        if (!kind || !list) return;
        onChange(ok.length === 1 ? ok[0].account_code : '');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [kind, list]);
    // the machine chosen → its usual charge
    useEffect(() => {
        if (kind !== 'card' || !list) return;
        const a = list.find(x => x.account_code === value);
        setFee(a ? String(+(a.card_fee_pct || 0)) : '');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [kind, value, list]);
    if (!kind || !list || !list.length) return null;
    if (!ok.length) return <p className="text-[11px] font-bold text-amber-600" data-bank-none="">No card machine is set up. Main Office can tick "Card machine" on the bank in Accounts.</p>;
    return <div data-bank-pick="">
        <label className="ui-label" htmlFor={id}>{kind === 'card' ? 'Card machine (bank)' : 'Into which bank'} <span className="req">*</span></label>
        <select id={id} className="field" required value={value} onChange={e => onChange(e.target.value)}>
            <option value="">Choose…</option>
            {ok.map(a => <option key={a.account_code} value={a.account_code}>{a.name + (a.main_office ? '' : ' (this branch)')}</option>)}
        </select>
        {kind === 'card' && value && <CardFee id={`${id}Fee`} fee={fee} onFee={setFee} amount={amount} />}
    </div>;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** "Bank charge %": what the bank keeps from this card payment */
function CardFee({ id, fee, onFee, amount }: { id: string; fee: string; onFee: (v: string) => void; amount?: number | string }) {
    const amt = +(amount || 0), pct = +fee || 0, kept = r3(amt * pct / 100);
    return <div className="mt-2" data-card-fee="">
        <label className="ui-label" htmlFor={id}>Bank charge %</label>
        <input id={id} name="card_fee_pct" type="number" min="0" max="20" step="0.001" inputMode="decimal" className="field" placeholder="0" value={fee} onChange={e => onFee(e.target.value)} />
        <p className="text-[10px] text-gray-400 mt-1">{amt > 0 && pct > 0
            ? `Bank keeps ${kept.toFixed(3)}, the bank receives ${r3(amt - kept).toFixed(3)}. The customer is credited ${amt.toFixed(3)}.`
            : 'What the bank keeps from this card payment. The customer is credited in full.'}</p>
    </div>;
}

/** for the plain forms in Accounts: follows a method <select> (and a branch <select>) by their ids; the value is read by id */
export function BankPickFor({ methodId, branch, branchId, id, amount }: { methodId: string; branch: () => string; branchId?: string; id: string; amount?: number | string }) {
    const [method, setMethod] = useState('');
    const [br, setBr] = useState('');
    const [value, setValue] = useState('');
    useEffect(() => {
        const read = () => {
            setMethod((document.getElementById(methodId) as HTMLSelectElement | null)?.value || '');
            setBr(branch());
        };
        read();
        const on = (e: Event) => { const t = e.target as HTMLElement; if (t.id === methodId || (branchId && t.id === branchId)) read(); };
        document.addEventListener('change', on, true);
        return () => document.removeEventListener('change', on, true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [methodId, branchId]);
    return <BankPick branch={br} method={method} value={value} onChange={setValue} id={id} amount={amount} />;
}
