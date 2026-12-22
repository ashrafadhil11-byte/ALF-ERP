// Online signing of the booking Declaration (shipper not in the office): the labels staff see. Server: api/_lib/esign.js.
export type EsignState = 'none' | 'waiting' | 'signed' | 'changed' | 'ended';
export type Esign = {
    state: EsignState; sent_at?: string; sent_by?: string; expires_at?: string; phone?: string;
    signed_at?: string; signer_name?: string; signature?: string | null; method?: string; signed_phone?: string;
    ip?: string | null; user_agent?: string | null; lang?: string | null; print_line?: string;
};

const time = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(iso);
    const today = new Date().toDateString() === d.toDateString();
    return d.toLocaleString('en-GB', today ? { hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};

/** one line for the chip: what happened, and the tone (colour) */
export function esignLabel(e: Esign | null | undefined): { title: string; sub: string; tone: 'wait' | 'ok' | 'bad' | 'grey' } | null {
    if (!e || e.state === 'none') return null;
    if (e.state === 'waiting') return { title: 'Waiting for signature', sub: `sent ${time(e.sent_at)}${e.sent_by ? ` by ${e.sent_by}` : ''}`, tone: 'wait' };
    if (e.state === 'signed') return { title: 'Signed online', sub: `${time(e.signed_at)} · ${e.signer_name || ''}`.trim(), tone: 'ok' };
    if (e.state === 'changed') return { title: 'Changed after signing', sub: 'boxes, weight, total or destination edited: send again', tone: 'bad' };
    return { title: 'Link ended', sub: 'not signed in time', tone: 'grey' };
}
