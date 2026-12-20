// Phones: the dark summary card at the top of a work page (same look as the Today card on Home).
// Its numbers are also the page's tabs: tap one to show that list.
import type { ReactNode } from 'react';

export type HeroStat = { id: string; n: number | undefined; label: string; tone?: string };

export function PhoneHero({ kicker, title, action, stats, active, onPick, children }: {
    kicker?: string; title: string; action?: ReactNode;
    stats: HeroStat[]; active?: string; onPick?: (id: string) => void; children?: ReactNode;
}) {
    return (
        <section className="relative overflow-hidden rounded-[2rem] bg-[#111827] text-white p-5 shadow-[0_24px_50px_-20px_rgba(17,24,39,0.6)]" data-hero>
            <span className="absolute -right-16 -top-20 w-56 h-56 rounded-full bg-[#E86D58]/30 blur-3xl" aria-hidden="true"></span>
            <span className="absolute -left-10 -bottom-24 w-48 h-48 rounded-full bg-sky-500/20 blur-3xl" aria-hidden="true"></span>
            <div className="relative flex flex-col gap-3">
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        {kicker && <p className="text-[11px] font-bold text-white/60 truncate">{kicker}</p>}
                        <h2 className="text-[22px] font-extrabold tracking-tight leading-tight truncate">{title}</h2>
                    </div>
                    {action}
                </div>
                <div className="flex gap-2" role={onPick ? 'tablist' : undefined}>
                    {stats.map(s => {
                        const on = s.id === active;
                        const body = <>
                            <span className={`block text-[20px] font-extrabold leading-none tabular-nums ${on ? 'text-gray-900' : s.tone || 'text-white'}`}>{s.n == null ? '–' : s.n.toLocaleString()}</span>
                            <span className={`block text-[10px] font-bold mt-1.5 leading-tight line-clamp-2 break-words ${on ? 'text-gray-500' : 'text-white/55'}`}>{s.label}</span>
                        </>;
                        const cls = `flex-1 min-w-0 text-left rounded-2xl px-2.5 py-2.5 border transition-colors ${on ? 'bg-white border-white' : 'bg-white/[0.07] border-white/10 active:bg-white/15'}`;
                        return onPick
                            ? <button key={s.id} type="button" role="tab" aria-selected={on} data-hero-tab={s.id} className={cls} onClick={() => onPick(s.id)}>{body}</button>
                            : <div key={s.id} className={cls}>{body}</div>;
                    })}
                </div>
                {children}
            </div>
        </section>
    );
}
