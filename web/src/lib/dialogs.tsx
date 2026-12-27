// Popups opened from code (confirm, camera, box picker). Each one is a React element rendered by <DialogHost/>;
// the functions return promises like UI.confirm / UI.pickBoxes did.
import { useEffect, useRef, type ReactNode } from 'react';
import { createStore, useStore } from './store';

type Entry = { id: number; node: ReactNode };
const open = createStore<Entry[]>([]);
let seq = 0;

/** Show a popup; `render(close)` draws it. Returns a function that removes it. */
export function showDialog(render: (close: () => void) => ReactNode) {
    const id = ++seq;
    const close = () => open.set(list => list.filter(d => d.id !== id));
    open.set(list => [...list, { id, node: render(close) }]);
    return close;
}

export function DialogHost() {
    const list = useStore(open);
    return <>{list.map(d => <div key={d.id} style={{ display: 'contents' }}>{d.node}</div>)}</>;
}

type ConfirmOpts = { title: string; message: ReactNode; confirmText?: string; cancelText?: string; danger?: boolean; warn?: boolean };

/** Styled confirm dialog (same look and keys as UI.confirm). Resolves true / false. */
export function confirm({ title, message, confirmText = 'Confirm', cancelText = 'Cancel', danger = false, warn = false }: ConfirmOpts): Promise<boolean> {
    return new Promise((resolve) => {
        const close = showDialog(() => <ConfirmDialog title={title} message={message} confirmText={confirmText} cancelText={cancelText} danger={danger} warn={warn} done={(v) => { close(); resolve(v); }} />);
    });
}

function ConfirmDialog({ title, message, confirmText, cancelText, danger, warn, done }: Required<ConfirmOpts> & { done: (v: boolean) => void }) {
    const ok = useRef<HTMLButtonElement>(null);
    const no = useRef<HTMLButtonElement>(null);
    // a warning starts on Cancel, so Enter does not confirm it by accident
    useEffect(() => { (warn ? no : ok).current?.focus(); }, [warn]);
    return (
        <div className={`ui-modal open${warn ? ' cf-warn' : ''}`} data-confirm="1" onClick={(e) => { if (e.target === e.currentTarget) done(false); }}>
            <div className="panel max-w-md" role="dialog" aria-modal="true" aria-labelledby="cfTitle">
                {warn && <span className="cf-warn-icon" aria-hidden="true"><span className="cf-warn-ring"></span>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="w-7 h-7 relative"><path d="M12 3 2.5 20h19L12 3z" /><path d="M12 10v4.5M12 17.5h.01" /></svg></span>}
                <h3 id="cfTitle" className={`text-lg font-extrabold text-gray-900${warn ? ' text-center' : ''}`}>{title}</h3>
                <div className={`text-sm text-gray-500 mt-2 leading-relaxed${warn ? ' text-center' : ''}`}>{message}</div>
                <div className="flex justify-end gap-2 mt-6">
                    <button type="button" data-v="0" ref={no} className="btn btn-light" onClick={() => done(false)}>{cancelText}</button>
                    <button type="button" data-v="1" ref={ok} className={`btn ${danger ? 'btn-coral' : 'btn-dark'}`} onClick={() => done(true)}>{confirmText}</button>
                </div>
            </div>
        </div>
    );
}
