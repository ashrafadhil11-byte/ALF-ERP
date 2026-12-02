// "Into which bank" for card and bank-transfer receipts. The list is the company's banks this branch can take money
// into (Main Office's and its own); card shows only banks with a card machine (set in Main Office → Accounts).
// Data: GET /api/accounts?view=pay_accounts&branch=
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';

export type PayAccount = { account_code: string; name: string; bank_name?: string | null; pos: boolean; main_office: boolean };
const cache: Record<string, Promise<PayAccount[]>> = {};
export function payAccounts(branch: string) {
    const k = branch || '-';
    if (!cache[k]) cache[k] = api<{ accounts: PayAccount[] }>(`/api/accounts?view=pay_accounts${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`)
        .then(r => r.accounts || []).catch(() => { delete cache[k]; return []; });
    return cache[k];
}
const kindOf = (method?: string) => method === 'card' ? 'card' : method === 'bank' || method === 'bank_transfer' ? 'bank' : null;

/** controlled: shows itself only for card / bank transfer */
export function BankPick({ branch, method, value, onChange, id = 'payBank' }: { branch: string; method?: string; value: string; onChange: (v: string) => void; id?: string }) {
    const [list, setList] = useState<PayAccount[] | null>(null);
    useEffect(() => { let on = true; payAccounts(branch).then(l => on && setList(l)); return () => { on = false; }; }, [branch]);
    const kind = kindOf(method);
    const ok = (list || []).filter(a => kind === 'bank' || a.pos);
    // method changed: one choice → chosen, otherwise staff choose again (never carried over from card to transfer)
    useEffect(() => {
        if (!kind || !list) return;
        onChange(ok.length === 1 ? ok[0].account_code : '');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [kind, list]);
    if (!kind || !list || !list.length) return null;
    if (!ok.length) return <p className="text-[11px] font-bold text-amber-600" data-bank-none="">No card machine is set up. Main Office can tick "Card machine" on the bank in Accounts.</p>;
    return <div data-bank-pick="">
        <label className="ui-label" htmlFor={id}>{kind === 'card' ? 'Card machine (bank)' : 'Into which bank'} <span className="req">*</span></label>
        <select id={id} className="field" required value={value} onChange={e => onChange(e.target.value)}>
            <option value="">Choose…</option>
            {ok.map(a => <option key={a.account_code} value={a.account_code}>{a.name + (a.main_office ? '' : ' (this branch)')}</option>)}
        </select>
    </div>;
}

/** for the plain forms in Accounts: follows a method <select> (and a branch <select>) by their ids; the value is read by id */
export function BankPickFor({ methodId, branch, branchId, id }: { methodId: string; branch: () => string; branchId?: string; id: string }) {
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
    return <BankPick branch={br} method={method} value={value} onChange={setValue} id={id} />;
}
