// The daybook for one branch, one currency, one day: everything that moved money, read from the journal (so voids
// are already there as their own lines). Used by Accounts → Close today's cash and its WhatsApp report.
//
//   opening        cash at the start of the day (last count + anything since)
//   receipts       every receipt of the day (cash, card, bank), each split into cargo and packing materials by
//                  the lines of the invoice it paid (freight / package / charges = cargo, materials = packing)
//   cash_out       cash that left the drawer: expenses, supplier payments, purchases, load costs, transfers, reversals
//   other_in       cash that came in some other way (transfer received, a voided expense put back ...)
//   expected       what should be in the drawer: opening + cash in − cash out

const CASH = '1000', CARD = '1010', BANK = '1020', AR = '1100', FROM_BRANCHES = '1160';
const METHOD_OF = { [CASH]: 'cash', [CARD]: 'card', [BANK]: 'bank' };
const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

// what each kind of cash movement is called on the daybook
export const KIND_LABEL = {
    expense: 'Expenses', supplier_payment: 'Supplier payments', purchase: 'Purchases', cost: 'Load costs',
    transfer: 'Transfers', void: 'Reversals', manual: 'Other', internal: 'Other', loyalty: 'Other', invoice: 'Other', stock: 'Other', roundoff: 'Other'
};

/** the cargo / packing share of an invoice: { cargo, materials } fractions that add up to 1 */
export function invoiceSplit(inv) {
    const lines = Array.isArray(inv?.lines) ? inv.lines : [];
    let cargo = 0, materials = 0;
    for (const l of lines) {
        const amt = Number(l?.amount ?? (Number(l?.qty) || 0) * (Number(l?.rate) || 0)) || 0;
        if (l?.kind === 'material') materials += amt; else cargo += amt;
    }
    const all = cargo + materials;
    return all > 0 ? { cargo: cargo / all, materials: materials / all } : { cargo: 1, materials: 0 };
}

/**
 * @param day      cash_day() result: { opening, cash_in, cash_out, expected, last_closed }
 * @param entries  journal entries of the day (not 'closing'), each with journal_lines [{ account_code, debit, credit }]
 * @param payments { id: { receipt_no, method, customer_name, invoice_id, bank } }
 * @param invoices { id: { invoice_no, lines } }
 * @param expenses { id: { expense_no, paid_to, notes, account_name } }
 */
export function buildDaybook(day = {}, entries = [], { payments = {}, invoices = {}, expenses = {} } = {}) {
    const receipts = [], cashOut = [], otherIn = [];
    const sorted = [...entries].sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    for (const e of sorted) {
        const lines = e.journal_lines || [];
        if (e.source === 'payment') {
            // what the customer paid = what came off their balance (1100). The money went to the drawer (1000), the old
            // card / bank lines, a bank of this branch, or a Main Office bank (then this branch's side is 2060).
            const p = payments[e.source_id] || {};
            const amount = r3(lines.filter(l => l.account_code === AR).reduce((s, l) => s + Number(l.credit) - Number(l.debit), 0));
            if (!amount) {
                // Main Office's side of a branch receipt: card / transfer straight into a Main Office bank (not in the drawer)
                const got = r3(lines.filter(l => l.account_code === FROM_BRANCHES).reduce((s, l) => s + Number(l.credit) - Number(l.debit), 0));
                if (got) receipts.push({ at: e.created_at, ref: p.receipt_no || e.memo, invoice: null, customer: p.customer_name || null, branch: p.branch_code || null,
                    method: p.method && p.method !== 'cash' ? p.method : 'bank', bank: p.bank || null, amount: got, cargo: got, materials: 0, by: e.created_by_name || null });
                continue;
            }
            const onCash = lines.some(l => l.account_code === CASH && Number(l.debit) > 0);
            const method = onCash ? 'cash' : (p.method && p.method !== 'cash' ? p.method : METHOD_OF[lines.find(l => Number(l.debit) > 0)?.account_code] || 'bank');
            const inv = invoices[p.invoice_id] || {};
            const s = invoiceSplit(inv);
            const cargo = r3(amount * s.cargo);
            receipts.push({ at: e.created_at, ref: p.receipt_no || e.memo, invoice: inv.invoice_no || null, customer: p.customer_name || null,
                method, bank: method === 'cash' ? null : p.bank || null, amount, cargo, materials: r3(amount - cargo), by: e.created_by_name || null });
            continue;
        }
        const cash = lines.filter(l => l.account_code === CASH);
        const net = r3(cash.reduce((s, l) => s + Number(l.debit) - Number(l.credit), 0));
        if (!net) continue;
        const x = e.source === 'expense' ? expenses[e.source_id] : null;
        const row = { at: e.created_at, kind: e.source, label: KIND_LABEL[e.source] || 'Other',
            ref: x?.expense_no || String(e.memo || '').split(' ')[0] || null,
            detail: x ? [x.account_name, x.paid_to, x.notes].filter(Boolean).join(' · ') : e.memo || null,
            amount: Math.abs(net), by: e.created_by_name || null };
        (net < 0 ? cashOut : otherIn).push(row);
    }
    const sum = (rows, k = 'amount') => r3(rows.reduce((s, r) => s + (Number(r[k]) || 0), 0));
    const byMethod = (m) => { const rs = receipts.filter(r => r.method === m); return { amount: sum(rs), cargo: sum(rs, 'cargo'), materials: sum(rs, 'materials'), count: rs.length }; };
    const outGroups = {};
    for (const r of cashOut) outGroups[r.label] = r3((outGroups[r.label] || 0) + r.amount);
    const cashRec = byMethod('cash');
    // card and transfer receipts by the bank they went into (not in the drawer)
    const banks = {};
    for (const r of receipts) if (r.method !== 'cash') {
        const k = `${r.method}|${r.bank || ''}`;
        banks[k] = banks[k] || { method: r.method, bank: r.bank || null, amount: 0, count: 0 };
        banks[k].amount = r3(banks[k].amount + r.amount); banks[k].count++;
    }
    return {
        opening: r3(day.opening), last_closed: day.last_closed || null,
        receipts, by_bank: Object.values(banks), received: { cash: cashRec, card: byMethod('card'), bank: byMethod('bank'), all: { amount: sum(receipts), cargo: sum(receipts, 'cargo'), materials: sum(receipts, 'materials') } },
        other_in: otherIn, other_in_total: sum(otherIn),
        cash_out: cashOut, cash_out_total: sum(cashOut), cash_out_groups: outGroups,
        cash_in: r3(day.cash_in), cash_out_journal: r3(day.cash_out),
        expected: r3(day.expected)
    };
}

// Notes and coins counted at closing. Value → shown as. Unknown currencies count the total only.
export const DENOMINATIONS = {
    OMR: [50, 20, 10, 5, 1, 0.5, 0.1, 0.05, 0.025, 0.01, 0.005],
    AED: [1000, 500, 200, 100, 50, 20, 10, 5, 1, 0.5, 0.25],
    SAR: [500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.25],
    INR: [500, 200, 100, 50, 20, 10, 5, 2, 1],
    USD: [100, 50, 20, 10, 5, 2, 1],
    QAR: [500, 200, 100, 50, 10, 5, 1], KWD: [20, 10, 5, 1, 0.5, 0.25, 0.1, 0.05, 0.02, 0.01, 0.005], BHD: [20, 10, 5, 1, 0.5, 0.1, 0.05, 0.025, 0.01, 0.005]
};

/** { "20": 3, "0.5": 4 } → clean counts (whole, ≥ 0, known notes only) and their total */
export function countDenominations(currency, counts) {
    const notes = DENOMINATIONS[String(currency || '').toUpperCase()];
    if (!notes || !counts || typeof counts !== 'object') return null;
    const out = {}; let total = 0;
    for (const v of notes) {
        const n = Math.floor(Number(counts[String(v)]) || 0);
        if (n > 0) { out[String(v)] = n; total += n * v; }
    }
    return Object.keys(out).length ? { counts: out, total: r3(total) } : null;
}

/** loads the day's entries and their documents, and puts a daybook (and the notes / coins list) on each currency day.
 *  get(path) reads PostgREST; used by Accounts (branches) and Main Office. */
export async function addDaybooks(get, branch, date, days) {
    const enc = encodeURIComponent;
    // every money movement of the day, receipts split into cargo / packing materials
    const entries = await get(`journal_entries?branch_code=eq.${enc(branch)}&entry_date=eq.${enc(date)}&source=neq.closing&select=id,currency,source,source_id,memo,created_at,created_by_name,journal_lines(account_code,debit,credit)&order=created_at&limit=2000`);
    const ids = (src) => [...new Set(entries.filter(e => e.source === src && e.source_id).map(e => e.source_id))];
    const inList = (a) => a.map(enc).join(',');
    const pIds = ids('payment'), xIds = ids('expense');
    const [pays, banks] = await Promise.all([
        pIds.length ? get(`payments?id=in.(${inList(pIds)})&select=id,receipt_no,method,customer_name,invoice_id,bank_account,branch_code`) : [],
        get('money_accounts?select=account_code,name')
    ]);
    const bankName = Object.fromEntries(banks.map(m => [m.account_code, m.name]));
    const iIds = [...new Set(pays.map(p => p.invoice_id).filter(Boolean))];
    const [invs, exps] = await Promise.all([
        iIds.length ? get(`invoices?id=in.(${inList(iIds)})&select=id,invoice_no,lines`) : [],
        xIds.length ? get(`expenses?id=in.(${inList(xIds)})&select=id,expense_no,paid_to,notes,accounts(name)`) : []
    ]);
    const byId = (rows, f = r => r) => Object.fromEntries(rows.map(r => [r.id, f(r)]));
    const refs = { payments: byId(pays, p => ({ ...p, bank: p.bank_account ? bankName[p.bank_account] || p.bank_account : null })), invoices: byId(invs), expenses: byId(exps, x => ({ ...x, account_name: x.accounts?.name || null })) };
    for (const d of days) { d.daybook = buildDaybook(d, entries.filter(e => e.currency === d.currency), refs); d.notes_coins = DENOMINATIONS[String(d.currency).toUpperCase()] || null; }
    return days;
}
