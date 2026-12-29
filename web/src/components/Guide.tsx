// The guide player and the Help panel.
//   startGuide(id)  plays a guide: opens each step's page, highlights the thing to use, says what to do (4 languages).
//                   The page stays usable underneath — the person does the work, the guide only points.
//   openHelp()      opens the "How do I…?" panel: guides for this page first, then all, with search and language.
// The running guide is kept in sessionStorage, so it carries on across pages and a reload.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { GUIDES, LANGS, UI, guideById, guideFor, type Guide, type Lang } from '../lib/guides';
import { hrefFor } from '../lib/pages';
import { session } from '../lib/session';
import { PageLink } from './PageLink';
import { Icon } from './Icon';

const KEY = 'alf_guide', LANG = 'alf_lang';
const ss = { get: (k: string) => { try { return sessionStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string | null) => { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch { /* blocked */ } } };
const ls = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* blocked */ } } };

export const getLang = (): Lang => { const l = ls.get(LANG) as Lang; return LANGS.some(([k]) => k === l) ? l : 'en'; };
const setLangStored = (l: Lang) => { ls.set(LANG, l); window.dispatchEvent(new Event('alf:lang')); };
function useLang(): [Lang, (l: Lang) => void] {
    const [lang, setL] = useState<Lang>(getLang);
    useEffect(() => { const f = () => setL(getLang()); window.addEventListener('alf:lang', f); return () => window.removeEventListener('alf:lang', f); }, []);
    return [lang, setLangStored];
}

type Run = { id: string; step: number };
const readRun = (): Run | null => { try { const r = JSON.parse(ss.get(KEY) || 'null'); return r && guideById(r.id) ? r : null; } catch { return null; } };
const writeRun = (r: Run | null) => { ss.set(KEY, r ? JSON.stringify(r) : null); window.dispatchEvent(new Event('alf:guide')); };

/** play a guide from its first step */
export function startGuide(id: string) { if (guideById(id)) { window.dispatchEvent(new Event('alf:help-close')); window.dispatchEvent(new Event('alf:chat-close')); writeRun({ id, step: 0 }); } }
export function openHelp() { window.dispatchEvent(new Event('alf:help')); }

/** where the target is on screen (null = not on screen) */
function find(sel?: string): HTMLElement | null {
    if (!sel) return null;
    try {
        for (const el of document.querySelectorAll<HTMLElement>(sel)) { const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0) return el; }
    } catch { /* bad selector */ }
    return null;
}

function Bubble({ g, step, lang, setLang, rect, onBack, onNext, onClose }: { g: Guide; step: number; lang: Lang; setLang: (l: Lang) => void; rect: DOMRect | null; onBack: () => void; onNext: () => void; onClose: () => void }) {
    const s = g.steps[step], last = step === g.steps.length - 1, rtl = lang === 'ar';
    const W = Math.min(340, window.innerWidth - 24);
    let style: React.CSSProperties;
    if (!rect || window.innerWidth < 640) style = rect ? { left: 12, right: 12, bottom: 12 } : { left: '50%', top: '50%', transform: 'translate(-50%,-50%)', width: W };
    else {
        const below = window.innerHeight - rect.bottom > 230;
        const left = Math.max(12, Math.min(rect.left, window.innerWidth - W - 12));
        style = below ? { left, top: rect.bottom + 14, width: W } : { left, bottom: Math.max(12, window.innerHeight - rect.top + 14), width: W };
    }
    return (
        <div id="guideBubble" role="dialog" aria-live="polite" aria-label={g.title[lang]} dir={rtl ? 'rtl' : 'ltr'} style={style}
            className="fixed z-[96] bg-white rounded-3xl shadow-[0_24px_60px_-12px_rgba(17,24,39,.5)] border border-gray-100 p-4 guide-pop">
            <div className="flex items-start gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-[#FFF5F3] flex items-center justify-center text-lg flex-shrink-0" aria-hidden="true">{g.icon}</span>
                <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-extrabold text-gray-900 leading-tight">{g.title[lang]}</p>
                    <p className="text-[10px] font-bold text-gray-400 mt-0.5">{`${UI.step[lang]} ${step + 1} ${UI.of[lang]} ${g.steps.length}`}</p>
                </div>
                <button type="button" className="icon-btn !w-7 !h-7" aria-label={UI.close[lang]} onClick={onClose}><Icon name="x" cls="w-3.5 h-3.5" /></button>
            </div>
            <div className="flex gap-1 mt-3" aria-hidden="true">{g.steps.map((_, i) => <span key={i} className={`h-1 flex-1 rounded-full ${i <= step ? 'bg-[#E86D58]' : 'bg-gray-100'}`} />)}</div>
            <p id="guideText" className="text-[14px] leading-relaxed text-gray-800 mt-3">{s.text[lang]}</p>
            {s.next === 'click' && rect && <p className="text-[11px] font-bold text-[#E86D58] mt-2">👆 {UI.tap[lang]}</p>}
            <div className="flex items-center justify-between gap-2 mt-4">
                <div className="flex gap-1" dir="ltr">{LANGS.map(([k, label]) => <button key={k} type="button" onClick={() => setLang(k)} aria-pressed={k === lang} title={label}
                    className={`h-7 px-2 rounded-full text-[10px] font-extrabold ${k === lang ? 'bg-[#111827] text-white' : 'bg-[#F8F8FA] text-gray-500 hover:text-gray-900'}`}>{k === 'en' ? 'EN' : label.slice(0, k === 'ar' ? 3 : 2)}</button>)}</div>
                <div className="flex gap-1.5">
                    {step > 0 && <button type="button" className="btn btn-light btn-sm" onClick={onBack}>{UI.back[lang]}</button>}
                    <button type="button" id="guideNext" className="btn btn-coral btn-sm" onClick={onNext} autoFocus>{last ? UI.done[lang] : UI.next[lang]}</button>
                </div>
            </div>
        </div>
    );
}

/** mounted once in AppFrame; `current` = the page file on screen */
export function GuideHost({ current }: { current?: string }) {
    const nav = useNavigate();
    const [run, setRun] = useState<Run | null>(readRun);
    const [lang, setLang] = useLang();
    const [rect, setRect] = useState<DOMRect | null>(null);
    const [help, setHelp] = useState(false);
    useEffect(() => {
        const g = () => setRun(readRun()), h = () => setHelp(true), hc = () => setHelp(false);
        window.addEventListener('alf:guide', g); window.addEventListener('alf:help', h); window.addEventListener('alf:help-close', hc);
        return () => { window.removeEventListener('alf:guide', g); window.removeEventListener('alf:help', h); window.removeEventListener('alf:help-close', hc); };
    }, []);
    const g = run ? guideById(run.id) : undefined;
    const s = g?.steps[run!.step];
    const go = (step: number) => { if (!g) return; writeRun(step >= g.steps.length || step < 0 ? null : { id: g.id, step }); };

    // the right page, then the target (it may appear a moment later, e.g. in a popup)
    useEffect(() => {
        setRect(null);
        if (!s) return;
        const h = hrefFor(s.page);
        if (s.page !== current) { if ('to' in h) nav(h.to + (s.search || '')); else location.href = h.href + (s.search || ''); return; }
        // right page, wrong tab (pages read ?tab= when they open): open it afresh on that tab — the guide carries on
        const enter = run!.step === 0 || g!.steps[run!.step - 1].page !== s.page;
        if (enter && s.search && [...new URLSearchParams(s.search)].some(([k, v]) => new URLSearchParams(location.search).get(k) !== v)) {
            location.assign(('to' in h ? '/app' + h.to : h.href) + s.search); return;
        }
        let el: HTMLElement | null = null, tries = 0, stop = false;
        const look = () => {
            if (stop) return;
            // a page that shows one section at a time (Book a shipment) opens the one the step is about
            if (tries === 0 && s.target) window.dispatchEvent(new CustomEvent('alf:guide-target', { detail: s.target }));
            el = find(s.target);
            if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); track(); if (s.next === 'click') el.addEventListener('click', clicked, { once: true, capture: true }); }
            else if (s.target && tries++ < 25) setTimeout(look, 200);
        };
        let raf = 0;
        const track = () => { if (stop) return; const r = el && el.isConnected ? el.getBoundingClientRect() : null; setRect(r && r.width ? r : null); if (!r || !r.width) { el = find(s.target); } raf = requestAnimationFrame(() => setTimeout(track, 120)); };
        const clicked = () => setTimeout(() => go(run!.step + 1), 350);
        look();
        return () => { stop = true; cancelAnimationFrame(raf); el?.removeEventListener('click', clicked, { capture: true }); };
    }, [run?.id, run?.step, current]);   // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (!g) return;
        const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.ui-modal.open, #helpPanel')) go(-1); };
        document.addEventListener('keydown', k);
        return () => document.removeEventListener('keydown', k);
    });   // eslint-disable-line react-hooks/exhaustive-deps

    return <>
        <style>{`.guide-pop{animation:guidePop .25s ease-out}@keyframes guidePop{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
            .guide-ring{transition:all .25s ease}@media (prefers-reduced-motion: reduce){.guide-pop{animation:none}.guide-ring{transition:none}}`}</style>
        {g && s && s.page === current && <>
            {rect && <div aria-hidden="true" className="guide-ring fixed z-[95] pointer-events-none rounded-2xl"
                style={{ left: rect.left - 6, top: rect.top - 6, width: rect.width + 12, height: rect.height + 12, border: '3px solid #E86D58', boxShadow: '0 0 0 9999px rgba(17,24,39,.38), 0 0 0 8px rgba(232,109,88,.25)' }} />}
            <Bubble g={g} step={run!.step} lang={lang} setLang={setLang} rect={rect} onBack={() => go(run!.step - 1)} onNext={() => go(run!.step + 1)} onClose={() => go(-1)} />
        </>}
        <HelpPanel open={help} onClose={() => setHelp(false)} current={current} lang={lang} setLang={setLang} />
    </>;
}

function HelpPanel({ open, onClose, current, lang, setLang }: { open: boolean; onClose: () => void; current?: string; lang: Lang; setLang: (l: Lang) => void }) {
    const [q, setQ] = useState('');
    const input = useRef<HTMLInputElement>(null);
    useEffect(() => { if (open) { setQ(''); setTimeout(() => input.current?.focus(), 60); } }, [open]);
    useEffect(() => { if (!open) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [open, onClose]);
    const role = session.role();
    const mine = useMemo(() => GUIDES.filter(g => guideFor(g, role)), [role]);
    const words = q.trim().toLowerCase();
    const hit = (g: Guide) => !words || Object.values(g.title).some(t => t.toLowerCase().includes(words)) || g.steps.some(s => s.text.en.toLowerCase().includes(words) || s.text[lang].toLowerCase().includes(words));
    const here = mine.filter(g => g.steps[0].page === current && hit(g));
    const rest = mine.filter(g => !here.includes(g) && hit(g));
    const row = (g: Guide) => <li key={g.id}><button type="button" data-guide-start={g.id} onClick={() => startGuide(g.id)}
        className="w-full flex items-center gap-3 p-3 rounded-2xl hover:bg-[#F8F8FA] text-start transition">
        <span className="w-10 h-10 rounded-xl bg-[#FFF5F3] flex items-center justify-center text-lg flex-shrink-0" aria-hidden="true">{g.icon}</span>
        <span className="min-w-0 flex-1"><span className="block text-[13px] font-extrabold text-gray-900">{g.title[lang]}</span><span className="block text-[11px] text-gray-400">{`${g.steps.length} ${UI.steps[lang]}`}</span></span>
        <span className="h-8 px-3 rounded-full bg-[#111827] text-white text-[11px] font-extrabold flex items-center gap-1 flex-shrink-0">▶ {UI.show[lang]}</span>
    </button></li>;
    if (!open) return null;
    return (
        <div className="fixed inset-0 z-[86] bg-black/30" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
            <aside id="helpPanel" role="dialog" aria-modal="true" aria-label={UI.help[lang]} dir={lang === 'ar' ? 'rtl' : 'ltr'}
                className="absolute top-0 bottom-0 end-0 w-full max-w-md bg-white shadow-2xl flex flex-col guide-pop">
                <div className="p-5 pb-3 border-b border-gray-100">
                    <div className="flex items-center justify-between">
                        <h2 className="text-xl font-extrabold tracking-tight">{UI.help[lang]}</h2>
                        <button type="button" className="icon-btn" aria-label={UI.close[lang]} onClick={onClose}><Icon name="x" /></button>
                    </div>
                    <div className="flex gap-1.5 mt-3" dir="ltr">{LANGS.map(([k, label]) => <button key={k} type="button" data-lang={k} aria-pressed={k === lang} onClick={() => setLang(k)}
                        className={`h-8 px-3 rounded-full text-xs font-extrabold ${k === lang ? 'bg-[#111827] text-white' : 'bg-[#F8F8FA] text-gray-600 hover:text-gray-900'}`}>{label}</button>)}</div>
                    <input ref={input} id="helpSearch" className="field mt-3" placeholder={UI.search[lang]} value={q} onChange={e => setQ(e.target.value)} aria-label={UI.search[lang]} />
                </div>
                <div className="flex-1 overflow-y-auto p-3">
                    {here.length > 0 && <><p className="sd-label px-3 pt-2 pb-1">{UI.here[lang]}</p><ul>{here.map(row)}</ul></>}
                    {rest.length > 0 && <><p className="sd-label px-3 pt-3 pb-1">{UI.all[lang]}</p><ul>{rest.map(row)}</ul></>}
                </div>
                <div className="p-4 border-t border-gray-100">
                    <PageLink page="messages.html" search={`?farah=1${words ? '&ask=' + encodeURIComponent(`How do I ${q.trim()}?`) : ''}`} onClick={onClose}
                        className="btn btn-light w-full no-underline"><Icon name="sparkles" />{UI.ask[lang]}</PageLink>
                </div>
            </aside>
        </div>
    );
}
