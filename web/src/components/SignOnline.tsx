// Shipper not in the office: send a private link on WhatsApp to sign the Declaration online, and see whether it is signed.
// Used in the booking done window and in the shipment drawer. Server: api/_lib/esign.js (bookings esign_send / ?esign=).
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { api } from '../lib/api';
import { useLive } from '../lib/live';
import { esignLabel, type Esign } from '../lib/esign';
import { toast } from '../lib/toast';
import { whatsapp } from '../lib/whatsapp';

const POLL_MS = 8000;
const TONES = { wait: 'bg-amber-50 text-amber-800', ok: 'bg-emerald-50 text-emerald-800', bad: 'bg-red-50 text-red-800', grey: 'bg-gray-100 text-gray-700' };

/** the signature of one booking: its state in words, send / copy the link, and the signed proof (a window) */
export function useSignOnline(awb: string) {
    const [e, setE] = useState<Esign | null>(null);
    const [busy, setBusy] = useState(false);
    const [view, setView] = useState(false);

    const shown = useRef(awb); shown.current = awb;
    const load = () => awb && api<{ esign: Esign }>('/api/bookings?esign=' + encodeURIComponent(awb)).then(o => { if (shown.current === awb) setE(o.esign); }).catch(() => { /* keep what is shown */ });
    useEffect(() => { setE(null); load(); }, [awb]);   // eslint-disable-line react-hooks/exhaustive-deps
    useLive(load);
    // the shipper signs on their own phone: look again every few seconds while waiting, and at once when staff come back from WhatsApp
    const waiting = e?.state === 'waiting';
    useEffect(() => {
        if (!waiting) return;
        const look = () => { if (!document.hidden) load(); };
        const t = setInterval(look, POLL_MS);
        document.addEventListener('visibilitychange', look);
        window.addEventListener('focus', look);
        return () => { clearInterval(t); document.removeEventListener('visibilitychange', look); window.removeEventListener('focus', look); };
    }, [waiting, awb]);   // eslint-disable-line react-hooks/exhaustive-deps

    async function send() {
        setBusy(true);
        try {
            const out = await api<{ phone: string; message: string; link: string; esign: Esign }>('/api/bookings', { method: 'POST', body: { action: 'esign_send', awb } });
            setE(out.esign);
            whatsapp(out.phone, out.message);   // staff tap Send
        } catch (err: any) { toast(false, err.message || 'Could not make the signing link.'); load(); }
        finally { setBusy(false); }
    }
    async function copy() {
        setBusy(true);
        try {
            const out = await api<{ link: string; esign: Esign }>('/api/bookings', { method: 'POST', body: { action: 'esign_send', awb } });
            setE(out.esign);
            await navigator.clipboard.writeText(out.link);
            toast(true, 'Link copied. Any older link stopped working.');
        } catch (err: any) { toast(false, err.message || 'Could not copy the link.'); load(); }
        finally { setBusy(false); }
    }

    const label = esignLabel(e);
    const signed = e && (e.state === 'signed' || e.state === 'changed');
    const proof = signed && <Modal id="esignView" open={view} onClose={() => setView(false)} panelClassName="max-w-sm">
                <p className="text-xs font-extrabold tracking-widest uppercase text-gray-400">Signed online · {awb}</p>
                {e!.signature && <img src={e!.signature} alt="Shipper's signature" className="w-full h-32 object-contain bg-white border border-gray-200 rounded-xl mt-3" />}
                <dl className="text-[13px] mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
                    <dt className="text-gray-400">Name</dt><dd className="font-bold">{e!.signer_name}</dd>
                    <dt className="text-gray-400">When</dt><dd>{e!.signed_at ? new Date(e!.signed_at).toLocaleString('en-GB') : ''}</dd>
                    <dt className="text-gray-400">Sent to</dt><dd>{`WhatsApp ${e!.signed_phone || ''}`}</dd>
                    <dt className="text-gray-400">Language</dt><dd>{e!.lang || '—'}</dd>
                    <dt className="text-gray-400">Device</dt><dd className="break-all text-xs">{[e!.ip, e!.user_agent].filter(Boolean).join(' · ') || '—'}</dd>
                </dl>
                <p className="text-[11px] font-mono text-gray-500 mt-3">{e!.print_line}</p>
                {e!.state === 'changed' && <p className="text-xs text-red-700 mt-2">The booking was changed after this signature. Send a new link.</p>}
            </Modal>;
    return { e, label, signed: Boolean(signed), busy, send, copy, proof, view: () => setView(true) };
}

export function SignOnline({ awb, ask = false }: { awb: string; ask?: boolean }) {
    const { e, label, signed, busy, send, copy, proof, view } = useSignOnline(awb);
    const [want, setWant] = useState(!ask);
    return (
        <div className="text-left" data-esign>
            {label && <div className={`rounded-xl px-3 py-2.5 text-[13px] flex items-center justify-between gap-3 ${TONES[label.tone]}`}>
                <span className="min-w-0"><b className="font-extrabold">{label.title}</b><span className="opacity-80">{label.sub ? ` · ${label.sub}` : ''}</span></span>
                {signed && <button type="button" className="text-xs font-extrabold underline flex-shrink-0" onClick={view}>View</button>}
            </div>}
            {ask && !label && <label className="flex gap-2.5 items-start rounded-xl bg-amber-50 px-3 py-2.5 text-[13px] cursor-pointer">
                <input type="checkbox" data-nodirty="" className="w-4 h-4 mt-0.5 accent-[#E86D58]" checked={want} onChange={ev => setWant(ev.target.checked)} />
                <span><b className="font-extrabold">Customer not present: send for signature</b><span className="block text-xs text-amber-800 mt-0.5">The shipper signs the Declaration on their phone.</span></span>
            </label>}
            {(want || label) && e?.state !== 'signed' && <div className="flex gap-2 mt-2">
                <button type="button" className="btn btn-sm flex-1 !bg-[#25D366] !text-white" disabled={busy} onClick={send}>
                    <Icon name="message" cls="w-3.5 h-3.5" />{label ? 'Send again on WhatsApp' : 'Send signing link on WhatsApp'}</button>
                <button type="button" className="btn btn-light btn-sm" disabled={busy} onClick={copy} title="Copy the link (a new link; the old one stops working)"><Icon name="copy" cls="w-3.5 h-3.5" />Copy link</button>
            </div>}
            {proof}
        </div>
    );
}
