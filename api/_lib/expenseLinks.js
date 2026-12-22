// An expense for particular shipments (transport, handling, customs ...): AWB(s) split by chargeable weight, or a
// MAWB / load shared by the load's own split. Checked before the expense is saved; linked right after it
// (RPC expense_link_shipments). If the link fails, the expense is voided so nothing is left half done.
export const LINK_ACCOUNTS = ['5000', '5010', '5020', '5300', '5600'];   // carrier/agent, trucking, handling, fuel, customs
const enc = encodeURIComponent;
const clean = (s) => String(s || '').trim().toUpperCase().replace(/\s+/g, '');

/** { awbs:[...] } or { mawb } → { booking_ids } | { consolidation_id } | null. Branch staff: only their branch's shipments. */
export async function resolveLinks(get, links, { account, branch = null, err }) {
    if (!links) return null;
    const awbs = [...new Set((Array.isArray(links.awbs) ? links.awbs : []).map(clean).filter(Boolean))].slice(0, 200);
    const mawb = clean(links.mawb);
    if (!awbs.length && !mawb) return null;
    if (!LINK_ACCOUNTS.includes(String(account))) throw err('Only transport, handling, customs and agent costs can be shared to shipments.');
    if (mawb) {
        const c = (await get(`consolidations?mawb=eq.${enc(mawb)}&select=id,origin_branch&limit=1`))[0];
        if (!c || (branch && c.origin_branch !== branch)) throw err(`Load ${mawb} not found.`);
        return { consolidation_id: c.id };
    }
    const rows = await get(`bookings?awb=in.(${awbs.map(a => `"${a}"`).map(enc).join(',')})&select=id,awb,branch_code,booked_branch`);
    const ok = rows.filter(r => !branch || r.branch_code === branch || r.booked_branch === branch);
    const missing = awbs.filter(a => !ok.some(r => r.awb === a));
    if (missing.length) throw err(`Not found: ${missing.join(', ')}.`);
    return { booking_ids: ok.map(r => r.id) };
}

/** for the form's preview: each AWB's chargeable weight (only shipments this person may use) */
export async function awbWeights(get, list, branch = null) {
    const awbs = [...new Set(String(list || '').split(',').map(clean).filter(Boolean))].slice(0, 200);
    if (!awbs.length) return [];
    const rows = await get(`bookings?awb=in.(${awbs.map(a => `"${a}"`).map(enc).join(',')})&select=awb,chargeable_weight,weight,branch_code,booked_branch`);
    return rows.filter(r => !branch || r.branch_code === branch || r.booked_branch === branch).map(r => ({ awb: r.awb, weight: +(r.chargeable_weight ?? r.weight ?? 0) || 0 }));
}

/** after the expense is saved: link it, or void it and say why */
export async function linkExpense(rpc, expense, resolved, userName) {
    if (!resolved) return null;
    try {
        return await rpc('expense_link_shipments', { p_expense_id: +expense.id, p_booking_ids: resolved.booking_ids || null, p_consolidation_id: resolved.consolidation_id || null });
    } catch (e) {
        await rpc('expense_void', { p_id: +expense.id, p_reason: 'Could not share it to the shipments', p_user_name: userName }).catch(() => {});
        throw e;
    }
}
