// File: api/_routes/accounts.js — Phase C accounts.
// Roles:  staff            → price quote (booking form) and the counter sale of packing materials, at the branch's set prices
//         branch_manager   → their branch: overview, invoices, receipts, expenses, cash closing, balances, rate cards, branch P&L
//         super_admin / head_office → all branches + chart of accounts, journal, trial balance, P&L, balance sheet
// Reports are per currency (no conversion).
//
// GET  ?view=quote&branch&dest&cargo&boxes=<JSON [{weight,l,w,h,commodity}]>   (or &kg&pieces for a simple quote)
// GET  ?view=booking_options&branch&dest      packages, extra charges, materials, commodities (any role)
// GET  ?view=pricing | materials | purchases | parties | costs | profit | inventory | requests | internal   (branch manager +)
// GET  ?view=statement&party=ID&from&to[&branch]   an agent / supplier's statement of account: bills (what we owe) and
//                                                  payments, opening balance and running balance, per currency
// GET  ?view=overview|invoices|invoice&id|payments|expenses|balances|cash&date|rates|ledger&from&to|journal   [&branch]
// POST { action: invoice | payment | discount | discount_void | invoice_void | payment_void | expense | expense_void | cash_close | cash_reopen (admins)
//                | rate_save | rate_delete | account_save | journal, ... }
import { requireSession, serviceHeaders, ADMIN_ROLES } from '../_lib/auth.js';
import { pickCard, priceFor, quoteShipment, servicePrices, cleanLines, PAY_MAP, pickPayAccount, applyCardFee, discountReason } from '../_lib/accounts.js';
import { serviceOf } from '../_lib/services.js';
import { addDaybooks, countDenominations, keepsMaterials, mergeClosings } from '../_lib/daybook.js';
import { branchMaterials } from '../_lib/cartons.js';
import { awbWeights, linkExpense, resolveLinks } from '../_lib/expenseLinks.js';

const enc = encodeURIComponent;
const FULL = ADMIN_ROLES;                         // super_admin, head_office
const OPS = [...FULL, 'branch_manager'];
const METHODS = ['per_kg', 'vol_band', 'per_package', 'per_box', 'per_cbm', 'box_size', 'doc_slab'];
const BASES = ['per_shipment', 'per_box', 'per_kg'];
const COST_TYPES = ['freight', 'customs', 'trucking', 'handling', 'other'];
const SERVICES = ['air', 'sea', 'customs', 'delivery', 'trucking', 'packing', 'materials'];
const str = (v, n = 120) => String(v ?? '').trim().slice(0, n);
class UserError extends Error { constructor(m, s = 400) { super(m); this.status = s; } }

const today = () => new Date().toISOString().slice(0, 10);
const monthStart = () => today().slice(0, 8) + '01';
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };

export default async function handler(req, res) {
    const session = await requireSession(req, res);
    if (!session) return;
    const rest = `${process.env.SUPABASE_URL}/rest/v1`;
    const role = session.role;
    const full = FULL.includes(role);
    const userName = session.employee?.full_name || session.user.email;
    const get = async (path) => { const r = await fetch(`${rest}/${path}`, { headers: serviceHeaders() }); return r.ok ? r.json() : []; };
    const rpc = async (fn, body) => {
        const r = await fetch(`${rest}/rpc/${fn}`, { method: 'POST', headers: serviceHeaders(), body: JSON.stringify(body) });
        const out = await r.json().catch(() => ({}));
        if (!r.ok) throw new UserError(out.message || `${fn} failed.`);
        return out;
    };
    let moCode = null;   // set below: the Main Office location (its books are only handled on the Main Office page)
    const need = (roles) => { if (!roles.includes(role)) throw new UserError('You do not have access to accounts.', 403); };
    // Admins may look at one branch or all (null); everyone else is fixed to their own branch.
    const scope = (asked) => {
        if (full) {
            const code = asked ? String(asked).toUpperCase() : null;
            // Main Office books: only the super admin's read-only reports; everything else is on the Main Office page
            const reportOnly = req.method === 'GET' && (req.query || {}).view === 'ledger' && role === 'super_admin';
            if (code && code === moCode && !reportOnly) throw new UserError('Main Office money is handled on the Main Office page.', 403);
            return code;
        }
        if (!session.branch) throw new UserError('Your account has no branch assigned.', 403);
        return session.branch;
    };
    // A branch is required for writing (admins pick one).
    const writeBranch = (asked) => {
        const b = scope(asked);
        if (!b) throw new UserError('Choose the branch.');
        return b;
    };
    const branchRow = async (code) => {
        const b = (await get(`branches?branch_code=eq.${enc(code)}&select=branch_code,branch_name,currency,tax_rate,materials_drawer`))[0];
        if (!b) throw new UserError(`Branch ${code} not found.`);
        return b;
    };
    const own = (doc) => {
        if (!doc) throw new UserError('Not found.', 404);
        if (!full && doc.branch_code !== session.branch) throw new UserError('This belongs to another branch.', 403);
        if (moCode && (doc.branch_code === moCode || doc.paid_from_branch === moCode)) throw new UserError('Paid by Main Office — it can only be changed on the Main Office page.', 403);
        return doc;
    };
    const bf = (b) => (b ? `&branch_code=eq.${enc(b)}` : '');
    // rate cards, package rates and extra charges: one rate can apply to several branches (075)
    const forBranch = (b) => `branch_codes=cs.${enc(`{${b}}`)}`;
    const rateBranches = async (b) => {
        const codes = full
            ? [...new Set((Array.isArray(b.branch_codes) && b.branch_codes.length ? b.branch_codes : [b.branch_code]).slice(0, 60).map(writeBranch))]
            : [writeBranch()];
        const rows = await Promise.all(codes.map(branchRow));
        const currencies = [...new Set(rows.map(x => x.currency || 'OMR'))];
        if (currencies.length > 1) throw new UserError(`These branches use different currencies (${currencies.join(', ')}). Make one rate for each currency.`);
        return { branch_code: codes[0], branch_codes: codes, currency: currencies[0] };
    };
    const ownRate = async (table, id) => {
        const doc = (await get(`${table}?id=eq.${enc(id)}&select=id,branch_code,branch_codes`))[0];
        if (!doc) throw new UserError('Not found.', 404);
        const codes = doc.branch_codes?.length ? doc.branch_codes : [doc.branch_code];
        if (!full && codes.length > 1 && codes.includes(session.branch)) throw new UserError('This rate is shared with other branches. Ask an admin to change it.', 403);
        return own({ ...doc, branch_code: codes[0] });
    };
    const rateTaken = (message, what) => {
        const at = /duplicate rate for ([\w, -]+)/i.exec(message || '')?.[1];
        return `${at ? `${at} already has` : 'There is already'} ${what}. Change that one, or untick the branch here.`;
    };
    // card / transfer receipts: the company bank chosen (required once banks are set up)
    const bankFor = async (branchCode, method, account) => {
        const m = PAY_MAP[method] || method;
        if (m !== 'card' && m !== 'bank') return null;
        try { return pickPayAccount(await rpc('receive_accounts', { p_branch: branchCode }), m, account); } catch (e) { throw new UserError(e.message); }
    };
    // Main Office money is handled only on the Main Office page (cashiers, PIN): nothing here writes to its books
    const mainOffice = async () => (await get('branches?branch_type=eq.main_office&select=branch_code,branch_name,currency,materials_drawer'))[0] || null;

    try {
        moCode = (await mainOffice())?.branch_code || null;
        const q = req.query || {};
        if (req.method === 'GET') {
            const view = q.view || 'overview';

            if (view === 'quote') {
                const branch = String((full ? q.branch : session.branch) || '').toUpperCase();
                if (!branch) throw new UserError('Choose the branch.');
                const [cards, coms] = await Promise.all([
                    get(`rate_cards?${forBranch(branch)}&active=is.true&select=*`),
                    get('commodities?select=code,name')
                ]);
                let boxes = null;
                try { boxes = q.boxes ? JSON.parse(q.boxes) : null; } catch (e) { boxes = null; }
                if (Array.isArray(boxes) && boxes.length) {
                    const out = quoteShipment(cards, { dest: q.dest, cargo: q.cargo, service: serviceOf(q.service), boxes: boxes.slice(0, 200), commodityNames: Object.fromEntries(coms.map(c => [c.code, c.name])) });
                    return res.status(200).json({ quote: out.lines.length ? out : null, missing: out.missing,
                        message: out.lines.length ? null : 'No rate set for this destination. Type the freight price.' });
                }
                const card = pickCard(cards, { dest: q.dest, cargo: q.cargo, service: serviceOf(q.service) });
                if (!card) return res.status(200).json({ quote: null, message: 'No rate set for this destination. Type the freight price.' });
                return res.status(200).json({ quote: priceFor(card, { kg: num(q.kg), pieces: num(q.pieces) || 1, boxes: num(q.boxes) || 1 }), card_id: card.id });
            }
            if (view === 'booking_options') {
                const branch = String((full ? q.branch : session.branch) || '').toUpperCase();
                if (!branch) throw new UserError('Choose the branch.');
                const dest = String(q.dest || '').toUpperCase();
                const [packages, charges, materials, commodities, cards, cargos] = await Promise.all([
                    get(`package_rates?${forBranch(branch)}&active=is.true&dest_country_code=in.(%22*%22,%22${enc(dest || '*')}%22)&select=id,name,price,includes,dest_country_code&order=name`),
                    get(`charge_items?${forBranch(branch)}&active=is.true&dest_country_code=in.(%22*%22,%22${enc(dest || '*')}%22)&select=id,name,basis,price,cargo_type_code,dest_country_code,auto_add&order=name`),
                    branchMaterials(get, branch),
                    get('commodities?active=is.true&select=code,name&order=sort,name'),
                    dest ? get(`rate_cards?${forBranch(branch)}&active=is.true&select=*`) : [],
                    dest ? get('cargo_types?active=is.true&select=code') : []
                ]);
                return res.status(200).json({
                    packages, charges, commodities, materials,
                    service_prices: dest ? servicePrices(cards, { dest, cargos: cargos.map(c => c.code) }) : null
                });
            }

            // the company banks a card / transfer receipt can go into (every screen that takes a payment)
            if (view === 'pay_accounts') {
                const branch = String((full ? q.branch : session.branch) || '').toUpperCase();
                if (!branch) throw new UserError('Choose the branch.');
                return res.status(200).json({ accounts: (await rpc('receive_accounts', { p_branch: branch })) || [] });
            }

            // the POS (any role): what the branch sells at its set prices, no costs. Admins choose the branch.
            if (view === 'counter_sale') {
                const branches = full ? (await get('branches?select=branch_code,branch_name,branch_type&order=branch_name')).filter(x => x.branch_code !== moCode).map(x => ({ code: x.branch_code, name: x.branch_name })) : undefined;
                const code = full ? branches.find(x => x.code === String(q.branch || '').toUpperCase())?.code : scope();
                if (!code) return res.status(200).json({ branch: '', name: '', currency: 'OMR', products: [], branches });
                const br = (await get(`branches?branch_code=eq.${enc(code)}&select=branch_code,branch_name,currency,address,phone_number`))[0];
                if (!br) throw new UserError(`Branch ${code} not found.`);
                return res.status(200).json({ branch: br.branch_code, name: br.branch_name, address: br.address, phone: br.phone_number, currency: br.currency || 'OMR', branches,
                    products: (await branchMaterials(get, br.branch_code)).map(m => ({ id: m.product_id, name: m.name, unit: m.unit, sell_price: m.price, track_stock: m.qty != null, qty: m.qty })).sort((x, y) => x.name.localeCompare(y.name)) });
            }

            need(OPS);
            const branch = scope(q.branch);
            const from = q.from || monthStart(), to = q.to || today();

            if (view === 'overview') {
                const [inv, pay, exp, open, ledger, branches] = await Promise.all([
                    get(`invoices?status=neq.void&issued_at=gte.${from}&issued_at=lt.${enc(nextDay(to))}${bf(branch)}&select=currency,total`),
                    get(`payments?void=is.false&received_at=gte.${from}&received_at=lt.${enc(nextDay(to))}${bf(branch)}&select=currency,amount,method`),
                    get(`expenses?void=is.false&expense_date=gte.${from}&expense_date=lte.${to}${bf(branch)}&select=currency,amount`),
                    get(`invoices?status=in.(unpaid,partial)${bf(branch)}&select=currency,balance,due_date`),
                    rpc('ledger_summary', { p_branch: branch, p_from: from, p_to: to }),
                    get('branches?select=branch_code,branch_name,currency,status&branch_type=neq.main_office&order=branch_name.asc')
                ]);
                const cur = {};
                const at = (c) => (cur[c] ||= { currency: c, invoiced: 0, collected: 0, cash: 0, card: 0, bank: 0, expenses: 0, receivable: 0, overdue: 0, income: 0, cost: 0 });
                inv.forEach(x => { at(x.currency).invoiced += +x.total; });
                pay.forEach(x => { const c = at(x.currency); c.collected += +x.amount; c[x.method] += +x.amount; });
                exp.forEach(x => { at(x.currency).expenses += +x.amount; });
                open.forEach(x => { const c = at(x.currency); c.receivable += +x.balance; if (x.due_date && x.due_date < today()) c.overdue += +x.balance; });
                ledger.forEach(l => { const c = at(l.currency); if (l.type === 'income') c.income += l.credit - l.debit; if (l.type === 'expense') c.cost += l.debit - l.credit; });
                const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 1000) / 1000 : v]));
                return res.status(200).json({
                    branch, from, to, full, role, main_office: role === 'super_admin' ? (await mainOffice()) : null,
                    currencies: Object.values(cur).map(c => round({ ...c, profit: c.income - c.cost })),
                    branches: branches.filter(b => b.status !== 'Dismissed'),
                    my_branch: session.branch || null
                });
            }
            if (view === 'invoices') {
                const st = ['unpaid', 'partial', 'paid', 'void'].includes(q.status) ? `&status=eq.${q.status}` : q.status === 'open' ? '&status=in.(unpaid,partial)' : '';
                const s = String(q.q || '').replace(/[^\w\s+-]/g, '').trim();
                const search = s ? `&or=(invoice_no.ilike.*${enc(s)}*,awb.ilike.*${enc(s)}*,customer_name.ilike.*${enc(s)}*,customer_phone.ilike.*${enc(s)}*)` : '';
                return res.status(200).json({ invoices: await get(`invoices?issued_at=gte.${from}&issued_at=lt.${enc(nextDay(to))}${bf(branch)}${st}${search}&select=id,invoice_no,branch_code,awb,customer_name,customer_phone,currency,total,paid,balance,status,terms,issued_at,due_date&order=issued_at.desc&limit=300`) });
            }
            if (view === 'invoice') {
                const inv = own((await get(`invoices?id=eq.${enc(q.id)}&select=*`))[0]);
                const [payments, br, points, loyalty, discounts] = await Promise.all([get(`payments?invoice_id=eq.${inv.id}&select=*&order=received_at.asc`), get(`branches?branch_code=eq.${enc(inv.branch_code)}&select=branch_name,address,phone_number`),
                    get(`loyalty_ledger?invoice_id=eq.${inv.id}&kind=eq.redeem&select=id,points,amount,created_at,created_by_name`),
                    inv.customer_id ? rpc('loyalty_status', { p_customer: inv.customer_id }).catch(() => null) : null,
                    get(`invoice_discounts?invoice_id=eq.${inv.id}&select=id,amount,reason,created_at,created_by_name,void,void_reason&order=id`)]);
                return res.status(200).json({ invoice: inv, payments, branch: br[0] || null, points_used: points, loyalty, discounts });
            }
            if (view === 'payments') {
                return res.status(200).json({ payments: await get(`payments?received_at=gte.${from}&received_at=lt.${enc(nextDay(to))}${bf(branch)}&select=*,invoices(invoice_no,awb)&order=received_at.desc&limit=300`) });
            }
            if (view === 'expenses') {
                const [expenses, accounts, banks] = await Promise.all([
                    get(`expenses?expense_date=gte.${from}&expense_date=lte.${to}${bf(branch)}&select=*,accounts(name)&order=expense_date.desc,id.desc&limit=300`),
                    get('accounts?type=eq.expense&active=is.true&select=code,name&order=code'),
                    // branches' own bank accounts, offered as "Paid by" (Main Office accounts are never offered here)
                    get(`money_accounts?active=is.true${moCode ? `&branch_code=neq.${enc(moCode)}` : ''}&select=branch_code,account_code,name`)
                ]);
                return res.status(200).json({ expenses, categories: accounts, banks });
            }
            if (view === 'balances') {
                const open = await get(`invoices?status=in.(unpaid,partial)${bf(branch)}&select=id,invoice_no,awb,customer_name,customer_phone,currency,balance,issued_at,due_date,branch_code&order=issued_at.asc&limit=1000`);
                const map = {};
                open.forEach(i => {
                    const key = `${i.customer_phone || i.customer_name || 'Unknown'}|${i.currency}`;
                    const c = (map[key] ||= { customer_name: i.customer_name, customer_phone: i.customer_phone, currency: i.currency, balance: 0, overdue: 0, invoices: [] });
                    c.balance += +i.balance;
                    if (i.due_date && i.due_date < today()) c.overdue += +i.balance;
                    c.invoices.push(i);
                });
                return res.status(200).json({ customers: Object.values(map).sort((a, b) => b.balance - a.balance) });
            }
            // the branch's cash & bank, its running balance with Main Office, transfers and payment requests
            if (view === 'money') {
                const b = writeBranch(q.branch);
                const mo = await mainOffice();
                const [money, transfers, requests, offices, categories, moBanks, whCode, brSet] = await Promise.all([
                    rpc('money_balances', { p_branch: b }),
                    get(`cash_transfers?or=(from_branch.eq.${enc(b)},to_branch.eq.${enc(b)})&select=*&order=sent_at.desc&limit=100`),
                    get(`payment_requests?branch_code=eq.${enc(b)}&select=*,accounts(name)&order=requested_at.desc&limit=100`),
                    rpc('interoffice_balances', {}),
                    get('accounts?type=eq.expense&active=is.true&select=code,name&order=code'),
                    mo ? get(`money_accounts?branch_code=eq.${enc(mo.branch_code)}&active=is.true&select=account_code,name,bank_name`) : [],
                    rpc('branch_warehouse', { p_branch: b }).catch(() => null),
                    get(`branches?branch_code=eq.${enc(b)}&select=money_moves`)
                ]);
                // what the branch owes the central warehouse (paid by sending cash to Main Office packing materials cash)
                let warehouse = null;
                if (whCode && whCode !== b && mo && b !== mo.branch_code) {
                    const owed = +(await rpc('warehouse_owed', { p_warehouse: whCode, p_branch: b })) || 0;
                    const onWay = transfers.filter(t => t.from_branch === b && t.for_warehouse === whCode && t.status === 'sent').reduce((s, t) => s + +t.amount, 0);
                    const r3 = (v) => Math.round(v * 1000) / 1000;
                    warehouse = { code: whCode, owed: r3(owed), on_the_way: r3(onWay), left: r3(Math.max(owed - onWay, 0)) };
                }
                return res.status(200).json({
                    branch: b, main_office: mo, money, transfers, requests, categories, warehouse,
                    // the branch may move money between its own accounts (Branch Network setting)
                    money_moves: !!brSet[0]?.money_moves,
                    office: offices.find(o => o.branch_code === b) || null,
                    // this branch keeps packing materials cash in its own drawer (Branches setting)
                    materials_drawer: money.some(m => m.account_code === '1001'),   // money_balances lists 1001 only then
                    // where cash can be sent: Main Office Cash (and its packing materials drawer, if it keeps one), or straight
                    // into a Main Office bank account (names only — no balances)
                    destinations: mo ? [{ account_code: '1000', name: 'Main Office Cash' }, ...(mo.materials_drawer ? [{ account_code: '1001', name: 'Main Office Packing materials cash' }] : []), ...moBanks.map(m => ({ account_code: m.account_code, name: m.name + (m.bank_name ? ` (${m.bank_name})` : '') }))] : []
                });
            }
            if (view === 'cash') {
                const b = writeBranch(q.branch);
                const date = q.date || today();
                const br = await branchRow(b);
                const used = await get(`journal_entries?branch_code=eq.${enc(b)}&select=currency&limit=1000`);
                const currencies = [...new Set([br.currency || 'OMR', ...used.map(u => u.currency)])];
                // one closing for the whole drawer; where packing materials cash is kept apart, both parts are shown
                const split = await keepsMaterials(get, b, br);
                const days = await Promise.all(currencies.map(async c => ({ currency: c,
                    ...(await rpc('cash_day', { p_branch: b, p_currency: c, p_date: date, p_drawer: 'cash' })),
                    ...(split ? { materials_day: await rpc('cash_day', { p_branch: b, p_currency: c, p_date: date, p_drawer: 'materials' }) } : {}) })));
                const closings = await get(`cash_closings?branch_code=eq.${enc(b)}${split ? '' : '&drawer=eq.cash'}&select=*&order=close_date.desc,currency,drawer&limit=120`);
                await addDaybooks(get, b, date, days);
                return res.status(200).json({ branch: b, branch_name: br.branch_name || b, date, materials_drawer: split, days, closings: (split ? mergeClosings(closings) : closings).slice(0, 60) });
            }
            if (view === 'rates' || view === 'pricing') {
                const [cards, dests, cargo, packages, charges, commodities] = await Promise.all([
                    get(`rate_cards?select=*${branch ? `&${forBranch(branch)}` : ''}&order=branch_code,dest_country_code,cargo_type_code,commodity`),
                    get('destination_codes?select=country_code,country_name&order=country_name'),
                    get('cargo_types?active=is.true&select=code,name&order=code'),
                    get(`package_rates?select=*${branch ? `&${forBranch(branch)}` : ''}&order=branch_code,name`),
                    get(`charge_items?select=*${branch ? `&${forBranch(branch)}` : ''}&order=branch_code,name`),
                    get('commodities?select=*&order=sort,name')
                ]);
                return res.status(200).json({ cards, destinations: dests, cargo_types: cargo, packages, charges, commodities });
            }
            if (view === 'materials') {
                const b = writeBranch(q.branch);
                const [products, stock, suppliers, moves, carton_sales] = await Promise.all([
                    get('products?select=*&order=name'),
                    get(`branch_products?branch_code=eq.${enc(b)}&select=*`),
                    get('suppliers?select=*&order=name'),
                    get(`stock_moves?branch_code=eq.${enc(b)}&select=*,products(name,unit)&order=created_at.desc&limit=60`),
                    get(`carton_sales?branch_code=eq.${enc(b)}&select=*&order=created_at.desc&limit=30`)
                ]);
                const br = await branchRow(b);
                return res.status(200).json({
                    branch: b, currency: br.currency, suppliers, moves, carton_sales,
                    products: products.map(pr => { const st = stock.find(x => x.product_id === pr.id) || {}; return { ...pr, sell_price: st.sell_price ?? 0, avg_cost: st.avg_cost ?? 0, qty: st.qty ?? 0, reorder_level: st.reorder_level ?? 0 }; })
                });
            }
            if (view === 'parties') {
                const [parties, pur, cb, openings] = await Promise.all([
                    get('suppliers?select=*&order=name'),
                    get(`purchases?status=in.(unpaid,partial)${bf(branch)}&select=supplier_id,currency,balance`),
                    get(`cost_bills?status=in.(unpaid,partial)${bf(branch)}&select=supplier_id,currency,balance`),
                    full ? get('cost_bills?cost_type=eq.opening&status=neq.void&select=id,bill_no,supplier_id,branch_code,currency,amount,paid,bill_date,description&order=bill_date') : []
                ]);
                const owed = {};
                [...pur, ...cb].forEach(o => { if (!o.supplier_id) return; const k = `${o.supplier_id}|${o.currency}`; owed[k] = (owed[k] || 0) + +o.balance; });
                return res.status(200).json({ can_set_opening: full, parties: parties.map(x => ({ ...x, openings: openings.filter(o => o.supplier_id === x.id), owed: Object.entries(owed).filter(([k]) => k.startsWith(x.id + '|')).map(([k, v]) => ({ currency: k.split('|')[1], balance: Math.round(v * 1000) / 1000 })) })) });
            }
            if (view === 'statement') {
                const id = Number(q.party);
                const party = Number.isInteger(id) && id > 0 ? (await get(`suppliers?id=eq.${id}&select=*`))[0] : null;
                if (!party) throw new UserError('Choose the agent / supplier.');
                const [bills, buys, pays] = await Promise.all([
                    get(`cost_bills?supplier_id=eq.${id}&status=neq.void${bf(branch)}&select=id,bill_no,branch_code,cost_type,description,currency,amount,status,bill_ref,bill_date,consolidations(mawb,kind),bookings(awb)&order=bill_date,id&limit=3000`),
                    get(`purchases?supplier_id=eq.${id}&status=neq.void${bf(branch)}&select=id,purchase_no,branch_code,currency,total,status,bill_ref,purchase_date,notes&order=purchase_date,id&limit=3000`),
                    get(`supplier_payments?supplier_id=eq.${id}&void=is.false&select=id,payment_no,branch_code,paid_from_branch,currency,amount,method,reference,paid_at,cost_bill_id,purchase_id&order=paid_at,id&limit=5000`)
                ]);
                // a branch's statement: payments on its own bills (Main Office may have paid them)
                const billIds = new Set(bills.map(b => b.id)), buyIds = new Set(buys.map(b => b.id));
                const myPays = branch ? pays.filter(p => (p.cost_bill_id && billIds.has(p.cost_bill_id)) || (p.purchase_id && buyIds.has(p.purchase_id)) || (!p.cost_bill_id && !p.purchase_id && p.branch_code === branch)) : pays;
                const billNo = Object.fromEntries([...bills.map(b => [`c${b.id}`, b.bill_no]), ...buys.map(b => [`p${b.id}`, b.purchase_no])]);
                const TYPE = { freight: 'Freight', customs: 'Customs & clearance', trucking: 'Trucking', handling: 'Handling', other: 'Other', opening: 'Opening balance' };
                const day = (t) => String(t || '').slice(0, 10);
                const all = [
                    ...bills.map(b => ({ date: b.bill_date, kind: b.cost_type === 'opening' ? 'opening' : 'bill', ref: b.bill_no, their_ref: b.bill_ref || '', branch: b.branch_code, currency: b.currency, billed: +b.amount, paid: 0,
                        what: [TYPE[b.cost_type] || b.cost_type, b.consolidations ? `${String(b.consolidations.kind || '').toUpperCase()} ${b.consolidations.mawb}` : b.bookings?.awb ? `AWB ${b.bookings.awb}` : '', b.description && b.description !== 'Opening balance' ? b.description.replace(/^Opening balance · /, '') : ''].filter(Boolean).join(' · ') })),
                    ...buys.map(b => ({ date: b.purchase_date, kind: 'purchase', ref: b.purchase_no, their_ref: b.bill_ref || '', branch: b.branch_code, currency: b.currency, billed: +b.total, paid: 0, what: ['Purchase', b.notes].filter(Boolean).join(' · ') })),
                    ...myPays.map(p => ({ date: day(p.paid_at), kind: 'payment', ref: p.payment_no, their_ref: p.reference || '', branch: p.paid_from_branch || p.branch_code, currency: p.currency, billed: 0, paid: +p.amount,
                        what: [`Paid · ${p.method === 'bank' ? 'bank' : p.method}`, billNo[p.cost_bill_id ? `c${p.cost_bill_id}` : `p${p.purchase_id}`] && `for ${billNo[p.cost_bill_id ? `c${p.cost_bill_id}` : `p${p.purchase_id}`]}`].filter(Boolean).join(' ') }))
                ].sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'payment') - (b.kind === 'payment'));
                const r3 = (v) => Math.round(v * 1000) / 1000;
                const currencies = [...new Set(all.map(l => l.currency))].sort().map(cur => {
                    const mine = all.filter(l => l.currency === cur);
                    const before = mine.filter(l => l.date < from), inside = mine.filter(l => l.date >= from && l.date <= to);
                    let bal = r3(before.reduce((s, l) => s + l.billed - l.paid, 0));
                    const opening = bal;
                    const lines = inside.map(l => { bal = r3(bal + l.billed - l.paid); return { ...l, balance: bal }; });
                    // the oldest bill still not fully paid (for "waiting N days")
                    const open = [...bills.filter(b => b.currency === cur && ['unpaid', 'partial'].includes(b.status)).map(b => b.bill_date), ...buys.filter(b => b.currency === cur && ['unpaid', 'partial'].includes(b.status)).map(b => b.purchase_date)].sort();
                    return { currency: cur, opening, billed: r3(inside.reduce((s, l) => s + l.billed, 0)), paid: r3(inside.reduce((s, l) => s + l.paid, 0)), closing: bal, oldest_unpaid: open[0] || null, lines };
                }).filter(c => c.lines.length || c.opening);
                return res.status(200).json({ party: { id: party.id, name: party.name, kind: party.kind, phone: party.phone, email: party.email, address: party.address, city: party.city, country: party.country, tax_no: party.tax_no },
                    branch, from, to, currencies });
            }
            if (view === 'awb_weights') return res.status(200).json({ rows: await awbWeights(get, q.awbs, full ? null : session.branch) });
            if (view === 'costs') {
                const [bills, cons, parties] = await Promise.all([
                    get(`cost_bills?bill_date=gte.${from}&bill_date=lte.${to}${bf(branch)}&select=*,suppliers(name),consolidations(mawb,kind),bookings(awb)&order=bill_date.desc,id.desc&limit=300`),
                    get(`consolidations?select=id,mawb,kind,closed,origin_branch&order=closed.asc,created_at.desc&limit=100${full ? '' : `&origin_branch=eq.${enc(session.branch || '-')}`}`),
                    get('suppliers?active=is.true&select=id,name,kind,city,services&order=name')
                ]);
                return res.status(200).json({ bills, consolidations: cons, parties });
            }
            if (view === 'profit') {
                return res.status(200).json({ rows: await rpc('shipment_profit', { p_branch: branch, p_from: from, p_to: to }) });
            }
            if (view === 'inventory') {
                const [stock, branches, moves] = await Promise.all([
                    get(`branch_products?select=branch_code,product_id,qty,avg_cost,sell_price,reorder_level,products!inner(sku,name,unit,track_stock,active)&products.track_stock=is.true${bf(branch)}&order=branch_code`),
                    get('branches?select=branch_code,branch_name,currency,branch_type&order=branch_name'),
                    get(`stock_moves?created_at=gte.${from}&created_at=lt.${enc(nextDay(to))}${bf(branch)}${q.product ? `&product_id=eq.${enc(q.product)}` : ''}&select=*,products(name,unit)&order=created_at.desc&limit=300`)
                ]);
                return res.status(200).json({ stock, branches, moves });
            }
            if (view === 'requests') {
                const mine = full ? '' : `&or=(branch_code.eq.${enc(session.branch || '-')},warehouse.eq.${enc(session.branch || '-')})`;
                const [requests, warehouses] = await Promise.all([
                    get(`stock_requests?select=*${mine}&order=requested_at.desc&limit=200`),
                    get('branches?branch_type=eq.warehouse&select=branch_code,branch_name,currency')
                ]);
                const whStock = warehouses.length ? await get(`branch_products?branch_code=in.(${warehouses.map(w => enc(w.branch_code)).join(',')})&select=branch_code,product_id,qty,sell_price,products!inner(name,unit,track_stock,active)&products.track_stock=is.true&products.active=is.true`) : [];
                return res.status(200).json({ requests, warehouses, warehouse_stock: whStock, my_branch: session.branch || null });
            }
            if (view === 'internal') {
                const [reqs, allSets, sets] = await Promise.all([
                    get('stock_requests?status=in.(dispatched,received)&select=warehouse,branch_code,currency,total'),
                    get('internal_settlements?select=warehouse,branch_code,currency,amount,kind&limit=10000'),
                    get('internal_settlements?select=*&order=settled_at.desc&limit=100')
                ]);
                // owed = supplies sent + amount-owed corrections - settlements (same as warehouse_owed in the database)
                const bal = {};
                reqs.forEach(r => { const k = `${r.warehouse}|${r.branch_code}|${r.currency}`; bal[k] = (bal[k] || 0) + +r.total; });
                allSets.forEach(x => { const k = `${x.warehouse}|${x.branch_code}|${x.currency}`; bal[k] = (bal[k] || 0) + (x.kind === 'owed_set' ? 1 : -1) * +x.amount; });
                const rows = Object.entries(bal).map(([k, v]) => { const [warehouse, branch_code, currency] = k.split('|'); return { warehouse, branch_code, currency, owed: Math.round(v * 1000) / 1000 }; })
                    .filter(r => full || r.branch_code === session.branch || r.warehouse === session.branch);
                return res.status(200).json({ balances: rows, settlements: sets.filter(x => full || x.branch_code === session.branch || x.warehouse === session.branch), can_set_owed: role === 'super_admin' });
            }
            if (view === 'purchases') {
                const [purchases, suppliers] = await Promise.all([
                    get(`purchases?purchase_date=gte.${from}&purchase_date=lte.${to}${bf(branch)}&select=*,suppliers(name)&order=purchase_date.desc,id.desc&limit=300`),
                    get('suppliers?select=*&order=name')
                ]);
                const owed = await get(`purchases?status=in.(unpaid,partial)${bf(branch)}&select=supplier_id,currency,balance`);
                const bySup = {};
                owed.forEach(o => { const k = `${o.supplier_id}|${o.currency}`; bySup[k] = (bySup[k] || 0) + +o.balance; });
                return res.status(200).json({ purchases, suppliers, owed: Object.entries(bySup).map(([k, v]) => { const [id, cur] = k.split('|'); return { supplier_id: +id, currency: cur, balance: Math.round(v * 1000) / 1000 }; }) });
            }

            need(FULL);
            if (view === 'ledger') {
                const [period, allTime, accounts] = await Promise.all([
                    rpc('ledger_summary', { p_branch: branch, p_from: from, p_to: to }),
                    rpc('ledger_summary', { p_branch: branch, p_from: null, p_to: to }),
                    get('accounts?select=*&order=code')
                ]);
                return res.status(200).json({ from, to, branch, period, to_date: allTime, accounts });
            }
            if (view === 'journal') {
                const acct = q.account ? `&journal_lines.account_code=eq.${enc(q.account)}` : '';
                const entries = await get(`journal_entries?entry_date=gte.${from}&entry_date=lte.${to}${bf(branch)}&select=*,journal_lines${acct ? '!inner' : ''}(account_code,debit,credit,note)${acct}&order=entry_date.desc,id.desc&limit=300`);
                return res.status(200).json({ entries, accounts: await get('accounts?select=code,name,type,active&order=code') });
            }
            throw new UserError('Unknown view.');
        }

        if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
        const b = req.body || {};
        // counter staff may only make a counter sale: packing materials, at the price set for their branch
        const counter = role === 'staff' && ['invoice', 'carton_sale'].includes(b.action);
        if (!counter) need(OPS);
        else {
            const sold = await branchMaterials(get, writeBranch(b.branch));
            b.lines = cleanLines((Array.isArray(b.lines) ? b.lines : []).map(l => {
                const m = l?.kind === 'material' && sold.find(x => x.product_id === +l.product_id);
                if (!m) throw new UserError('Choose a packing material your branch sells.');
                return { kind: 'material', product_id: m.product_id, qty: l.qty, rate: m.price, description: m.name };
            }));
            if (b.action === 'invoice') { b.awb = null; b.notes = null; b.due_days = null; }
        }

        switch (b.action) {
            // counter sale to an Al-Farha Online order: already paid inside its total, so no cash. With an AWB the amount goes on
            // that order's invoice; without one it comes out of the branch's Al-Farha total (migration 070)
            case 'carton_sale': {
                const br = await branchRow(writeBranch(b.branch));
                const lines = cleanLines(b.lines).filter(l => l.kind === 'material' && l.product_id).map(({ product_id, qty, rate }) => ({ product_id, qty, rate }));
                if (!lines.length) throw new UserError('Add at least one item.');
                const awb = str(b.awb, 40).toUpperCase().replace(/[^A-Z0-9-]/g, '');
                if (!awb && str(b.awb)) throw new UserError('That AWB is not valid.');
                if (!awb) return res.status(200).json({ success: true, ...(await rpc('carton_total_sale', { p_branch: br.branch_code, p_currency: br.currency || 'OMR', p_lines: lines, p_user_name: userName })) });
                const bk = (await get(`bookings?or=(awb.eq.${enc(awb)},external_ref.eq.${enc(awb)})&select=awb,source&limit=1`))[0];
                if (!bk) throw new UserError(`${awb} is not in the ERP yet. Add the order first, or leave the AWB empty.`);
                if (bk.source !== 'alfarhaonline') throw new UserError(`${bk.awb} is not an Al-Farha Online order.`);
                const inv = (await get(`invoices?awb=eq.${enc(bk.awb)}&status=neq.void&select=id,invoice_no,branch_code,currency&order=issued_at.desc&limit=1`))[0];
                if (!inv) throw new UserError(`${bk.awb} has no invoice yet. Record its payment first, or leave the AWB empty.`);
                if (inv.branch_code !== br.branch_code) throw new UserError(`${bk.awb} was billed by ${full ? inv.branch_code : 'another branch'}, not ${br.branch_code}.`);
                await rpc('invoice_add_cartons', { p_invoice_id: inv.id, p_lines: lines, p_user_name: userName });
                return res.status(200).json({ success: true, awb: bk.awb, invoice_no: inv.invoice_no, currency: inv.currency, total: Math.round(lines.reduce((t, l) => t + l.qty * l.rate, 0) * 1000) / 1000 });
            }
            case 'carton_void': {
                own((await get(`carton_sales?id=eq.${enc(b.id)}&select=id,branch_code`))[0]);
                await rpc('carton_total_void', { p_id: +b.id, p_reason: b.reason || '', p_user_name: userName });
                return res.status(200).json({ success: true });
            }
            case 'invoice': {
                const br = await branchRow(writeBranch(b.branch));
                const lines = cleanLines(b.lines);
                if (!lines.length) throw new UserError('Add at least one line with an amount.');
                // a shipment that is billed already (bookings are invoiced by themselves): its payment goes on that invoice, not on a second one
                const awb = str(b.awb, 40).toUpperCase();
                const had = awb && b.second !== true && (await get(`invoices?awb=eq.${enc(awb)}&status=neq.void&select=id,invoice_no,branch_code,currency,total,balance&order=issued_at.desc&limit=1`))[0];
                if (had) {
                    const mine = full || had.branch_code === br.branch_code, due = +had.balance || 0;
                    return res.status(409).json({ error: mine ? `${awb} already has invoice ${had.invoice_no}, ${had.currency} ${(due || +had.total).toFixed(3)} ${due > 0 ? 'still to pay. Record the payment on that invoice' : 'paid'}.` : `${awb} was already billed by another branch.`,
                        exists: mine ? { id: had.id, invoice_no: had.invoice_no, awb, currency: had.currency, total: +had.total, balance: due } : null });
                }
                const payAccount = await bankFor(br.branch_code, b.pay_method, b.pay_account);
                const out = await rpc('invoice_create', {
                    p_branch: br.branch_code, p_booking_id: null, p_awb: b.awb || null, p_customer_name: b.customer_name || null, p_customer_phone: b.customer_phone || null,
                    p_currency: br.currency || 'OMR', p_lines: lines, p_tax_rate: +br.tax_rate || 0,
                    p_pay_method: PAY_MAP[b.pay_method] || 'credit', p_due_days: num(b.due_days) || 30, p_notes: b.notes || null, p_user_name: userName, p_pay_account: payAccount
                });
                if (out?.payment && (PAY_MAP[b.pay_method] || b.pay_method) === 'card') out.card = await applyCardFee(rpc, out.payment, b.card_fee_pct, userName);
                return res.status(200).json({ success: true, ...out });
            }
            case 'payment': {
                const inv = own((await get(`invoices?id=eq.${enc(b.invoice_id)}&select=id,branch_code`))[0]);
                const out = await rpc(b.discount_rest === true ? 'payment_record_discount' : b.round_off === true ? 'payment_record_round' : 'payment_record', { p_invoice_id: inv.id, p_amount: num(b.amount), p_method: PAY_MAP[b.method] || b.method, p_reference: b.reference || null, p_user_name: userName,
                    p_account: await bankFor(inv.branch_code, b.method, b.pay_account),
                    // a round-off above the small-difference limit, confirmed on screen ("there is a big difference")
                    ...(b.discount_rest === true ? { p_reason: discountReason(b.discount_reason) || 'Agreed when paying' } : b.round_off === true && b.round_off_big === true ? { p_big: true } : {}) });
                if ((PAY_MAP[b.method] || b.method) === 'card') out.card = await applyCardFee(rpc, out, b.card_fee_pct, userName);
                return res.status(200).json({ success: true, ...out });
            }
            // the balance, or part of it, given as a discount (no cash moves); taken back with a reason
            case 'discount': {
                const inv = own((await get(`invoices?id=eq.${enc(b.invoice_id)}&select=id,branch_code`))[0]);
                return res.status(200).json({ success: true, ...(await rpc('invoice_discount', { p_invoice_id: inv.id, p_amount: num(b.amount), p_reason: b.reason || '', p_user_name: userName })) });
            }
            case 'discount_void': {
                own((await get(`invoice_discounts?id=eq.${enc(b.id)}&select=id,branch_code`))[0]);
                return res.status(200).json({ success: true, ...(await rpc('invoice_discount_void', { p_id: +b.id, p_reason: b.reason || '', p_user_name: userName })) });
            }
            case 'loyalty_redeem': {
                const inv = own((await get(`invoices?id=eq.${enc(b.invoice_id)}&select=id,branch_code`))[0]);
                const pts = Math.floor(num(b.points) || 0);
                if (pts <= 0) throw new UserError('Enter how many points to use.');
                return res.status(200).json({ success: true, ...(await rpc('loyalty_redeem', { p_invoice_id: inv.id, p_points: pts, p_user_name: userName })) });
            }
            case 'invoice_void':
            case 'payment_void':
            case 'expense_void': {
                const table = { invoice_void: 'invoices', payment_void: 'payments', expense_void: 'expenses' }[b.action];
                own((await get(`${table}?id=eq.${enc(b.id)}&select=id,branch_code${table === 'expenses' ? ',paid_from_branch' : ''}`))[0]);
                await rpc(b.action, { p_id: +b.id, p_reason: b.reason || '', p_user_name: userName });
                return res.status(200).json({ success: true });
            }
            case 'expense': {
                const br = await branchRow(writeBranch(b.branch));
                // links: { awbs:[...] } | { mawb } — transport / handling / customs shared to shipments (branch staff: their own)
                const resolved = await resolveLinks(get, b.links, { account: b.account_code, branch: full ? null : br.branch_code, err: (m) => new UserError(m) });
                const out = String(b.method || '').startsWith('acct:')   // one of the branch's own bank accounts
                    ? await rpc('expense_record_from', {
                        p_branch: br.branch_code, p_account: b.account_code, p_amount: num(b.amount), p_pay_branch: br.branch_code, p_pay_account: String(b.method).slice(5),
                        p_paid_to: b.paid_to || null, p_reference: b.reference || null, p_date: b.date || null, p_notes: b.notes || null, p_user_name: userName
                    })
                    : await rpc('expense_record', {
                        p_branch: br.branch_code, p_account: b.account_code, p_currency: br.currency || 'OMR', p_amount: num(b.amount),
                        p_method: PAY_MAP[b.method] || b.method, p_paid_to: b.paid_to || null, p_reference: b.reference || null,
                        p_date: b.date || null, p_notes: b.notes || null, p_user_name: userName
                    });
                const linked = await linkExpense(rpc, out, resolved, userName);
                return res.status(200).json({ success: true, ...out, ...(linked ? { linked } : {}) });
            }
            // ---------- the branch's money and Main Office (send cash, confirm a float, ask Main Office to pay) ----------
            case 'cash_send_split': {
                // packing materials cash kept apart: cargo cash -> Main Office Cash and packing materials cash -> Main Office
                // packing materials cash, two transfers in one go (confirmed on screen first)
                const br = await branchRow(writeBranch(b.branch));
                if (!moCode) throw new UserError('There is no Main Office yet.');
                return res.status(200).json({ success: true, ...(await rpc('cash_send_split', {
                    p_branch: br.branch_code, p_cargo: num(b.cargo) || 0, p_materials: num(b.materials) || 0,
                    p_reference: b.reference || null, p_notes: b.notes || null, p_date: b.date || null, p_user_name: userName
                })) });
            }
            case 'cash_move': {
                // inside the branch: deposit, withdraw, bank to bank (only when switched on for the branch)
                const br = await branchRow(writeBranch(b.branch));
                return res.status(200).json({ success: true, ...(await rpc('branch_money_move', {
                    p_branch: br.branch_code, p_from_account: String(b.from_account || ''), p_to_account: String(b.to_account || ''), p_amount: num(b.amount),
                    p_reference: b.reference || null, p_notes: b.notes || null, p_date: b.date || null, p_user_name: userName
                })) });
            }
            case 'cash_send': {
                const br = await branchRow(writeBranch(b.branch));
                if (!moCode) throw new UserError('There is no Main Office yet.');
                const forWh = b.for_warehouse ? String(b.for_warehouse).toUpperCase() : null;
                const to = forWh ? '1001' : String(b.to_account || '1000');   // money for the warehouse: Main Office packing materials cash
                if (!['1000', '1001'].includes(to) && !(await get(`money_accounts?branch_code=eq.${enc(moCode)}&account_code=eq.${enc(to)}&active=is.true&select=id`)).length) throw new UserError('Choose where it goes.');
                return res.status(200).json({ success: true, ...(await rpc('money_transfer', {
                    p_from_branch: br.branch_code, p_from_account: String(b.from_account || '1000'), p_to_branch: moCode, p_to_account: to,
                    p_amount: num(b.amount), p_reference: b.reference || null, p_notes: b.notes || null, p_date: b.date || null, p_user_name: userName,
                    p_for_warehouse: forWh
                })) });
            }
            case 'cash_receive': {
                const t = (await get(`cash_transfers?id=eq.${enc(b.id)}&select=to_branch`))[0];
                if (!t) throw new UserError('Transfer not found.', 404);
                if (t.to_branch === moCode || (!full && t.to_branch !== session.branch)) throw new UserError('This is for another branch.', 403);
                return res.status(200).json({ success: true, ...(await rpc('transfer_receive', { p_id: +b.id, p_received: num(b.received), p_notes: b.notes || null, p_user_name: userName })) });
            }
            case 'cash_cancel': {
                const t = (await get(`cash_transfers?id=eq.${enc(b.id)}&select=from_branch`))[0];
                if (!t || (!full && t.from_branch !== session.branch) || t.from_branch === moCode) throw new UserError('Transfer not found.', 404);
                await rpc('transfer_cancel', { p_id: +b.id, p_reason: b.reason || '', p_user_name: userName });
                return res.status(200).json({ success: true });
            }
            case 'pay_request': {
                const br = await branchRow(writeBranch(b.branch));
                if (!moCode) throw new UserError('There is no Main Office yet.');
                return res.status(200).json({ success: true, ...(await rpc('payment_request_create', { p_branch: br.branch_code, p_account: String(b.account_code || ''), p_amount: num(b.amount), p_payee: b.payee || null, p_reason: b.reason || '', p_user_name: userName })) });
            }
            case 'pay_request_cancel': {
                own((await get(`payment_requests?id=eq.${enc(b.id)}&select=id,branch_code`))[0]);
                await rpc('payment_request_decline', { p_id: +b.id, p_status: 'cancelled', p_reason: null, p_user_name: userName });
                return res.status(200).json({ success: true });
            }
            case 'cash_close': {
                // notes and coins counted: the total of the count is the counted cash
                const den = countDenominations(b.currency, b.denominations);
                // one count for the whole drawer: the packing part closes at its book amount, the rest is the cargo cash
                const out = await rpc('cash_close_all', { p_branch: writeBranch(b.branch), p_currency: b.currency, p_date: b.date || today(), p_counted: den ? den.total : num(b.counted), p_notes: b.notes || null, p_user_name: userName, p_denominations: den ? den.counts : null });
                return res.status(200).json({ success: true, ...out });
            }
            case 'cash_reopen': {
                // admins only: the last closed day of a branch opens again (049), to be closed again
                if (!full) throw new UserError('Only an admin can reopen a cash closing.', 403);
                if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.date || ''))) throw new UserError('Choose the day to reopen.');
                const out = await rpc('cash_reopen', { p_branch: writeBranch(b.branch), p_currency: b.currency, p_date: b.date, p_user_name: userName });
                return res.status(200).json({ success: true, ...out });
            }
            case 'rate_save': {
                const { currency, ...branches } = await rateBranches(b);
                if (!METHODS.includes(b.method)) throw new UserError('Choose a pricing method.');
                const bands = b.method === 'vol_band'
                    ? (Array.isArray(b.bands) ? b.bands : []).map(x => ({ upto: num(x.upto), price: num(x.price) })).filter(x => x.upto > 0 && x.price >= 0).sort((x, y) => x.upto - y.upto)
                    : [];
                const sizes = b.method === 'box_size'
                    ? (Array.isArray(b.sizes) ? b.sizes : []).map(x => ({ name: str(x.name, 40), l: num(x.l), w: num(x.w), h: num(x.h), price: num(x.price) })).filter(x => x.name && x.l > 0 && x.w > 0 && x.h > 0 && x.price >= 0)
                    : [];
                if (b.method === 'vol_band' && !bands.length) throw new UserError('Add at least one weight band.');
                if (b.method === 'box_size' && !sizes.length) throw new UserError('Add at least one box size (name, L × W × H cm, price).');
                const slab = b.method === 'doc_slab' ? { base_kg: num(b.slab?.base_kg), base_price: num(b.slab?.base_price), step_kg: num(b.slab?.step_kg) || 0, step_price: num(b.slab?.step_price) || 0 } : {};
                if (b.method === 'doc_slab' && !(slab.base_kg > 0 && slab.base_price >= 0 && b.slab?.base_price !== '')) throw new UserError('Enter the first slab weight and its price.');
                if (b.method === 'doc_slab' && slab.step_price > 0 && !(slab.step_kg > 0)) throw new UserError('Enter the weight of each extra step.');
                if (!['vol_band', 'box_size', 'doc_slab'].includes(b.method) && !(num(b.rate) > 0)) throw new UserError('Enter the rate.');
                const dest = b.dest_country_code ? String(b.dest_country_code).toUpperCase() : '*';
                if (dest !== '*' && !/^[A-Z]{2}$/.test(dest)) throw new UserError('Destination must be a 2-letter country code or "any".');
                const row = {
                    ...branches, dest_country_code: dest, cargo_type_code: b.cargo_type_code || '*', commodity: b.commodity || '*', service_type: serviceOf(b.service_type) || '*', method: b.method, sizes, slab,
                    currency, rate: num(b.rate) || 0, min_charge: num(b.min_charge) || 0, bands,
                    extra_per_kg: num(b.extra_per_kg) || 0, note: b.note || null, active: b.active !== false,
                    updated_at: new Date().toISOString(), updated_by_name: userName
                };
                if (b.id) await ownRate('rate_cards', b.id);
                const r = await fetch(`${rest}/rate_cards${b.id ? `?id=eq.${enc(b.id)}` : ''}`, {
                    method: b.id ? 'PATCH' : 'POST', headers: { ...serviceHeaders(), Prefer: 'return=representation' }, body: JSON.stringify(row)
                });
                const out = await r.json().catch(() => ({}));
                if (!r.ok) throw new UserError(/duplicate|unique/i.test(out.message || '') ? rateTaken(out.message, 'a rate card for this destination, cargo, contents and service type') : out.message || 'Could not save.');
                return res.status(200).json({ success: true, card: out[0] });
            }
            case 'rate_delete': {
                await ownRate('rate_cards', b.id);
                await fetch(`${rest}/rate_cards?id=eq.${enc(b.id)}`, { method: 'DELETE', headers: serviceHeaders() });
                return res.status(200).json({ success: true });
            }
            case 'package_save':
            case 'charge_save': {
                const isPkg = b.action === 'package_save';
                const { currency: _, ...branches } = await rateBranches(b);
                const name = str(b.name, 80);
                if (!name) throw new UserError('Enter the name.');
                if (!(num(b.price) >= 0) || b.price === '' || b.price === null) throw new UserError('Enter the price.');
                if (!isPkg && !BASES.includes(b.basis)) throw new UserError('Choose how the charge is counted.');
                const table = isPkg ? 'package_rates' : 'charge_items';
                const row = isPkg
                    ? { ...branches, dest_country_code: /^[A-Z]{2}$/.test(String(b.dest_country_code || '').toUpperCase()) ? String(b.dest_country_code).toUpperCase() : '*', name, price: num(b.price), includes: str(b.includes, 200) || null, active: b.active !== false, updated_at: new Date().toISOString() }
                    : { ...branches, name, basis: b.basis, price: num(b.price), active: b.active !== false, auto_add: Boolean(b.auto_add),
                        cargo_type_code: str(b.cargo_type_code, 10) || '*',
                        dest_country_code: /^[A-Z]{2}$/.test(String(b.dest_country_code || '').toUpperCase()) ? String(b.dest_country_code).toUpperCase() : '*' };
                if (b.id) await ownRate(table, b.id);
                const r = await fetch(`${rest}/${table}${b.id ? `?id=eq.${enc(b.id)}` : ''}`, { method: b.id ? 'PATCH' : 'POST', headers: serviceHeaders(), body: JSON.stringify(row) });
                if (!r.ok) { const out = await r.json().catch(() => ({})); throw new UserError(/duplicate|unique/i.test(out.message || '') ? (isPkg ? 'That name already exists for this branch.' : rateTaken(out.message, 'this charge for the same cargo type and destination')) : out.message || 'Could not save.'); }
                return res.status(200).json({ success: true });
            }
            case 'package_delete':
            case 'charge_delete': {
                const table = b.action === 'package_delete' ? 'package_rates' : 'charge_items';
                await ownRate(table, b.id);
                await fetch(`${rest}/${table}?id=eq.${enc(b.id)}`, { method: 'DELETE', headers: serviceHeaders() });
                return res.status(200).json({ success: true });
            }
            case 'commodity_save': {
                need(FULL);
                const code = String(b.code || '').trim().toUpperCase();
                if (!/^[A-Z0-9]{2,8}$/.test(code)) throw new UserError('Commodity code: 2–8 letters / numbers (e.g. ELEC).');
                if (!str(b.name, 40)) throw new UserError('Enter the commodity name.');
                const r = await fetch(`${rest}/commodities?on_conflict=code`, { method: 'POST', headers: { ...serviceHeaders(), Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ code, name: str(b.name, 40), active: b.active !== false }) });
                if (!r.ok) throw new UserError('Could not save.');
                return res.status(200).json({ success: true });
            }
            case 'product_save': {
                const sku = String(b.sku || '').trim().toUpperCase().replace(/\s+/g, '-');
                if (!/^[A-Z0-9-]{2,20}$/.test(sku)) throw new UserError('Item code: 2–20 letters, numbers or dashes.');
                if (!str(b.name, 80)) throw new UserError('Enter the item name.');
                const row = { sku, name: str(b.name, 80), unit: str(b.unit, 10) || 'pcs', track_stock: b.track_stock !== false, active: b.active !== false };
                const r = await fetch(`${rest}/products${b.id ? `?id=eq.${enc(b.id)}` : ''}`, { method: b.id ? 'PATCH' : 'POST', headers: { ...serviceHeaders(), Prefer: 'return=representation' }, body: JSON.stringify(row) });
                const out = await r.json().catch(() => ({}));
                if (!r.ok) throw new UserError(/duplicate|unique/i.test(out.message || '') ? `Item code ${sku} is already used.` : out.message || 'Could not save.');
                const id = b.id || out[0]?.id;
                if (b.branch_code !== undefined || b.sell_price !== undefined) {
                    const branch = writeBranch(b.branch_code);
                    await fetch(`${rest}/branch_products?on_conflict=branch_code,product_id`, {
                        method: 'POST', headers: { ...serviceHeaders(), Prefer: 'resolution=merge-duplicates' },
                        body: JSON.stringify({ branch_code: branch, product_id: id, sell_price: num(b.sell_price) || 0, reorder_level: num(b.reorder_level) || 0 })
                    });
                }
                return res.status(200).json({ success: true, id });
            }
            case 'branch_price': {
                // each branch decides its own selling price for packing materials (and when to reorder); nothing else changes
                const branch = writeBranch(b.branch_code);
                const id = Number(b.product_id);
                if (!id || !(await get(`products?id=eq.${id}&select=id`)).length) throw new UserError('Item not found.', 404);
                const price = num(b.sell_price);
                if (price === null || price < 0) throw new UserError('Enter the selling price (0 = not sold here).');
                const row = { branch_code: branch, product_id: id, sell_price: price };
                if (b.reorder_level !== undefined && b.reorder_level !== '') row.reorder_level = Math.max(0, num(b.reorder_level) || 0);
                const r = await fetch(`${rest}/branch_products?on_conflict=branch_code,product_id`, { method: 'POST', headers: { ...serviceHeaders(), Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify(row) });
                if (!r.ok) throw new UserError('Could not save.');
                return res.status(200).json({ success: true });
            }
            case 'supplier_save': {
                if (!str(b.name, 80)) throw new UserError('Enter the supplier name.');
                const row = {
                    name: str(b.name, 80), phone: str(b.phone, 30) || null, notes: str(b.notes, 200) || null, active: b.active !== false,
                    kind: ['supplier', 'agent', 'both'].includes(b.kind) ? b.kind : 'supplier',
                    contact_person: str(b.contact_person, 80) || null, email: str(b.email, 120) || null, address: str(b.address, 300) || null,
                    country: str(b.country, 60) || null, city: str(b.city, 80) || null, tax_no: str(b.tax_no, 40) || null,
                    payment_terms_days: Math.max(0, Math.min(365, parseInt(b.payment_terms_days, 10) || 0)),
                    services: (Array.isArray(b.services) ? b.services : []).filter(x => SERVICES.includes(x))
                };
                if (row.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(row.email)) throw new UserError('Check the email address.');
                const r = await fetch(`${rest}/suppliers${b.id ? `?id=eq.${enc(b.id)}` : ''}`, { method: b.id ? 'PATCH' : 'POST', headers: { ...serviceHeaders(), Prefer: 'return=representation' }, body: JSON.stringify(row) });
                const out = await r.json().catch(() => ({}));
                if (!r.ok) throw new UserError(/duplicate|unique/i.test(out.message || '') ? 'A supplier with that name exists.' : 'Could not save.');
                return res.status(200).json({ success: true, id: b.id || out[0]?.id });
            }
            case 'purchase': {
                const br = await branchRow(writeBranch(b.branch));
                const lines = (Array.isArray(b.lines) ? b.lines : []).slice(0, 60).map(l => ({ product_id: l.product_id ? Number(l.product_id) : null, description: str(l.description, 200), qty: num(l.qty), unit_cost: num(l.unit_cost) })).filter(l => l.qty > 0);
                if (!lines.length) throw new UserError('Add at least one item.');
                const out = await rpc('purchase_create', {
                    p_branch: br.branch_code, p_supplier_id: b.supplier_id ? Number(b.supplier_id) : null, p_currency: br.currency || 'OMR', p_lines: lines,
                    p_pay_method: b.pay_method === 'credit' ? 'credit' : (PAY_MAP[b.pay_method] || b.pay_method), p_bill_ref: b.bill_ref || null, p_date: b.date || null, p_notes: b.notes || null, p_user_name: userName
                });
                return res.status(200).json({ success: true, ...out });
            }
            case 'supplier_pay': {
                own((await get(`purchases?id=eq.${enc(b.purchase_id)}&select=id,branch_code`))[0]);
                const out = await rpc('supplier_pay', { p_purchase_id: Number(b.purchase_id), p_amount: num(b.amount), p_method: PAY_MAP[b.method] || b.method, p_reference: b.reference || null, p_user_name: userName });
                return res.status(200).json({ success: true, ...out });
            }
            case 'purchase_void': {
                own((await get(`purchases?id=eq.${enc(b.id)}&select=id,branch_code`))[0]);
                await rpc('purchase_void', { p_id: Number(b.id), p_reason: b.reason || '', p_user_name: userName });
                return res.status(200).json({ success: true });
            }
            case 'stock_count': {
                const br = await branchRow(writeBranch(b.branch));
                const out = await rpc('stock_count', { p_branch: br.branch_code, p_product: Number(b.product_id), p_counted: num(b.counted), p_note: b.note || null, p_user_name: userName, p_currency: br.currency || 'OMR' });
                return res.status(200).json({ success: true, ...out });
            }
            case 'cost_bill': {
                const br = await branchRow(writeBranch(b.branch));
                if (!COST_TYPES.includes(b.cost_type)) throw new UserError('Choose the cost type.');
                let bookingId = null;
                if (b.awb) {
                    const bk = (await get(`bookings?awb=eq.${enc(String(b.awb).trim().toUpperCase())}&select=id,branch_code`))[0];
                    if (!bk) throw new UserError(`Shipment ${b.awb} not found.`);
                    bookingId = bk.id;
                }
                if (!b.consolidation_id && !bookingId) throw new UserError('Choose the MAWB / container, or enter the shipment AWB.');
                const out = await rpc('cost_bill_create', {
                    p_branch: br.branch_code, p_supplier_id: b.supplier_id ? Number(b.supplier_id) : null, p_consolidation_id: b.consolidation_id ? Number(b.consolidation_id) : null,
                    p_booking_id: bookingId, p_type: b.cost_type, p_description: b.description || null, p_currency: br.currency || 'OMR', p_amount: num(b.amount),
                    p_pay_method: b.pay_method === 'credit' ? 'credit' : (PAY_MAP[b.pay_method] || b.pay_method), p_bill_ref: b.bill_ref || null, p_date: b.date || null, p_user_name: userName
                });
                return res.status(200).json({ success: true, ...out });
            }
            case 'cost_bill_pay': {
                own((await get(`cost_bills?id=eq.${enc(b.id)}&select=id,branch_code`))[0]);
                const out = await rpc('cost_bill_pay', { p_id: Number(b.id), p_amount: num(b.amount), p_method: PAY_MAP[b.method] || b.method, p_reference: b.reference || null, p_user_name: userName });
                return res.status(200).json({ success: true, ...out });
            }
            case 'cost_bill_void': {
                own((await get(`cost_bills?id=eq.${enc(b.id)}&select=id,branch_code`))[0]);
                await rpc('cost_bill_void', { p_id: Number(b.id), p_reason: b.reason || '', p_user_name: userName });
                return res.status(200).json({ success: true });
            }
            case 'stock_request': {
                const out = await rpc('stock_request_create', { p_branch: writeBranch(b.branch), p_warehouse: String(b.warehouse || '').toUpperCase(), p_lines: Array.isArray(b.lines) ? b.lines.slice(0, 60) : [], p_notes: b.notes || null, p_user_name: userName });
                return res.status(200).json({ success: true, ...out });
            }
            case 'stock_dispatch':
            case 'stock_reject':
                throw new UserError('Send or reject requests on the Warehouse page (needs your warehouse PIN).', 403);
            case 'stock_receive':
            case 'stock_cancel': {
                const r = (await get(`stock_requests?id=eq.${enc(b.id)}&select=*`))[0];
                if (!r) throw new UserError('Request not found.', 404);
                if (!full && session.branch !== r.branch_code) throw new UserError('Only the requesting branch can do this.', 403);
                if (b.action === 'stock_receive') return res.status(200).json({ success: true, ...(await rpc('stock_request_receive', { p_id: r.id, p_user_name: userName })) });
                if (r.status !== 'requested') throw new UserError(`${r.request_no} is already ${r.status}.`);
                await fetch(`${rest}/stock_requests?id=eq.${r.id}&status=eq.requested`, { method: 'PATCH', headers: serviceHeaders(), body: JSON.stringify({ status: 'cancelled' }) });
                return res.status(200).json({ success: true });
            }
            case 'internal_settle': {
                need(FULL);
                const out = await rpc('internal_settle', { p_warehouse: String(b.warehouse || '').toUpperCase(), p_branch: String(b.branch_code || '').toUpperCase(), p_amount: num(b.amount), p_method: PAY_MAP[b.method] || b.method, p_reference: b.reference || null, p_user_name: userName });
                return res.status(200).json({ success: true, ...out });
            }
            case 'supplier_opening': {
                // what a branch already owed an agent / supplier before the ERP (0 removes it while nothing is paid)
                need(FULL);
                const amount = num(b.amount);
                if (amount === null || amount < 0) throw new UserError('Enter what we owe them (0 or more).');
                const out = await rpc('supplier_opening_set', { p_supplier: Number(b.supplier_id) || null, p_branch: String(b.branch || '').toUpperCase(), p_currency: b.currency || null,
                    p_amount: amount, p_date: b.date || null, p_notes: str(b.notes, 200) || null, p_user_name: userName });
                return res.status(200).json({ success: true, ...out });
            }
            case 'internal_owed_set': {
                // the super admin sets what a branch really owes the warehouse (e.g. invoices from before the ERP)
                if (role !== 'super_admin') throw new UserError('Only the super admin can set what a branch owes.', 403);
                const owed = num(b.owed);
                if (owed === null || owed < 0) throw new UserError('Enter what the branch owes (0 or more).');
                const out = await rpc('internal_owed_set', { p_warehouse: String(b.warehouse || '').toUpperCase(), p_branch: String(b.branch_code || '').toUpperCase(), p_owed: owed, p_notes: str(b.notes, 200) || null, p_user_name: userName });
                return res.status(200).json({ success: true, ...out });
            }
            case 'account_save': {
                need(FULL);
                const code = String(b.code || '').trim();
                if (!/^\d{4}$/.test(code)) throw new UserError('Account code must be 4 digits.');
                if (!['asset', 'liability', 'equity', 'income', 'expense'].includes(b.type)) throw new UserError('Choose the account type.');
                if (!String(b.name || '').trim()) throw new UserError('Enter the account name.');
                const r = await fetch(`${rest}/accounts?on_conflict=code`, {
                    method: 'POST', headers: { ...serviceHeaders(), Prefer: 'resolution=merge-duplicates' },
                    body: JSON.stringify({ code, name: String(b.name).trim().slice(0, 80), type: b.type, active: b.active !== false })
                });
                if (!r.ok) { const out = await r.json().catch(() => ({})); throw new UserError(/system_active/.test(out.message || '') ? 'System accounts cannot be switched off.' : out.message || 'Could not save.'); }
                return res.status(200).json({ success: true });
            }
            case 'journal': {
                need(FULL);
                const br = await branchRow(writeBranch(b.branch));
                const id = await rpc('post_journal', {
                    p_date: b.date || today(), p_branch: br.branch_code, p_currency: b.currency || br.currency || 'OMR', p_source: 'manual', p_source_id: null,
                    p_memo: String(b.memo || '').slice(0, 200) || 'Manual journal', p_user_name: userName,
                    p_lines: (Array.isArray(b.lines) ? b.lines : []).map(l => ({ account: String(l.account || ''), debit: num(l.debit) || 0, credit: num(l.credit) || 0, note: l.note || null }))
                });
                return res.status(200).json({ success: true, id });
            }
            default: throw new UserError('Unknown action.');
        }
    } catch (e) {
        if (e instanceof UserError) return res.status(e.status).json({ error: e.message });
        return res.status(500).json({ error: 'Accounts request failed.', details: e.message });
    }
}

function nextDay(d) { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); }
