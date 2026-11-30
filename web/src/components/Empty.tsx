// "Nothing here yet" — a friendly empty list: a picture, one plain sentence, what to do next, and a button for it.
//   <Empty icon="box" title="No shipments yet" hint="Book one at the counter." action={{ label: 'Book a shipment', page: 'booking.html' }} />
// In a table: <EmptyRow cols={6} … />.
import type { ReactNode } from 'react';
import { Icon } from './Icon';
import { PageLink } from './PageLink';
import type { IconName } from '../lib/icons';
import type { PageFile } from '../lib/pages';

type Action = { label: string; icon?: IconName; onClick?: () => void; page?: PageFile; search?: string };
type Props = { title: ReactNode; hint?: ReactNode; icon?: IconName; action?: Action; className?: string };

export function Empty({ title, hint, icon = 'clipboard', action, className = '' }: Props) {
    const btn = 'btn btn-dark btn-sm mt-4 no-underline';
    return (
        <div className={`empty-state flex flex-col items-center text-center px-6 py-10 bg-[#F8F8FA] rounded-[2rem] ${className}`}>
            <span className="w-14 h-14 rounded-2xl bg-white shadow-sm flex items-center justify-center text-gray-400" aria-hidden="true"><Icon name={icon} duo cls="w-7 h-7" /></span>
            <p className="mt-3 text-sm font-extrabold text-gray-700">{title}</p>
            {hint && <p className="mt-1 text-xs text-gray-400 max-w-sm leading-relaxed">{hint}</p>}
            {action && (action.page
                ? <PageLink page={action.page} search={action.search || ''} className={btn}><Icon name={action.icon || 'plus'} cls="w-3.5 h-3.5" />{action.label}</PageLink>
                : <button type="button" className={btn} onClick={action.onClick}><Icon name={action.icon || 'plus'} cls="w-3.5 h-3.5" />{action.label}</button>)}
        </div>
    );
}

export function EmptyRow({ cols, ...p }: Props & { cols: number }) {
    return <tr className="empty-row"><td colSpan={cols} className="p-3"><Empty {...p} className={`!py-8 ${p.className || ''}`} /></td></tr>;
}
