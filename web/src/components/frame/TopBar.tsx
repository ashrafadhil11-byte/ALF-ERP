// Top bar — same as admin/components/topbar.js: greeting + name, check-in buttons, collapsible search (Ctrl+K / Esc),
// notifications, quick "new booking" and the profile pill.
import { useEffect, useRef, useState } from 'react';
import { jwtPayload } from '../../lib/session';
import { QuickMenu } from '../QuickActions';
import { Icon } from '../Icon';
import { CheckInButtons, type useCheckin } from './CheckIn';
import { Notifications } from './Notifications';

const greeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good Morning,';
    if (hour < 17) return 'Good Afternoon,';
    return 'Good Evening,';
};
// the phone (PWA) Home greeting
const phoneHello = () => {
    const hour = new Date().getHours();
    return hour < 12 ? 'Good morning,' : hour < 17 ? 'Good afternoon,' : 'Good evening,';
};

/** Name and role label shown in the top bar (same fallbacks as the old pages). */
export function whoAmI() {
    let fullName = localStorage.getItem('cargo_user_name') || 'Muhammed Adhil';
    let roleLabel = 'Super Admin';
    const p = jwtPayload();
    if (p) {
        if (p.user_metadata?.full_name) {
            fullName = p.user_metadata.full_name;
            try { localStorage.setItem('cargo_user_name', fullName); } catch { /* ignore */ }
        }
        const storedRole = localStorage.getItem('cargo_user_role');
        if (storedRole) roleLabel = storedRole.replace('_', ' ').toUpperCase();
    }
    return { fullName, roleLabel };
}

type Props = {
    ck: ReturnType<typeof useCheckin>;
    onMenu: () => void;
    onProfile: () => void;
    /** the page's own search (the old pages' window.searchLatestBookings) */
    onSearch?: (q: string) => void;
    /** phones / tablets: the big title under the buttons (the page's name; Home: the greeting) */
    title?: string;
    /** phones / tablets on Home: the greeting instead of a page title */
    greet?: boolean;
};

export function TopBar({ ck, onMenu, onProfile, onSearch, title, greet }: Props) {
    const [{ fullName, roleLabel }] = useState(whoAmI);
    const [open, setOpen] = useState(false);
    const [quick, setQuick] = useState(false);       // the + popup (quick jobs)
    const [q, setQ] = useState('');
    const wrap = useRef<HTMLDivElement>(null);
    const input = useRef<HTMLInputElement>(null);
    const searchRef = useRef(onSearch);
    searchRef.current = onSearch;

    const expand = () => { setOpen(true); setTimeout(() => input.current?.focus(), 120); };
    const collapse = (e?: React.MouseEvent) => {
        e?.stopPropagation();
        setQ('');
        searchRef.current?.('');
        input.current?.blur();
        setOpen(false);
    };
    const collapseRef = useRef(collapse);
    collapseRef.current = collapse;

    useEffect(() => {
        const click = (e: MouseEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node) && !input.current?.value.trim()) collapseRef.current(); };
        const key = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); expand(); }
            else if (e.key === 'Escape') collapseRef.current();
        };
        document.addEventListener('click', click);
        document.addEventListener('keydown', key);
        return () => { document.removeEventListener('click', click); document.removeEventListener('keydown', key); };
    }, []);

    const encodedName = encodeURIComponent(fullName);
    return (
        <div id="topbar-container">
            <header className="flex flex-wrap lg:flex-nowrap items-center justify-between w-full mb-4 lg:mb-6 px-1 gap-x-2 gap-y-3 lg:gap-4">
                <div className="flex items-center gap-3 min-w-0">
                    <button type="button" onClick={onMenu} aria-label="Open menu"
                        className="lg:hidden w-11 h-11 rounded-full bg-[#F8F8FA] border border-gray-200/70 flex items-center justify-center text-gray-700 flex-shrink-0">
                        <Icon name="menu" cls="w-5 h-5" />
                    </button>
                    <div className="hidden lg:block text-left min-w-0">
                        <p className="text-sm lg:text-base font-semibold text-gray-400 tracking-tight leading-snug" id="topbarGreeting">{greeting()}</p>
                        <h1 className="text-xl sm:text-2xl lg:text-[32px] font-extrabold text-gray-900 tracking-tight leading-tight mt-0.5 truncate" id="topbarUserFullName">{fullName}</h1>
                    </div>
                </div>

                <div className="topbar-actions flex items-center justify-end gap-1.5 sm:gap-3 lg:gap-3.5 min-w-0">
                    <CheckInButtons ck={ck} />

                    <div id="collapsibleSearchWrapper" ref={wrap}
                        className={`relative hidden sm:flex items-center border border-gray-200/70 rounded-full h-11 overflow-hidden transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] shadow-sm ${open ? 'w-64 sm:w-80 bg-white border-gray-300 ring-4 ring-coral-500/10' : 'w-11 bg-[#F8F8FA]'}`}>
                        <button type="button" onClick={expand} title="Search ERP (Ctrl+K)"
                            className="w-11 h-11 flex-shrink-0 flex items-center justify-center text-gray-600 hover:text-gray-900 focus:outline-none">
                            <span id="topSearchIcon" className={`inline-flex transition-transform duration-300 ${open ? 'text-coral-500 scale-110' : ''}`}><Icon name="search" cls="w-[18px] h-[18px]" /></span>
                        </button>
                        <input id="topSearchInput" ref={input} type="text" value={q}
                            onChange={(e) => { setQ(e.target.value); searchRef.current?.(e.target.value); }}
                            placeholder="Search AWB, Branch, Staff..."
                            className={`bg-transparent border-none focus:outline-none focus:ring-0 text-xs font-medium text-gray-800 w-full pr-16 transition-opacity duration-300 placeholder-gray-400 ${open ? 'opacity-100' : 'opacity-0 pointer-events-none'}`} />
                        <button type="button" id="topSearchClearBtn" onClick={collapse}
                            className={`${open ? '' : 'hidden '}absolute right-2.5 px-2 py-0.5 rounded-full bg-gray-200/70 hover:bg-gray-300 text-[9px] font-extrabold text-gray-600 uppercase tracking-wider transition-colors`}>
                            ESC
                        </button>
                    </div>

                    <div id="notifSlot"><Notifications /></div>

                    <button type="button" id="quickBtn" onClick={() => setQuick(true)} title="Quick jobs: book, update status, payment…" aria-label="Quick jobs"
                        className="flex w-11 h-11 bg-[#F8F8FA] rounded-full border border-gray-200/70 flex items-center justify-center text-gray-700 hover:bg-[#111827] hover:text-white hover:border-[#111827] transition-all shadow-sm flex-shrink-0">
                        <Icon name="plus" cls="w-5 h-5" />
                    </button>
                    <QuickMenu open={quick} onClose={() => setQuick(false)} />

                    <button type="button" onClick={onProfile}
                        className="group flex items-center gap-3 bg-white hover:bg-[#F8F8FA] p-1.5 pr-4 rounded-full border border-gray-200/80 shadow-sm hover:shadow transition-all cursor-pointer text-left">
                        <div className="relative">
                            <img id="topbarProfileAvatar" src={`https://ui-avatars.com/api/?name=${encodedName}&background=E86D58&color=fff&bold=true`} alt="Profile" className="w-8 h-8 rounded-full object-cover" />
                            <span className="absolute bottom-0 right-0 w-2.5 h-2.5 bg-emerald-500 border-2 border-white rounded-full"></span>
                        </div>
                        <div className="hidden md:block">
                            <p id="topbarProfileName" className="text-xs font-extrabold text-gray-900 leading-none group-hover:text-coral-500 transition-colors">{fullName}</p>
                            <p id="topbarProfileRole" className="text-[10px] font-semibold text-gray-400 mt-1 leading-none">{roleLabel}</p>
                        </div>
                        <span className="w-3.5 h-3.5 text-gray-400 group-hover:text-gray-700 transition-transform group-hover:translate-x-0.5 hidden md:block"><Icon name="chevDown" cls="w-3.5 h-3.5" /></span>
                    </button>
                </div>
                {greet && (
                    <div id="phoneGreeting" className="lg:hidden w-full min-w-0">
                        <h1 className="text-[26px] font-extrabold tracking-tight leading-[1.15] text-gray-900">
                            <span className="block font-semibold text-gray-400">{phoneHello()}</span>
                            <span className="block h-[1.15em] overflow-hidden break-words" title={fullName}>{fullName}</span>
                        </h1>
                    </div>
                )}
                {!greet && title && <h1 id="phoneTitle" className="lg:hidden w-full text-[28px] font-extrabold tracking-tight leading-tight text-gray-900 truncate">{title}</h1>}
            </header>
        </div>
    );
}
