// The cash closing report (Accounts → Close today's cash): sent on WhatsApp (plain text, *bold*) or printed (HTML).
// Cargo and packing materials shown separately or combined. Card and transfer receipts listed by the bank they went into.

const THREE = ['OMR', 'BHD', 'KWD', 'JOD', 'TND', 'LYD', 'IQD'];
export const amt = (cur: string, v: unknown) =>
    (Number(v) || 0).toLocaleString('en', { minimumFractionDigits: THREE.includes(cur) ? 3 : 2, maximumFractionDigits: THREE.includes(cur) ? 3 : 2 });
const dmy = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
const METHOD: Record<string, string> = { card: 'Card', bank: 'Bank transfer' };

export type ReportInput = {
    branch: string; date: string; currency: string; daybook: any;
    closing?: { counted?: number; difference?: number; cargo_counted?: number; materials_counted?: number; notes?: string | null; closed_by_name?: string | null; denominations?: Record<string, number> | null } | null;
    split: boolean;
};

export function cashReport({ branch, date, currency: c, daybook: b, closing, split }: ReportInput) {
    const L: string[] = [];
    const line = (label: string, v: unknown) => L.push(`${label}: ${amt(c, v)}`);
    const mat = b.drawer === 'materials';
    L.push(mat ? '*Al-Farha Cargo · Packing materials cash closing*' : '*Al-Farha Cargo · Cash closing*', `${branch} · ${dmy(date)} · ${c}`, '');
    line('Opening balance', b.opening);
    const r = b.received || {};
    if (mat) {
        L.push('', '*Packing materials cash*');
        line('  Packing materials sold', r.cash?.amount);
    } else {
        L.push('', '*Cash received*');
        const moved = +r.cash?.moved || 0;
        if (split) { line('  Cargo', r.cash?.cargo); if (!moved) line('  Packing materials', r.cash?.materials); }
        if (moved) L.push(`  Packing materials ${amt(c, moved)} went to the packing materials drawer`);
        line(moved ? '  In this drawer' : split ? '  Total' : '  Receipts', r.cash?.amount);
    }
    if (+b.other_in_total) line('  Other cash in', b.other_in_total);
    L.push('', '*Cash paid out*');
    const groups = Object.entries(b.cash_out_groups || {});
    for (const [g, v] of groups) line(`  ${g}`, v);
    line(groups.length ? '  Total' : '  None', b.cash_out_total);
    L.push('');
    L.push(`*Should be in the drawer: ${amt(c, b.expected)}*`);
    // one closing for the whole drawer (047): the two parts, shown apart
    if (b.split) { line('  Cargo cash', b.split.cargo?.expected); line('  Packing materials cash', b.split.materials?.expected); }
    if (closing) {
        line('Counted', closing.counted);
        if (b.split && closing.cargo_counted != null) { line('  Cargo cash', closing.cargo_counted); line('  Packing materials cash', closing.materials_counted); }
        const d = Number(closing.difference) || 0;
        L.push(`Difference: ${d ? (d > 0 ? 'over ' : 'short ') + amt(c, Math.abs(d)) : 'none'}`);
    }
    // card and transfers: by the bank the money went into
    const byBank: any[] = mat ? [] : b.by_bank || [];
    if (mat) { /* card and bank receipts are shown on the cash drawer */ }
    else if (byBank.length) {
        L.push('', '*Card & bank (not in the drawer)*');
        for (const x of byBank) line(`  ${METHOD[x.method] || x.method}${x.bank ? ' · ' + x.bank : ''}`, x.amount);
    } else if (+r.card?.amount || +r.bank?.amount) {
        L.push('', '*Card & bank (not in the drawer)*');
        if (+r.card?.amount) line('  Card', r.card.amount);
        if (+r.bank?.amount) line('  Bank transfer', r.bank.amount);
    }
    if (split && !mat && +r.all?.amount) L.push('', `All receipts today: ${amt(c, r.all.amount)} (cargo ${amt(c, r.all.cargo)} · packing ${amt(c, r.all.materials)})`);
    const den = Object.entries(closing?.denominations || {}).filter(([, n]) => +n > 0).sort((a, z) => +z[0] - +a[0]);
    if (den.length) {
        L.push('', '*Notes and coins*');
        for (const [v, n] of den) L.push(`  ${v} × ${n} = ${amt(c, +v * +n)}`);
    }
    if (closing?.notes) L.push('', `Note: ${closing.notes}`);
    if (closing?.closed_by_name) L.push('', `Closed by ${closing.closed_by_name}`);
    return L.join('\n');
}

const esc = (v: string) => v.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));

/** the same report as a printable page: headings, label · amount rows, totals in bold */
export function cashReportHtml(input: ReportInput) {
    const rows = cashReport(input).split('\n').map((raw, i) => {
        if (!raw.trim()) return '<div class="gap"></div>';
        const bold = /^\*.*\*$/.test(raw.trim()), t = raw.replace(/\*/g, '');
        if (i === 0) return `<h1>${esc(t)}</h1>`;
        if (i === 1) return `<p class="sub">${esc(t)}</p>`;
        const m = t.match(/^(\s*)([^:]+?): (.+)$/);
        if (m && /\d/.test(m[3])) return `<div class="row${m[1] ? ' in' : ''}${bold || /Total|drawer/.test(m[2]) ? ' b' : ''}"><span>${esc(m[2])}</span><span class="n">${esc(m[3])}</span></div>`;
        return bold ? `<h2>${esc(t)}</h2>` : `<p class="${t.startsWith('  ') ? 'in' : ''}">${esc(t.trim())}</p>`;
    }).join('');
    return `<!doctype html><html><head><meta charset="utf-8"><title>Cash closing ${esc(input.branch)} ${esc(input.date)}</title><style>
        body{font-family:Arial,sans-serif;color:#111;margin:32px auto;max-width:420px;font-size:13px}
        h1{font-size:18px;margin:0}h2{font-size:13px;margin:0 0 4px;padding-top:4px;border-top:1px solid #ddd;text-transform:uppercase;letter-spacing:.04em}
        .sub{color:#555;margin:4px 0 0}.row{display:flex;justify-content:space-between;padding:3px 0}.in{padding-left:14px}.b{font-weight:bold}
        .n{font-variant-numeric:tabular-nums}.gap{height:10px}p{margin:3px 0}
        .sign{margin-top:40px;display:flex;justify-content:space-between;color:#555}.sign span{border-top:1px solid #999;padding-top:4px;width:45%;text-align:center}
        @media print{body{margin:12mm auto}}</style></head><body>${rows}
        <div class="sign"><span>Closed by</span><span>Checked by</span></div></body></html>`;
}
