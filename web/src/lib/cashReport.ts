// The cash closing report (Accounts → Close today's cash): sent on WhatsApp or printed (HTML).
// WhatsApp: *bold* headings, the amounts in fixed-width blocks (```) so they line up on every phone.
// Cargo and packing materials shown separately or combined. Card and transfer receipts listed by the bank they went into.

const THREE = ['OMR', 'BHD', 'KWD', 'JOD', 'TND', 'LYD', 'IQD'];
export const amt = (cur: string, v: unknown) =>
    (Number(v) || 0).toLocaleString('en', { minimumFractionDigits: THREE.includes(cur) ? 3 : 2, maximumFractionDigits: THREE.includes(cur) ? 3 : 2 });
const dmy = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
const WIDTH = 27;       // letters on one fixed-width line before a small phone breaks it
const METHOD: Record<string, string> = { card: 'Card', bank: 'Bank transfer' };

export type ReportInput = {
    branch: string; date: string; currency: string; daybook: any;
    closing?: { counted?: number; difference?: number; cargo_counted?: number; materials_counted?: number; notes?: string | null; closed_by_name?: string | null; denominations?: Record<string, number> | null } | null;
    split: boolean;
};

type Row = { label: string; value: string; sub?: string; total?: boolean };
type Section = { title: string; rows: Row[]; note?: string };

/** the report as headings and rows, for both WhatsApp and paper */
function build({ branch, date, currency: c, daybook: b, closing, split }: ReportInput) {
    const mat = b.drawer === 'materials', r = b.received || {}, sections: Section[] = [];
    const row = (label: string, v: unknown, more: Partial<Row> = {}): Row => ({ label, value: amt(c, v), ...more });
    const add = (title: string, rows: Row[], note?: string) => { if (rows.length) sections.push({ title, rows, note }); };
    const moved = +r.cash?.moved || 0, out = +b.cash_out_total || 0, diff = Number(closing?.difference) || 0;

    // 1. the drawer, as a sum that reads from top to bottom
    const drawer = [row('Opening balance', b.opening)];
    if (mat) drawer.push(row('Packing sold', r.cash?.amount));
    else if (split && !moved) drawer.push(row('Cargo received', r.cash?.cargo), row('Packing received', r.cash?.materials));
    else drawer.push(row(split ? 'Cargo received' : 'Cash received', r.cash?.amount));
    if (+b.other_in_total) drawer.push(row('Other cash in', b.other_in_total));
    drawer.push({ label: 'Paid out', value: out ? '-' + amt(c, out) : amt(c, 0) }, row('Should be', b.expected, { total: true }));
    if (closing) drawer.push(row('Counted', closing.counted), { label: 'Difference', value: diff ? (diff > 0 ? '+' : '-') + amt(c, Math.abs(diff)) : 'none' });
    add('Cash drawer', drawer, moved && !mat ? `Packing materials cash ${amt(c, moved)} is in its own drawer.` : undefined);

    // 2. what is in the drawer now: cargo and packing materials (one closing for the whole drawer, 047)
    if (b.split) {
        const counted = closing && closing.cargo_counted != null;
        add(counted ? 'Counted in the drawer' : 'In the drawer', [
            row('Cargo cash', counted ? closing!.cargo_counted : b.split.cargo?.expected),
            row('Packing cash', counted ? closing!.materials_counted : b.split.materials?.expected),
            row('Total', counted ? closing!.counted : b.expected, { total: true })]);
    }
    const groups = Object.entries(b.cash_out_groups || {});
    add('Cash paid out', [...groups.map(([g, v]) => row(g, v)), ...(groups.length > 1 ? [row('Total', out, { total: true })] : [])]);

    // 3. card and transfers, with the bank the money went into (shown on the cash drawer only)
    if (!mat) {
        const banks: Row[] = (b.by_bank || []).map((x: any) => row(METHOD[x.method] || x.method, x.amount, { sub: x.bank || undefined }));
        if (!banks.length) for (const k of ['card', 'bank']) if (+r[k]?.amount) banks.push(row(METHOD[k], r[k].amount));
        const sum = (b.by_bank?.length ? b.by_bank : [r.card, r.bank]).reduce((s: number, x: any) => s + (+x?.amount || 0), 0);
        add('Card and bank (not in drawer)', [...banks, ...(banks.length > 1 ? [row('Total', sum, { total: true })] : [])]);
        if (split && +r.all?.amount) add('All receipts today', [row('Cargo', r.all.cargo), row('Packing', r.all.materials), row('Total', r.all.amount, { total: true })]);
    }
    const den = Object.entries(closing?.denominations || {}).filter(([, n]) => +n > 0).sort((a, z) => +z[0] - +a[0]);
    if (den.length) add('Notes and coins', [...den.map(([v, n]) => row(`${v.padStart(4)} x ${n}`, +v * +n)), row('Total', den.reduce((s, [v, n]) => s + +v * +n, 0), { total: true })]);

    return { title: mat ? 'Packing materials cash closing' : 'Cash closing', branch, day: `${dmy(date)} · ${c}`, sections,
        result: closing ? (diff ? `Cash is ${diff > 0 ? 'over' : 'short'} by ${amt(c, Math.abs(diff))}` : 'Cash matches') : 'Not closed yet',
        note: closing?.notes || '', by: closing?.closed_by_name || '' };
}

/** one row: label left, amount right. A label too long for the line goes above its amount. */
const textRow = ({ label, value, sub, total }: Row) => [
    ...(total ? ['-'.repeat(WIDTH)] : []),
    ...(label.length + 1 + value.length > WIDTH ? [label, value.padStart(WIDTH)] : [label + value.padStart(WIDTH - label.length)]),
    ...(sub ? [`  ${sub}`] : [])].join('\n');

export function cashReport(input: ReportInput) {
    const d = build(input);
    return [
        `*AL-FARHA CARGO*\n*${d.title}*\n${d.branch}\n${d.day}`,
        `*${d.result}*`,
        ...d.sections.map(s => `*${s.title.toUpperCase()}*\n\`\`\`${s.rows.map(textRow).join('\n')}\`\`\`${s.note ? '\n' + s.note : ''}`),
        ...(d.note ? [`Note: ${d.note}`] : []),
        ...(d.by ? [`Closed by ${d.by}`] : [])
    ].join('\n\n');
}

const esc = (v: string) => v.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));

/** the same report as a printable page */
export function cashReportHtml(input: ReportInput) {
    const d = build(input);
    const rows = d.sections.map(s => `<h2>${esc(s.title)}</h2>${s.rows.map(x => `<div class="row${x.total ? ' b' : ''}"><span>${esc(x.label.trim())}${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span><span class="n">${esc(x.value)}</span></div>`).join('')}${s.note ? `<p>${esc(s.note)}</p>` : ''}`).join('');
    return `<!doctype html><html><head><meta charset="utf-8"><title>Cash closing ${esc(input.branch)} ${esc(input.date)}</title><style>
        body{font-family:Arial,sans-serif;color:#111;margin:32px auto;max-width:420px;font-size:13px}
        h1{font-size:18px;margin:0}h2{font-size:12px;margin:14px 0 4px;text-transform:uppercase;letter-spacing:.04em}
        .sub{color:#555;margin:4px 0 0}.res{font-weight:bold;margin:10px 0 0}.row{display:flex;justify-content:space-between;padding:3px 0}
        .b{font-weight:bold;border-top:1px solid #bbb}small{display:block;color:#555}.n{font-variant-numeric:tabular-nums}p{margin:6px 0}
        .sign{margin-top:40px;display:flex;justify-content:space-between;color:#555}.sign span{border-top:1px solid #999;padding-top:4px;width:45%;text-align:center}
        @media print{body{margin:12mm auto}}</style></head><body><h1>Al-Farha Cargo · ${esc(d.title)}</h1><p class="sub">${esc(d.branch)} · ${esc(d.day)}</p><p class="res">${esc(d.result)}</p>${rows}
        ${d.note ? `<p>${esc(`Note: ${d.note}`)}</p>` : ''}${d.by ? `<p>${esc(`Closed by ${d.by}`)}</p>` : ''}
        <div class="sign"><span>Closed by</span><span>Checked by</span></div></body></html>`;
}
