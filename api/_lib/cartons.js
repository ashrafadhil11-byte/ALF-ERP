// Cartons (packing materials) sold with an Al-Farha Online order. Their API sends only the grand total, so staff pick the
// cartons on the review form, or later on the shipment card (migration 069).
const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const bad = (m) => Object.assign(new Error(m), { status: 400 });

/** what the page sent → [{ product_id, qty, rate }]; empty rows are dropped */
export function cleanCartons(rows) {
    return (Array.isArray(rows) ? rows : []).slice(0, 30).filter(c => c && c.product_id).map(c => {
        const x = { product_id: Number(c.product_id), qty: Number(c.qty), rate: r3(c.rate) };
        if (!Number.isInteger(x.product_id)) throw bad('Choose a carton from the list.');
        if (!Number.isInteger(x.qty) || x.qty < 1) throw bad('Enter how many cartons (whole number).');
        if (!(x.rate > 0)) throw bad('Enter the carton price.');
        return x;
    });
}

/**
 * Invoice lines for an order with cartons. extra=false (usual): the price is already inside the total, so freight is the rest.
 * extra=true: the cartons are added on top. names: { product_id: name } of what this branch sells.
 */
export function cartonLines({ amount, cartons, extra = false, names, freight }) {
    const mats = cartons.map(c => {
        if (!names[c.product_id]) throw bad('This branch does not sell that carton. Set its price in Accounts first.');
        return { kind: 'material', description: names[c.product_id], qty: c.qty, rate: c.rate, product_id: c.product_id };
    });
    const sum = r3(mats.reduce((s, m) => s + r3(m.qty * m.rate), 0));
    const total = r3(amount);
    if (!extra && !(total > 0)) throw bad('Enter the invoice total: the cartons are part of it.');
    if (!extra && sum >= total) throw bad(`The cartons (${sum.toFixed(3)}) must be less than the invoice total (${total.toFixed(3)}).`);
    const rest = extra ? total : r3(total - sum);
    return { lines: [...(rest > 0 ? [{ kind: 'freight', description: freight, qty: 1, rate: rest }] : []), ...mats], total: extra ? r3(total + sum) : total };
}

/** the packing materials a branch sells, with its price and stock */
export async function branchMaterials(get, branch) {
    const rows = await get(`branch_products?branch_code=eq.${encodeURIComponent(branch)}&sell_price=gt.0&select=product_id,sell_price,qty,products!inner(name,unit,track_stock,active)&products.active=is.true`);
    return rows.map(m => ({ product_id: m.product_id, name: m.products.name, unit: m.products.unit, price: m.sell_price, qty: m.products.track_stock ? m.qty : null }));
}
