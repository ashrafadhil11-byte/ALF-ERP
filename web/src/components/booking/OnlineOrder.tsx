// Book a shipment, from an Al-Farha Online order: everything it sent, all sections on one page, to check and correct before saving.
// The order's own number is the AWB and its total is the bill; cartons sold with it are picked here.
// Data: POST /api/bookings (preview, create), /api/accounts?view=booking_options (cartons), GET /api/bookings?print= after saving
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppFrame } from '../frame/AppFrame';
import { cartonsBody, cartonsTotal, type CartonRow, type Material } from '../Cartons';
import { Combobox, type ComboboxHandle } from '../fields/Combobox';
import { PhoneField, type PhoneHandle } from '../fields/PhoneField';
import { ScanInput } from '../fields/Scan';
import { Icon } from '../Icon';
import { DEFAULT_TYPES, typeNames, type PackageType } from '../PackageTypes';
import { PageLink } from '../PageLink';
import { api } from '../../lib/api';
import { countries, countryItems } from '../../lib/geo';
import { allowClose, markClean } from '../../lib/guard';
import { orderExtra, type OrderBox } from '../../lib/onlineOrder';
import { hrefFor } from '../../lib/pages';
import { fromSaved, type SavedPrint } from '../../lib/printDocs/saved';
import { SERVICES } from '../../lib/services';
import { session } from '../../lib/session';
import { beep, toast } from '../../lib/toast';
import { useBooking } from './FetchOrder';
import { bankNeed, enterNext, F, focusField, Grow, Missing, NO_PAY, payBody, PayFields, payMethod, payNeed, payText, Pick, SavedDialog, SECTIONS, type Need, type Saved } from './parts';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const num = (v: unknown) => { const n = parseFloat(v as string); return Number.isFinite(n) && n >= 0 ? n : 0; };
type Loaded = { row: any; exists: string | null };

export function OnlineOrder({ order, intake: arrives }: { order: string; intake: string }) {
    const isAdmin = session.isAdmin(), nav = useNavigate();
    const [branches, setBranches] = useState<any[]>([]);
    const [cargoTypes, setCargoTypes] = useState<{ code: string; name: string }[]>([]);
    const [types, setTypes] = useState<PackageType[]>(DEFAULT_TYPES);
    const [branchCode, setBranchCode] = useState<string | null>(null);   // null = not known yet, '' = to be chosen
    const [got, setGot] = useState<Loaded | null>(null);
    const [error, setError] = useState('');
    const [again, setAgain] = useState(0);
    const [other, setOther] = useState('');
    const form = useRef<HTMLFormElement>(null);

    useEffect(() => {
        Promise.all([api('/api/branches'), api('/api/codes'), api('/api/profile').catch(() => ({}))]).then(([b, c, p]) => {
            const list = (b.branches || []).filter((x: any) => (x.status || '') !== 'Dismissed');
            setBranches(list);
            setCargoTypes((c.cargo_types || []).filter((t: any) => t.active));
            if (c.package_types?.length) setTypes(c.package_types);
            let mine = (p as any).profile?.branch || '';
            if (isAdmin) { try { mine = localStorage.getItem('alfarha_work_branch') || ''; } catch { mine = ''; } }
            setBranchCode(list.some((x: any) => x.branch_code === mine) ? mine : isAdmin ? '' : mine);
        }).catch(e => setError((e as Error).message));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const pickBranch = (x: string) => { setBranchCode(x); try { localStorage.setItem('alfarha_work_branch', x); } catch { /* private mode */ } };

    // the order itself, once it is known at which branch
    const ready = branchCode !== null && (branchCode !== '' || !isAdmin);
    useEffect(() => {
        if (!ready || got) return;
        let gone = false;
        setError('');
        api<Loaded>('/api/bookings', { method: 'POST', body: { action: 'preview', order_no: order, branch: branchCode } })
            .then(r => { if (!gone) { setGot(r); beep(true); } }, e => { if (!gone) { setError((e as Error).message); beep(false); } });
        return () => { gone = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ready, again]);

    const open = async (search: string) => {
        if (!await allowClose(form.current)) return;
        const to = hrefFor('booking.html');
        if ('to' in to) nav(to.to + search); else location.href = to.href + search;
    };
    const fetchOther = (code = other) => { const no = code.replace(/\s+/g, '').toUpperCase(); if (no) open(`?order=${encodeURIComponent(no)}&intake=${arrives}`); else document.getElementById('otherOrder')?.focus(); };
    const [saved, setSaved] = useState<Saved | null>(null);
    const book = useBooking();

    const main = 'flex-1 min-w-0 bg-white rounded-[2.5rem] shadow-[0_20px_60px_-15px_rgba(0,0,0,0.05)] p-5 lg:p-8 flex flex-col relative z-10 border border-white';
    const head = (say: React.ReactNode) => <div className="oh">
        <div className="ti"><h2>{`Order ${order}, from Al-Farha Online`}</h2>{say}</div>
        <div className="flex items-end gap-5" data-nodirty>
            <form onSubmit={e => { e.preventDefault(); fetchOther(); }} className="f"><label className="ui-label" htmlFor="otherOrder">Fetch another order</label>
                <ScanInput mode={code => fetchOther(code)} inputProps={{ id: 'otherOrder', className: 'field', placeholder: 'Order number', value: other, onChange: e => setOther(e.target.value), autoComplete: 'off' }} /></form>
            <button type="button" className="lk" onClick={() => fetchOther()}>Fetch</button>
            <button type="button" className="lk" onClick={() => open('')}>New booking instead</button>
        </div>
    </div>;
    return <AppFrame mainClassName={main} after={<SavedDialog saved={saved} open={!!saved} fetchNext={() => book(`?fetch=1&intake=${arrives}&last=${encodeURIComponent(saved!.booking.awb || '')}`)} />}>
        <div className="bk">
            {got ? <OrderForm key={order} order={order} arrives={arrives} got={got} head={head} formRef={form} branches={branches} cargoTypes={cargoTypes} types={types} branchCode={branchCode || ''} onBranch={isAdmin ? pickBranch : undefined} onSaved={setSaved} />
                : <>{head(null)}
                    {isAdmin && branchCode === '' ? <div className="wait"><F id="branch" label="Which branch is this order for?"><select id="branch" className="field" value="" onChange={e => pickBranch(e.target.value)}>
                        <option value="">Choose the branch</option>{branches.map(b => <option key={b.branch_code} value={b.branch_code}>{`${b.branch_name} (${b.branch_code})`}</option>)}</select></F></div>
                        : error ? <div className="wait" role="alert"><p className="err">{error}</p><button type="button" className="lk" onClick={() => { if (branchCode === null) location.reload(); else setAgain(n => n + 1); }}>Try again</button></div>
                            : <p className="wait" role="status">Fetching the order…</p>}</>}
        </div>
    </AppFrame>;
}

function OrderForm({ order, arrives, got: { row, exists }, head, formRef, branches, cargoTypes, types, branchCode, onBranch, onSaved }: {
    order: string; arrives: string; got: Loaded; head: (say: React.ReactNode) => React.ReactNode; formRef: React.RefObject<HTMLFormElement>;
    branches: any[]; cargoTypes: { code: string; name: string }[]; types: PackageType[]; branchCode: string; onBranch?: (b: string) => void; onSaved: (s: Saved) => void;
}) {
    const [x] = useState(() => orderExtra(row));
    const [v, setV] = useState(() => ({ shipper: row.shipper || '', sid: x.sid, email: row.shipper_email || '', consignee: row.consignee || '', rid: x.rid, pin: x.pin, state: x.state, city: row.dest_city || x.district, po: x.po,
        house: x.house, street: x.street, landmark: x.landmark, pkg: row.package_type || 'Parcel', items: x.items, declared: row.declared_value ? String(row.declared_value) : '', amount: row.amount ? String(row.amount) : '', notes: '' }));
    const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV(o => ({ ...o, [k]: e.target.value }));
    const [boxes, setBoxes] = useState<OrderBox[]>(x.boxes);
    const [intake, setIntake] = useState(arrives);
    const [service, setService] = useState(SERVICES[0]);
    // Air / Sea / Road as the order says it ("Sea Freight"); staff choose when it says neither
    const [cargo, setCargo] = useState(() => cargoTypes.find(t => new RegExp(`\\b${t.name.split(' ')[0]}\\b`, 'i').test(row.package_type || ''))?.code || (cargoTypes.length === 1 ? cargoTypes[0].code : ''));
    const [pay, setPay] = useState(NO_PAY);
    const [cartons, setCartons] = useState<CartonRow[]>([]);
    const [extra, setExtra] = useState('in');
    const [materials, setMaterials] = useState<Material[]>([]);
    const [bad, setBad] = useState<Need>(null);
    const [busy, setBusy] = useState(false);
    const [, bump] = useState(0);
    const rerender = () => bump(n => n + 1);
    const land = useRef<ComboboxHandle>(null), sPh = useRef<PhoneHandle>(null), sWa = useRef<PhoneHandle>(null), cPh = useRef<PhoneHandle>(null), cWa = useRef<PhoneHandle>(null);
    const b = branches.find(z => z.branch_code === branchCode) || {}, cur = b.currency || 'OMR';
    const country = () => { const t = (land.current?.text || '').trim().toLowerCase(); return countries().find(c => c.n.toLowerCase() === t || c.c.toLowerCase() === t); };

    useEffect(() => { const c = countries().find(z => z.n.toLowerCase() === String(row.dest_country || '').toLowerCase()); if (c) land.current?.setValue(c.c).then(rerender); else { land.current?.setText(row.dest_country || ''); rerender(); } }, []);   // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (!branchCode) return;
        let gone = false;
        api<{ materials: Material[] }>(`/api/accounts?view=booking_options&branch=${encodeURIComponent(branchCode)}`).then(o => { if (!gone) setMaterials(o.materials || []); }, () => { if (!gone) setMaterials([]); });
        return () => { gone = true; };
    }, [branchCode]);

    const boxKg = Math.round(boxes.reduce((t, z) => t + num(z.weight), 0) * 100) / 100, kg = boxKg || num(row.weight);
    const sold = cartonsBody(cartons), sum = cartonsTotal(cartons), total = r3(num(v.amount) + (extra === 'extra' ? sum : 0));
    const setBox = (i: number, p: Partial<OrderBox>) => setBoxes(l => l.map((z, n) => n === i ? { ...z, ...p } : z));
    const setCarton = (i: number, p: Partial<CartonRow>) => setCartons(l => l.map((z, n) => n === i ? { ...z, ...p } : z));

    // what each section still needs (null = ready)
    const need = (i: number): Need => {
        const wrong = 'This number looks wrong. Check the country code and number.';
        if (i === 0) return !country() ? ['destCountry', 'Choose the country from the list'] : !cargo ? ['cargoOptions', 'Choose the cargo type'] : null;
        if (i === 1) return !branchCode ? ['branch', 'Choose the branch'] : sPh.current && !sPh.current.value ? ['senderPhone', "Type the shipper's mobile"] : sPh.current && !sPh.current.valid ? ['senderPhone', wrong] : !v.shipper.trim() ? ['senderName', "Type the shipper's name"] : sWa.current && !sWa.current.valid ? ['senderWhatsapp', wrong] : null;
        if (i === 2) return cPh.current && !cPh.current.value ? ['rcvPhone', "Type the consignee's mobile"] : cPh.current && !cPh.current.valid ? ['rcvPhone', wrong] : !v.consignee.trim() ? ['rcvName', "Type the consignee's name"] : cWa.current && !cWa.current.valid ? ['rcvWhatsapp', wrong] : !v.city.trim() ? ['rcvCity', 'Type the district or city'] : null;
        if (i === 3) return kg > 0 ? null : ['boxRows', 'Type the weight of the boxes'];
        if (!(num(v.amount) > 0)) return ['amount', 'Type the invoice total'];
        if (sold.some(c => !(c.qty >= 1) || !(c.rate > 0))) return ['orderCartons', 'Type the quantity and price of each carton'];
        if (sold.length && extra === 'in' && sum >= num(v.amount)) return ['orderCartons', 'The cartons must be less than the invoice total'];
        return payNeed(pay, total);
    };
    const missing = [0, 1, 2, 3, 4].map(need), needed = missing.filter(Boolean) as [string, string][];
    const flag = (n: Need) => { setBad(n); setTimeout(() => focusField(n![0]), 40); };

    const saving = useRef(false);
    async function save(e: React.FormEvent) {
        e.preventDefault();
        if (saving.current || exists) return;
        saving.current = true;
        try {
            const miss = needed[0] || await bankNeed(pay, branchCode);
            if (miss) return flag(miss);
            setBusy(true);
            const c = country()!, city = v.city.trim();
            const parts = { house: v.house.trim(), street: v.street.trim(), landmark: v.landmark.trim(), po: v.po.trim(), district: city, state: v.state.trim(), pin: v.pin.trim(), id_no: v.rid.trim(), city };
            const list = boxes.filter(z => z.weight.trim() || z.packed.trim());
            const fields: Record<string, unknown> = {
                package_type: v.pkg, cargo_type_code: cargo, service_type: service, intake_mode: intake, weight: kg, pieces: boxes.length,
                shipper: v.shipper.trim(), shipper_phone: sPh.current!.value, shipper_whatsapp: sWa.current!.value, shipper_id_no: v.sid.trim(), shipper_email: v.email.trim() || undefined,
                origin_city: b.location || row.origin_city || '', origin_country: row.origin_country || b.country || '',
                consignee: v.consignee.trim(), consignee_phone: cPh.current!.value, receiver_whatsapp: cWa.current!.value, receiver_id_no: v.rid.trim(),
                consignee_address: [parts.house, parts.street, parts.landmark, parts.po, parts.district, parts.state, parts.pin].filter(Boolean).join(', '),
                receiver_state: parts.state, receiver_district: city, dest_city: city, dest_country: c.n, dest_country_code: c.c,
                contents: v.items.trim(), declared_value: v.declared, amount: num(v.amount).toFixed(3), notes: v.notes.trim() || undefined, payment_method: payMethod(pay),
                ...(list.length ? { boxes: list.map(z => ({ weight: z.weight })) } : {})
            };
            const out = await api('/api/bookings', { method: 'POST', body: { action: 'create', awb: row.awb, fields, branch: branchCode, source: 'alfarhaonline', external_ref: row.external_ref, raw: row.raw, ...payBody(pay),
                receiver_parts: parts, box_items: list.map(z => ({ weight: parseFloat(z.weight) || null, packed: z.packed.trim() })), ...(sold.length ? { cartons: sold, cartons_extra: extra === 'extra' } : {}) } });
            markClean(formRef.current);   // saved — leaving the page no longer asks
            if (out.invoice_error) toast(false, `Booked, but the invoice was not created: ${out.invoice_error}`);
            if (out.payment_error) toast(false, `Booked, but the part payment was not recorded: ${out.payment_error}`);
            beep(true);
            const awb = out.awb || row.awb;
            // as saved, so it prints like any other booking (what was typed when that cannot be read)
            const d = await api<SavedPrint>('/api/bookings?print=' + encodeURIComponent(awb)).then(fromSaved, () => null);
            onSaved({ booking: { ...fields, ...(d?.booking || {}), awb } as unknown as Saved['booking'], invoice: d?.invoice || null, branch: d?.branch || b, money: out.money || null });
        } catch (err) { toast(false, (err as Error).message); beep(false); }
        finally { saving.current = false; setBusy(false); }
    }

    const cargoName = cargoTypes.find(t => t.code === cargo)?.name, route = `${land.current?.text || ''}${cargoName ? ` by ${cargoName}` : ''}`, boxesText = `${boxes.length} ${boxes.length > 1 ? 'boxes' : 'box'}, ${kg} kg`;
    const status = [`${route}, ${service}`, v.shipper, v.consignee, boxesText, payText(pay)];
    const block = (i: number, body: React.ReactNode) => <section className={`bl b${i}${missing[i] ? ' no' : ''}`} data-guide={['b-cargo', 'b-sender', 'b-receiver', 'b-boxes', 'b-charges'][i]}>
        <header><span className="nm">{i + 1}</span><h2>{SECTIONS[i]}</h2><span className="st">{missing[i]?.[1] || status[i]}</span></header><div>{body}</div></section>;
    const input = (id: string, k: keyof typeof v, label: string, ph = 'Not sent', req = false, wide = '') => <F id={id} label={label} req={req} wide={wide}><input id={id} className="field" placeholder={ph} value={v[k]} onChange={set(k)} /></F>;
    const tel = (id: string, ref: React.RefObject<PhoneHandle>, label: string, val: string | null, cc: string, req = false) => <F id={id} label={label} req={req}><PhoneField ref={ref} country={cc} defaultValue={val || undefined} onChange={rerender} inputProps={{ id, className: 'field', placeholder: req ? 'Mobile number' : 'If different', onChange: rerender }} /></F>;
    const toCc = countries().find(z => z.n.toLowerCase() === String(row.dest_country || '').toLowerCase())?.c || 'IN';

    return <Missing.Provider value={bad}>
        {head(exists ? <p className="err">{`Shipment ${exists} already exists, so this order cannot be saved again. `}<PageLink page="shipments.html" search={`?awb=${encodeURIComponent(exists)}`} className="lk">Open it</PageLink></p>
            : needed.length ? <p className="err">{`Still needed: ${needed.map(n => n[1].charAt(0).toLowerCase() + n[1].slice(1)).join(', ')}`}</p>
                : <p>{`Everything is filled in. Check it, then save.${x.date ? ` Order date ${x.date}.` : ''}${x.booked ? ` Booked at ${x.booked}.` : ''}`}</p>)}
        <form id="orderForm" ref={formRef} data-guard="" className="q1" data-order={order} noValidate autoComplete="off" onSubmit={save} onKeyDown={enterNext} onInput={() => bad && setBad(null)}>
            {block(0, <div className="g sr">
                <F id="destCountry" label="Destination country" req><Combobox ref={land} load={countryItems} onSelect={rerender} inputProps={{ id: 'destCountry', className: 'field', placeholder: 'Select country', onChange: rerender }} /></F>
                <Pick id="cargoOptions" label="Cargo type" req value={cargo} options={cargoTypes.map(t => [t.code, t.name])} onChange={setCargo} />
                <Pick id="intake" label="How the parcel arrives" req value={intake} options={[['drop_off', 'Drop-off at branch'], ['pickup', 'Pickup']]} onChange={setIntake} />
                <Pick id="service" label="Service type" req value={service} options={SERVICES.map(s => [s, s])} onChange={setService} />
            </div>)}
            {block(1, <div className="g">
                {tel('senderPhone', sPh, 'Mobile', row.shipper_phone, 'OM', true)}{input('senderName', 'shipper', 'Full name', '', true)}
                {tel('senderWhatsapp', sWa, 'WhatsApp', row.shipper_whatsapp, 'OM')}{input('senderId', 'sid', 'Civil ID or passport')}
                {input('senderEmail', 'email', 'Email', 'Optional')}
                {onBranch ? <F id="branch" label="Booking branch" req><select id="branch" className="field" value={branchCode} onChange={e => onBranch(e.target.value)}>{branches.map(z => <option key={z.branch_code} value={z.branch_code}>{`${z.branch_name.replace(/^Al-Farha Cargo\s*/i, '') || z.branch_name} (${z.branch_code})`}</option>)}</select></F> : null}
            </div>)}
            {block(2, <div className="g g3">
                {tel('rcvPhone', cPh, 'Mobile', row.consignee_phone, toCc, true)}{input('rcvName', 'consignee', 'Full name', '', true)}{tel('rcvWhatsapp', cWa, 'WhatsApp', row.receiver_whatsapp, toCc)}
                {input('rcvId', 'rid', 'ID number')}{input('rcvPin', 'pin', toCc === 'IN' ? 'PIN code' : 'Postal code')}{input('rcvState', 'state', 'State')}
                {input('rcvCity', 'city', 'District or city', 'Not sent', true)}{input('rcvPo', 'po', 'Post office or area')}{input('rcvHouse', 'house', 'House or building')}
                {input('rcvStreet', 'street', 'Street')}{input('rcvLandmark', 'landmark', 'Landmark', 'Not sent', false, 'w2')}
            </div>)}
            {block(3, <>
                <table className="bt ob"><thead><tr><th className="k"></th><th className="kg">Kg<span className="req"> *</span></th><th className="wide">Packed items</th><th className="x"></th></tr></thead>
                    <tbody id="boxRows">{boxes.map((z, i) => <tr key={i} data-box={i + 1}><td className="k">{i + 1}</td>
                        <td className={bad?.[0] === 'boxRows' && !+z.weight ? 'miss' : ''}><input data-k="weight" className="field" type="number" min="0" step="0.01" inputMode="decimal" aria-label={`Box ${i + 1} weight in kg`} value={z.weight} onChange={e => setBox(i, { weight: e.target.value })} /></td>
                        <td><Grow placeholder="Not sent" aria-label={`Box ${i + 1} packed items`} value={z.packed} onChange={e => setBox(i, { packed: e.target.value })} /></td>
                        <td className="x">{boxes.length > 1 && <button type="button" aria-label={`Remove box ${i + 1}`} onClick={() => setBoxes(l => l.filter((_, n) => n !== i))}><Icon name="x" /></button>}</td></tr>)}</tbody></table>
                <button type="button" id="addBox" className="lk" onClick={() => setBoxes(l => [...l, { weight: '', packed: '' }])}>+ Add a box</button>
                {!boxKg && kg > 0 && <p className="no">{`The order gives ${kg} kg in all, not for each box.`}</p>}
                <div className="g mt-2"><F id="packageType" label="Package type"><select id="packageType" className="field" value={v.pkg} onChange={set('pkg')}>{typeNames(types, v.pkg).map(t => <option key={t}>{t}</option>)}</select></F>
                    <F id="declared" label="Declared value"><input id="declared" className="field" placeholder="If customs asks" type="number" min="0" step="0.001" inputMode="decimal" value={v.declared} onChange={set('declared')} /></F>
                    <F id="contents" label="What is inside" wide="w2"><Grow id="contents" placeholder="Not sent" value={v.items} onChange={set('items')} /></F></div>
            </>)}
            {block(4, <>
                <F id="amount" label={`Invoice total, from the order (${cur})`} req wide="inv"><input id="amount" className="field" type="number" min="0" step="0.001" inputMode="decimal" value={v.amount} onChange={set('amount')} /></F>
                <div id="orderCartons">
                    {cartons.length > 0 && <table className="bt ct"><thead><tr><th className="wide">Cartons sold</th><th className="q">Qty</th><th>Price</th><th className="hm">Amount</th><th className="x"></th></tr></thead>
                        <tbody>{cartons.map((c, i) => { const m = materials.find(z => String(z.product_id) === c.product_id), left = m && m.qty != null ? +m.qty : null; return <tr key={i} data-carton={i}>
                            <td><b>{m?.name || 'Carton'}</b>{left != null && +c.qty > left && <p className="no">{`${left > 0 ? `Only ${left}` : 'None'} in stock here. It can still be saved.`}</p>}</td>
                            <td><input className="field" type="number" min="1" step="1" inputMode="numeric" aria-label="Quantity" value={c.qty} onChange={e => setCarton(i, { qty: e.target.value })} /></td>
                            <td><input className="field" type="number" min="0" step="0.001" inputMode="decimal" aria-label="Price each" value={c.rate} onChange={e => setCarton(i, { rate: e.target.value })} /></td>
                            <td className="hm"><b>{r3(num(c.qty) * num(c.rate)).toFixed(3)}</b></td>
                            <td className="x"><button type="button" aria-label={`Remove ${m?.name || 'carton'}`} onClick={() => setCartons(l => l.filter((_, n) => n !== i))}><Icon name="x" /></button></td></tr>; })}</tbody></table>}
                    {bad?.[0] === 'orderCartons' && <p className="err" role="alert">{bad[1]}</p>}
                    <div className="ad"><select id="addCarton" aria-label="Add a carton sold" value="" disabled={!materials.length} onChange={e => { const m = materials.find(z => String(z.product_id) === e.target.value); if (m) setCartons(l => [...l, { product_id: String(m.product_id), qty: '1', rate: String(+m.price) }]); }}>
                        <option value="">+ Carton sold</option>{materials.map(m => <option key={m.product_id} value={m.product_id}>{`${m.name}, ${(+m.price).toFixed(3)}`}</option>)}</select></div>
                </div>
                <div className="g">
                    {cartons.length > 0 && <Pick id="cartonsBilled" label="The cartons are" wide="w2" value={extra} options={[['in', 'Already in the total'], ['extra', 'Extra, add to the bill']]} onChange={setExtra} />}
                    <PayFields pay={pay} setPay={setPay} branch={branchCode} currency={cur} />
                    <F id="notes" label="Notes" wide="w2"><Grow id="notes" placeholder="Only staff see this" value={v.notes} onChange={set('notes')} /></F>
                </div>
            </>)}
            <section className="bl b5"><header><span className="nm">6</span><h2>{SECTIONS[5]}</h2><span className="st">{exists ? 'Already booked' : needed.length ? 'Check and save' : 'Ready to save'}</span></header>
                <div className="foot"><p className="say"><b>{v.shipper || 'The shipper'}</b>{' to '}<b>{v.consignee || 'the consignee'}</b>{[v.city, route].filter(Boolean).map(z => `, ${z}`).join('')}<b>{`, ${boxesText}`}</b></p>
                    <span id="sumAmount" className="am">{`${cur} ${total.toFixed(3)}`}</span><button id="bookBtn" type="submit" data-next className="sv" disabled={busy || !!exists}>{busy ? 'Saving…' : 'Save and submit'}</button></div></section>
        </form>
    </Missing.Provider>;
}
