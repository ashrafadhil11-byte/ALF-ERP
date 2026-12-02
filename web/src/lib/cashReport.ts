// The cash closing report sent on WhatsApp after a day is closed (Accounts → Close today's cash).
// Plain text with WhatsApp *bold*; cargo and packing materials shown separately or combined.

const THREE = ['OMR', 'BHD', 'KWD', 'JOD', 'TND', 'LYD', 'IQD'];
export const amt = (cur: string, v: unknown) =>
    (Number(v) || 0).toLocaleString('en', { minimumFractionDigits: THREE.includes(cur) ? 3 : 2, maximumFractionDigits: THREE.includes(cur) ? 3 : 2 });
const dmy = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

export type ReportInput = {
    branch: string; date: string; currency: string; daybook: any;
    closing?: { counted?: number; difference?: number; notes?: string | null; closed_by_name?: string | null; denominations?: Record<string, number> | null } | null;
    split: boolean;
};

export function cashReport({ branch, date, currency: c, daybook: b, closing, split }: ReportInput) {
    const L: string[] = [];
    const line = (label: string, v: unknown) => L.push(`${label}: ${amt(c, v)}`);
    L.push('*Al-Farha Cargo · Cash closing*', `${branch} · ${dmy(date)} · ${c}`, '');
    line('Opening balance', b.opening);
    L.push('', '*Cash received*');
    const r = b.received || {};
    if (split) { line('  Cargo', r.cash?.cargo); line('  Packing materials', r.cash?.materials); }
    line(split ? '  Total' : '  Receipts', r.cash?.amount);
    if (+b.other_in_total) line('  Other cash in', b.other_in_total);
    L.push('', '*Cash paid out*');
    const groups = Object.entries(b.cash_out_groups || {});
    for (const [g, v] of groups) line(`  ${g}`, v);
    line(groups.length ? '  Total' : '  None', b.cash_out_total);
    L.push('');
    L.push(`*Should be in the drawer: ${amt(c, b.expected)}*`);
    if (closing) {
        line('Counted', closing.counted);
        const d = Number(closing.difference) || 0;
        L.push(`Difference: ${d ? (d > 0 ? 'over ' : 'short ') + amt(c, Math.abs(d)) : 'none'}`);
    }
    if (+r.card?.amount || +r.bank?.amount) {
        L.push('', '*Not in the drawer*');
        if (+r.card?.amount) line('  Card', r.card.amount);
        if (+r.bank?.amount) line('  Bank transfer', r.bank.amount);
    }
    if (split && +r.all?.amount) L.push('', `All receipts today: ${amt(c, r.all.amount)} (cargo ${amt(c, r.all.cargo)} · packing ${amt(c, r.all.materials)})`);
    const den = Object.entries(closing?.denominations || {}).filter(([, n]) => +n > 0).sort((a, z) => +z[0] - +a[0]);
    if (den.length) {
        L.push('', '*Notes and coins*');
        for (const [v, n] of den) L.push(`  ${v} × ${n} = ${amt(c, +v * +n)}`);
    }
    if (closing?.notes) L.push('', `Note: ${closing.notes}`);
    if (closing?.closed_by_name) L.push('', `Closed by ${closing.closed_by_name}`);
    return L.join('\n');
}
