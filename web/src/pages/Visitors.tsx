// Tracking visitors — who opens track-alf.vercel.app, without the staff: visits a day, countries, languages, phones,
// the most tracked shipments and the numbers that were not found. Head office only. Data: GET /api/visitors.
import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AppFrame } from '../components/frame/AppFrame';
import { PageLink } from '../components/PageLink';
import { api } from '../lib/api';
import './visitors.css';

type Count = { k: string; n: number };
type Stats = { visits: number; people: number; came_back: number; shipments: number; missing: number; staff: number; since: string | null; days: { day: string; visits: number; people: number }[]; hours: { hour: number; visits: number }[];
    devices: Count[]; countries: Count[]; langs: Count[]; via: Count[]; not_found: { awb: string; n: number; last_at: string }[];
    top: { awb: string; visits: number; looks: number; people: number; last_at: string; consignee?: string; dest?: string; status?: string }[] };

const LANG: Record<string, string> = { en: 'English', ar: 'Arabic', ml: 'Malayalam', te: 'Telugu', hi: 'Hindi', ta: 'Tamil', bn: 'Bangla', ur: 'Urdu', ne: 'Nepali' };
const VIA: Record<string, string> = { link: 'Opened our link', typed: 'Typed the number', recent: 'Tapped a recent one' };
const RANGES = [[7, '7 days'], [30, '30 days'], [90, '90 days']] as const;
const omanDay = (back = 0) => new Date(Date.now() + 4 * 36e5 - back * 864e5).toISOString().slice(0, 10);
const dayName = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const when = (d: string) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const country = (c: string) => { try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(c) || c; } catch { return c; } };
const hourName = (h: number) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;
const times = (n: number) => `${n} visit${n === 1 ? '' : 's'}`;

/** a round number above the highest bar, and its half */
const nice = (max: number) => { const p = 10 ** Math.floor(Math.log10(Math.max(max, 1))); return Math.max(4, [1, 2, 4, 5, 10].map(m => m * p).find(v => v >= max)!); };

function Columns({ rows, label }: { rows: { key: string; short: string; title: string; n: number; sub?: string }[]; label: string }) {
    const [on, setOn] = useState<number | null>(null);
    const top = nice(Math.max(...rows.map(r => r.n), 0)), every = Math.ceil(rows.length / 7);
    return <div role="group" aria-label={label}>
        <div className="plot" onMouseLeave={() => setOn(null)}>
            {[top, top / 2].map(v => <div key={v} className="gl" style={{ bottom: `${(v / top) * 100}%` }}><i>{v}</i></div>)}
            {rows.map((r, i) => <div key={r.key} className="col" role="img" tabIndex={0} aria-label={`${r.title}: ${times(r.n)}${r.sub ? `, ${r.sub}` : ''}`} onMouseEnter={() => setOn(i)} onFocus={() => setOn(i)} onBlur={() => setOn(null)} onClick={() => setOn(i)}>
                {r.n > 0 && <i style={{ height: `${(r.n / top) * 100}%` }} />}
                {on === i && <div className="tip" style={{ bottom: `min(${(r.n / top) * 100}% + 6px, calc(100% - 34px))`, ...(i < rows.length * 0.12 ? { left: 0 } : i > rows.length * 0.88 ? { right: 0 } : {}) }}><b>{times(r.n)}</b>{r.title}{r.sub && `, ${r.sub}`}</div>}
            </div>)}
        </div>
        <div className="xs" aria-hidden="true">{rows.map((r, i) => i % every === Math.floor(every / 2) && <span key={r.key} style={{ left: `${((i + 0.5) / rows.length) * 100}%` }}>{r.short}</span>)}</div>
    </div>;
}

function Bars({ title, rows, name }: { title: string; rows: Count[]; name: (k: string) => string }) {
    const top = Math.max(...rows.map(r => r.n), 1), shown = rows.length > 7 ? [...rows.slice(0, 6), { k: '*', n: rows.slice(6).reduce((s, r) => s + r.n, 0) }] : rows;
    return <section><div className="hd"><h3>{title}</h3></div>
        {shown.map(r => <div key={r.k} className="br"><span>{r.k === '*' ? 'Others' : r.k ? name(r.k) : 'Not known'}</span><span><i style={{ width: `${(Math.min(r.n, top) / top) * 100}%` }} /></span><b>{r.n}</b></div>)}</section>;
}

export function Visitors() {
    const [days, setDays] = useState<number>(30);
    const [table, setTable] = useState(false);
    const { data: d, error } = useQuery({ queryKey: ['visitors', days], queryFn: () => api<Stats>(`/api/visitors?from=${omanDay(days - 1)}&to=${omanDay()}`), refetchInterval: 60e3, placeholderData: (p) => p });
    const kpi = (n: number, label: string, sub: string): ReactNode => <div><b>{n.toLocaleString('en')}</b><span>{label}</span><small>{sub}</small></div>;
    return <AppFrame>
        <div className="vz">
            <div className="top"><p className="mu">{d?.since ? `Counted since ${dayName(d.since.slice(0, 10))}. Staff are left out.` : 'Staff are left out.'}</p>
                <div className="rg" role="group" aria-label="Period">{RANGES.map(([n, t]) => <button key={n} type="button" aria-pressed={days === n} onClick={() => setDays(n)}>{t}</button>)}</div></div>
            {error && !d ? <p className="em mu">{(error as Error).message}</p> : !d ? <div className="skel h-64" /> : !d.visits ? <p className="em mu">No customer has opened the tracking site in this period yet.</p> : <>
                <div className="kp">
                    {kpi(d.visits, 'Visits', `about ${(d.visits / days).toFixed(1)} a day`)}
                    {kpi(d.people, 'Visitors', `${d.came_back} came back on another day`)}
                    {kpi(d.shipments, 'Shipments tracked', 'different AWB numbers')}
                    {kpi(d.missing, 'Numbers not found', 'typed wrong, or not ours')}
                </div>
                <section><div className="hd"><h3>Visits each day</h3><button type="button" aria-pressed={table} onClick={() => setTable(x => !x)}>{table ? 'Show the chart' : 'Show as a table'}</button></div>
                    {table ? <div className="days"><table><thead><tr><th>Day</th><th className="n">Visits</th><th className="n">Visitors</th></tr></thead><tbody>{[...d.days].reverse().map(x => <tr key={x.day}><td>{dayName(x.day)}</td><td className="n">{x.visits}</td><td className="n">{x.people}</td></tr>)}</tbody></table></div>
                        : <Columns label="Visits each day" rows={d.days.map(x => ({ key: x.day, short: dayName(x.day), title: dayName(x.day), n: x.visits, sub: `${x.people} visitor${x.people === 1 ? '' : 's'}` }))} />}</section>
                <section><div className="hd"><h3>Most tracked shipments</h3></div>
                    {d.top.length ? <table><thead><tr><th>AWB</th><th className="hm">Consignee</th><th>Status</th><th className="n">Visits</th><th className="n hm">Visitors</th><th className="n">Last seen</th></tr></thead>
                        <tbody>{d.top.map(t => <tr key={t.awb}><td><PageLink page="shipments.html" search={`?awb=${encodeURIComponent(t.awb)}`}>{t.awb}</PageLink></td><td className="hm">{t.consignee}{t.dest && <span className="mu">{`, ${t.dest}`}</span>}</td><td>{t.status}</td><td className="n"><b>{t.visits}</b></td><td className="n hm">{t.people}</td><td className="n mu">{when(t.last_at)}</td></tr>)}</tbody></table> : <p className="mu">No shipment tracked in this period.</p>}</section>
                <div className="g2">
                    <Bars title="Countries" rows={d.countries} name={country} />
                    <Bars title="Languages" rows={d.langs} name={k => LANG[k] || k} />
                    <Bars title="Devices" rows={d.devices} name={k => k} />
                    <Bars title="How they came to a shipment" rows={d.via} name={k => VIA[k] || k} />
                </div>
                <section><div className="hd"><h3>Time of day</h3><span className="mu">Oman time</span></div>
                    <Columns label="Visits by hour of the day, Oman time" rows={d.hours.map(h => ({ key: String(h.hour), short: hourName(h.hour), title: `${hourName(h.hour)} to ${hourName((h.hour + 1) % 24)}`, n: h.visits }))} /></section>
                {d.not_found.length > 0 && <section><div className="hd"><h3>Numbers not found</h3></div>
                    <table><thead><tr><th>Typed</th><th className="n">Times</th><th className="n">Last</th></tr></thead><tbody>{d.not_found.map(x => <tr key={x.awb}><td><b>{x.awb}</b></td><td className="n">{x.n}</td><td className="n mu">{when(x.last_at)}</td></tr>)}</tbody></table></section>}
                <p className="nt">{`Opening the same shipment again within 30 minutes counts as one visit. A phone or computer that used the ERP in the last day, on the same internet connection, is counted as staff: ${times(d.staff)} left out here. A staff phone that never opens the ERP cannot be told from a customer's. No names, phone numbers or internet addresses are kept.`}</p>
            </>}
        </div>
    </AppFrame>;
}
