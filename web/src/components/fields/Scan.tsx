// Camera barcode / QR scanning — the old UI.camera() and <input data-camera="fill|submit|click:id">.
//   camera({ title, continuous, onScan })                     opens the scanner popup
//   <ScanInput mode="fill" inputProps={{ id: 'docket', className: 'field', 'aria-label': 'Agent docket' }} />
// mode: 'fill' just fills the input · 'submit' submits its form · a function runs after the code is filled in.
import { forwardRef, useImperativeHandle, useRef, useState, type InputHTMLAttributes } from 'react';
import { showDialog } from '../../lib/dialogs';
import { beep } from '../../lib/toast';
import { Icon } from '../Icon';
import { CodeCamera } from './CodeCamera';
import { PhoneScanButton } from './PhoneScan';

type CameraOpts = { title?: string; continuous?: boolean; onScan: (code: string) => void };

export function camera({ title = 'Scan barcode', continuous = false, onScan }: CameraOpts) {
    const close = showDialog(() => <CameraDialog title={title} continuous={continuous} onScan={onScan} close={() => close()} />);
}

function CameraDialog({ title, continuous, onScan, close }: Required<CameraOpts> & { close: () => void }) {
    const [log, setLog] = useState<string[]>([]);
    const read = (code: string) => {
        beep(true);
        if (navigator.vibrate) navigator.vibrate(60);
        onScan(code);
        if (continuous) setLog(l => [code, ...l]); else close();
    };

    return (
        <div className="ui-modal open" onClick={(e) => { if (e.target === e.currentTarget || (e.target as Element).closest('[data-close]')) close(); }}>
            <div className="panel max-w-md !p-5" role="dialog" aria-modal="true" aria-label={title}>
                <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-2"><span className="w-8 h-8 rounded-full bg-[#111827] text-white flex items-center justify-center"><Icon name="camera" /></span>
                        <div><p className="text-sm font-extrabold">{title}</p><p data-hint className="text-[11px] text-gray-400">{continuous ? 'Keep scanning — each code is added' : 'Point the camera at the barcode'}</p></div></div>
                    <button type="button" data-close className="icon-btn bg-[#F8F8FA]" aria-label="Close camera"><Icon name="x" /></button>
                </div>
                <div className="relative w-full rounded-[1.5rem] overflow-hidden bg-black aspect-[4/3]"><CodeCamera onCode={read} /></div>
                {continuous && <div data-log className="flex flex-wrap gap-1.5 mt-3 min-h-[26px]">{log.map((c, i) => <span key={i} className="pill-tag pill-dark">{c}</span>)}</div>}
                <button type="button" data-close className="btn btn-dark w-full mt-4">{continuous ? 'Done' : 'Cancel'}</button>
            </div>
        </div>
    );
}

type ScanProps = {
    /** 'fill' (default for forms), 'submit', or a function called after the code is put in the box */
    mode?: 'fill' | 'submit' | ((code: string) => void);
    continuous?: boolean;
    inputProps?: InputHTMLAttributes<HTMLInputElement>;
};

/** A text box with a round camera button inside it (same look as the old data-camera inputs). */
export const ScanInput = forwardRef<HTMLInputElement, ScanProps>(function ScanInput({ mode = 'submit', continuous = false, inputProps = {} }, ref) {
    const input = useRef<HTMLInputElement>(null);
    useImperativeHandle(ref, () => input.current!);
    const { className = '', ...rest } = inputProps;
    const label = inputProps['aria-label'];
    // a code from the camera or the phone: put it in the box the way typing does, so React and the page see it
    const put = (code: string) => {
        const el = input.current;
        if (!el) return;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, code);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        if (mode === 'fill') { beep(true); el.focus(); }
        else if (typeof mode === 'function') mode(code);
        else el.form?.requestSubmit();
    };
    const open = () => camera({ title: label ? `Scan ${label}` : 'Scan barcode', continuous, onScan: put });
    // scan-after-scan boxes (loads, status update, warehouse receive) can also take codes from a phone
    const phone = continuous && mode !== 'fill';
    return (
        <div className="relative flex-1 min-w-0">
            <input {...rest} ref={input} className={`${className} !pr-14 ${phone ? 'sm:!pr-[6.5rem]' : ''}`} />
            {phone && <PhoneScanButton label={label || 'barcode'} onCode={put} />}
            <button type="button" onClick={open} aria-label="Scan with camera" title="Scan with camera"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-[#111827] text-white flex items-center justify-center hover:bg-[#E86D58] transition-colors">
                <Icon name="camera" cls="w-[18px] h-[18px]" />
            </button>
        </div>
    );
});
