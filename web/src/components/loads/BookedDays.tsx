import { plural } from '../../lib/shipmentRows';

/** the days since the booking; two weeks or more stand out */
export function BookedDays({ days }: { days: number | null }) {
    if (days === null) return null;
    return <span data-days={days} title="Since booking" className={`whitespace-nowrap ${days >= 14 ? 'font-extrabold text-[#B5432F]' : 'text-[#5F6675]'}`}>{days ? plural(days, 'day') : 'Today'}</span>;
}
