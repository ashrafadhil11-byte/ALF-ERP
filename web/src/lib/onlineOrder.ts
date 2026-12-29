// An Al-Farha Online order's details for the forms that review it (each one editable there).
export type OrderBox = { weight: string; packed: string };
export type OrderExtra = { date: string; booked: string; items: string; sid: string; rid: string; house: string; street: string; landmark: string; po: string; district: string; state: string; pin: string; boxes: OrderBox[] };
export function orderExtra(row: any): OrderExtra {
    const o = row.raw || {};
    const t = (v: any) => { const x = String(v ?? '').trim(); return x && !/^(0+|x|-)$/i.test(x) ? x : ''; };
    const proper = (v: string) => v.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
    const rp = row.receiver_parts || {};
    const packed = (v: any) => Array.isArray(v) ? v.map((x: any) => typeof x === 'object' ? `${x.qty ?? x.quantity ?? ''} ${x.item ?? x.name ?? ''}`.trim() : x).join(', ') : t(v);
    const boxes = (Array.isArray(o.order_box) ? [...o.order_box] : []).sort((a, b) => (+a.box_num || 0) - (+b.box_num || 0))
        .map((b: any) => ({ weight: +b.o_box_weight > 0 ? String(+b.o_box_weight) : '', packed: packed(b.o_box_packed_items) }));
    return {
        date: t(o.order_date), booked: proper(t(o.booking_branch)), items: t(row.contents), sid: t(row.shipper_id_no), rid: t(rp.id_no ?? row.receiver_id_no),
        house: t(rp.house), street: t(rp.street), landmark: t(rp.landmark), po: t(rp.po), district: t(rp.district), state: t(rp.state), pin: t(rp.pin),
        boxes: boxes.length ? boxes : Array.from({ length: Math.max(1, +row.pieces || 1) }, () => ({ weight: '', packed: '' }))
    };
}
