// The live camera that reads barcodes and QR codes, used by the scan popup and the phone scanner.
// It reads the camera's full-size picture (the small barcode on the Booking cum Invoice needs it),
// and the white frame is exactly the part that is read. Fills its parent, which must be `relative` and have a size.
import { useEffect, useRef, useState } from 'react';
import { BAND, scanArea } from '../../lib/scanArea';

const SAME_CODE_MS = 2500;   // a code held in view counts once; it can count again after it was away this long
const HINT_MS = 6000;

export function CodeCamera({ onCode, canType = false }: { onCode: (code: string) => void; canType?: boolean }) {
    const video = useRef<HTMLVideoElement>(null);
    const [status, setStatus] = useState<string | null>('Starting camera…');
    const [hint, setHint] = useState(false);
    const cb = useRef(onCode);
    cb.current = onCode;

    useEffect(() => {
        let alive = true, stream: MediaStream | null = null, t: ReturnType<typeof setTimeout>;
        let last = '', lastSeen = 0, quietSince = 0, turn = 0;
        const el = video.current!;
        const off = () => { (stream as MediaStream | null)?.getTracks().forEach(k => k.stop()); };
        (async () => {
            try {
                if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot open the camera here.');
                const [{ Html5QrcodeShim }, { Html5QrcodeSupportedFormats, BaseLoggger }, s] = await Promise.all([
                    import('html5-qrcode/esm/code-decoder'), import('html5-qrcode/esm/core'),
                    navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } })
                        .then(x => { stream = x; if (!alive) off(); return x; })
                ]);
                if (!alive) return;
                el.srcObject = s;
                await el.play();
                if (!alive) return;
                setStatus(null);
                quietSince = Date.now();
                const formats = Object.values(Html5QrcodeSupportedFormats).filter((f): f is number => typeof f === 'number');
                const reader = new Html5QrcodeShim(formats, true, false, new BaseLoggger(false));
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
                const look = async () => {
                    if (!alive) return;
                    if (el.videoWidth && el.clientWidth) {
                        const a = scanArea({ w: el.videoWidth, h: el.videoHeight }, { w: el.clientWidth, h: el.clientHeight }, turn++);
                        canvas.width = a.w; canvas.height = a.h;
                        ctx.drawImage(el, a.sx, a.sy, a.sw, a.sh, 0, 0, a.w, a.h);
                        const code = await reader.decodeAsync(canvas).then(r => String(r.text).trim(), () => '');   // no code in view: look again
                        if (!alive) return;
                        const now = Date.now();
                        if (code) {
                            quietSince = now; setHint(false);
                            const again = code === last && now - lastSeen < SAME_CODE_MS;
                            last = code; lastSeen = now;
                            if (!again) cb.current(code);
                        } else if (now - quietSince > HINT_MS) setHint(true);
                    }
                    if (alive) t = setTimeout(look, 50);
                };
                look();
            } catch (err) {
                off();
                if (!alive) return;
                const s = String(err);
                setStatus(/permission|notallowed/i.test(s) ? (canType ? 'Camera permission was denied. Allow the camera for this site, or type codes below.' : 'Camera permission was denied. Allow camera access for this site and try again.')
                    : /notfound|no camera|devices/i.test(s) ? (canType ? 'No camera found. Type codes below.' : 'No camera found on this device.')
                        : /Failed to fetch|dynamically imported/i.test(s) ? 'Could not load the scanner. Check your connection.' : ((err as Error).message || s));
            }
        })();
        return () => { alive = false; clearTimeout(t); off(); el.srcObject = null; };
    }, [canType]);

    const corner = 'absolute w-7 h-7 border-white';
    return (
        <>
            <video ref={video} muted playsInline className="absolute inset-0 w-full h-full object-cover" />
            {!status && <div aria-hidden="true" data-scan-frame className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-2xl pointer-events-none shadow-[0_0_0_999px_rgba(0,0,0,0.35)]" style={{ width: `${BAND.w * 100}%`, height: `${BAND.h * 100}%` }}>
                <i className={`${corner} left-0 top-0 border-l-4 border-t-4 rounded-tl-2xl`} /><i className={`${corner} right-0 top-0 border-r-4 border-t-4 rounded-tr-2xl`} />
                <i className={`${corner} left-0 bottom-0 border-l-4 border-b-4 rounded-bl-2xl`} /><i className={`${corner} right-0 bottom-0 border-r-4 border-b-4 rounded-br-2xl`} />
            </div>}
            {hint && !status && <p role="status" className="absolute bottom-2 left-1/2 -translate-x-1/2 w-max max-w-[92%] rounded-full bg-black/70 px-3 py-1.5 text-center text-xs font-bold text-white">Blurred? Move the phone a little further away.</p>}
            {status && <p data-status className="absolute inset-0 flex items-center justify-center px-8 text-center text-xs font-bold text-white/80 leading-relaxed">{status}</p>}
        </>
    );
}
