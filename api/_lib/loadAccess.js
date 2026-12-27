// File: api/_lib/loadAccess.js — a load (MAWB / bag) may be given a new status by staff of ANY branch: the branch it
// arrives at updates it too, not only the one that made it. This opens nothing else: a shipment of another branch is
// allowed only when it really is in the load named, and only for its boxes in that load.
const enc = encodeURIComponent;
/** what was typed or scanned → the number to look for ("" when it is not one); typographic dashes count as "-" */
export const cleanMawb = (v) => String(v ?? '').replace(/[‐-―−]/g, '-').replace(/[*,()"\\%]/g, '').trim().slice(0, 60);
const exact = (m) => enc(m.replace(/_/g, '\\_'));   // "_" would match any letter

/** the newest load with this number, whichever branch made it */
export const findLoad = async (get, mawb) => {
    const m = cleanMawb(mawb);
    return m ? (await get(`consolidations?mawb=ilike.${exact(m)}&select=id,mawb&order=created_at.desc&limit=1`))[0] || null : null;
};

/** of `awbs`, those inside the loads named: { AWB: null (whole) | [box numbers in the load] } */
export async function insideLoads(get, mawbs, awbs) {
    const out = {};
    const names = [...new Set((Array.isArray(mawbs) ? mawbs : [mawbs]).map(cleanMawb).filter(Boolean))].slice(0, 20);
    if (!names.length || !awbs.length) return out;
    const loads = (await Promise.all(names.map(m => findLoad(get, m)))).filter(Boolean);
    if (!loads.length) return out;
    const list = awbs.map(a => `"${a.replace(/["\\]/g, '')}"`).join(',');
    const items = await get(`consolidation_items?consolidation_id=in.(${loads.map(l => Number(l.id)).join(',')})&bookings.awb=in.(${enc(list)})&select=pieces,bookings!inner(awb)`);
    for (const i of items) {
        const awb = i.bookings?.awb;
        if (!awbs.includes(awb)) continue;
        const boxes = i.pieces?.length ? i.pieces : null;
        out[awb] = !(awb in out) ? boxes : out[awb] && boxes ? [...new Set([...out[awb], ...boxes])].sort((a, b) => a - b) : null;
    }
    return out;
}
