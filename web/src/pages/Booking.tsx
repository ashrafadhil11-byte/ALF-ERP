// Book a shipment. A new booking goes section by section: service, shipper (returning-customer lookup), consignee (country →
// state → city, postcode lookup), boxes with volumetric weight, itemised charges (rate-card freight per service type, packages,
// extra charges, packing materials) and payment, then the summary: save, print and update.
// ?order=<number>: an Al-Farha Online order, all sections on one page (components/booking/OnlineOrder.tsx).
// ?fetch=1: enter or scan the next order's number (components/booking/FetchOrder.tsx).
// Data: /api/branches, /api/codes, /api/profile, /api/accounts (booking_options, quote), /api/customers, POST /api/bookings
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AppFrame } from '../components/frame/AppFrame';
import { Icon } from '../components/Icon';
import { PageLink } from '../components/PageLink';
import { FetchPage } from '../components/booking/FetchOrder';
import { OnlineOrder } from '../components/booking/OnlineOrder';
import { bankNeed, enterNext, F, focusField, Grow, Missing, NO_PAY, paidNow, payBody, PayFields, payMethod, payNeed, payText, Pick, restOff, SavedDialog, SECTIONS, Tick, type Need, type Saved } from '../components/booking/parts';
import { Combobox, type ComboboxHandle } from '../components/fields/Combobox';
import { PhoneField, type PhoneHandle } from '../components/fields/PhoneField';
import { PostalLookup, type Place } from '../components/fields/PostalLookup';
import { api } from '../lib/api';
import { confirm } from '../lib/dialogs';
import { citiesOf, countries, countryItems, statesOf, type Item } from '../lib/geo';
import { allowClose, markClean } from '../lib/guard';
import { hrefFor } from '../lib/pages';
import { SERVICES, type ServicePrice } from '../lib/services';
import { session } from '../lib/session';
import { beep, toast } from '../lib/toast';
import './booking.css';
import { usePhone } from '../lib/usePhone';
import { canEditTypes, DEFAULT_TYPES, PackageTypesModal, typeNames, type PackageType } from '../components/PackageTypes';

const findCountry = (t?: string) => { const s = String(t || '').trim().toLowerCase(); return countries().find(c => c.n.toLowerCase() === s || c.c.toLowerCase() === s) || null; };
const num = (v: unknown) => { const n = parseFloat(v as string); return Number.isFinite(n) && n >= 0 ? n : 0; };
const round2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: unknown) => Math.round((+(n as number) || 0) * 1000) / 1000;

type Box = { k: number; commodity: string; weight: string; l: string; w: string; h: string };
type Line = { kind: string; description: string; qty: number; rate: number; product_id?: number; auto?: boolean; basis?: string | null; chargeName?: string; manual?: boolean;
    /** freight: the contents it is for ('*' = the whole shipment) · no rate set, the price is typed · still empty · its text was edited */
    com?: string; open?: boolean; blank?: boolean; /** its quantity was typed */ counted?: boolean; named?: boolean; route?: string };
type Options = { packages: any[]; charges: any[]; materials: any[]; commodities: { code: string; name: string }[]; service_prices?: Record<string, ServicePrice[]> | null };

// the sections, by the guide's name for them (lib/guides.ts), and the one line under each title
const STEPS: [guide: string, label: string, hint: string][] = [['b-cargo', 'Service', 'Where it goes, and how.'], ['b-sender', 'Shipper', 'Type the mobile first. A known customer fills in.'],
    ['b-receiver', 'Consignee', 'Name, phone and the full address with PIN code.'], ['b-boxes', 'Boxes', 'One line for each box: weight in kg, size in cm.'],
    ['b-charges', 'Charges', 'Every price can be changed.'], ['b-summary', 'Summary', 'Read it back to the customer, then save.']];
const LAST = STEPS.length - 1;

export function Booking() {
    const [q] = useSearchParams();
    const order = (q.get('order') || '').replace(/\s+/g, '').toUpperCase();
    const intake = q.get('intake') === 'pickup' ? 'pickup' : 'drop_off';
    return order ? <OnlineOrder key={order} order={order} intake={intake} /> : q.get('fetch') ? <FetchPage intake={intake} last={q.get('last') || ''} /> : <NewBooking />;
}

/** a number in the charges table. What is typed stays as typed (it can be emptied) until the cursor leaves; phones open the number pad */
function Num({ f, id, value, label, onType }: { f: string; id?: string; value: number | ''; label: string; onType: (v: string) => void }) {
    const [text, setText] = useState<string | null>(null);
    return <input className="field" type="number" min="0" step="any" inputMode="decimal" data-f={f} id={id} placeholder="Type it" aria-label={label} value={text ?? value}
        onFocus={e => e.target.select()} onChange={e => { setText(e.target.value); onType(e.target.value); }} onBlur={() => setText(null)} />;
}

function NewBooking() {
    const isAdmin = session.isAdmin();
    const [branches, setBranches] = useState<any[]>([]);
    const [destinations, setDestinations] = useState<any[]>([]);
    const [cargoTypes, setCargoTypes] = useState<any[]>([]);
    const [types, setTypes] = useState<PackageType[]>(DEFAULT_TYPES);
    const [typesOpen, setTypesOpen] = useState<'' | 'add' | 'edit'>('');
    const [myBranch, setMyBranch] = useState<string | null>(null);
    const [branchCode, setBranchCode] = useState('');
    const [cargoCode, setCargoCode] = useState('');
    const [intake, setIntake] = useState('drop_off');
    const [service, setService] = useState(SERVICES[0]);
    const [orderNo, setOrderNo] = useState('');
    const nav = useNavigate();
    const [, bump] = useState(0);
    const rerender = () => bump(n => n + 1);
    const [v, setV] = useState({ packageType: 'Parcel', senderName: '', senderId: '', senderEmail: '', rcvName: '', rcvId: '', house: '', street: '', landmark: '', pin: '', po: '', contents: '', declared: '', notes: '' });
    const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV(x => ({ ...x, [k]: e.target.value }));
    const boxKey = useRef(1);
    const [boxes, setBoxes] = useState<Box[]>([{ k: 0, commodity: 'GEN', weight: '', l: '', w: '', h: '' }]);
    const destBox = useRef<ComboboxHandle>(null), stateBox = useRef<ComboboxHandle>(null), cityBox = useRef<ComboboxHandle>(null);
    const rcvState = useRef<Item | null>(null);
    const [stateOn, setStateOn] = useState(false), [statePh, setStatePh] = useState('Select destination first');
    const senderPh = useRef<PhoneHandle>(null), rcvPh = useRef<PhoneHandle>(null), waPh = useRef<PhoneHandle>(null), senderWa = useRef<PhoneHandle>(null);
    // opened from a pickup (Pickups → Make booking): fill the sender, link the booking back when saved
    const pickupId = useRef<string | null>(new URLSearchParams(location.search).get('pickup'));
    useEffect(() => {
        if (!pickupId.current) return;
        api<{ pickup: { pickup_no: string; customer_name: string; phone: string; notes?: string; picked_pieces?: number; pieces?: number } }>(`/api/pickups?id=${encodeURIComponent(pickupId.current)}`).then(({ pickup: pk }) => {
            setV(x => ({ ...x, senderName: x.senderName || pk.customer_name, notes: x.notes || [`From pickup ${pk.pickup_no}`, pk.notes].filter(Boolean).join(' · ') }));
            setTimeout(() => { if (!senderPh.current?.value) senderPh.current?.setValue(pk.phone); }, 300);
            toast(true, `Booking for pickup ${pk.pickup_no} — sender filled in.`);
        }).catch(() => { pickupId.current = null; });
    }, []);   // eslint-disable-line react-hooks/exhaustive-deps

    const branch = () => branches.find(b => b.branch_code === (isAdmin ? branchCode : myBranch)) || {};
    const dest = () => findCountry(destBox.current?.text);
    const cargo = () => cargoTypes.find(t => t.code === cargoCode);
    const destCode = (c: ReturnType<typeof findCountry>) => { if (!c) return 'D'; const d = destinations.find(x => x.country_code === c.c && x.active); return d ? d.code : c.c; };
    const cur = () => branch().currency || 'OMR';

    // ---------- boxes ----------
    const readBoxes = () => boxes.map(x => {
        const b = { weight: num(x.weight), l: num(x.l), w: num(x.w), h: num(x.h), commodity: x.commodity || 'GEN', vol: 0 };
        b.vol = b.l && b.w && b.h ? round2(b.l * b.w * b.h / 5000) : 0;
        return b;
    });
    const bx = readBoxes();
    const actual = round2(bx.reduce((s, b) => s + b.weight, 0)), vol = round2(bx.reduce((s, b) => s + b.vol, 0)), chargeKg = Math.max(actual, vol);
    const setBox = (k: number, f: keyof Box, val: string) => setBoxes(bs => bs.map(b => b.k === k ? { ...b, [f]: val } : b));

    // ---------- itemised charges ----------
    const charges = useRef<Line[]>([]);
    const removed = useRef(new Set<string>());
    const [options, setOptions] = useState<Options>({ packages: [], charges: [], materials: [], commodities: [] });
    const [optionsLoaded, setOptionsLoaded] = useState(false);
    const optionsKey = useRef(''), quoteKey = useRef(''), quoteTimer = useRef<ReturnType<typeof setTimeout>>(), wantKey = useRef(''), gotKey = useRef('');   // want ≠ got: the freight on screen is not the final one yet
    const [freightOff, setFreightOff] = useState(false);
    const freightOffRef = useRef(false); freightOffRef.current = freightOff;
    const [noRate, setNoRate] = useState(false);   // the last quote found no rate for this destination
    const [quoteHint, setQuoteHint] = useState('The freight fills in from the rate card once the destination and the weights are typed.');
    const shipment = () => ({ boxes: bx.length, kg: chargeKg });
    const basisQty = (basis?: string | null) => basis === 'per_box' ? shipment().boxes : basis === 'per_kg' ? shipment().kg : 1;
    const total = () => r3(charges.current.reduce((s, l) => s + r3(l.qty * l.rate), 0));

    // extra charges depend on cargo type / destination: same name, most specific price wins
    const matchCharge = (name: string) => {
        const c = cargo()?.code || '', d = dest()?.c || '';
        const same = (options.charges || []).filter(x => x.name === name);
        for (const [cc, dd] of [[c, d], [c, '*'], ['*', d], ['*', '*']]) {
            const hit = same.find(x => (x.cargo_type_code || '*') === cc && (x.dest_country_code || '*') === dd);
            if (hit) return hit;
        }
        return null;
    };
    const chargeNames = () => [...new Set((options.charges || []).map(x => x.name as string))];
    // re-price (unless typed by hand), drop charges that don't apply to this cargo, add the automatic ones, count per-box / per-kg lines
    const syncCharges = () => {
        charges.current = charges.current.filter(l => {
            if (!l.chargeName) return true;
            const m = matchCharge(l.chargeName);
            if (!m) return false;
            if (!l.manual) l.rate = +m.price;
            l.basis = m.basis === 'per_shipment' ? null : m.basis;
            return true;
        });
        chargeNames().forEach(n => {
            const m = matchCharge(n);
            if (m && m.auto_add && !removed.current.has(n) && !charges.current.some(l => l.chargeName === n))
                charges.current.push({ kind: 'charge', description: n, chargeName: n, qty: basisQty(m.basis) || 1, rate: +m.price, basis: m.basis === 'per_shipment' ? null : m.basis });
        });
        charges.current.forEach(l => { if (l.basis) l.qty = basisQty(l.basis) || 1; });
        // freight is always there, for every destination: with no rate the price is left empty to be typed.
        // An all-in package already has the freight in its price.
        const allIn = charges.current.some(l => l.kind === 'package');
        if (allIn) charges.current = charges.current.filter(l => !(l.blank && l.com === '*'));
        else if (!freightOff && !charges.current.some(l => l.kind === 'freight')) charges.current.unshift({ kind: 'freight', description: '', qty: 1, rate: 0, auto: true, com: '*', open: true, blank: true });
        charges.current.forEach(l => {
            // no rate set: the price is typed for each kg, so the quantity is the charged weight
            if (l.open && !l.counted) l.qty = (l.com === '*' ? chargeKg : round2(bx.filter(b => b.commodity === l.com).reduce((s, b) => s + Math.max(b.weight, b.vol), 0))) || 1;
            if (!l.open || l.named) return;
            const name = l.com === '*' ? '' : commodityName(l.com!);
            l.description = ['Freight', service, name, dest() ? `to ${dest()!.n}` : ''].filter(Boolean).join(' · ');
        });
    };
    const commodityName = (code: string) => options.commodities.find(x => x.code === code)?.name || (code === 'GEN' ? 'General' : code);
    // what is really charged: an empty freight price is not saved on the invoice
    const billable = () => charges.current.filter(l => !l.blank);
    syncCharges();   // idempotent: the lines always follow the current branch, destination, cargo and boxes
    const availCharges = chargeNames().map(n => matchCharge(n)).filter(Boolean);

    async function loadOptions() {
        const b = branch(), c = dest();
        if (!b.branch_code) return;
        const key = `${b.branch_code}|${c ? c.c : ''}`;
        if (key === optionsKey.current) return;
        optionsKey.current = key;
        try { setOptions(await api(`/api/accounts?view=booking_options&branch=${encodeURIComponent(b.branch_code)}&dest=${c ? c.c : ''}`)); setOptionsLoaded(true); } catch { /* keep the old list */ }
    }
    const commodities = options.commodities.length ? options.commodities : [{ code: 'GEN', name: 'General' }];

    function scheduleQuote() {
        loadOptions();
        const b = branch(), c = dest(), t = cargo();
        if (!b.branch_code || !c || !t || !bx.some(x => x.weight > 0 || x.vol > 0)) return;
        const payload = bx.map(x => ({ weight: x.weight, l: x.l, w: x.w, h: x.h, commodity: x.commodity }));
        const key = [b.branch_code, c.c, t.code, service, JSON.stringify(payload)].join('|');
        clearTimeout(quoteTimer.current);
        wantKey.current = key;
        if (key === quoteKey.current || freightOffRef.current) return;
        quoteTimer.current = setTimeout(async () => {
            quoteKey.current = key;
            try {
                const r = await api(`/api/accounts?view=quote&branch=${encodeURIComponent(b.branch_code)}&dest=${c.c}&cargo=${encodeURIComponent(t.code)}&service=${encodeURIComponent(service)}&boxes=${encodeURIComponent(JSON.stringify(payload))}`);
                if (quoteKey.current !== key) return;   // changed again meanwhile: a newer price is on its way
                gotKey.current = key;
                if (freightOffRef.current) return;
                // a freight price typed for another destination, cargo or service does not fit this one
                const kept = charges.current.filter(l => !(l.kind === 'freight' && (l.auto || l.route !== `${c.c}|${t.code}|${service}`)));
                setNoRate(!r.quote);
                if (r.quote) {
                    // contents without a rate get their own empty line; a price typed by hand stays
                    const lines: Line[] = [...r.quote.lines.map((l: any) => ({ kind: 'freight', description: l.description, qty: 1, rate: l.amount, auto: true, com: l.commodity })),
                        ...(r.quote.missing_codes || []).map((com: string) => ({ kind: 'freight', description: '', qty: 1, rate: 0, auto: true, com, open: true, blank: true }))];
                    const typed = kept.filter(k => k.kind === 'freight').map(k => k.com || '*');
                    charges.current = [...(typed.includes('*') ? [] : lines.filter(l => !typed.includes(l.com!))), ...kept];
                    setQuoteHint(`Freight from the rate card${r.missing?.length ? ` — no rate for ${r.missing.join(', ')}: type its price` : ''}${r.quote.unmatched ? ` — ${r.quote.unmatched} box(es) need L × W × H for this rate` : ''}. You can change any price.`);
                } else {
                    charges.current = kept;
                    setQuoteHint(r.message || 'No rate set for this destination. Type the freight price.');
                }
                rerender();
            } catch {
                if (quoteKey.current !== key) return;
                gotKey.current = key; quoteKey.current = '';
                charges.current = charges.current.filter(l => !(l.kind === 'freight' && l.auto));   // it was for other details
                setQuoteHint('Could not load the rate card. Type the freight price.');
            }
        }, 350);
    }

    // ---------- the old refresh(): quote, phone codes follow branch / destination ----------
    const destText = destBox.current?.text || '';
    const refreshKey = JSON.stringify([branchCode, myBranch, destText, cargoCode, service, boxes, freightOff, branches.length, options]);
    useEffect(() => {
        scheduleQuote();
        const c = dest(), b = branch();
        if (c) { rcvPh.current?.setCountry(c.c, { soft: true }); waPh.current?.setCountry(c.c, { soft: true }); }
        const bc = countries().find(x => x.n === b.country);
        if (bc) { senderPh.current?.setCountry(bc.c, { soft: true }); senderWa.current?.setCountry(bc.c, { soft: true }); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [refreshKey]);

    const addPackage = (id: string) => { const p = options.packages.find(x => String(x.id) === id); if (p) { charges.current.push({ kind: 'package', description: p.name + (p.includes ? ` (${p.includes})` : ''), qty: 1, rate: +p.price }); rerender(); } };
    const addCharge = (name: string) => {
        const x = matchCharge(name);
        if (x && !charges.current.some(l => l.chargeName === x.name)) { removed.current.delete(x.name); charges.current.push({ kind: 'charge', description: x.name, chargeName: x.name, qty: basisQty(x.basis) || 1, rate: +x.price, basis: x.basis === 'per_shipment' ? null : x.basis }); }
        else if (x) toast(false, `${x.name} is already added.`);
        rerender();
    };
    const addMaterial = (id: string) => { const m = options.materials.find(y => String(y.product_id) === id); if (m) { charges.current.push({ kind: 'material', description: m.name, qty: 1, rate: +m.price, product_id: m.product_id }); rerender(); } };
    const addOther = () => {
        charges.current.push({ kind: 'charge', description: 'Extra charge', qty: 1, rate: 0 }); rerender();
        setTimeout(() => (document.querySelector('#chargeRows tr:last-child [data-f="description"]') as HTMLTextAreaElement)?.select(), 0);
    };
    const editLine = (i: number, f: 'description' | 'qty' | 'rate', val: string) => {
        const l = charges.current[i];
        (l as any)[f] = f === 'description' ? val : (+val || 0);
        if (l.kind === 'freight' && f === 'rate') { l.auto = false; l.route = `${dest()?.c}|${cargoCode}|${service}`; }   // a typed freight price is kept
        if (f === 'qty') l.counted = true;
        if (l.open && f === 'rate') { l.blank = val === ''; l.auto = l.blank; }   // emptied again: a rate may fill it
        if (l.open && f === 'description') l.named = true;
        if (l.chargeName && f === 'rate') l.manual = true;
        rerender();
    };
    const delLine = (i: number) => {
        const l = charges.current[i];
        if (l.kind === 'freight') setFreightOff(true);
        if (l.chargeName) removed.current.add(l.chargeName);
        charges.current.splice(i, 1); rerender();
    };
    const useRateCard = () => { setFreightOff(false); quoteKey.current = ''; charges.current = charges.current.filter(l => l.kind !== 'freight'); rerender(); };

    // ---------- destination → state → city ----------
    const onDest = (it: Item | null) => {
        rcvState.current = null;
        stateBox.current?.reload(); stateBox.current?.clear(); cityBox.current?.reload(); cityBox.current?.clear();
        setStateOn(!!it); setStatePh(it ? 'Select or type state' : 'Select destination first');
        if (it) stateBox.current?.preload();
        rerender();
    };
    const onState = (it: Item | null) => { rcvState.current = it; cityBox.current?.reload(); cityBox.current?.clear(); if (it) cityBox.current?.preload(); rerender(); };
    const onCity = (it: Item | null) => { if (it?.postalCode) setV(x => ({ ...x, pin: it.postalCode! })); rerender(); };   // Oman towns carry their postal code
    const onPin = async (p: Place) => {
        setV(x => ({ ...x, pin: p.postalCode || x.pin, po: p.postOffice || '', house: p.building ? `Bldg ${p.building}` : x.house, street: p.street || x.street,
            landmark: p.shortAddress || p.additionalNumber ? [p.shortAddress && `Short address ${p.shortAddress}`, p.additionalNumber && `Addl no ${p.additionalNumber}`].filter(Boolean).join(' · ') : x.landmark }));
        await stateBox.current?.setValue(p.state || ''); rcvState.current = stateBox.current?.value || null;
        await cityBox.current?.setValue(p.city || ''); rerender();
    };

    // ---------- returning customer: look up by mobile or civil ID ----------
    const [customer, setCustomer] = useState<any>(null);
    const [contacts, setContacts] = useState<any[]>([]);
    const lookupKey = useRef('');
    async function lookupCustomer(kind: 'phone' | 'civil') {
        const value = kind === 'civil' ? v.senderId.trim() : senderPh.current?.value || '';
        const key = kind + ':' + value;
        if (!value || key === lookupKey.current) return;
        lookupKey.current = key;
        let d: any;
        try { d = await api(`/api/customers?lookup=${kind}&value=${encodeURIComponent(value)}`); } catch { return; }
        if (!d.customer) { if (kind === 'phone') setCustomer(null); return; }
        const c = d.customer;
        setV(x => ({ ...x, senderName: x.senderName.trim() ? x.senderName : c.name || '', senderId: !x.senderId.trim() && c.civil_id ? c.civil_id : x.senderId, senderEmail: x.senderEmail.trim() ? x.senderEmail : c.email || '' }));
        if (kind === 'civil' && !senderPh.current?.value && c.phone) senderPh.current?.setValue(c.phone);
        setCustomer(c); setContacts(d.contacts || []);
        if (c.blocked) toast(false, `${c.name} is marked as blocked — check with a manager.`);
    }
    const pickReceiver = async (r: any) => {
        const parts = r.parts || {};
        setV(x => ({ ...x, rcvName: r.name || '', rcvId: parts.id_no || '' }));
        if (r.phone) rcvPh.current?.setValue(r.phone);
        waPh.current?.reset(); if (r.whatsapp && r.whatsapp !== r.phone) waPh.current?.setValue(r.whatsapp);
        if (r.country_code) {
            await destBox.current?.setValue(r.country_code);
            rcvState.current = null; stateBox.current?.reload(); cityBox.current?.reload();
            setStateOn(true); setStatePh('Select or type state');
            optionsKey.current = ''; quoteKey.current = '';
        }
        await stateBox.current?.setValue(parts.state || ''); rcvState.current = stateBox.current?.value || null;
        await cityBox.current?.setValue(parts.city || r.city || '');
        setV(x => ({ ...x, house: parts.house || '', street: !parts.house && !parts.street && r.address ? r.address : parts.street || '', landmark: parts.landmark || '', pin: parts.pin || '', po: parts.po || '' }));
        rerender(); toast(true, `${r.name} filled in — check the details.`);
    };

    // ---------- submit ----------
    const [busy, setBusy] = useState(false);
    const [saved, setSaved] = useState<Saved | null>(null);
    const [savedOpen, setSavedOpen] = useState(false);
    const [pay, setPay] = useState(NO_PAY);
    const form = useRef<HTMLFormElement>(null);
    const phone = usePhone();
    const [step, setStep] = useState(0);
    const [tried, setTried] = useState(false);   // Save was tried: show which sections are not ready
    const [bad, setBad] = useState<Need>(null);
    const amountDue = () => billable().length ? total() : 0;
    // what a section still needs (null = ready)
    const need = (i: number): Need => {
        const ph = (h: PhoneHandle | null, id: string, who: string): Need => !h?.value ? [id, `Type the ${who}'s mobile`] : !h.valid ? [id, 'This number looks wrong. Check the country code and number.'] : null;
        const wa = (h: PhoneHandle | null, id: string): Need => h && !h.valid ? [id, 'This number looks wrong. Check the country code and number.'] : null;
        if (i === 0) return !branch().branch_code ? ['branch', 'Choose the booking branch'] : !dest() ? ['destCountry', 'Choose the country from the list'] : !cargo() ? ['cargoOptions', 'Choose the cargo type'] : null;
        if (i === 1) return ph(senderPh.current, 'senderPhone', 'shipper') || (!v.senderName.trim() ? ['senderName', "Type the shipper's name"] : wa(senderWa.current, 'senderWhatsapp'));
        if (i === 2) return ph(rcvPh.current, 'rcvPhone', 'consignee') || (!v.rcvName.trim() ? ['rcvName', "Type the consignee's name"] : wa(waPh.current, 'rcvWhatsapp') || (!(cityBox.current?.text || '').trim() ? ['rcvCity', 'Type the district or city'] : null));
        if (i === 3) return bx.some(x => x.weight > 0) ? null : ['boxRows', 'Type the weight of at least one box'];
        return i === 4 ? payNeed(pay, amountDue()) : null;
    };
    const go = (i: number) => {
        setBad(null); setStep(i);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        document.querySelector(`[data-tab="${i}"]`)?.scrollIntoView({ inline: 'center', block: 'nearest' });
        // a computer: straight to the first empty field (on a phone the keyboard would cover the section)
        if (!phone && i && i < 4) setTimeout(() => ([...document.querySelectorAll<HTMLInputElement>(`[data-guide="${STEPS[i][0]}"] input`)].find(x => x.offsetParent && !x.value && !x.disabled) || document.querySelector<HTMLElement>('[data-next]'))?.focus({ preventScroll: true }), 40);
    };
    const flag = (x: Need, i: number) => { setStep(i); setBad(x); setTimeout(() => focusField(x![0]), 60); };
    const next = async () => { const x = need(step) || (step === 4 ? await bankNeed(pay, branch().branch_code) : null); if (x) flag(x, step); else go(step + 1); };
    // a step-by-step guide (Help) points at a section: open it
    useEffect(() => {
        const on = (e: Event) => {
            const t = String((e as CustomEvent).detail || ''), i = t === '#payStatus' ? 4 : t === '#bookBtn' ? LAST : STEPS.findIndex(x => t.includes(x[0]));
            if (i >= 0) setStep(i);
        };
        window.addEventListener('alf:guide-target', on);
        return () => window.removeEventListener('alf:guide-target', on);
    }, []);
    const openOrder = async () => {
        const no = orderNo.replace(/\s+/g, '').toUpperCase(), to = hrefFor('booking.html');
        if (!no || !await allowClose(form.current)) return;
        const search = `?order=${encodeURIComponent(no)}&intake=${intake}`;
        if ('to' in to) nav(to.to + search); else location.href = to.href + search;
    };

    const submitting = useRef(false);   // one booking per form: a second tap or Enter does nothing
    async function submit(e: React.FormEvent) {
        e.preventDefault();
        if (saved) { setSavedOpen(true); return; }   // this form is already booked
        if (submitting.current || step !== LAST) return;
        submitting.current = true;
        try { await book(); } finally { submitting.current = false; }
    }
    async function book() {
        const c = dest(), t = cargo(), b = branch(), city = (cityBox.current?.text || '').trim();
        const i = [0, 1, 2, 3, 4].find(n => need(n)), miss = i !== undefined ? need(i) : await bankNeed(pay, b.branch_code);
        if (miss) { setTried(true); flag(miss, i ?? 4); return; }
        if (!freightOff && wantKey.current !== gotKey.current) { toast(false, 'The freight price is still loading. Check the total, then save again.'); return; }
        const address = [v.house, v.street, v.landmark, v.po, city, stateBox.current?.text || '', v.pin].map(x => x.trim()).filter(Boolean).join(', ');
        const amount = billable().length ? total().toFixed(3) : '';
        const fields = {
            shipper: v.senderName, shipper_phone: senderPh.current!.value, shipper_id_no: v.senderId, shipper_email: v.senderEmail.trim() || undefined,
            shipper_whatsapp: senderWa.current!.value || senderPh.current!.value, receiver_id_no: v.rcvId.trim(),
            receiver_state: (stateBox.current?.text || '').trim(), receiver_district: city,
            consignee: v.rcvName, consignee_phone: rcvPh.current!.value, receiver_whatsapp: waPh.current!.value || rcvPh.current!.value,
            consignee_address: address, dest_city: city, dest_country: c!.n, dest_country_code: c!.c,
            origin_city: b.location || '', origin_country: b.country || '',
            cargo_type_code: t.code, service_type: service, package_type: v.packageType, intake_mode: intake,
            weight: actual, pieces: bx.length, chargeable_weight: chargeKg, boxes: bx,
            contents: v.contents, declared_value: v.declared, amount, notes: v.notes, payment_method: payMethod(pay)
        };
        const empty = charges.current.findIndex(l => l.blank);
        if (empty >= 0 && !await confirm({ title: 'Book without the freight price?', confirmText: 'Book without it', message: `“${charges.current[empty].description}” has no price. Choose Cancel to go back and type it.` })) {
            flag([`rate${empty}`, ''], 4); return;
        }
        setBusy(true);
        try {
            const out = await api('/api/bookings', { method: 'POST', body: { action: 'create', auto_ref: true, branch: b.branch_code, fields, ...payBody(pay),
                receiver_parts: { house: v.house.trim(), street: v.street.trim(), landmark: v.landmark.trim(), pin: v.pin.trim(), po: v.po.trim(), state: (stateBox.current?.text || '').trim(), city, district: city, id_no: v.rcvId.trim() },
                charge_lines: billable().map(({ kind, description, qty, rate, product_id }) => ({ kind, description, qty, rate, product_id })) } });
            if (!out.awb) throw new Error('The booking was saved but no reference came back. Check Shipments before booking again.');
            if (pickupId.current) {
                api('/api/pickups', { method: 'POST', body: { action: 'booked', id: pickupId.current, awb: out.awb } }).catch(() => toast(false, 'Booked, but the pickup could not be marked — mark it on the Pickups page.'));
                pickupId.current = null;
            }
            const bookedAt = new Date().toISOString();
            // what the Booking cum Invoice prints: the charge lines as entered, numbered by the invoice the API made
            const invoice = { invoice_no: out.invoice?.invoice_no, issued_at: out.invoice?.issued_at || bookedAt, currency: out.invoice?.currency || cur(),
                lines: billable().map(l => ({ description: l.description, qty: l.qty, rate: l.rate, amount: r3(l.qty * l.rate) })), total: out.invoice?.total ?? (amount || 0) };
            setSaved({ booking: { ...fields, awb: out.awb, booked_at: bookedAt, cargo_name: t.name, declared_value: fields.declared_value || null, amount: fields.amount || null, receiver_pin: v.pin.trim(),
                consignee_street: [v.house, v.street, v.landmark, v.po].map(x => x.trim()).filter(Boolean).join(', ') } as unknown as Saved['booking'], invoice, branch: b, money: out.money || null });
            markClean(form.current);   // saved — leaving the page no longer asks
            if (out.invoice_error) toast(false, `Booked, but the invoice was not created: ${out.invoice_error}`);
            if (out.payment_error) toast(false, `Booked, but the part payment was not recorded: ${out.payment_error}`);
            beep(true);
            setSavedOpen(true);
        } catch (err) { toast(false, (err as Error).message); beep(false); }
        setBusy(false);
    }

    // ---------- init ----------
    useEffect(() => {
        (async () => {
            try {
                const [b, c, p] = await Promise.all([api('/api/branches'), api('/api/codes'), api('/api/profile').catch(() => ({}))]);
                const brs = (b.branches || []).filter((x: any) => (x.status || '') !== 'Dismissed');
                setBranches(brs); setDestinations(c.destinations || []);
                if (c.package_types?.length) {
                    setTypes(c.package_types);
                    const names = typeNames(c.package_types);
                    setV(x => names.includes(x.packageType) || !names[0] ? x : { ...x, packageType: names[0] });
                }
                const cts = (c.cargo_types || []).filter((t: any) => t.active);
                setCargoTypes(cts); setCargoCode(cts[0]?.code || '');
                setMyBranch((p as any).profile?.branch || null);
                let s = ''; if (isAdmin) { try { s = localStorage.getItem('alfarha_work_branch') || ''; } catch { /* ignore */ } }
                setBranchCode(brs.some((x: any) => x.branch_code === s) ? s : brs[0]?.branch_code || '');
            } catch (e) { toast(false, (e as Error).message); }
            document.getElementById('destCountry')?.focus();
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const c = dest(), t = cargo(), b = branch();
    const sa = c && c.c === 'SA';
    const money = (n: number) => `${cur()} ${n.toFixed(3)}`, totalTxt = money(amountDue());
    const commodityOpts = useMemo(() => commodities.map(o => <option key={o.code} value={o.code}>{o.name}</option>), [commodities]);

    const popups = (<>
        <PackageTypesModal open={!!typesOpen} adding={typesOpen === 'add'} types={types} onClose={() => setTypesOpen('')} onChange={(list, saved, before) => {
            setTypes(list);
            // a new type is chosen at once; a renamed one stays chosen; a hidden one gives way to the first in the list
            setV(x => !before || x.packageType === before ? { ...x, packageType: saved.active ? saved.name : typeNames(list)[0] || x.packageType } : x);
        }} />
        <SavedDialog saved={saved} open={savedOpen} />
    </>);

    const city = (cityBox.current?.text || '').trim(), state = (stateBox.current?.text || '').trim();
    const boxesText = `${bx.length} ${bx.length > 1 ? 'boxes' : 'box'}`, paid = paidNow(pay, amountDue()), left = Math.max(0, r3(amountDue() - paid)), off = restOff(pay) ? left : 0, due = r3(left - off);
    const route = c ? `${c.n}${t ? ` by ${t.name}` : ''}` : '';
    const status = [route, v.senderName.trim(), v.rcvName.trim(), chargeKg ? `${boxesText}, ${chargeKg} kg` : '', payText(pay), [0, 1, 2, 3, 4].some(i => need(i)) ? 'Check and save' : 'Ready to save'];
    const prices = options.service_prices?.[cargoCode];
    const address = [[v.house, v.street], [v.landmark], [v.po, city].filter((x, i, a) => a.indexOf(x) === i), [state, v.pin]].map((l, i) => l.map(x => x.trim()).filter(Boolean).join(i === 3 ? ' ' : ', ')).filter(Boolean);
    const kv = (k: string, val: React.ReactNode, cls = '', id?: string) => <div className={`kv ${cls}`}><span>{k}</span><b id={id}>{val}</b></div>;
    const bal = customer && (customer.balance || []).map((x: any) => `${x.currency} ${(+x.amount).toFixed(3)}`).join(' + ');
    // one section: its title, what to fill in, and beside it what helps with it
    const section = (i: number, body: React.ReactNode, side?: React.ReactNode) => (
        <section data-guide={STEPS[i][0]} hidden={step !== i} className={`two${side ? '' : ' full'}`} aria-label={SECTIONS[i]}>
            <div><h2>{SECTIONS[i]}</h2><p className="hint">{STEPS[i][2]}</p>{body}</div>
            {side && <aside className="sd">{side}</aside>}
        </section>);
    // one part of the summary: what was entered, or what is missing
    const part = (i: number, title: string, body: React.ReactNode) => {
        const x = need(i);
        return <section className={x ? 'no' : ''}><header>{title}<button type="button" className="lk" onClick={() => x ? flag(x, i) : go(i)} aria-label={`${x ? 'Fill in' : 'Change'} ${title.toLowerCase()}`}>{x ? 'Fill in' : 'Change'}</button></header>{x ? <p className="err">{x[1]}</p> : body}</section>;
    };
    const addBox = (from?: Box) => {
        const k = boxKey.current++, at = from ? boxes.indexOf(from) + 1 : boxes.length;
        setBoxes(bs => [...bs.slice(0, at), { ...(from || { commodity: 'GEN', weight: '', l: '', w: '', h: '' }), k }, ...bs.slice(at)]);
        if (!from) setTimeout(() => (document.querySelector('[data-box]:last-child [data-k="weight"]') as HTMLInputElement)?.focus(), 0);
    };
    const nextBtn = step < LAST
        ? <button key="next" type="button" data-next className="sv" onClick={next}>Next<span className="max-lg:hidden">{`: ${STEPS[step + 1][1].toLowerCase()}`}</span></button>
        : <button key="save" id="bookBtn" type="submit" className="sv" disabled={busy}>{busy ? 'Saving…' : 'Save and submit'}</button>;
    const back = step > 0 && <button type="button" className="bb" onClick={() => go(step - 1)}>Back</button>;

    const main = 'flex-1 min-w-0 bg-white rounded-[2.5rem] shadow-[0_20px_60px_-15px_rgba(0,0,0,0.05)] p-5 lg:p-8 lg:!pb-0 flex flex-col relative z-10 border border-white';
    return (
        <AppFrame mainClassName={main} after={popups}>
            <Missing.Provider value={bad}>
            <form id="bookingForm" ref={form} data-guard="" className="bk max-lg:pb-44" noValidate autoComplete="off" onSubmit={submit} onKeyDown={enterNext} onInput={() => bad && setBad(null)}>
                <nav className="tb" aria-label="Sections">{STEPS.map(([, label], i) => {
                    const miss = tried && need(i), ok = i < LAST && !need(i) && i !== step && (i !== 4 || !need(3));   // charges are not ready before the boxes are
                    return <button key={label} type="button" data-tab={i} aria-current={step === i ? 'step' : undefined} onClick={() => go(i)}>
                        <span className="nm">{ok ? <Tick /> : i + 1}</span><b>{label}</b><small className={miss ? 'err' : ''}>{miss ? 'Something missing' : status[i] || 'Not filled'}</small></button>;
                })}</nav>

                {section(0, <>
                    <div className="ord" data-nodirty>
                        <F id="bookOrder" label="Al-Farha Online order number"><input id="bookOrder" className="field" placeholder="Leave empty for a new booking" value={orderNo} onChange={e => setOrderNo(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && orderNo.trim()) { e.preventDefault(); openOrder(); } }} /></F>
                        <button type="button" className="lk" onClick={() => orderNo.trim() ? openOrder() : document.getElementById('bookOrder')?.focus()}>Fill from the order</button>
                    </div>
                    <div className="g">
                        {isAdmin && <F id="branch" label="Booking branch"><select id="branch" className="field" value={branchCode} onChange={e => { setBranchCode(e.target.value); optionsKey.current = ''; quoteKey.current = ''; }}>
                            {branches.map(x => <option key={x.branch_code} value={x.branch_code}>{`${x.branch_name.replace(/^Al-Farha Cargo\s*/i, '') || x.branch_name} (${x.branch_code})`}</option>)}</select></F>}
                        <F id="destCountry" label="Destination country" req><Combobox ref={destBox} load={countryItems} onSelect={onDest} inputProps={{ id: 'destCountry', className: 'field', placeholder: 'Select country', onChange: rerender }} /></F>
                        <Pick id="cargoOptions" label="Cargo type" req value={cargoCode} options={cargoTypes.map(x => [x.code, x.name])} onChange={setCargoCode} />
                        <Pick id="intake" label="How the parcel arrives" req value={intake} options={[['drop_off', 'Drop-off at branch'], ['pickup', 'Pickup']]} onChange={setIntake} />
                        <Pick id="service" label="Service type" req wide="w2" note="The price follows the service type" value={service} options={SERVICES.map(x => [x, x])} onChange={setService} />
                    </div>
                </>, <>
                    <h3>{c ? `Price today, ${route}` : 'Price today'}</h3>
                    {!c ? <small>Choose the destination to see the price of each service.</small> : <>
                        {(prices || SERVICES.map(x => ({ service: x, text: null, own: false }))).map(x => <div key={x.service} data-price={x.service} className={`kv ${service === x.service ? 'hi' : ''}`}><span>{x.service}</span><b>{x.text || 'No price'}</b></div>)}
                        <small>{!prices?.some(x => x.text) ? 'With no price set, you type the freight in Charges.' : prices.some(x => !x.own && x.text) ? 'A service without its own price uses the normal price.' : 'From the rate card.'}</small></>}
                </>)}

                {section(1, <>
                    <div className="g">
                        <F id="senderPhone" label="Mobile" req><PhoneField ref={senderPh} country="OM" onChange={rerender} inputProps={{ id: 'senderPhone', className: 'field', placeholder: 'Mobile number', onChange: rerender, onBlur: () => lookupCustomer('phone') }} /></F>
                        <F id="senderName" label="Full name" req><input id="senderName" className="field" placeholder="As on the ID" value={v.senderName} onChange={set('senderName')} /></F>
                        <F id="senderId" label="Civil ID or passport" note="You can also look up a customer by this number"><input id="senderId" className="field" placeholder="Optional" value={v.senderId} onChange={set('senderId')} onBlur={() => lookupCustomer('civil')} /></F>
                        <F id="senderWhatsapp" label="WhatsApp"><PhoneField ref={senderWa} country="OM" onChange={rerender} inputProps={{ id: 'senderWhatsapp', className: 'field', placeholder: 'If different', onChange: rerender }} /></F>
                        <F id="senderEmail" label="Email" note="For shipment update emails"><input id="senderEmail" type="email" inputMode="email" autoComplete="off" className="field" placeholder="Optional" value={v.senderEmail} onChange={set('senderEmail')} /></F>
                    </div>
                    <div id="custBox">{customer && <div className={`kn${customer.blocked ? ' no' : ''}`}>
                        <p><b>{customer.blocked ? 'Blocked customer' : 'Known customer'}</b>{`, ${customer.customer_no ? customer.customer_no + ', ' : ''}${customer.stats?.shipments ?? 0} shipments`}{bal && <b className="err">{`, owes ${bal}`}</b>}{customer.blocked && customer.notes && <span className="block">{customer.notes}</span>}</p>
                        <PageLink page="customers.html" search={`?id=${customer.id}`} target="_blank" rel="noopener" className="lk">Open profile</PageLink></div>}</div>
                </>, contacts.length > 0 && customer ? <>
                    <h3>Send to a previous consignee</h3>
                    <div className="pv">{contacts.map((r, i) => <button key={i} type="button" data-rcv={i} aria-pressed={!!r.name && v.rcvName === r.name} onClick={() => pickReceiver(r)}><b>{r.name}</b><span>{[r.city, countries().find(x => x.c === r.country_code)?.n || r.country_code].filter(Boolean).join(', ')}</span></button>)}</div>
                    <small>Tap one to fill in the consignee and address.</small></>
                    : <><h3>Previous consignees</h3><small>They show here when the mobile belongs to a known customer.</small></>)}

                {section(2, <>
                    <h3 className="gr">Person</h3>
                    <div className="g">
                        <F id="rcvPhone" label="Mobile" req><PhoneField ref={rcvPh} country="IN" onChange={rerender} inputProps={{ id: 'rcvPhone', className: 'field', placeholder: 'Mobile number', onChange: rerender }} /></F>
                        <F id="rcvName" label="Full name" req><input id="rcvName" className="field" value={v.rcvName} onChange={set('rcvName')} /></F>
                        <F id="rcvWhatsapp" label="WhatsApp"><PhoneField ref={waPh} country="IN" onChange={rerender} inputProps={{ id: 'rcvWhatsapp', className: 'field', placeholder: 'If different', onChange: rerender }} /></F>
                        <F id="rcvId" label="ID number" note="Aadhaar, civil ID or passport, if customs needs it"><input id="rcvId" className="field" placeholder="Optional" value={v.rcvId} onChange={set('rcvId')} /></F>
                    </div>
                    <h3 className="gr">Address</h3>
                    <div className="g g3">
                        <F id="rcvPin" label={!c ? 'Postal code' : c.c === 'IN' ? 'PIN code' : c.c === 'US' ? 'ZIP code' : sa ? 'Short address or postal code' : 'Postal code'}><div className="relative">
                            <PinBox show={!!c} value={v.pin} onChange={x => setV(y => ({ ...y, pin: x }))} country={() => dest()?.c || ''} onPick={onPin}
                                placeholder={sa ? 'e.g. RAAA2919' : c?.c === 'GB' ? 'e.g. SW1A 1AA' : c?.c === 'CA' ? 'e.g. M5V 3L9' : c?.c === 'OM' ? 'e.g. 211 or Salalah' : ''} /></div></F>
                        <F id="rcvState" label="State"><Combobox ref={stateBox} allowCustom emptyText="No states listed. Type one." onSelect={onState}
                            load={() => { const x = dest(); return x ? statesOf(x.c) : []; }} inputProps={{ id: 'rcvState', className: 'field', placeholder: statePh, disabled: !stateOn, onChange: rerender }} /></F>
                        <F id="rcvCity" label="District or city" req><Combobox ref={cityBox} allowCustom emptyText="Type the district or city" onSelect={onCity}
                            load={() => { const x = dest(); return x && rcvState.current ? citiesOf(x.n, rcvState.current.value) : []; }} inputProps={{ id: 'rcvCity', className: 'field', placeholder: 'Select or type', onChange: rerender }} /></F>
                        <F id="rcvPo" label="Post office or area"><input id="rcvPo" className="field" value={v.po} onChange={set('po')} /></F>
                        <F id="rcvHouse" label="House or building"><input id="rcvHouse" className="field" value={v.house} onChange={set('house')} /></F>
                        <F id="rcvStreet" label="Street"><input id="rcvStreet" className="field" value={v.street} onChange={set('street')} /></F>
                        <F id="rcvLandmark" label="Landmark" wide="w2"><input id="rcvLandmark" className="field" value={v.landmark} onChange={set('landmark')} /></F>
                    </div>
                </>, <>
                    <h3>On the label</h3>
                    <div className="lab" data-label>{v.rcvName.trim() || address.length ? <><b>{v.rcvName.trim() || 'Name'}</b>{address.map((x, i) => <p key={i}>{x}</p>)}{c && <p>{c.n}</p>}{rcvPh.current?.value && <span>{rcvPh.current.value}</span>}</> : <span>The address builds up here as you type.</span>}</div>
                </>)}

                {section(3, <>
                    <table className="bt">
                        <thead><tr><th className="k"></th><th className="wide">Contents</th><th>Kg<span className="req"> *</span></th><th>L cm</th><th>W cm</th><th>H cm</th><th className="n hm">By size</th><th className="cp hm"></th><th className="x"></th></tr></thead>
                        <tbody id="boxRows">{boxes.map((x, i) => (
                            <tr key={x.k} data-box="">
                                <td className="k">{i + 1}</td>
                                <td><select data-k="commodity" className="field" aria-label={`Box ${i + 1} contents`} value={x.commodity} onChange={e => setBox(x.k, 'commodity', e.target.value)}>{commodityOpts}</select></td>
                                {(['weight', 'l', 'w', 'h'] as const).map(k => <td key={k} className={bad?.[0] === 'boxRows' && k === 'weight' && !+x.weight ? 'miss' : ''}><input data-k={k} className="field" type="number" min="0" step="0.01" inputMode="decimal" value={x[k]} aria-label={`Box ${i + 1} ${{ weight: 'weight in kg', l: 'length', w: 'width', h: 'height' }[k]}`} onChange={e => setBox(x.k, k, e.target.value)} /></td>)}
                                <td className="n hm" data-vol="">{bx[i].vol || ''}</td>
                                <td className="cp hm"><button type="button" className="lk" onClick={() => addBox(x)} aria-label={`Copy box ${i + 1}`}>Copy</button></td>
                                <td className="x">{boxes.length > 1 && <button type="button" data-remove="" aria-label={`Remove box ${i + 1}`} onClick={() => setBoxes(bs => bs.filter(y => y.k !== x.k))}><Icon name="x" /></button>}</td>
                            </tr>))}</tbody>
                    </table>
                    {bad?.[0] === 'boxRows' && <p className="err" role="alert">{bad[1]}</p>}
                    <button type="button" id="addBox" className="lk" onClick={() => addBox()}>+ Add a box</button>
                    <h3 className="gr">Package</h3>
                    <div className="g">
                        <F id="packageType" label="Package type"><select id="packageType" className="field" value={v.packageType} onChange={set('packageType')}>{typeNames(types, v.packageType).map(x => <option key={x}>{x}</option>)}</select>
                            {canEditTypes() && types.some(x => x.id) && <div className="flex gap-5"><button type="button" className="lk" data-types="add" onClick={() => setTypesOpen('add')}>+ Add a type</button><button type="button" className="lk" data-types="edit" onClick={() => setTypesOpen('edit')}>Edit the list</button></div>}</F>
                        <F id="declared" label="Declared value"><input id="declared" className="field" placeholder="For customs, if asked" type="number" min="0" step="0.001" inputMode="decimal" value={v.declared} onChange={set('declared')} /></F>
                        <F id="contents" label="What is inside" wide="w2"><Grow id="contents" placeholder="Clothes, dates, documents" value={v.contents} onChange={set('contents')} /></F>
                    </div>
                </>, <>
                    <h3>Weight</h3>
                    {kv('Actual', `${actual} kg`, '', 'totActual')}{kv('By size', `${vol} kg`, '', 'totVol')}{kv('Charged', `${chargeKg} kg`, 'big hi', 'totCharge')}
                    <small>By size is L x W x H divided by 5000. The higher one is charged.</small>
                </>)}

                {section(4, <>
                    <table className="bt ct">
                        <thead><tr><th className="wide">Item</th><th className="q">Qty</th><th>Price</th><th className="hm">Amount</th><th className="x"></th></tr></thead>
                        <tbody id="chargeRows">{charges.current.length ? charges.current.map((l, i) => (
                            <tr key={i} data-ci={i}>
                                <td><Grow data-f="description" value={l.description} aria-label="Item" onChange={e => editLine(i, 'description', e.target.value)} />
                                    {l.blank && (noRate || l.com !== '*') && <p className="err" data-no-rate>{l.com === '*' ? 'No price set for this destination. Type the price of one kg.' : `No price set for ${commodityName(l.com!)}. Type the price of one kg.`}</p>}</td>
                                <td>{l.basis ? <span title="Counted from the boxes">{l.qty}</span> : <><Num f="qty" value={l.qty} label="Quantity" onType={x => editLine(i, 'qty', x)} />{l.open && !l.counted && <small className="no">kg</small>}</>}</td>
                                <td className={l.blank ? 'miss' : ''}><Num f="rate" id={`rate${i}`} value={l.blank ? '' : l.rate} label={`Price of ${l.description}`} onType={x => editLine(i, 'rate', x)} /></td>
                                <td className="hm"><b>{l.blank ? '' : r3(l.qty * l.rate).toFixed(3)}</b></td>
                                <td className="x"><button type="button" data-cdel={i} aria-label={`Remove ${l.description}`} onClick={() => delLine(i)}><Icon name="x" /></button></td></tr>
                        )) : <tr><td colSpan={5}>No charges yet. Add them below.</td></tr>}</tbody>
                    </table>
                    <div className="ad">
                        <select id="addPackage" aria-label="Add a package rate" value="" disabled={optionsLoaded && !options.packages.length} onChange={e => addPackage(e.target.value)}>
                            <option value="">+ Package rate</option>{options.packages.map(p => <option key={p.id} value={p.id}>{`${p.name}, ${(+p.price).toFixed(3)}${p.includes ? ` (${p.includes})` : ''}`}</option>)}</select>
                        <select id="addCharge" aria-label="Add an extra charge" value="" onChange={e => e.target.value === '*other' ? addOther() : e.target.value === '*freight' ? useRateCard() : addCharge(e.target.value)}>
                            <option value="">+ Extra charge</option>{freightOff && <option value="*freight">Freight</option>}
                            {availCharges.map((x: any) => <option key={x.name} value={x.name}>{`${x.name}, ${(+x.price).toFixed(3)}${x.basis === 'per_box' ? ' a box' : x.basis === 'per_kg' ? ' a kg' : ''}`}</option>)}<option value="*other">Name it yourself</option></select>
                        <select id="addMaterial" aria-label="Add packing material" value="" disabled={optionsLoaded && !options.materials.length} onChange={e => addMaterial(e.target.value)}>
                            <option value="">+ Packing material</option>{options.materials.map(m => <option key={m.product_id} value={m.product_id}>{`${m.name}, ${(+m.price).toFixed(3)}${m.qty !== null ? `, ${+m.qty} in stock` : ''}`}</option>)}</select>
                    </div>
                    <p id="quoteHint" className="no">{freightOff ? 'Freight was removed. Add it again under Extra charge.' : quoteHint}</p>
                    <h3 className="gr">Payment</h3>
                    <div className="g g3"><PayFields pay={pay} setPay={setPay} branch={b.branch_code || ''} currency={cur()} />
                        <F id="notes" label="Notes" wide="w3"><Grow id="notes" placeholder="Only staff see this" value={v.notes} onChange={set('notes')} /></F></div>
                </>, <>
                    <h3>To pay</h3>
                    {kv('Total', branches.length ? money(total()) : '', 'big hi', 'chargeTotal')}{kv('Paid now', paid.toFixed(3))}{off > 0 && kv('Discount', off.toFixed(3))}{kv('Still to pay', due.toFixed(3))}
                    {pay.status !== 'full' && pay.status !== 'partial' && <small>{pay.status === 'credit' ? "Added to the shipper's credit account." : pay.status === 'pay_on_delivery' ? 'The consignee pays when it is delivered.' : 'You can record the payment later.'}</small>}
                </>)}

                {section(5, <div className="sm">
                    {part(0, 'Service', <><p>{route}</p><p>{service}</p><p>{intake === 'pickup' ? 'Pickup' : 'Drop-off at branch'}</p><p>{`Booked at ${b.location || b.branch_name || ''}`}</p><p>{`AWB starts with ${destCode(c)}${b.booking_code || ''}${t?.code || ''}`}</p></>)}
                    {part(1, 'Shipper', <><b className="big">{v.senderName}</b><p>{senderPh.current?.value}</p>{v.senderId && <p>{`ID ${v.senderId}`}</p>}{v.senderEmail && <p>{v.senderEmail}</p>}</>)}
                    {part(2, 'Consignee', <><b className="big">{v.rcvName}</b>{address.map((x, i) => <p key={i}>{x}</p>)}<p>{rcvPh.current?.value}</p></>)}
                    {part(3, 'Boxes and package', <><table><tbody>{bx.map((x, i) => <tr key={i}><td>{i + 1}</td><td>{commodityName(x.commodity)}</td><td>{x.vol ? `${x.l} x ${x.w} x ${x.h} cm` : ''}</td><td className="n">{`${x.weight} kg`}</td></tr>)}
                        <tr><td></td><td colSpan={2}>Charged weight</td><td className="n">{`${chargeKg} kg`}</td></tr></tbody></table>
                        <p className="mt-2">{[v.packageType, v.contents.trim()].filter(Boolean).join(': ')}</p>{v.declared && <p>{`Declared value ${v.declared}`}</p>}</>)}
                    {part(4, 'Charges and payment', <><table><tbody>{charges.current.map((l, i) => <tr key={i}><td>{`${l.description}${l.qty > 1 ? ` x ${l.qty}` : ''}`}</td><td className="n">{l.blank ? <span className="err">No price</span> : r3(l.qty * l.rate).toFixed(3)}</td></tr>)}</tbody></table>
                        <div className="to"><span>Total</span><b>{totalTxt}</b></div><p>{payText(pay)}</p>{due > 0.0005 && <p>{`${money(due)} still to pay`}</p>}{v.notes.trim() && <p>{`Note: ${v.notes.trim()}`}</p>}</>)}
                </div>)}

                {phone ? <div className="bk-bar" data-step-bar><span className="am">{totalTxt}</span>{back}{nextBtn}</div>
                    : <div className="foot"><p className="say"><b>{v.senderName.trim() || 'The shipper'}</b>{' to '}<b>{v.rcvName.trim() || 'the consignee'}</b>{[city, route].filter(Boolean).map(x => `, ${x}`).join('')}{chargeKg > 0 && <b>{`, ${boxesText}, ${chargeKg} kg`}</b>}</p><span id="sumAmount" className="am">{totalTxt}</span>{back}{nextBtn}</div>}
            </form>
            </Missing.Provider>
        </AppFrame>
    );
}

/** The receiver postcode box: the "Lookup" badge only shows once a destination is chosen. */
function PinBox({ show, placeholder, ...p }: { show: boolean; placeholder: string; value: string; onChange: (v: string) => void; country: () => string; onPick: (pl: Place) => void }) {
    return <PostalLookup {...p} badgeHidden={!show} badgeId="pinBadge" listId="pinList" inputProps={{ id: 'rcvPin', className: 'field !pr-20', autoComplete: 'off', placeholder }} />;
}
