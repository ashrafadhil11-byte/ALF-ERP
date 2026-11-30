// File: api/_lib/loadPlan.js — plans one load (MAWB / bag / container) up to a weight limit, from boxes waiting in stock.
// Rules (agreed with head office):
//   * first come, first go — the oldest bookings are taken first;
//   * an AWB's boxes always go together — never split; an AWB with some boxes elsewhere (another branch not chosen,
//     on the way, …) waits;
//   * actual box weight counts; when the next AWB does not fit, later (lighter) ones may still fill the space.
// Pure functions: the stock comes from load_candidates() (migration 035).

const r2 = (n) => Math.round((+n || 0) * 100) / 100;

/** cands: [{ awb, booked_at, weight, boxes:[…], boxes_elsewhere, … }] → { picked, waiting, too_heavy, split, total_kg, free_kg, boxes } */
export function planLoad(cands, maxKg) {
    const max = +maxKg;
    if (!(max > 0)) throw new Error('Give the maximum weight (kg).');
    const list = [...cands].sort((a, b) => String(a.booked_at).localeCompare(String(b.booked_at)) || String(a.awb).localeCompare(String(b.awb)));
    const picked = [], waiting = [], tooHeavy = [], split = [];
    let used = 0;
    for (const c of list) {
        const kg = r2(c.weight);
        if (c.boxes_elsewhere > 0) { split.push({ ...c, weight: kg, reason: `${c.boxes_elsewhere} more box${c.boxes_elsewhere > 1 ? 'es' : ''} not here — kept together` }); continue; }
        if (kg > max) { tooHeavy.push({ ...c, weight: kg, reason: `${kg} kg alone is over the ${max} kg limit` }); continue; }
        if (used + kg <= max + 1e-9) { picked.push({ ...c, weight: kg }); used = r2(used + kg); }
        else waiting.push({ ...c, weight: kg, reason: `does not fit — ${r2(max - used)} kg left` });
    }
    return { max_kg: max, total_kg: r2(used), free_kg: r2(max - used), shipments: picked.length, boxes: picked.reduce((s, c) => s + (c.boxes?.length || 0), 0),
        picked, waiting, too_heavy: tooHeavy, split };
}

/** box labels in loading order → "401–403, 410, D1–D4" */
export function compactLabels(labels) {
    const out = [];
    let run = null;
    for (const l of labels) {
        const m = /^(.*?)(\d+)$/.exec(String(l));
        if (m && run && run.prefix === m[1] && run.width === m[2].length && +m[2] === run.last + 1 && !(m[2].startsWith('0') && m[2].length !== run.width)) { run.last = +m[2]; run.to = l; continue; }
        if (run) out.push(run.from === run.to ? run.from : `${run.from}–${run.to}`);
        run = m ? { prefix: m[1], width: m[2].length, last: +m[2], from: l, to: l } : { prefix: null, from: l, to: l, last: NaN };
    }
    if (run) out.push(run.from === run.to ? run.from : `${run.from}–${run.to}`);
    return out.join(', ');
}
