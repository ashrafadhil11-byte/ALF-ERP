// First WhatsApp button on a computer: "How should WhatsApp open on this computer?" — app (instant) or WhatsApp Web.
// Remembered on this computer; changeable in the profile menu (WhatsAppSetting).
import { useEffect, useState } from 'react';
import { Modal } from './Modal';
import { Icon } from './Icon';
import { runPendingWhatsapp, setWaMode, waMode, type WaMode } from '../lib/whatsapp';

const DOWNLOAD = 'https://www.whatsapp.com/download';

function Choice({ mode, current, onPick }: { mode: WaMode; current?: WaMode | null; onPick: (m: WaMode) => void }) {
    const app = mode === 'app';
    return (
        <button type="button" data-wa-mode={mode} onClick={() => onPick(mode)} aria-pressed={current === mode}
            className={`w-full text-left flex items-start gap-3 p-4 rounded-2xl border transition ${current === mode ? 'border-[#25D366] bg-[#F0FDF4]' : 'border-gray-100 hover:border-gray-300 bg-white'}`}>
            <span className={`w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0 ${app ? 'bg-[#25D366] text-white' : 'bg-[#F8F8FA] text-gray-500'}`}><Icon name={app ? 'message' : 'globe'} duo cls="w-6 h-6" /></span>
            <span className="min-w-0">
                <span className="flex items-center gap-2"><b className="text-sm font-extrabold">{app ? 'WhatsApp app' : 'WhatsApp Web'}</b>{app && <span className="pill-tag pill-green">Fastest</span>}</span>
                <span className="block text-xs text-gray-500 mt-0.5 leading-relaxed">{app
                    ? 'Opens the chat instantly in the WhatsApp app on this computer, with the message ready. The app must be installed and signed in.'
                    : 'Opens in a browser window on the right. Slower — WhatsApp Web reloads for every new chat.'}</span>
            </span>
        </button>
    );
}

/** mounted once in AppFrame */
export function WhatsAppChooser() {
    const [open, setOpen] = useState(false);
    useEffect(() => { const f = () => setOpen(true); window.addEventListener('alf:wa-choose', f); return () => window.removeEventListener('alf:wa-choose', f); }, []);
    const pick = (m: WaMode) => { setWaMode(m); setOpen(false); setTimeout(runPendingWhatsapp, 50); };
    return (
        <Modal id="waChooser" open={open} onClose={() => setOpen(false)} panelClassName="max-w-md">
            <h3 className="text-lg font-extrabold">How should WhatsApp open on this computer?</h3>
            <p className="text-xs text-gray-400 mt-1 mb-4">Asked once. You can change it any time in your profile (top right).</p>
            <div className="space-y-2"><Choice mode="app" onPick={pick} /><Choice mode="web" onPick={pick} /></div>
            <p className="text-[11px] text-gray-400 mt-4">No WhatsApp app yet? <a href={DOWNLOAD} target="_blank" rel="noopener noreferrer" className="font-bold text-[#128C7E] underline">Download WhatsApp for this computer</a> (free), sign in with the branch phone, then choose the app.</p>
        </Modal>
    );
}

/** profile menu: change the choice */
export function WhatsAppSetting() {
    const [mode, setMode] = useState(waMode);
    useEffect(() => { const f = () => setMode(waMode()); window.addEventListener('alf:wa-mode', f); return () => window.removeEventListener('alf:wa-mode', f); }, []);
    return (
        <div id="waSetting">
            <p className="text-[10px] font-extrabold text-gray-400 uppercase tracking-wider mb-2">WhatsApp opens in</p>
            <div className="space-y-2"><Choice mode="app" current={mode} onPick={setWaMode} /><Choice mode="web" current={mode} onPick={setWaMode} /></div>
        </div>
    );
}
