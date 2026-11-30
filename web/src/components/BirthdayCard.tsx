// On your birthday: a birthday card the first time you open the ERP that day (once a day on this device).
// Colleagues hear about it from Farah in their chat (the day before and on the day — api/_lib/birthdays.js).
// ?birthday=1 on any page shows the card (to see how it looks).
import { useEffect, useState } from 'react';
import { session } from '../lib/session';

const omanDay = () => new Date(Date.now() + 4 * 36e5).toISOString().slice(0, 10);
const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
/** is this date of birth today (29 Feb → 28 Feb in other years)? */
export function isBirthday(dob: string | null | undefined, today = omanDay()) {
    const md = String(dob || '').slice(5, 10);
    if (!/^\d\d-\d\d$/.test(md)) return false;
    return (md === '02-29' && !leap(+today.slice(0, 4)) ? '02-28' : md) === today.slice(5, 10);
}
const store = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };

const BITS = Array.from({ length: 26 }, (_, i) => ({ left: (i * 37) % 100, delay: (i % 9) * 0.35, dur: 3.2 + (i % 5) * 0.5, color: ['#E86D58', '#F5B83D', '#34D399', '#60A5FA', '#A78BFA', '#F472B6'][i % 6], round: i % 3 === 0 }));

export function BirthdayCard() {
    const [name, setName] = useState<string | null>(null);
    useEffect(() => {
        const preview = new URLSearchParams(location.search).get('birthday') === '1';
        const key = `alf_bday_${omanDay()}`;
        if (!preview && store.get(key)) return;
        const token = session.token();
        if (!token) return;
        fetch('/api/profile', { headers: { Authorization: `Bearer ${token}` } }).then(r => r.ok ? r.json() : null).then(j => {
            const p = j?.profile;
            if (!p || !(preview || isBirthday(p.date_of_birth))) return;
            setName(String(p.full_name || '').trim().split(/\s+/)[0] || 'friend');
            if (!preview) store.set(key, '1');
        }).catch(() => { /* no card */ });
    }, []);
    if (!name) return null;
    const close = () => setName(null);
    return (
        <div id="birthdayCard" role="dialog" aria-modal="true" aria-label="Happy birthday" className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm bday-in" onClick={e => { if (e.target === e.currentTarget) close(); }}>
            <style>{`
                .bday-in{animation:bdayFade .35s ease-out}
                .bday-card{animation:bdayPop .6s cubic-bezier(.2,1.4,.4,1)}
                .bday-bit{position:absolute;top:-12px;width:9px;height:14px;opacity:.9;animation:bdayFall linear infinite}
                .bday-cake{animation:bdayBob 2.4s ease-in-out infinite}
                @keyframes bdayFade{from{opacity:0}to{opacity:1}}
                @keyframes bdayPop{from{transform:scale(.7) rotate(-3deg);opacity:0}to{transform:none;opacity:1}}
                @keyframes bdayFall{0%{transform:translateY(0) rotate(0)}100%{transform:translateY(560px) rotate(540deg)}}
                @keyframes bdayBob{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}
                @media (prefers-reduced-motion: reduce){.bday-bit,.bday-cake,.bday-card,.bday-in{animation:none}.bday-bit{display:none}}
            `}</style>
            <div className="bday-card relative w-full max-w-sm overflow-hidden rounded-[2rem] shadow-2xl text-center bg-gradient-to-br from-[#FFF5F3] via-white to-[#FFF8E6]">
                <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
                    {BITS.map((b, i) => <span key={i} className="bday-bit" style={{ left: `${b.left}%`, background: b.color, borderRadius: b.round ? '50%' : '2px', animationDelay: `${b.delay}s`, animationDuration: `${b.dur}s` }} />)}
                </div>
                <div className="relative bg-gradient-to-br from-[#E86D58] to-[#F5A25D] pt-8 pb-14 px-6 text-white">
                    <p className="text-[11px] font-extrabold uppercase tracking-[0.25em] text-white/80">Al-Farha Cargo</p>
                    <h2 className="text-3xl font-extrabold tracking-tight mt-2 leading-tight">Happy Birthday,<br />{name}!</h2>
                </div>
                <div className="relative -mt-10 mx-auto w-20 h-20 rounded-full bg-white shadow-lg flex items-center justify-center text-5xl bday-cake" aria-hidden="true">🎂</div>
                <div className="relative px-7 pt-4 pb-7">
                    <p className="text-sm text-gray-600 leading-relaxed">Wishing you a year full of happiness, good health and success. Thank you for all you do — the whole team is celebrating you today! 🎈</p>
                    <p className="text-2xl mt-3" aria-hidden="true">🎉 🎁 🥳</p>
                    <button type="button" autoFocus onClick={close} className="mt-5 w-full h-12 rounded-full bg-[#111827] hover:bg-gray-800 text-white text-sm font-extrabold transition">Thank you! 💛</button>
                </div>
            </div>
        </div>
    );
}
