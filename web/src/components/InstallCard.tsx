// Home page: a card offering to install the ERP as an app. "Not now" hides it for two weeks;
// it is also always in the profile menu (ProfileDrawer). iPhone gets the Share → Add to Home Screen steps.
import { useEffect, useState } from 'react';
import { useInstall } from '../lib/install';
import { toast } from '../lib/toast';

const share = <svg className="w-4 h-4 inline -mt-0.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M12 3v12m0-12l-4 4m4-4l4 4M6 11H5a1 1 0 00-1 1v8a1 1 0 001 1h14a1 1 0 001-1v-8a1 1 0 00-1-1h-1" /></svg>;

export function IosSteps() {
    return (
        <ol className="text-[12px] leading-relaxed list-decimal pl-4 space-y-0.5">
            <li>Tap {share} <b>Share</b> at the bottom of Safari.</li>
            <li>Scroll down, tap <b>Add to Home Screen</b>.</li>
            <li>Tap <b>Add</b>. Open Al-Farha ERP from your home screen.</li>
        </ol>
    );
}

export function InstallCard() {
    const { way, snoozed, install, snooze } = useInstall();
    const [show, setShow] = useState(false);
    const [steps, setSteps] = useState(false);
    useEffect(() => { const t = setTimeout(() => setShow(true), 2500); return () => clearTimeout(t); }, []);
    if (!way || snoozed || !show) return null;

    const go = async () => {
        if (way === 'ios') { setSteps(s => !s); return; }
        if (await install()) toast(true, 'Installed. Open Al-Farha ERP from your home screen.');
    };
    return (
        <div role="dialog" aria-label="Install the app" data-install-card data-step-bar
            className="fixed z-[45] left-3 right-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] lg:left-auto lg:right-6 lg:bottom-6 lg:w-[380px] max-w-lg mx-auto lg:mx-0 rounded-[1.75rem] bg-[#111827] text-white p-4 shadow-[0_24px_50px_-16px_rgba(17,24,39,0.6)]">
            <div className="flex items-center gap-3">
                <img src="/icons/icon-192.png" alt="" width={44} height={44} className="w-11 h-11 rounded-2xl flex-shrink-0" />
                <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-extrabold leading-tight">Install Al-Farha ERP</p>
                    <p className="text-[11px] text-white/60 leading-snug mt-0.5">Full screen, opens from your home screen, and scans still save with no signal.</p>
                </div>
            </div>
            {steps && <div className="mt-3 rounded-2xl bg-white/[0.07] border border-white/10 p-3 text-white/90"><IosSteps /></div>}
            <div className="flex gap-2 mt-3">
                <button type="button" className="flex-1 rounded-full bg-white/10 py-2.5 text-xs font-extrabold" onClick={snooze}>Not now</button>
                <button type="button" className="flex-1 rounded-full bg-[#E86D58] py-2.5 text-xs font-extrabold" onClick={go}>{way === 'ios' ? (steps ? 'Hide steps' : 'Show me how') : 'Install'}</button>
            </div>
        </div>
    );
}
