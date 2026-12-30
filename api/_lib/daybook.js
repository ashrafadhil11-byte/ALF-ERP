// The daybook for one branch, one currency, one day: everything that moved money, read from the journal (so voids
// are already there as their own lines). Used by Accounts → Close today's cash and its WhatsApp report.
//
//   opening        cash at the start of the day (last count + anything since)
//   receipts       every receipt of the day (cash, card, bank), each split into cargo and packing materials by
//                  the invoice it paid (only packing materials on it = packing; anything else = cargo, also a carton on it, 074)
//   cash_out       cash that left the drawer: expenses, supplier payments, purchases, load costs, transfers, reversals
//   other_in       cash that came in some other way (transfer received, a voided expense put back ...)
//   expected       what should be in the drawer: opening + cash in − cash out
//
// Two drawers (045) in a branch that keeps packing materials cash apart: 'cash' (1000) and 'materials' (1001). There the
// packing part of a cash receipt is moved from 1000 to 1001 (its own journal line under the payment); the daybook reads
// that move, so a branch without the second drawer (or a receipt from before it) keeps the whole receipt in cash.
// Card / bank receipts show on the cash drawer.

const CASH = '1000', MATERIALS = '1001', CARD = '1010', BANK = '1020', AR = '1100', FROM_BRANCHES = '1160';
export const DRAWER_ACCOUNT = { cash: '1000', materials: '1001' };
export const drawerOf = (d) => (d === 'materials' ? 'materials' : 'cash');
const METHOD_OF = { [CASH]: 'cash', [CARD]: 'card', [BANK]: 'bank' };
const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

// what each kind of cash movement is called on the daybook
export const KIND_LABEL = {
    expense: 'Expenses', supplier_payment: 'Supplier payments', purchase: 'Purchases', cost: 'Load costs',
    transfer: 'Transfers', void: 'Reversals', opening: 'Balance set', manual: 'Other', internal: 'Other', loyalty: 'Other', invoice: 'Other', stock: 'Other', roundoff: 'Other', discount: 'Other'
};

/** which side an invoice belongs to: packing only when nothing but materials is on it (the same rule as
 *  invoice_material_share in the database, 074). { cargo, materials }: one of them is 1 */
export function invoiceSplit(inv) {
    const lines = Array.isArray(inv?.lines) ? inv.lines : [];
    let cargo = 0, materials = 0;
    for (const l of lines) {
        const amt = Number(l?.amount ?? (Number(l?.qty) || 0) * (Number(l?.rate) || 0)) || 0;
        if (l?.kind === 'material') materials += amt; else cargo += amt;
    }
    return materials > 0 && !cargo ? { cargo: 0, materials: 1 } : { cargo: 1, materials: 0 };
}

/**
 * @param day      cash_day() result: { opening, cash_in, cash_out, expected, last_closed }
 * @param entries  journal entries of the day (not 'closing'), each with journal_lines [{ account_code, debit, credit }]
 * @param payments { id: { receipt_no, method, customer_name, invoice_id, bank } }
 * @param invoices { id: { invoice_no, lines } }
 * @param expenses { id: { expense_no, paid_to, notes, account_name } }
 * @param drawer   'cash' (default) or 'materials'
 */
export function buildDaybook(day = {}, entries = [], { payments = {}, invoices = {}, expenses = {} } = {}, drawer = 'cash') {
    const receipts = [], cashOut = [], otherIn = [];
    const mat = drawerOf(drawer) === 'materials';
    const DRAWER = DRAWER_ACCOUNT[drawerOf(drawer)];
    const sorted = [...entries].sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    // the packing part of each cash receipt that went to the packing materials drawer, by payment
    const moved = {};
    for (const e of sorted) if (e.source === 'payment') for (const l of e.journal_lines || []) {
        if (l.account_code === MATERIALS) moved[e.source_id] = r3((moved[e.source_id] || 0) + Number(l.debit) - Number(l.credit));
    }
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
                // (a bank charge on such a receipt is Main Office's side going the other way: not a receipt)
                if (got > 0 && !mat) receipts.push({ at: e.created_at, ref: p.receipt_no || e.memo, invoice: null, customer: p.customer_name || null, branch: p.branch_code || null,
                    method: p.method && p.method !== 'cash' ? p.method : 'bank', bank: p.bank || null, amount: got, cargo: got, materials: 0, by: e.created_by_name || null });
                continue;
            }
            const onCash = lines.some(l => (l.account_code === CASH || l.account_code === MATERIALS) && Number(l.debit) > 0);
            const method = onCash ? 'cash' : (p.method && p.method !== 'cash' ? p.method : METHOD_OF[lines.find(l => Number(l.debit) > 0)?.account_code] || 'bank');
            const inv = invoices[p.invoice_id] || {};
            const s = invoiceSplit(inv);
            // this drawer's part: what went to the packing materials drawer, and the rest in the cash drawer
            const out = method === 'cash' ? Math.max(0, moved[e.source_id] || 0) : 0;
            // what really moved comes first, so the two parts always agree with the drawers
            const materials = out || r3(amount * s.materials), cargo = r3(amount - materials);
            if (mat && !out) continue;
            const here = method !== 'cash' ? amount : mat ? out : r3(amount - out);
            receipts.push({ at: e.created_at, ref: p.receipt_no || e.memo, invoice: inv.invoice_no || null, customer: p.customer_name || null,
                method, bank: method === 'cash' ? null : p.bank || null, amount: here, paid: amount, cargo, materials, moved: out, by: e.created_by_name || null });
            continue;
        }
        const cash = lines.filter(l => l.account_code === DRAWER);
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
    const byMethod = (m) => {
        const rs = receipts.filter(r => r.method === m);
        const o = { amount: sum(rs), cargo: sum(rs, 'cargo'), materials: sum(rs, 'materials'), count: rs.length };
        const mv = sum(rs, 'moved');
        if (mv && !mat) o.moved = mv;          // packing part that went to the packing materials drawer
        return o;
    };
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
        receipts, by_bank: Object.values(banks), received: { cash: cashRec, card: byMethod('card'), bank: byMethod('bank'), all: { amount: sum(receipts, 'paid'), cargo: sum(receipts, 'cargo'), materials: sum(receipts, 'materials') } },
        drawer: drawerOf(drawer),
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
export async function addDaybooks(get, branch, date, days, drawer = 'cash') {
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
    for (const d of days) {
        const mine = entries.filter(e => e.currency === d.currency);
        // one closing for the whole drawer (047): cargo cash and packing materials cash together, shown apart
        d.daybook = d.materials_day ? mergeDaybooks(buildDaybook(d, mine, refs, 'cash'), buildDaybook(d.materials_day, mine, refs, 'materials'))
            : buildDaybook(d, mine, refs, drawer);
        d.notes_coins = DENOMINATIONS[String(d.currency).toUpperCase()] || null;
    }
    return days;
}

/** does this branch keep packing materials cash apart? Switched on (branches.materials_drawer), or 1001 has history there. */
export async function keepsMaterials(get, branch, row) {
    if (row?.materials_drawer) return true;
    // switched off: the drawer still shows while it holds money (an empty one left by a cancelled transfer does not)
    const lines = await get(`journal_lines?account_code=eq.1001&select=debit,credit,journal_entries!inner(branch_code)&journal_entries.branch_code=eq.${encodeURIComponent(branch)}&limit=5000`);
    return Math.abs(lines.reduce((s, l) => s + (+l.debit || 0) - (+l.credit || 0), 0)) > 0.0005;
}

/** one daybook for the whole drawer: the cargo cash daybook and the packing materials cash daybook added together.
 *  Cash receipts show what the customer paid in cash (both parts); split = what each part should be. */
export function mergeDaybooks(cash, mat) {
    const tag = (rows) => rows.map(r => ({ ...r, drawer: 'materials', detail: [r.detail, 'packing materials cash'].filter(Boolean).join(' · ') }));
    const byAt = (a, b) => String(a.at || '').localeCompare(String(b.at || ''));
    const receipts = cash.receipts.map(x => x.method === 'cash' && x.moved ? { ...x, amount: r3(x.amount + x.moved) } : x);
    const cashOut = [...cash.cash_out, ...tag(mat.cash_out)].sort(byAt);
    const otherIn = [...cash.other_in, ...tag(mat.other_in)].sort(byAt);
    const groups = { ...cash.cash_out_groups };
    for (const [k, v] of Object.entries(mat.cash_out_groups)) groups[k] = r3((groups[k] || 0) + v);
    const { moved, ...cashRec } = cash.received.cash;
    return {
        ...cash, drawer: 'both',
        opening: r3(cash.opening + mat.opening),
        receipts, received: { ...cash.received, cash: { ...cashRec, amount: r3(cashRec.amount + (moved || 0)) } },
        other_in: otherIn, other_in_total: r3(cash.other_in_total + mat.other_in_total),
        cash_out: cashOut, cash_out_total: r3(cash.cash_out_total + mat.cash_out_total), cash_out_groups: groups,
        cash_in: r3(cash.cash_in + mat.cash_in), cash_out_journal: r3(cash.cash_out_journal + mat.cash_out_journal),
        expected: r3(cash.expected + mat.expected),
        split: { cargo: { opening: cash.opening, expected: cash.expected }, materials: { opening: mat.opening, expected: mat.expected } }
    };
}

/** closings of both drawers → one row per day and currency: counted = the whole drawer, with the cargo and packing parts */
export function mergeClosings(rows) {
    const out = [], at = {};
    for (const c of rows) {
        const k = `${c.close_date}|${c.currency}`;
        if (!at[k]) { at[k] = { ...c, drawer: 'both', counted: 0, expected: 0, difference: 0, cargo_counted: 0, materials_counted: 0, cargo_expected: 0, materials_expected: 0 }; out.push(at[k]); }
        const m = at[k], part = c.drawer === 'materials' ? 'materials' : 'cargo';
        m.counted = r3(m.counted + Number(c.counted)); m.expected = r3(m.expected + Number(c.expected)); m.difference = r3(m.difference + Number(c.difference));
        m[`${part}_counted`] = r3(Number(c.counted)); m[`${part}_expected`] = r3(Number(c.expected));
        if (part === 'cargo') Object.assign(m, { id: c.id, notes: c.notes, closed_by_name: c.closed_by_name, denominations: c.denominations });
    }
    return out;
}
