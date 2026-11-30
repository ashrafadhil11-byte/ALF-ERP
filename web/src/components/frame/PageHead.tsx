// The page's name and one plain line on what it is for, under the greeting. "?" asks Farah how to use this page
// (the step-by-step guides hook in here later).
import { PURPOSE, TITLES, type PageFile } from '../../lib/pages';
import { PageLink } from '../PageLink';

export function PageHead({ current }: { current?: string }) {
    const page = current as PageFile;
    const purpose = PURPOSE[page];
    if (!purpose) return null;
    const ask = `How do I use the ${TITLES[page]} page? Show me step by step.`;
    return (
        <div id="pageHead" className="flex items-start sm:items-center justify-between gap-3 mb-5 px-1 -mt-2">
            <div className="min-w-0">
                <h2 className="text-lg font-extrabold text-gray-900 tracking-tight leading-tight">{TITLES[page]}</h2>
                <p className="text-xs text-gray-500 mt-0.5">{purpose}</p>
            </div>
            <PageLink page="messages.html" search={`?farah=1&ask=${encodeURIComponent(ask)}`} id="pageHelp" title="How do I use this page? (ask Farah)"
                className="flex items-center gap-1.5 h-9 pl-2 pr-3.5 rounded-full bg-[#FFF5F3] text-[#E86D58] hover:bg-[#E86D58] hover:text-white text-xs font-extrabold transition flex-shrink-0 no-underline">
                <span className="w-5 h-5 rounded-full bg-white/70 text-[#E86D58] flex items-center justify-center text-[11px]">?</span>Help
            </PageLink>
        </div>
    );
}
