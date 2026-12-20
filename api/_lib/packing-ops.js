// File: api/_lib/packing-ops.js — packing list changes for the AI connector (MCP): many changes at once, for one box,
// several boxes or every box, on one shipment or several. Each change goes through api/_routes/packing.js as the
// signed-in user (same branch rules, same checks, same activity log). Everything is checked before anything is saved.
//   op add    item, qty?, value?  → into each box (the same item again in a box adds to its quantity)
//   op set    item, qty?, value?  → that item's quantity / value in each box (added when the box does not have it)
//   op remove item                → that item out of each box
//   op clear                      → each box emptied
//   boxes: [1, 2] | "all" (box: 1 for one box); awb on the change, or the call's awb
import packingRoute from '../_routes/packing.js';
import { callRoute } from './ai-tasks.js';

const OPS = ['add', 'set', 'remove', 'clear'];
const str = (v, n = 120) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const same = (a, b) => str(a).toLowerCase() === str(b).toLowerCase();

/** one shipment's packing list as the route gives it: { awb, boxes: [{ box, items: [{ id, item, qty, value }] }] } */
export function listOf(body) {
    const items = body?.items || [];
    return {
        awb: body?.shipment?.awb, consignee: body?.shipment?.consignee, dest: [body?.shipment?.dest_city, body?.shipment?.dest_country].filter(Boolean).join(', '),
        boxes: (body?.boxes || []).map(n => ({ box: n, items: items.filter(i => i.piece_no === n).map(i => ({ id: i.id, item: i.item, qty: +i.qty, ...(i.value != null ? { value: +i.value } : {}) })) }))
    };
}

export async function readPacking(awb, auth) {
    const r = await callRoute('packing', packingRoute, { query: { awb: str(awb, 40) } }, auth);
    if (r.status >= 400) throw new Error(r.body?.error || 'Could not read the packing list.');
    return r.body;
}

/** @returns { done: [lines], lists: [listOf…] } */
export async function changePacking(args, auth) {
    const a = args || {};
    const changes = Array.isArray(a.changes) ? a.changes : [];
    if (!changes.length) throw new Error('No changes given.');
    if (changes.length > 200) throw new Error('At most 200 changes at once.');
    // 1. check everything first
    const lists = {};
    const plan = [];
    for (const [i, c] of changes.entries()) {
        const n = `Change ${i + 1}`;
        const op = str(c?.op, 10).toLowerCase();
        if (!OPS.includes(op)) throw new Error(`${n}: op must be add, set, remove or clear.`);
        const awb = str(c?.awb || a.awb, 40).toUpperCase();
        if (!awb) throw new Error(`${n}: which shipment (awb)?`);
        lists[awb] ||= await readPacking(awb, auth);
        const L = lists[awb];
        const all = L.boxes || [];
        const raw = c?.boxes ?? (c?.box != null ? [c.box] : null);
        const boxes = raw === 'all' || (Array.isArray(raw) && raw.some(x => String(x).toLowerCase() === 'all')) ? all
            : [...new Set((Array.isArray(raw) ? raw : []).map(x => Math.round(Number(x))))];
        if (!boxes.length) throw new Error(`${n}: which box (box numbers or "all")? ${L.shipment?.awb || awb} has boxes ${all.join(', ')}.`);
        const bad = boxes.filter(b => !all.includes(b));
        if (bad.length) throw new Error(`${n}: ${L.shipment?.awb || awb} has no box ${bad.join(', ')} (boxes ${all.join(', ')}).`);
        const item = str(c?.item);
        if (op !== 'clear' && !item) throw new Error(`${n}: which item?`);
        const qty = c?.qty == null || c.qty === '' ? null : Number(c.qty);
        if (qty !== null && !(qty > 0 && qty <= 100000)) throw new Error(`${n}: quantity must be more than 0.`);
        const value = c?.value == null || c.value === '' ? null : Number(c.value);
        if (value !== null && !(value >= 0)) throw new Error(`${n}: value cannot be negative.`);
        if (op === 'remove') {
            const missing = boxes.filter(b => !L.items.some(x => x.piece_no === b && same(x.item, item)));
            if (missing.length === boxes.length) throw new Error(`${n}: "${item}" is not in box ${missing.join(', ')} of ${L.shipment.awb}.`);
        }
        plan.push({ op, awb: L.shipment.awb, key: awb, boxes, item, qty, value });
    }
    // 2. save, change by change, box by box
    const done = [];
    const post = async (body) => {
        const r = await callRoute('packing', packingRoute, { method: 'POST', body }, auth);
        if (r.status >= 400) throw new Error(r.body?.error || 'Could not save.');
        return r.body;
    };
    for (const p of plan) {
        for (const box of p.boxes) {
            const fresh = (await readPacking(p.awb, auth)).items.filter(x => x.piece_no === box && same(x.item, p.item));
            if (p.op === 'add') {
                await post({ action: 'add', awb: p.awb, piece_no: box, item: p.item, qty: p.qty ?? 1, value: p.value });
            } else if (p.op === 'set') {
                if (!fresh.length) await post({ action: 'add', awb: p.awb, piece_no: box, item: p.item, qty: p.qty ?? 1, value: p.value });
                else {
                    const patch = { action: 'edit', id: fresh[0].id, ...(p.qty !== null ? { qty: p.qty } : {}), ...(p.value !== null ? { value: p.value } : {}) };
                    await post(patch);
                    for (const extra of fresh.slice(1)) await post({ action: 'delete', id: extra.id });   // one line per item in a box
                }
            } else if (p.op === 'remove') {
                for (const x of fresh) await post({ action: 'delete', id: x.id });
            } else {
                await post({ action: 'clear_box', awb: p.awb, piece_no: box });
            }
        }
        const where = p.boxes.length === 1 ? `box ${p.boxes[0]}` : `boxes ${p.boxes.join(', ')}`;
        done.push(p.op === 'clear' ? `${p.awb}: emptied ${where}`
            : p.op === 'remove' ? `${p.awb}: removed ${p.item} from ${where}`
            : `${p.awb}: ${p.op === 'add' ? 'added' : 'set'} ${p.qty ?? 1} ${p.item}${p.value != null ? ` (value ${p.value})` : ''} ${p.op === 'add' ? 'to' : 'in'} ${where}`);
    }
    const out = [];
    for (const awb of [...new Set(plan.map(p => p.awb))]) out.push(listOf(await readPacking(awb, auth)));
    return { done, lists: out };
}
