// Shipments & AWB — same page as admin/shipments.html: quick add from Al-Farha Online (scan → review), bulk import,
// CSV upload, the shipment list with filters and row menu, new / review / edit form, cancel, delete, carrier sync
// and the shipment card drawer (details, tracking timeline, delivery & POD).
// Data: /api/bookings, /api/status, /api/branches, /api/delivery, /api/carrier-sync
import { recall, remember } from '../lib/warm';
import { useEffect, useRef, useState } from 'react';
import { openBook } from '../components/BookChoice';
import { AppFrame } from '../components/frame/AppFrame';
import { Modal, useDismiss as useDismissSafe } from '../components/Modal';
import { Icon } from '../components/Icon';
import { openMenu } from '../components/RowMenu';
import { PageLink } from '../components/PageLink';
import { PhoneField, type PhoneHandle } from '../components/fields/PhoneField';
import { CityField, CountryField } from '../components/fields/PlaceFields';
import type { ComboboxHandle } from '../components/fields/Combobox';
import { ScanInput } from '../components/fields/Scan';
import { ShipmentDrawer, type DrawerActions } from '../components/ShipmentDrawer';
import { openPacking } from '../components/PackingList';
import { CartonRows, CartonSplit, cartonsBody, cartonsTotal, type CartonRow, type Material } from '../components/Cartons';
import { openPayment } from '../components/PaymentDialog';
import { api } from '../lib/api';
import { useLive } from '../lib/live';
import { confirm } from '../lib/dialogs';
import { clean } from '../lib/format';
import { session } from '../lib/session';
import { beep, toast } from '../lib/toast';
import { whatsapp as openWhatsapp } from '../lib/whatsapp';
import { usePhone } from '../lib/usePhone';
import { CATEGORIES, categoryOf, countIn, statusesIn, type Counts } from '../lib/shipmentCategories';
import { LoadCards, ShipmentTable } from '../components/shipments/ShipmentTable';
import { PhoneShipmentList } from '../components/shipments/PhoneShipmentList';
import { SelectionBar } from '../components/shipments/SelectionBar';
import { PrintManyModal } from '../components/shipments/PrintManyModal';
import { camera } from '../components/fields/Scan';
import { PhoneScanButton } from '../components/fields/PhoneScan';
import type { Load, Row } from '../lib/shipmentRows';
import type { PrintDoc } from '../lib/printMany';
import { DEFAULT_TYPES, typeNames, type PackageType } from '../components/PackageTypes';
import { PhoneHero } from '../components/PhoneHero';
import { welcomeMessage, customerPhone } from '../lib/welcomeMessage';
import { statusMessage, type CustomerView } from '../lib/statusMessage';

const STAGES = ['', 'Booking', 'Pickup', 'Origin', 'Export', 'Transit', 'Destination', 'Last Mile', 'Delivered', 'Review'];
const FIELDS = ['package_type', 'weight', 'pieces', 'shipper', 'shipper_phone', 'origin_city', 'origin_country', 'consignee', 'consignee_phone', 'consignee_address', 'dest_city', 'dest_country', 'declared_value', 'amount'] as const;
const PLAIN = ['package_type', 'weight', 'pieces', 'shipper', 'consignee', 'consignee_address', 'declared_value', 'amount'] as const;
type Plain = typeof PLAIN[number];
const CSV_COLS = [['BookingID', 'awb'], ['PackageType', 'package_type'], ['Weight', 'weight'], ['PCS', 'pieces'], ['Shipper', 'shipper'], ['ShipperPhone', 'shipper_phone'],
    ['Consignee', 'consignee'], ['OriginCity', 'origin_city'], ['OriginCountry', 'origin_country'], ['DestCity', 'dest_city'], ['DestCountry', 'dest_country']] as const;

function parseCsv(text: string) { // handles quoted fields, commas and new lines inside quotes
    const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
        else if (c === '"') q = true;
        else if (c === ',') { row.push(cell); cell = ''; }
        else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
        else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(v => v.trim()));
}

type Lists = { active: any[]; lastmile?: any[]; delivered: any[]; issues: any[]; total: number | null; lastmileTotal?: number | null; issuesTotal: number | null; found: any[] | null; loads?: Load[]; foundTotal?: number | null };
// computers: one Active list, the last mile with the rest (phones keep them apart)
const allActive = (l: Lists) => [...l.active, ...(l.lastmile || [])].sort((a, b) => (a.booked_at < b.booked_at ? 1 : -1));
let lastLists: Lists | null = null;   // kept between visits in this app session

type Tool = 'quick' | 'bulk' | 'csv' | 'find';

export function Shipments() {
    const isAdmin = session.isAdmin();
    const canDelete = ['super_admin', 'head_office', 'branch_manager'].includes(session.role());
    const [intake, setIntake] = useState('drop_off');
    const [branches, setBranches] = useState<any[]>([]);
    const [workBranchV, setWorkBranchV] = useState('');
    const workBranch = () => (isAdmin ? workBranchRef.current : '');
    const workBranchRef = useRef(''); workBranchRef.current = workBranchV;
    const [statuses, setStatuses] = useState<any[]>([]);
    const statusInfo = useRef<Record<string, any>>({});
    // Active (still moving), Out for Delivery (last mile) and Delivered (last 30 days) load together; a search or status filter looks through everything
    // the last lists stay for the next visit (shown at once, then refreshed): no "Loading…" each time you come back
    // ...also when the app opens again: the lists kept on this device (lib/warm.ts)
    const [lists, setLists] = useState<Lists | null>(() => lastLists ?? recall<Lists>('shipments'));
    const [view, setView] = useState<'active' | 'issues' | 'lastmile' | 'delivered'>('active');
    const listCache = useRef<any[]>([]);
    const [search, setSearch] = useState(''), [statusF, setStatusF] = useState(''), [branchF, setBranchF] = useState('');
    const [cat, setCat] = useState('');   // the category chosen in the status list (lib/shipmentCategories.ts); a status narrows it
    const [counts, setCounts] = useState<Counts | null>(null);
    const [busy, setBusy] = useState(false);   // another status was chosen and its list is on the way
    // computers: one line does everything: Quick add, Bulk list, Upload CSV or Find
    const [tool, setTool] = useState<Tool>('quick');
    const [ticked, setTicked] = useState<Map<string, Row>>(new Map());   // stays while the list changes
    const [printAsk, setPrintAsk] = useState<{ doc: PrintDoc; rows: Row[] } | null>(null);
    const filters = useRef({ search, statusF, branchF, cat }); filters.current = { search, statusF, branchF, cat };
    const scanInput = useRef<HTMLInputElement>(null);
    const phone = usePhone();

    const loadNo = useRef(0);
    useLive(() => loadList());   // reload when data changes (here, by Farah, another tab) — lib/live.ts
    async function loadList() {
        const { search, statusF, branchF, cat } = filters.current;
        const statusQ = statusF || (cat ? statusesIn(Object.values(statusInfo.current) as any[], cat).map(s => s.code).join(',') : '');
        const params = (extra: Record<string, string>) => {
            const p = new URLSearchParams({ limit: '100', extra: '1', ...extra });
            if (isAdmin && branchF) p.set('branch', branchF);
            return p;
        };
        const mine = ++loadNo.current;   // a slower, older answer must not replace this one
        api<{ counts: Counts }>('/api/bookings?' + params({ view: 'counts' })).then(x => { if (mine === loadNo.current) setCounts(x.counts || null); }).catch(() => { /* the list still works without the numbers */ });
        try {
            if (search.trim() || statusQ) {
                const { bookings, loads, total } = await api('/api/bookings?' + params({ ...(phone ? {} : { limit: '200' }), ...(search.trim() ? { q: search.trim() } : {}), ...(statusQ ? { status: statusQ } : {}) }));
                if (mine !== loadNo.current) return;
                listCache.current = bookings;
                setLists(l => ({ active: l?.active || [], lastmile: l?.lastmile || [], delivered: l?.delivered || [], issues: l?.issues || [], total: l?.total ?? null, lastmileTotal: l?.lastmileTotal ?? null, issuesTotal: l?.issuesTotal ?? null, found: bookings, loads: loads || [], foundTotal: loads?.length ? null : total ?? null }));
            } else {
                const [a, m, d] = await Promise.all([api('/api/bookings?' + params({ view: 'active' })), api('/api/bookings?' + params({ view: 'lastmile' })), api('/api/bookings?' + params({ view: 'delivered' }))]);
                if (mine !== loadNo.current) return;
                listCache.current = [...a.bookings, ...m.bookings, ...d.bookings];
                const next: Lists = { active: a.bookings, lastmile: m.bookings, delivered: d.bookings, issues: a.issues || [], total: a.total ?? null, lastmileTotal: m.total ?? null, issuesTotal: a.issues_total ?? null, found: null };
                setLists(next);
                if (!(isAdmin && branchF)) { lastLists = next; remember('shipments', next); }
            }
        } catch (e) { toast(false, (e as Error).message); }
        finally { if (mine === loadNo.current) setBusy(false); }
    }
    const searching = !!lists?.found;
    // the heading over the list: what is shown
    const picked = statusInfo.current[statusF]?.label || CATEGORIES.find(c => c.id === cat)?.label || '';
    const heading = search.trim() ? (picked ? `Search in “${picked}”` : 'Search results') : picked || (view === 'delivered' ? 'Delivered in the last 30 days' : 'All active');
    const list = lists ? (lists.found ?? (view === 'delivered' ? lists.delivered : view === 'lastmile' ? (lists.lastmile || []) : view === 'issues' ? lists.issues : phone ? lists.active : allActive(lists))) : null;
    const showDelivered = !searching && view === 'delivered';
    const searchT = useRef<ReturnType<typeof setTimeout>>();
    const firstFilters = useRef(true);
    useEffect(() => { if (firstFilters.current) return; loadList(); /* eslint-disable-next-line */ }, [statusF, branchF, cat, phone]);

    // ---------- shipment form ----------
    type FormState = { mode: 'new' | 'review' | 'edit'; source: string; raw: any; external_ref: any; original: any };
    const form = useRef<FormState>({ mode: 'new', source: 'manual', raw: null, external_ref: null, original: null });
    const [fOpen, setFOpen] = useState(false);
    const [mode, setMode] = useState<FormState['mode']>('new');
    const [awb, setAwb] = useState('');
    const [fBranch, setFBranch] = useState('');
    const [fIntake, setFIntake] = useState('drop_off');
    const [plain, setPlain] = useState<Record<Plain, string>>(() => Object.fromEntries(PLAIN.map(k => [k, k === 'package_type' ? 'Parcel' : ''])) as Record<Plain, string>);
    const [types, setTypes] = useState<PackageType[]>(DEFAULT_TYPES);
    useEffect(() => { if (fOpen) api('/api/codes').then(c => { if (c.package_types?.length) setTypes(c.package_types); }).catch(() => { /* the usual types */ }); }, [fOpen]);
    const [dup, setDup] = useState<{ text: string } | null>(null);
    const [formSource, setFormSource] = useState('');
    const [fetching, setFetching] = useState(false);
    const [originCountry, setOriginCountry] = useState(''), [destCountry, setDestCountry] = useState('');
    const fetchInput = useRef<HTMLInputElement>(null), weightInput = useRef<HTMLInputElement>(null);
    const shipperPh = useRef<PhoneHandle>(null), consigneePh = useRef<PhoneHandle>(null);
    const oCity = useRef<ComboboxHandle>(null), oCountry = useRef<ComboboxHandle>(null), dCity = useRef<ComboboxHandle>(null), dCountry = useRef<ComboboxHandle>(null);
    const place: Record<'origin_city' | 'origin_country' | 'dest_city' | 'dest_country', React.RefObject<ComboboxHandle>> = { origin_city: oCity, origin_country: oCountry, dest_city: dCity, dest_country: dCountry };
    const setP = (k: Plain) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setPlain(v => ({ ...v, [k]: e.target.value }));

    function fillForm(row: any = {}) {
        setAwb(row.awb || '');
        const next = {} as Record<Plain, string>;
        FIELDS.forEach(k => {
            const v = row[k] ?? (k === 'package_type' ? 'Parcel' : '');
            if (k === 'shipper_phone' || k === 'consignee_phone') { const h = (k === 'shipper_phone' ? shipperPh : consigneePh).current!; if (v) h.setValue(String(v)); else h.reset(); }
            else if (k in place) { place[k as keyof typeof place].current?.setText(String(v)); if (k === 'origin_country') setOriginCountry(String(v)); if (k === 'dest_country') setDestCountry(String(v)); }
            else next[k as Plain] = String(v);
        });
        setPlain(next);
        setFIntake(row.intake_mode || intake);
        if (row.branch_code) setFBranch(row.branch_code);
    }

    const dupText = (a: string, refused: boolean) => refused ? `Shipment ${a} already exists — saving will be refused. Open it from the list to edit.` : `Shipment ${a} already exists — open it from the list to edit.`;
    // an Al-Farha Online order on the review form: every detail it sent, in fields staff can correct before adding
    const [ox, setOx] = useState<OrderExtra | null>(null);
    const shipperWa = useRef<PhoneHandle>(null), receiverWa = useRef<PhoneHandle>(null);
    const setX = (k: keyof Omit<OrderExtra, 'boxes'>) => (e: React.ChangeEvent<HTMLInputElement>) => setOx(v => v && { ...v, [k]: e.target.value });
    // cartons sold with the order: Al-Farha Online sends one total, so staff pick them here (usually already in the total)
    const [cartons, setCartons] = useState<CartonRow[]>([]);
    const [cartonsExtra, setCartonsExtra] = useState(false);
    const [materials, setMaterials] = useState<Material[]>([]);
    const isOrder = Boolean(ox);
    useEffect(() => {
        if (!fOpen || !isOrder || !fBranch) return;
        let gone = false;
        api<{ materials: Material[] }>(`/api/accounts?view=booking_options&branch=${encodeURIComponent(fBranch)}`).then(o => { if (!gone) setMaterials(o.materials || []); }, () => { if (!gone) setMaterials([]); });
        return () => { gone = true; };
    }, [fOpen, isOrder, fBranch]);
    function applyOrder(row: any) {
        const x = row ? orderExtra(row) : null;
        setOx(x); setCartons([]); setCartonsExtra(false);
        if (row?.shipper_whatsapp) shipperWa.current?.setValue(String(row.shipper_whatsapp)); else shipperWa.current?.reset();
        if (row?.receiver_whatsapp) receiverWa.current?.setValue(String(row.receiver_whatsapp)); else receiverWa.current?.reset();
    }
    // box rows: the total weight and the number of boxes follow them
    function setBoxes(boxes: OrderBox[]) {
        setOx(v => v && { ...v, boxes });
        const kg = boxes.reduce((t, b) => t + (parseFloat(b.weight) || 0), 0);
        setPlain(v => ({ ...v, pieces: String(Math.max(1, boxes.length)), ...(kg > 0 ? { weight: String(Math.round(kg * 100) / 100) } : {}) }));
    }
    function openForm(m: FormState['mode'], data: any = {}) {
        form.current = { mode: m, source: data.source || 'manual', raw: data.raw || null, external_ref: data.external_ref || null, original: data.original || null };
        setMode(m);
        setFormSource(form.current.source === 'alfarhaonline' ? `Source: Al-Farha Online order ${form.current.external_ref || ''}` : m === 'edit' ? '' : 'Source: manual entry');
        fillForm({ branch_code: workBranch() || branches[0]?.branch_code, ...(data.row || {}) });
        applyOrder(form.current.source === 'alfarhaonline' && m !== 'edit' && data.row ? { ...data.row, raw: data.raw || data.row.raw } : null);
        setDup(data.exists ? { text: dupText(data.exists, true) } : null);
        setFOpen(true);
        setTimeout(() => (m === 'new' ? fetchInput.current : weightInput.current)?.focus(), 0);
    }

    const fetchPreview = (orderNo: string, branch: string) => api('/api/bookings', { method: 'POST', body: { action: 'preview', order_no: orderNo, branch } });
    const doFetch = async () => {
        const no = clean(fetchInput.current!.value);
        if (!no) return toast(false, 'Enter an order number.');
        setFetching(true);
        try {
            const { row, exists } = await fetchPreview(no, fBranch);
            form.current.source = 'alfarhaonline'; form.current.raw = row.raw; form.current.external_ref = row.external_ref;
            fillForm(row);
            applyOrder(row);
            setFormSource(`Source: Al-Farha Online order ${row.external_ref}`);
            setDup(exists ? { text: dupText(exists, false) } : null);
            beep(true);
        } catch (e) { toast(false, (e as Error).message); beep(false); }
        setFetching(false);
    };

    function readForm() {
        const fields: Record<string, string> = {};
        FIELDS.forEach(k => {
            fields[k] = k === 'shipper_phone' ? shipperPh.current!.value : k === 'consignee_phone' ? consigneePh.current!.value
                : k in place ? place[k as keyof typeof place].current?.text ?? '' : plain[k as Plain];
        });
        fields.intake_mode = fIntake;
        return { awb: clean(awb), fields, branch: branches.some(b => b.branch_code === fBranch) ? fBranch : '' };
    }

    const saveForm = async (e: React.FormEvent) => {
        e.preventDefault();
        const { awb, fields, branch } = readForm();
        if (!awb) return toast(false, 'Booking ID / AWB is required.');
        if (!fields.shipper.trim() || !fields.consignee.trim()) return toast(false, 'Sender and receiver names are required.');
        const f = form.current;
        if (f.mode === 'edit') {
            const changed: Record<string, string> = Object.fromEntries(Object.entries(fields).filter(([k, v]) => String(v ?? '') !== String(f.original[k] ?? '')));
            if (isAdmin && branch !== f.original.branch_code) changed.__branch = branch;
            if (!Object.keys(changed).length) return setFOpen(false);
            const names = Object.keys(changed).map(k => k === '__branch' ? 'branch' : k.replace(/_/g, ' ')).join(', ');
            if (!await confirm({ title: `Save changes to ${awb}?`, message: <>{'Changing: '}<b>{names}</b>{'. The change is recorded on the shipment timeline.'}</>, confirmText: 'Save changes' })) return;
            const branchCode = changed.__branch; delete changed.__branch;
            try {
                await api('/api/bookings', { method: 'PATCH', body: { awb, fields: changed, branch_code: branchCode } });
                toast(true, `${awb} updated.`); setFOpen(false); loadList(); if (drawerOpenRef.current) openDrawer(awb);
            } catch (err) { toast(false, (err as Error).message); }
            return;
        }
        const sold = ox && f.source === 'alfarhaonline' ? cartonsBody(cartons) : [];
        if (sold.some(c => !(c.qty >= 1) || !(c.rate > 0))) return toast(false, 'Enter the quantity and price of each carton.');
        if (sold.length && !cartonsExtra && cartonsTotal(cartons) >= (+plain.amount || 0)) return toast(false, 'The cartons must be less than the invoice total.');
        // Ask before adding — last chance to go back and edit.
        const summary = <span className="block bg-[#F8F8FA] rounded-2xl p-4 mt-1 text-xs text-gray-700 leading-6">
            <b>{awb}</b>{` • ${fields.package_type} • ${fields.weight || '—'} kg • ${fields.pieces || 1} pcs`}<br />
            {`${fields.shipper} → `}<b>{fields.consignee}</b><br />
            {`${[fields.dest_city, fields.dest_country].filter(Boolean).join(', ') || 'No destination'} • ${fields.intake_mode === 'pickup' ? 'Pickup' : 'Drop-off'} • Branch ${branch || '—'}`}{sold.length > 0 && <><br />{`${sold.reduce((t, c) => t + c.qty, 0)} ${sold.reduce((t, c) => t + c.qty, 0) === 1 ? 'carton' : 'cartons'} · ${cartonsTotal(cartons).toFixed(3)} ${cartonsExtra ? 'added to the total' : 'in the total'}`}</>}</span>;
        if (!await confirm({ title: 'Add this shipment?', message: <>{'Please check the details. Choose '}<b>Cancel</b>{' to go back and edit.'}{summary}</>, confirmText: 'Add shipment' })) return;
        try {
            const more: Record<string, unknown> = {};
            if (ox && f.source === 'alfarhaonline') {
                const parts = { house: ox.house.trim(), street: ox.street.trim(), landmark: ox.landmark.trim(), po: ox.po.trim(), district: ox.district.trim(), state: ox.state.trim(), pin: ox.pin.trim(), id_no: ox.rid.trim(), city: fields.dest_city || '' };
                Object.assign(fields, {
                    consignee_address: [parts.house, parts.street, parts.landmark, parts.po, parts.district, parts.state, parts.pin].filter(Boolean).join(', '),
                    shipper_whatsapp: shipperWa.current?.value || '', receiver_whatsapp: receiverWa.current?.value || '',
                    shipper_id_no: ox.sid.trim(), receiver_id_no: ox.rid.trim(), receiver_state: parts.state, receiver_district: parts.district, contents: ox.items.trim()
                });
                const boxes = ox.boxes.filter(b => b.weight.trim() || b.packed.trim());
                if (boxes.length) (fields as Record<string, unknown>).boxes = boxes.map(b => ({ weight: b.weight }));
                Object.assign(more, { receiver_parts: parts, box_items: boxes.map(b => ({ weight: parseFloat(b.weight) || null, packed: b.packed.trim() })) });
            }
            if (sold.length) Object.assign(more, { cartons: sold, cartons_extra: cartonsExtra });
            const out = await api('/api/bookings', { method: 'POST', body: { action: 'create', awb, fields, branch, source: f.source, external_ref: f.external_ref, raw: f.raw, ...more } });
            toast(!out.invoice_error, out.invoice_error ? `Shipment ${out.awb} added, but the invoice was not created: ${out.invoice_error}` : `Shipment ${out.awb} added.`); beep(true);
            setFOpen(false); loadList();
            // welcome the customer on WhatsApp (asked, never automatic) — Al-Farha Online orders and counter entries alike
            const phone = customerPhone(fields.shipper_phone);
            if (phone && await confirm({ title: `${out.awb} added ✅`, message: <>{'Send '}<b>{fields.shipper || 'the customer'}</b>{' a welcome & booking-confirmed message on WhatsApp?'}<span className="block bg-[#F0FDF4] rounded-2xl p-3 mt-2 text-xs text-gray-700 whitespace-pre-line max-h-52 overflow-y-auto">{welcomeMessage({ ...fields, awb: out.awb })}</span></>, confirmText: 'Send on WhatsApp' }))
                openWhatsapp(phone, welcomeMessage({ ...fields, awb: out.awb }));
        } catch (err) { toast(false, (err as Error).message); beep(false); }
    };

    // ---------- quick scan → review ----------
    // an order waiting for the admin to pick the branch: fetched as soon as one is chosen
    const waitingOrder = useRef<{ no: string; mode: string } | null>(null);
    const reviewOrder = async (no: string, mode = intake) => {
        if (isAdmin && !workBranch()) {
            if (scanInput.current) scanInput.current.value = no;
            waitingOrder.current = { no, mode };
            const pick = document.getElementById('workBranch');
            pick?.scrollIntoView({ block: 'center', behavior: 'smooth' }); pick?.focus();
            return toast(false, `Choose the branch for order ${no}. It opens for review right after.`);
        }
        waitingOrder.current = null;
        if (scanInput.current) scanInput.current.value = '';
        try {
            const { row, exists } = await fetchPreview(no, workBranch());
            beep(true);
            openForm('review', { row: { ...row, intake_mode: mode }, source: 'alfarhaonline', raw: row.raw, external_ref: row.external_ref, exists });
        } catch (err) { toast(false, (err as Error).message); beep(false); scanInput.current?.focus(); }
    };
    const scanSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const no = clean(scanInput.current!.value);
        if (no) reviewOrder(no);
    };
    const [bulkText, setBulkText] = useState('');
    const [bulkLog, setBulkLog] = useState<any[]>([]);
    const bulkRef = useRef(''); bulkRef.current = bulkText;
    const bulkOrders = [...new Set(bulkText.split(/[\s,;]+/).map(clean).filter(Boolean))];
    // a code from the camera or a connected phone: one more line in the list (its beep or message goes back to the phone)
    const addToBulk = (code: string) => {
        const no = clean(code);
        if (!no) return;
        if (bulkRef.current.split(/[\s,;]+/).map(clean).includes(no)) { beep(false); toast(false, `${no} is already in the list.`); return; }
        bulkRef.current = `${bulkRef.current.trimEnd()}${bulkRef.current.trim() ? '\n' : ''}${no}\n`;
        setBulkText(bulkRef.current); beep(true);
    };
    const bulkImport = async () => {
        const orders = bulkOrders;
        if (!orders.length) return;
        if (isAdmin && !workBranch()) return toast(false, 'Choose the branch first.');
        if (!await confirm({ title: `Import ${orders.length} order(s) without review?`, message: 'They are added straight away with the details from Al-Farha Online. You can still edit each one afterwards.', confirmText: 'Import' })) return;
        setBulkLog([]);
        for (let i = 0; i < orders.length; i += 5) {
            try {
                const { results } = await api('/api/bookings', { method: 'POST', body: { action: 'import', order_nos: orders.slice(i, i + 5), branch: workBranch(), intake_mode: intake } });
                setBulkLog(l => [...l, ...results]);
            } catch (e) { toast(false, (e as Error).message); break; }
        }
        setBulkText(''); loadList();
    };

    // ---------- CSV ----------
    const [csvOpen, setCsvOpen] = useState(false);
    const [csvRows, setCsvRows] = useState<any[]>([]);
    const [csvBusy, setCsvBusy] = useState(false);
    const csvFile = useRef<HTMLInputElement>(null);
    const openCsv = () => { setCsvRows([]); setCsvBusy(false); if (csvFile.current) csvFile.current.value = ''; setCsvOpen(true); };
    const downloadTemplate = () => {
        const a = document.createElement('a');
        a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(CSV_COLS.map(c => c[0]).join(',') + '\n');
        a.download = 'shipments-template.csv'; a.click();
    };
    const csvChosen = (e: React.ChangeEvent<HTMLInputElement>) => { const file = e.target.files?.[0]; if (file) readCsv(file); };
    const readCsv = async (file: File) => {
        const rows = parseCsv(await file.text());
        const head = (rows.shift() || []).map(h => h.trim().toLowerCase());
        const idx = CSV_COLS.map(([h]) => head.indexOf(h.toLowerCase()));
        if (idx[0] < 0) { toast(false, 'The file needs a BookingID column — use the template.'); return; }
        const seen = new Set<string>();
        setCsvRows(rows.map(r => {
            const o: any = Object.fromEntries(CSV_COLS.map(([, k], i) => [k, idx[i] >= 0 ? (r[idx[i]] || '').trim() : '']));
            o.awb = clean(o.awb);
            o.problem = !o.awb ? 'No Booking ID' : seen.has(o.awb) ? 'Duplicate in file' : !o.shipper || !o.consignee ? 'Sender & receiver needed' : '';
            seen.add(o.awb);
            return o;
        }));
    };
    const csvOk = csvRows.filter(r => !r.problem).length;
    const csvSave = async () => {
        const good = csvRows.filter(r => !r.problem).map(({ problem, ...r }) => r);
        if (isAdmin && !workBranch()) return toast(false, 'Choose the branch first.');
        if (!await confirm({ title: `Add ${good.length} shipments?`, message: <>{'They will be added to branch '}<b>{workBranch() || 'your branch'}</b>{'.'}</>, confirmText: 'Add shipments' })) return;
        setCsvBusy(true);
        let added = 0; const failed: string[] = [];
        for (let i = 0; i < good.length; i += 100) {
            try {
                const { results } = await api('/api/bookings', { method: 'POST', body: { action: 'create_many', rows: good.slice(i, i + 100), branch: workBranch() } });
                results.forEach((r: any) => (r.result === 'error' ? failed.push(`${r.awb}: ${r.error}`) : added++));
            } catch (e) { failed.push((e as Error).message); break; }
        }
        toast(!failed.length, `${added} added${failed.length ? ` • ${failed.length} failed — ${failed.slice(0, 3).join('; ')}` : ''}`);
        setCsvOpen(false); loadList();
    };

    // ---------- row actions ----------
    const rowMenu = (btn: Element, a: string) => {
        const b = listCache.current.find(x => x.awb === a) || {};
        const cancelled = b.current_status_code === 'CANCELLED';
        openMenu(btn, <>
            <button type="button" onClick={() => openDrawer(a)}><Icon name="eye" />{' View details'}</button>
            <button type="button" onClick={() => editShipment(a)}><Icon name="edit" />{' Edit details'}</button>
            <PageLink page="status-update.html" search={`?awb=${encodeURIComponent(a)}`}><Icon name="refresh" />{' Update status'}</PageLink>
            {!phone && <button type="button" onClick={() => setPrintAsk({ doc: 'labels', rows: [b] })}><Icon name="barcode" />{' Print label'}</button>}
            {!phone && <button type="button" onClick={() => setPrintAsk({ doc: 'invoices', rows: [b] })}><Icon name="receipt" />{' Print invoice'}</button>}
            {b.shipper_phone && <button type="button" onClick={() => whatsapp(a)}><Icon name="message" />{' WhatsApp shipper'}</button>}
            <hr />
            {!cancelled && <button type="button" className="danger" onClick={() => cancelShipment(a)}><Icon name="ban" />{' Cancel shipment'}</button>}
            {canDelete && <button type="button" className="danger" onClick={() => deleteShipment(a)}><Icon name="trash" />{' Delete'}</button>}
        </>);
    };
    async function editShipment(a: string) {
        try {
            const { booking } = await api('/api/bookings?awb=' + encodeURIComponent(a));
            openForm('edit', { row: booking, original: booking, source: booking.source, external_ref: booking.external_ref });
        } catch (e) { toast(false, (e as Error).message); }
    }
    const [cancelOpen, setCancelOpen] = useState(false);
    const [cancelTarget, setCancelTarget] = useState('');
    const [cancelReason, setCancelReason] = useState('');
    const cancelInput = useRef<HTMLInputElement>(null);
    function cancelShipment(a: string) { setCancelTarget(a); setCancelReason(''); setCancelOpen(true); setTimeout(() => cancelInput.current?.focus(), 0); }
    const cancelSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!cancelReason.trim()) return toast(false, 'Give a reason.');
        try {
            await api('/api/status', { method: 'POST', body: { awbs: [cancelTarget], code: 'CANCELLED', remark: cancelReason.trim() } });
            toast(true, `${cancelTarget} cancelled.`); setCancelOpen(false); loadList(); closeDrawer();
        } catch (err) { toast(false, (err as Error).message); }
    };
    async function deleteShipment(a: string) {
        if (!await confirm({ title: `Delete ${a} permanently?`, message: <>{'The shipment and its whole tracking history are removed. '}<b>This cannot be undone.</b>{' To keep the record, cancel it instead.'}</>, confirmText: 'Delete permanently', danger: true })) return;
        try {
            await api('/api/bookings?awb=' + encodeURIComponent(a), { method: 'DELETE' });
            toast(true, `${a} deleted.`); loadList(); closeDrawer();
        } catch (e) { toast(false, (e as Error).message); }
    }
    // the shipment's current status, in the customer's words (the tracking site's steps); staff check it, then send
    async function whatsapp(a: string) {
        const b = listCache.current.find(x => x.awb === a); if (!b) return;
        const phone = customerPhone(b.shipper_phone);
        let view: CustomerView;
        try { view = await api('/api/bookings?' + new URLSearchParams({ customer_status: a })); }
        catch (e) { toast(false, (e as Error).message); return; }
        const text = statusMessage({ ...b, awb: a }, view);
        if (await confirm({ title: `Status update for ${a}`, message: <>{'Send '}<b>{b.shipper || 'the customer'}</b>{' this update on WhatsApp?'}<span className="block bg-[#F0FDF4] rounded-2xl p-3 mt-2 text-xs text-gray-700 whitespace-pre-line max-h-60 overflow-y-auto">{text}</span></>, confirmText: 'Send on WhatsApp' }))
            openWhatsapp(phone, text);
    }

    // ---------- shipment card drawer (web/src/components/ShipmentDrawer.tsx) ----------
    const [drawerAwb, setDrawerAwb] = useState<string | null>(null);
    const [drawerVer, setDrawerVer] = useState(0);
    const drawerOpenRef = useRef(false); drawerOpenRef.current = Boolean(drawerAwb);
    function openDrawer(a: string) { setDrawerAwb(a); setDrawerVer(v => v + 1); }
    function closeDrawer() { setDrawerAwb(null); }
    // ---------- carrier sync ----------
    const [syncing, setSyncing] = useState(false);
    async function syncCarriers(a?: string) {
        setSyncing(true);
        try {
            const r = await api('/api/carrier-sync', { method: 'POST', body: a ? { awb: a } : {} });
            const errs = r.errors.length ? ` • ${r.errors.length} error(s): ${r.errors[0].awb} ${r.errors[0].error}` : '';
            const skipped = r.skipped ? ` • ${r.skipped} skipped (carrier not active)` : '';
            toast(!r.errors.length, r.found ? `Checked ${r.checked}, ${r.updated} with new events, ${r.moved} status change(s)${skipped}${errs}` : 'No shipments with a forwarding docket to sync.');
            loadList(); if (a) openDrawer(a);
        } catch (e) { toast(false, (e as Error).message); }
        setSyncing(false);
    }

    // ---------- init ----------
    useEffect(() => {
        (async () => {
            try {
                const { statuses: st } = await api('/api/status');
                statusInfo.current = Object.fromEntries(st.map((s: any) => [s.code, s]));
                setStatuses(st);
            } catch (e) { toast(false, (e as Error).message); }
            try {
                const { branches: bl } = await api('/api/branches');
                setBranches(bl);
                if (bl[0]) setFBranch(b => b || bl[0].branch_code);
                if (isAdmin) {
                    let saved = ''; try { saved = localStorage.getItem('alfarha_work_branch') || ''; } catch { /* ignore */ }
                    const v = bl.some((b: any) => b.branch_code === saved) ? saved : '';
                    setWorkBranchV(v); workBranchRef.current = v;
                }
            } catch { /* branch list unavailable; the server uses the user's own branch */ }
            const q = new URLSearchParams(location.search);
            // opened from the dashboard with a status (?status=ON_HOLD) or a category (?category=issues)
            const st = statusInfo.current[q.get('status') || ''], ct = st ? categoryOf(st) : CATEGORIES.find(c => c.id === q.get('category'))?.id || '';
            if (st || ct) { setStatusF(st?.code || ''); setCat(ct); filters.current = { ...filters.current, statusF: st?.code || '', cat: ct }; }
            await loadList();
            firstFilters.current = false;
            const open = q.get('awb');
            if (open) openDrawer(open);
            if (q.has('new')) openForm('new');
            scanInput.current?.focus();
            // Book a shipment → From Al-Farha Online (components/BookChoice.tsx): fetch the order and open the review form
            const order = clean(q.get('order') || '');
            if (order) {
                const mode = q.get('intake') === 'pickup' ? 'pickup' : 'drop_off';
                setIntake(mode);
                history.replaceState(history.state, '', location.pathname);
                reviewOrder(order, mode);
            }
        })();
        // eslint-disable-next-line
    }, []);

    const statusGroups: [string, any[]][] = [];
    statuses.forEach(s => { const g = s.is_exception ? 'Exceptions' : STAGES[s.stage]; let e = statusGroups.find(x => x[0] === g); if (!e) statusGroups.push(e = [g, []]); e[1].push(s); });
    const branchOpts = branches.map(b => <option key={b.branch_code} value={b.branch_code}>{`${b.branch_name} (${b.branch_code})`}</option>);

    // the Shipments page's own buttons on the card
    const cardActions: DrawerActions = (b, { cancelled, fab, money }) => <>
                <div className="flex items-center gap-1.5">
                    {fab('edit', 'Edit', () => editShipment(b.awb))}
                    {fab('box', 'Packing list', () => openPacking(b.awb))}
                    {money?.status !== 'paid' && fab('cash', 'Record payment', () => openPayment(b.awb))}
                    {b.shipper_phone && fab('message', 'WhatsApp', () => whatsapp(b.awb), 'fab-wa')}
                    {(b.fwd_docket || b.delivery_docket) && fab('sync', 'Carrier sync', () => syncCarriers(b.awb))}
                    {!cancelled && fab('ban', 'Cancel', () => cancelShipment(b.awb), 'fab-danger')}
                    {canDelete && fab('trash', 'Delete', () => deleteShipment(b.awb), 'fab-danger')}
                </div>
                <PageLink page="status-update.html" search={`?awb=${encodeURIComponent(b.awb)}`} className="fab fab-open fab-primary flex-shrink-0" title="Update status"><Icon name="refresh" /><span className="fab-label">Update status</span></PageLink>
    </>;

    const branchForNew = (cls: string, choose: string) => (
                        <select id="workBranch" className={`${cls}${isAdmin && branches.length ? '' : ' hidden'}`} aria-label="Branch for new shipments" value={workBranchV}
                            onChange={e => {
                                setWorkBranchV(e.target.value); workBranchRef.current = e.target.value;
                                try { localStorage.setItem('alfarha_work_branch', e.target.value); } catch { /* ignore */ }
                                const w = waitingOrder.current;
                                if (w && e.target.value) reviewOrder(w.no, w.mode);
                            }}>
                            {isAdmin && branches.length > 0 && <><option value="">{choose}</option>{branchOpts}</>}
                        </select>
    );
    const tools = (
                    <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center gap-2">
                        {branchForNew('field pill col-span-2 sm:!w-auto !py-2.5', 'Branch for new shipments…')}
                        <button id="syncBtn" type="button" className={`btn btn-light${session.role() !== 'staff' ? '' : ' hidden'}`} title="Pull latest tracking from SMSA, Aramex, DHL and 17Track" disabled={syncing} onClick={() => syncCarriers()}>
                            <Icon name="sync" />
                            <span>Sync carriers</span>
                        </button>
                        <button type="button" className="btn btn-light" onClick={openCsv}>
                            <Icon name="upload" />
                            Upload CSV
                        </button>
                        <button type="button" className="btn btn-coral col-span-2 sm:col-span-1" onClick={() => openBook()}>
                            <Icon name="plus" />
                            New Shipment
                        </button>
                    </div>
    );
    // a new search looks through every shipment; choosing a status after it narrows the search
    const typeSearch = (v: string) => {
        if (!phone && v.trim() && !search.trim()) { setCat(''); setStatusF(''); }
        setSearch(v); clearTimeout(searchT.current); searchT.current = setTimeout(loadList, 350);
    };
    const pickStatus = (c: string, code: string) => {
        if (!code && (c === 'active' || c === 'delivered')) { pickView(c); return; }
        if (c === cat && code === statusF) return;
        setBusy(true); setCat(c); setStatusF(code);
    };
    const sum = (...n: (number | null | undefined)[]) => (n.some(x => x == null) ? '' : String(n.reduce((a: number, x) => a + x!, 0)));
    const filterFields = (
                        <div className="grid grid-cols-1 sm:grid-cols-3 lg:flex gap-2">
                            <input id="search" type="search" placeholder="Search AWB, name, country…" className="field pill lg:!w-60 !py-2.5" value={search}
                                onChange={e => typeSearch(e.target.value)} />
                            <select id="statusFilter" className="field pill lg:!w-48 !py-2.5" aria-label="Filter by status" value={statusF} onChange={e => { setStatusF(e.target.value); setCat(''); }}>
                                <option value="">All statuses</option>
                                {statusGroups.map(([g, items]) => <optgroup key={g} label={g}>{items.map(s => <option key={s.code} value={s.code}>{s.label}</option>)}</optgroup>)}
                            </select>
                            <select id="branchFilter" className={`field pill lg:!w-44 !py-2.5${isAdmin && branches.length ? '' : ' hidden'}`} aria-label="Filter by branch" value={branchF} onChange={e => setBranchF(e.target.value)}>
                                {isAdmin && branches.length > 0 && <><option value="">All branches</option>{branchOpts}</>}
                            </select>
                        </div>
    );
    const quickAdd = (
                <section className="bg-[#F8F8FA] rounded-[2rem] p-5 lg:p-6 mb-5">
                    <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                        <div>
                            <div className="flex items-center gap-2"><span className="font-extrabold text-xs uppercase tracking-wider">Quick add from Al-Farha Online</span><span className="w-2 h-2 rounded-full bg-coral-500"></span></div>
                            <p className="text-[11px] text-gray-400 mt-1">Scan an order — you'll review and can edit the details before it's added.</p>
                        </div>
                        <div className="seg w-full sm:w-auto" role="group" aria-label="How the parcel arrives">
                            <button type="button" data-intake="drop_off" aria-pressed={intake === 'drop_off'} className="flex-1" onClick={() => setIntake('drop_off')}>Drop-off</button>
                            <button type="button" data-intake="pickup" aria-pressed={intake === 'pickup'} className="flex-1" onClick={() => setIntake('pickup')}>Pickup</button>
                        </div>
                    </div>
                    <form id="scanForm" className="flex flex-col sm:flex-row gap-2" onSubmit={scanSubmit}>
                        <ScanInput ref={scanInput} mode="submit" inputProps={{ id: 'scanInput', className: 'field scan', placeholder: 'Scan order no.', autoComplete: 'off', 'aria-label': 'Order number' }} />
                        <button className="btn btn-dark">{'Fetch & review'}</button>
                    </form>
                    <details className="mt-3">
                        <summary className="cursor-pointer text-[11px] font-bold text-gray-500">Bulk: import a list without review</summary>
                        <div className="flex flex-col sm:flex-row gap-2 mt-2">
                            <textarea id="bulkInput" rows={3} className="field" placeholder="Order numbers — one per line or comma separated" value={bulkText} onChange={e => setBulkText(e.target.value)}></textarea>
                            <button id="bulkBtn" type="button" className="btn btn-light self-start" onClick={bulkImport}>Import list</button>
                        </div>
                        <ul id="bulkLog" className="space-y-1.5 mt-3 max-h-48 overflow-y-auto custom-scrollbar text-[11px]">
                            {bulkLog.map((r, i) => <li key={i} className="flex justify-between bg-white rounded-xl px-3 py-2 border border-gray-100"><b>{r.awb || r.order_no}</b><span className={`pill-tag ${r.result === 'error' ? 'pill-coral' : r.result === 'imported' ? 'pill-green' : 'pill-amber'}`}>{r.result === 'error' ? r.error : r.result}</span></li>)}
                        </ul>
                    </details>
                </section>
    );

    // ---------- phones: Find — one search box, the list as cards (tap → the shipment card), tools folded away ----------
    const kind = (b: any) => b.current_status_code === 'CANCELLED' || b.current_stage >= 8 ? 'done' : statusInfo.current[b.current_status_code]?.is_exception ? 'issues' : 'active';
    const shown = list || [];
    const plus = (a?: any[]) => (a ? `${a.length}${a.length === 100 ? '+' : ''}` : '…');
    const pickView = (v: typeof view) => {
        setView(v);
        // a tab shows its own list: leave the search / status filter
        if (searching || search || cat || statusF) {
            clearTimeout(searchT.current); setSearch(''); setStatusF(''); setCat(''); filters.current = { ...filters.current, search: '', statusF: '', cat: '' };
            setLists(l => l && { ...l, found: null });   // these lists are loaded already: shown at once, then refreshed
            loadList();
        }
    };
    const emptyText = searching ? (search.trim() ? `Nothing matches “${search.trim()}”.` : 'No shipments with this status.')
        : view === 'delivered' ? `Nothing delivered in the last 30 days.` : view === 'lastmile' ? 'Nothing out for delivery.' : view === 'issues' ? 'No shipments with an issue.' : 'No active shipments.';
    const onFind = (e: React.FormEvent) => {
        e.preventDefault();
        clearTimeout(searchT.current);
        // read the box itself: a camera scan fills it and submits before React has the new value
        const v = ((e.currentTarget as HTMLFormElement).querySelector('input') as HTMLInputElement).value.trim();
        filters.current.search = v;
        loadList().then(() => { const hit = listCache.current.find(b => b.awb.toUpperCase() === clean(v)); if (hit) openDrawer(hit.awb); });
    };
    const findPhone = <>
        <PhoneHero kicker={!lists ? 'Loading…' : searching ? `${plus(list || [])} found · ${(!statusF && picked) || 'all shipments'}` : view === 'delivered' ? 'Delivered in the last 30 days' : view === 'lastmile' ? 'Out for delivery' : `Active shipments${filters.current.branchF ? ' · filtered' : ''}`} title="Find a shipment"
            stats={[{ id: 'active', n: lists ? lists.total ?? lists.active.length : undefined, label: 'Active' },
                { id: 'issues', n: lists ? lists.issuesTotal ?? lists.active.filter(b => kind(b) === 'issues').length : undefined, label: 'Issues', tone: 'text-[#F59E8C]' },
                { id: 'lastmile', n: lists ? lists.lastmileTotal ?? lists.lastmile?.length : undefined, label: 'Out for delivery', tone: 'text-amber-200' },
                { id: 'delivered', n: lists?.delivered.length, label: 'Delivered', tone: 'text-emerald-300' }]}
            active={searching ? '' : view} onPick={id => pickView(id as typeof view)}>
            <form onSubmit={onFind} role="search">
                <ScanInput mode="submit" inputProps={{ id: 'findInput', type: 'search', className: 'field scan !h-12 !rounded-2xl !border-0 !bg-white !text-gray-900 placeholder:text-gray-400', placeholder: 'AWB, name or phone', autoComplete: 'off', 'aria-label': 'Find a shipment', enterKeyHint: 'search',
                        value: search, onChange: (e: React.ChangeEvent<HTMLInputElement>) => typeSearch(e.target.value) }} />
            </form>
        </PhoneHero>

        <PhoneShipmentList rows={list ? shown as Row[] : null} statuses={statusInfo.current} showBranch={isAdmin} onDetails={openDrawer} onWhatsApp={whatsapp} onMenu={rowMenu} empty={emptyText} />
        {list?.length === 100 && <p className="text-[11px] text-gray-400 text-center mt-3">Showing the latest 100. Search to find older ones.</p>}
        {!searching && view === 'delivered' && <p className="text-[11px] text-gray-400 text-center mt-3">Delivered shipments leave this list 30 days after delivery. Search to find older ones.</p>}

        <details className="mt-5 bg-[#F8F8FA] rounded-[2rem] p-4 group" data-find-tools>
            <summary className="list-none flex items-center justify-between cursor-pointer">
                <span className="text-[13px] font-extrabold">Filters &amp; tools</span>
                <span className="text-[11px] font-bold text-gray-400 group-open:hidden">Status, branch, CSV, Al-Farha Online</span>
            </summary>
            <div className="flex flex-col gap-3 mt-4">
                {filterFields}
                {tools}
            </div>
            <div className="mt-4">{quickAdd}</div>
        </details>
    </>;

    // another status, branch or search starts at the top of the list again
    const listBox = useRef<HTMLDivElement>(null);
    useEffect(() => { listBox.current?.scrollTo?.(0, 0); }, [view, cat, statusF, branchF, search]);

    // ---------- computers: one line for everything, the statuses in words, the list ----------
    const go = (t: Tool) => {
        if (t !== 'find' && search) { clearTimeout(searchT.current); setSearch(''); filters.current.search = ''; loadList(); }
        setTool(t);
        setTimeout(() => document.getElementById({ quick: 'scanInput', bulk: 'bulkInput', csv: 'csvPick', find: 'search' }[t])?.focus(), 0);
    };
    /** Find, with something already typed: a load's number clicked in the list */
    const findNow = (v: string) => {
        clearTimeout(searchT.current); setTool('find'); setSearch(v); setCat(''); setStatusF('');
        filters.current = { ...filters.current, search: v, cat: '', statusF: '' }; setBusy(true); loadList();
    };
    const tickRows = (rows: Row[], on: boolean) => setTicked(m => { const n = new Map(m); rows.forEach(r => (on ? n.set(r.awb, r) : n.delete(r.awb))); return n; });
    const chosen = [...ticked.values()].map(r => (list?.find(b => b.awb === r.awb) as Row) || r);   // the newest status and payment when it is on screen
    const shownCat = cat || (statusF || search.trim() ? '' : view === 'delivered' ? 'delivered' : 'active');
    const words: [string, string, number | string, () => void, boolean][] = [
        ['active', 'All active', sum(lists?.total, lists?.lastmileTotal), () => pickStatus('active', ''), shownCat === 'active'],
        ...CATEGORIES.map(c => [c.id, c.id === 'issues' ? 'On hold' : c.label, c.id === 'delivered' ? (lists ? plus(lists.delivered) : '') : counts ? countIn(statuses, counts, c.id) : '', () => pickStatus(c.id, ''), shownCat === c.id] as [string, string, number | string, () => void, boolean]),
        ['cancelled', 'Cancelled', counts ? counts.CANCELLED || 0 : '', () => pickStatus('', 'CANCELLED'), statusF === 'CANCELLED']
    ];
    const subs = statusesIn(statuses, shownCat).filter(s => (counts?.[s.code] || 0) > 0 || s.code === statusF);
    const plainSelect = 'h-11 max-w-[170px] xl:max-w-[210px] bg-transparent border-0 !text-[13px] font-bold text-[#5F6675] hover:text-[#111827] cursor-pointer truncate rounded-lg';
    const lineBox = 'flex flex-wrap xl:flex-nowrap items-center gap-x-3.5 gap-y-1 min-h-[62px] border-b-2 border-[#111827] mt-2 pt-1.5 pb-2.5';
    const bigInput = 'flex-1 min-w-0 max-xl:min-w-[300px] bg-transparent border-0 outline-none text-[25px] font-bold tracking-[-.02em] placeholder:text-[#767C89]';
    const round = 'grid place-items-center w-11 h-11 rounded-full bg-[#F7F6F9] hover:bg-[#ECEAF0] flex-none';
    const howItArrives = <div className="seg flex-none" role="group" aria-label="How the parcel arrives">
        <button type="button" data-intake="drop_off" aria-pressed={intake === 'drop_off'} className="whitespace-nowrap" onClick={() => setIntake('drop_off')}>Drop-off</button>
        <button type="button" data-intake="pickup" aria-pressed={intake === 'pickup'} onClick={() => setIntake('pickup')}>Pickup</button>
    </div>;
    const lineBranch = branchForNew(`${plainSelect} flex-none`, 'Choose branch');
    const line = tool === 'quick' ? (
        <form id="scanForm" className={lineBox} onSubmit={scanSubmit}><Icon name="barcode" cls="w-[26px] h-[26px] flex-none" />
            <input ref={scanInput} id="scanInput" className={bigInput} placeholder="Scan order no." autoComplete="off" aria-label="Order number" />
            <button type="button" className={round} title="Scan with the camera" aria-label="Scan with the camera" onClick={() => camera({ title: 'Scan order number', onScan: v => reviewOrder(clean(v)) })}><Icon name="camera" cls="w-[18px] h-[18px]" /></button>
            {lineBranch}{howItArrives}<button className="btn btn-dark flex-none">{'Fetch & review'}</button></form>
    ) : tool === 'bulk' ? <>
        <div className={`${lineBox} !items-start`}><Icon name="menu" cls="w-[26px] h-[26px] flex-none mt-2.5" />
            <textarea id="bulkInput" rows={3} className={`${bigInput} !text-[18px] resize-none mt-2`} placeholder="Order numbers, one per line or with commas" aria-label="Order numbers" value={bulkText} onChange={e => setBulkText(e.target.value)} />
            <PhoneScanButton label="order numbers" onCode={addToBulk} place="flex flex-none w-11 h-11" />
            <button type="button" className={round} title="Scan with the camera" aria-label="Scan with the camera" onClick={() => camera({ title: 'Scan order numbers', continuous: true, onScan: addToBulk })}><Icon name="camera" cls="w-[18px] h-[18px]" /></button>
            {lineBranch}{howItArrives}<button id="bulkBtn" type="button" className="btn btn-dark flex-none" onClick={bulkImport}>{bulkOrders.length ? `Import ${bulkOrders.length}` : 'Import list'}</button></div>
        {bulkLog.length > 0 && <ul id="bulkLog" className="mt-2 max-h-48 overflow-y-auto custom-scrollbar text-[13px]">{bulkLog.map((r, i) => <li key={i} className="flex justify-between gap-4 py-2 border-b border-[#ECECF0]"><b>{r.awb || r.order_no}</b><span className={`font-semibold ${r.result === 'error' ? 'text-[#B42318]' : 'text-[#047857]'}`}>{r.result === 'error' ? r.error : r.result === 'imported' ? 'Added' : 'Already here, details refreshed'}</span></li>)}</ul>}
    </> : tool === 'csv' ? (
        <div className={lineBox} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) { openCsv(); readCsv(f); } }}><Icon name="upload" cls="w-[26px] h-[26px] flex-none" />
            <label className="flex-1 min-w-0 text-[22px] font-bold tracking-[-.02em] text-[#767C89] hover:text-[#111827] cursor-pointer focus-within:text-[#111827] focus-within:underline">Choose a CSV file, or drop it here<input id="csvPick" type="file" accept=".csv,text/csv" className="sr-only" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { openCsv(); readCsv(f); } }} /></label>
            {lineBranch}<button type="button" className="btn btn-light flex-none" onClick={downloadTemplate}><Icon name="download" />Download template</button></div>
    ) : (
        <form role="search" className={lineBox} onSubmit={onFind}><Icon name="search" cls="w-[26px] h-[26px] flex-none" />
            <input id="search" className={bigInput} placeholder="AWB, MAWB, name, phone or country" autoComplete="off" aria-label="Find shipments" value={search} onChange={e => typeSearch(e.target.value)} />
            {search && <button type="button" className={round} aria-label="Clear the search" onClick={() => { typeSearch(''); document.getElementById('search')?.focus(); }}><Icon name="x" cls="w-[18px] h-[18px]" /></button>}</form>
    );
    const finding = tool === 'find';
    // beside Sync carriers: a round button that opens out to its name, goes to Find, and folds back
    const findButton = <button id="findBtn" type="button" aria-pressed={finding} aria-label={finding ? 'Close Find' : 'Find a shipment'} onClick={() => go(finding ? 'quick' : 'find')}
        className={`group/find inline-flex items-center h-11 min-w-[44px] px-[13px] rounded-full font-bold transition-colors flex-none ${finding ? 'bg-[#111827] text-white' : 'bg-[#F7F6F9] text-[#111827] hover:bg-[#ECEAF0]'}`}>
        <Icon name={finding ? 'x' : 'search'} cls="w-[18px] h-[18px] flex-none" />
        <span className={`overflow-hidden whitespace-nowrap transition-[max-width,margin] duration-200 ease-out motion-reduce:transition-none ${finding ? 'max-w-[90px] ml-2' : 'max-w-0 group-hover/find:max-w-[90px] group-hover/find:ml-2 group-focus-visible/find:max-w-[90px] group-focus-visible/find:ml-2'}`}>Find</span></button>;
    const computer = <>
        <div className="flex items-center gap-[22px] flex-wrap" role="group" aria-label="What to do">
            {([['quick', 'Quick add'], ['bulk', 'Bulk list'], ['csv', 'Upload CSV'], ['find', 'Find']] as [Tool, string][]).map(([t, name]) => <button key={t} type="button" data-tool={t} aria-pressed={tool === t} onClick={() => go(t)} className={`text-[14px] font-bold py-2 border-b-[3px] ${tool === t ? 'text-[#111827] border-coral-500' : 'text-[#5F6675] border-transparent hover:text-[#111827]'}`}>{name}</button>)}
            {(tool === 'quick' || tool === 'bulk') && <span className="ml-auto text-[12px] text-[#5F6675]">From Al-Farha Online</span>}
        </div>
        {line}
        <div className="flex flex-wrap gap-x-[18px] gap-y-1 pt-[18px] pb-2" role="group" aria-label="Status" data-status-words>
            {words.map(([id, name, n, pick, on]) => <button key={id} type="button" data-cat={id} aria-pressed={on} onClick={pick} className={`text-[18px] font-extrabold tracking-[-.025em] ${on ? 'text-[#111827]' : 'text-[#737988] hover:text-[#4B5563]'}`}>{name}<sup className={`ml-[3px] text-[11px] font-bold tracking-normal tabular-nums ${on ? 'text-[#B5432F]' : 'text-[#5F6675]'}`}>{n}</sup></button>)}
        </div>
        <div className="flex items-center gap-[18px] min-h-[44px] pb-2 text-[12px]">
            <h2 id="listTitle" className="sr-only">{heading}</h2>
            <div className="flex-1 flex flex-wrap gap-x-5 gap-y-0.5 font-bold text-[#5F6675]" data-sub-statuses>{subs.length > 1
                ? subs.map(s => <button key={s.code} type="button" data-status={s.code} aria-pressed={statusF === s.code} onClick={() => pickStatus(shownCat, statusF === s.code ? '' : s.code)} className={`min-h-[30px] ${statusF === s.code ? 'text-[#B5432F]' : 'hover:text-[#111827]'}`}>{`${s.label} ${counts?.[s.code] || 0}`}</button>)
                : <span className="font-semibold" aria-live="polite">{!list || busy ? 'Loading…' : search.trim() ? `${lists?.foundTotal ?? list.length} found` : 'Newest first'}</span>}</div>
            {isAdmin && branches.length > 0 && <select id="branchFilter" className={`${plainSelect} flex-none`} aria-label="Filter by branch" value={branchF} onChange={e => setBranchF(e.target.value)}><option value="">All branches</option>{branchOpts}</select>}
            {session.role() !== 'staff' && <button id="syncBtn" type="button" title="Pull latest tracking from SMSA, Aramex, DHL and 17Track" disabled={syncing} onClick={() => syncCarriers()} className="inline-flex items-center gap-2 h-11 text-[13px] font-bold text-[#5F6675] hover:text-[#111827] whitespace-nowrap disabled:opacity-50"><Icon name="sync" cls={`w-[18px] h-[18px]${syncing ? ' animate-spin motion-reduce:animate-none' : ''}`} />{syncing ? 'Syncing…' : 'Sync carriers'}</button>}
            {findButton}
        </div>
        {/* only the list moves: everything above stays in place (a very low window scrolls as a whole) */}
        <div className="relative flex-1 min-h-[260px]">
        <div ref={listBox} tabIndex={0} role="region" aria-label="Shipments" data-list-scroll className="absolute inset-0 overflow-auto custom-scrollbar pr-1 pb-24">
        {searching && search.trim() && (lists?.loads?.length || 0) > 0 && <LoadCards loads={lists!.loads!} rows={shown as Row[]} branchName={c => branches.find(b => b.branch_code === c)?.branch_name || c || ''} onPick={l => findNow(l.mawb)} onSelectAll={rows => tickRows(rows, true)} />}
        <div className={`transition-opacity${busy ? ' opacity-50' : ''}`} aria-busy={busy}>
            <ShipmentTable rows={list as Row[] | null} statuses={statusInfo.current} selected={new Set(ticked.keys())} onSelect={tickRows} onOpen={openDrawer} onLoad={l => findNow(l.mawb)} onLabel={r => setPrintAsk({ doc: 'labels', rows: [r] })} onMenu={rowMenu} delivered={showDelivered}
                focusLoads={searching ? lists?.loads?.map(l => l.id) : undefined} empty={<tr><td colSpan={9} className="cell-empty border-t border-[#ECECF0] p-10 text-center text-[#5F6675]">{emptyText}{search.trim() ? ' Try the phone number or another spelling.' : ''}</td></tr>} />
        </div>
        {list && (searching ? (lists?.foundTotal ?? 0) > list.length : (lists?.total ?? 0) > (lists?.active.length ?? 0) && !showDelivered) && <p className="text-[12px] text-[#5F6675] text-center mt-3">{searching ? `Showing the latest ${list.length} of ${lists!.foundTotal}. Choose a status or a branch to see fewer.` : `Showing the latest ${list.length}. Use Find for older ones.`}</p>}
        {showDelivered && <p className="text-[12px] text-[#5F6675] text-center mt-3">Delivered shipments leave this list 30 days after delivery. Use Find for older ones.</p>}
        </div>
        {chosen.length > 0 && <SelectionBar rows={chosen} onClear={() => setTicked(new Map())} onPrint={doc => setPrintAsk({ doc, rows: chosen })} />}
        </div>
    </>;

    const popups = <>
        <Modal id="formModal" open={fOpen} onClose={() => setFOpen(false)} panelClassName="max-w-3xl" form={{ id: 'shipForm', noValidate: true, onSubmit: saveForm }}>
            <div className="flex justify-between items-start pb-4 border-b border-gray-100 gap-4">
                <div>
                    <h3 id="formTitle" className="text-lg font-extrabold">{mode === 'edit' ? `Edit ${form.current.original?.awb ?? awb}` : mode === 'review' ? 'Review fetched order' : 'New Shipment'}</h3>
                    <p id="formSub" className="text-xs text-gray-400 mt-0.5">{mode === 'edit' ? 'Change any detail — every change is recorded on the timeline.' : mode === 'review' ? 'Check and correct the details before adding.' : 'Enter details manually, or fetch them from Al-Farha Online.'}</p>
                </div>
                <CloseBtn />
            </div>
            <div className="flex-1 overflow-y-auto custom-scrollbar my-5 pr-1 space-y-5">
                <div id="fetchRow" className={`bg-[#F8F8FA] rounded-2xl p-4 border border-gray-100${mode !== 'new' ? ' hidden' : ''}`}>
                    <label className="ui-label" htmlFor="fetchInput">Fetch from Al-Farha Online (optional)</label>
                    <div className="flex gap-2">
                        <ScanInput ref={fetchInput} mode={() => doFetch()} inputProps={{ id: 'fetchInput', className: 'field', placeholder: 'Order no. — fills the form below', autoComplete: 'off', 'aria-label': 'Order number', onKeyDown: e => { if (e.key === 'Enter') { e.preventDefault(); doFetch(); } } }} />
                        <button type="button" id="fetchBtn" className="btn btn-dark" disabled={fetching} onClick={doFetch}>{fetching ? 'Fetching…' : 'Fetch'}</button>
                    </div>
                </div>
                <div id="dupWarn" className={`${dup ? '' : 'hidden '}text-xs font-bold bg-amber-50 text-amber-700 border border-amber-100 rounded-2xl px-4 py-3`}>{dup && <span className="inline-flex items-center gap-2"><Icon name="alert" />{dup.text}</span>}</div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div><label className="ui-label" htmlFor="f_awb">Booking ID / AWB <span className="req">*</span></label><input id="f_awb" className={`field${mode !== 'new' ? ' soft' : ''}`} required placeholder="e.g. 0620366" autoComplete="off" readOnly={mode !== 'new'} value={awb} onChange={e => setAwb(e.target.value)} /></div>
                    <div className={isAdmin ? '' : 'hidden'}><label className="ui-label" htmlFor="f_branch">Branch</label><select id="f_branch" className="field" disabled={!isAdmin} value={fBranch} onChange={e => setFBranch(e.target.value)}>{fBranch && !branches.some(b => b.branch_code === fBranch) && <option value={fBranch} hidden></option>}{branchOpts}</select></div>
                    <div><label className="ui-label">How it came in</label>
                        <div className="seg w-full" role="group" aria-label="Intake mode" id="f_intake">
                            <button type="button" data-v="drop_off" aria-pressed={fIntake === 'drop_off'} className="flex-1" onClick={() => setFIntake('drop_off')}>Drop-off</button>
                            <button type="button" data-v="pickup" aria-pressed={fIntake === 'pickup'} className="flex-1" onClick={() => setFIntake('pickup')}>Pickup</button>
                        </div>
                    </div>
                </div>

                {ox && <div id="orderFetched" className="flex flex-wrap items-center gap-x-5 gap-y-2 bg-[#F0FDF4] border border-green-100 rounded-2xl px-4 py-3 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-extrabold text-green-700"><Icon name="checkCircle" cls="w-4 h-4" />{`Fetched from Al-Farha Online · order ${form.current.external_ref || ''}`}</span>
                    {ox.date && <span><span className="text-gray-400">{'Order date '}</span><b>{ox.date}</b></span>}
                    {ox.booked && <span><span className="text-gray-400">{'Booked at '}</span><b>{ox.booked}</b></span>}
                    <span className="text-gray-500">Check every field below and correct it before adding.</span>
                </div>}
                <fieldset className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <legend className="text-[10px] font-extrabold text-gray-400 uppercase mb-2">Package</legend>
                    <div><label className="ui-label" htmlFor="f_package_type">Package type</label>
                        <select id="f_package_type" className="field" value={plain.package_type} onChange={setP('package_type')}>
                            {typeNames(types, plain.package_type).map(t => <option key={t}>{t}</option>)}
                        </select></div>
                    <div><label className="ui-label" htmlFor="f_weight">Weight (kg)</label><input id="f_weight" ref={weightInput} className="field" type="number" step="0.01" min="0" placeholder="0.00" value={plain.weight} onChange={setP('weight')} /></div>
                    <div><label className="ui-label" htmlFor="f_pieces">Pieces / boxes</label><input id="f_pieces" className="field" type="number" min="1" step="1" placeholder="1" value={plain.pieces} onChange={setP('pieces')} /></div>
                </fieldset>

                <fieldset className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <legend className="text-[10px] font-extrabold text-gray-400 uppercase mb-2">Sender</legend>
                    <div><label className="ui-label" htmlFor="f_shipper">Name <span className="req">*</span></label><input id="f_shipper" className="field" placeholder="Sender's name" value={plain.shipper} onChange={setP('shipper')} /></div>
                    <div><label className="ui-label" htmlFor="f_shipper_phone">Phone</label><PhoneField ref={shipperPh} country="OM" inputProps={{ id: 'f_shipper_phone', className: 'field', placeholder: 'Mobile number' }} /></div>
                    <div><label className="ui-label" htmlFor="f_origin_city">Origin city</label><CityField ref={oCity} country={originCountry} inputProps={{ id: 'f_origin_city', className: 'field', placeholder: 'Select or type city' }} /></div>
                    <div><label className="ui-label" htmlFor="f_origin_country">Origin country</label><CountryField ref={oCountry} onChange={n => setOriginCountry(n)} inputProps={{ id: 'f_origin_country', className: 'field', placeholder: 'Select country' }} /></div>
                    <div className={ox ? '' : 'hidden'}><label className="ui-label" htmlFor="f_shipper_wa">WhatsApp</label><PhoneField ref={shipperWa} country="OM" inputProps={{ id: 'f_shipper_wa', className: 'field', placeholder: 'Same as phone' }} /></div>
                    {ox && <div><label className="ui-label" htmlFor="f_shipper_id">ID no.</label><input id="f_shipper_id" className="field" placeholder="Not sent" value={ox.sid} onChange={setX('sid')} /></div>}
                </fieldset>

                <fieldset className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <legend className="text-[10px] font-extrabold text-gray-400 uppercase mb-2">Receiver</legend>
                    <div><label className="ui-label" htmlFor="f_consignee">Name <span className="req">*</span></label><input id="f_consignee" className="field" placeholder="Receiver's name" value={plain.consignee} onChange={setP('consignee')} /></div>
                    <div><label className="ui-label" htmlFor="f_consignee_phone">Phone</label><PhoneField ref={consigneePh} country="IN" inputProps={{ id: 'f_consignee_phone', className: 'field', placeholder: 'Mobile number' }} /></div>
                    {!ox && <div className="sm:col-span-2"><label className="ui-label" htmlFor="f_consignee_address">Address</label><input id="f_consignee_address" className="field" placeholder="House, street, post office, district, state, PIN" value={plain.consignee_address} onChange={setP('consignee_address')} /></div>}
                    <div className={ox ? '' : 'hidden'}><label className="ui-label" htmlFor="f_receiver_wa">WhatsApp</label><PhoneField ref={receiverWa} country="IN" inputProps={{ id: 'f_receiver_wa', className: 'field', placeholder: 'Same as mobile' }} /></div>
                    {ox && <>
                        <div><label className="ui-label" htmlFor="f_receiver_id">Aadhaar / ID no.</label><input id="f_receiver_id" className="field" placeholder="Not sent" value={ox.rid} onChange={setX('rid')} /></div>
                        <div className="sm:col-span-2 grid grid-cols-2 sm:grid-cols-4 gap-3" id="receiverParts">
                            {([['house', 'House name'], ['street', 'Street'], ['landmark', 'Landmark'], ['po', 'Post office'], ['district', 'District'], ['state', 'State'], ['pin', 'PIN']] as const).map(([k, label]) =>
                                <div key={k}><label className="ui-label" htmlFor={`f_rp_${k}`}>{label}</label><input id={`f_rp_${k}`} className="field" placeholder="Not sent" value={ox[k]} onChange={setX(k)} /></div>)}
                        </div>
                    </>}
                    <div><label className="ui-label" htmlFor="f_dest_city">Destination city</label><CityField ref={dCity} country={destCountry} inputProps={{ id: 'f_dest_city', className: 'field', placeholder: 'Select or type city' }} /></div>
                    <div><label className="ui-label" htmlFor="f_dest_country">Destination country</label><CountryField ref={dCountry} onChange={n => setDestCountry(n)} inputProps={{ id: 'f_dest_country', className: 'field', placeholder: 'Select country' }} /></div>
                </fieldset>

                {ox && <fieldset id="orderBoxes" className="space-y-3">
                    <legend className="w-full flex justify-between text-[10px] font-extrabold text-gray-400 uppercase mb-2"><span>Items and boxes</span>
                        <span className="normal-case">{`${ox.boxes.length} box${ox.boxes.length === 1 ? '' : 'es'} · ${Math.round(ox.boxes.reduce((t, b) => t + (parseFloat(b.weight) || 0), 0) * 100) / 100} kg`}</span></legend>
                    <div><label className="ui-label" htmlFor="f_items">Items</label><input id="f_items" className="field" placeholder="What is inside" value={ox.items} onChange={setX('items')} /></div>
                    {ox.boxes.map((b, i) => <div key={i} className="grid grid-cols-[3rem_6.5rem_minmax(0,1fr)_2.25rem] gap-2 items-end" data-box={i + 1}>
                        <div>{i === 0 && <label className="ui-label">Box</label>}<input className="field soft text-center" value={i + 1} readOnly tabIndex={-1} aria-label={`Box ${i + 1}`} /></div>
                        <div>{i === 0 && <label className="ui-label">Weight (kg)</label>}<input className="field" type="number" step="0.01" min="0" placeholder="0.00" aria-label={`Box ${i + 1} weight`} value={b.weight}
                            onChange={e => setBoxes(ox.boxes.map((x, n) => n === i ? { ...x, weight: e.target.value } : x))} /></div>
                        <div>{i === 0 && <label className="ui-label">Packed items</label>}<input className="field" placeholder="Not sent" aria-label={`Box ${i + 1} packed items`} value={b.packed}
                            onChange={e => setBoxes(ox.boxes.map((x, n) => n === i ? { ...x, packed: e.target.value } : x))} /></div>
                        <button type="button" className="icon-btn" aria-label={`Remove box ${i + 1}`} onClick={() => setBoxes(ox.boxes.filter((_, n) => n !== i))}><Icon name="x" /></button>
                    </div>)}
                    <button type="button" id="addBox" className="btn btn-light btn-sm" onClick={() => setBoxes([...ox.boxes, { weight: '', packed: '' }])}><Icon name="plus" />Add box</button>
                </fieldset>}

                <fieldset className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <legend className="text-[10px] font-extrabold text-gray-400 uppercase mb-2">{ox ? 'Charge' : 'Value (optional)'}</legend>
                    <div><label className="ui-label" htmlFor="f_declared_value">Declared value</label><input id="f_declared_value" className="field" type="number" step="0.01" min="0" value={plain.declared_value} onChange={setP('declared_value')} /></div>
                    <div><label className="ui-label" htmlFor="f_amount">{ox ? 'Invoice total' : 'Charge / amount'}</label><input id="f_amount" className="field" type="number" step="0.01" min="0" value={plain.amount} onChange={setP('amount')} /></div>
                </fieldset>

                {ox && <fieldset id="orderCartons" className="space-y-3">
                    <legend className="text-[10px] font-extrabold text-gray-400 uppercase mb-2">Cartons sold (optional)</legend>
                    <CartonRows materials={materials} rows={cartons} onChange={setCartons} />
                    {cartons.length > 0 && <>
                        <div className="seg w-full" role="group" aria-label="How the cartons are billed">
                            <button type="button" aria-pressed={!cartonsExtra} className="flex-1" onClick={() => setCartonsExtra(false)}>Already in the total</button>
                            <button type="button" aria-pressed={cartonsExtra} className="flex-1" onClick={() => setCartonsExtra(true)}>Extra, add to the bill</button>
                        </div>
                        <CartonSplit total={+plain.amount || 0} rows={cartons} extra={cartonsExtra} />
                    </>}
                </fieldset>}
            </div>
            <div className="flex justify-between items-center pt-4 border-t border-gray-100 gap-2">
                <p id="formSource" className="text-[11px] text-gray-400">{formSource}</p>
                <div className="flex gap-2">
                    <CancelBtn />
                    <button id="saveBtn" type="submit" className="btn btn-coral">{mode === 'edit' ? 'Save changes' : 'Review & add'}</button>
                </div>
            </div>
        </Modal>

        <Modal id="csvModal" open={csvOpen} onClose={() => setCsvOpen(false)} panelClassName="max-w-5xl">
            <div className="flex justify-between items-start pb-4 border-b border-gray-100 gap-4">
                <div>
                    <h3 className="text-lg font-extrabold">Upload shipments (CSV)</h3>
                    <p className="text-xs text-gray-400 mt-0.5">Same columns as the old system. Review the rows, then add them.</p>
                </div>
                <CloseBtn noShrink />
            </div>
            <div className="flex flex-wrap gap-2 items-center my-4">
                <button type="button" className="btn btn-light btn-sm" onClick={downloadTemplate}>Download template</button>
                <label className="btn btn-dark btn-sm cursor-pointer">Choose CSV file<input id="csvFile" ref={csvFile} type="file" accept=".csv,text/csv" className="hidden" onChange={csvChosen} /></label>
                <span id="csvInfo" className="text-[11px] font-bold text-gray-500">{csvRows.length ? `${csvRows.length} rows • ${csvOk} ready • ${csvRows.length - csvOk} with problems (skipped)` : ''}</span>
            </div>
            <div className="flex-1 overflow-auto custom-scrollbar border border-gray-100 rounded-2xl min-h-[160px]">
                <table className="w-full text-[11px]"><thead id="csvHead" className="text-[10px] text-gray-400 uppercase text-left bg-[#F8F8FA]">{csvRows.length > 0 && <tr>{CSV_COLS.map(([h]) => <th key={h} className="p-2.5 font-extrabold">{h}</th>)}<th className="p-2.5 font-extrabold">Check</th></tr>}</thead>
                    <tbody id="csvRows" className="divide-y divide-gray-100">{csvRows.length ? csvRows.map((r, i) => (
                        <tr key={i} className={r.problem ? 'bg-[#FFF5F3]' : ''}>{CSV_COLS.map(([, k]) => <td key={k} className="p-2.5">{r[k]}</td>)}<td className="p-2.5">{r.problem ? <span className="pill-tag pill-coral">{r.problem}</span> : <span className="pill-tag pill-green">OK</span>}</td></tr>
                    )) : <tr><td className="p-8 text-center text-gray-400">No file chosen.</td></tr>}</tbody></table>
            </div>
            <div className="flex justify-end gap-2 pt-4">
                <CancelBtn />
                <button id="csvSave" type="button" className="btn btn-coral" disabled={csvBusy || !csvOk} onClick={csvSave}>{csvBusy ? 'Adding…' : csvRows.length ? `Add ${csvOk} shipment${csvOk === 1 ? '' : 's'}` : 'Add shipments'}</button>
            </div>
        </Modal>

        <Modal id="cancelModal" open={cancelOpen} onClose={() => setCancelOpen(false)} panelClassName="max-w-md" form={{ id: 'cancelForm', onSubmit: cancelSubmit }}>
            <h3 className="text-lg font-extrabold">{'Cancel shipment '}<span id="cancelAwb" className="text-coral-500">{cancelTarget}</span>{'?'}</h3>
            <p className="text-sm text-gray-500 mt-2">It stays in the system with status <b>Cancelled</b> and its history. Give a reason.</p>
            <label className="ui-label mt-4" htmlFor="cancelReason">Reason <span className="req">*</span></label>
            <input id="cancelReason" ref={cancelInput} className="field" required placeholder="e.g. Customer cancelled the order" value={cancelReason} onChange={e => setCancelReason(e.target.value)} />
            <div className="flex justify-end gap-2 mt-6">
                <CancelBtn text="Keep shipment" />
                <button className="btn btn-coral">Cancel shipment</button>
            </div>
        </Modal>

        <PrintManyModal ask={printAsk} onClose={() => setPrintAsk(null)} />
        <ShipmentDrawer awb={drawerAwb} version={drawerVer} onClose={closeDrawer} actions={cardActions} />
    </>;

    return (
        <AppFrame after={popups}>
            <div className={phone ? 'flex-1 overflow-y-auto pr-1 custom-scrollbar' : 'flex-1 min-h-0 flex flex-col [&>*]:shrink-0 overflow-auto custom-scrollbar'}>
                {phone ? findPhone : computer}
            </div>
        </AppFrame>
    );
}

// an Al-Farha Online order's details for the review form (each one editable there)
type OrderBox = { weight: string; packed: string };
type OrderExtra = { date: string; booked: string; items: string; sid: string; rid: string; house: string; street: string; landmark: string; po: string; district: string; state: string; pin: string; boxes: OrderBox[] };
function orderExtra(row: any): OrderExtra {
    const o = row.raw || {};
    const t = (v: any) => { const x = String(v ?? '').trim(); return x && !/^(0+|x|-)$/i.test(x) ? x : ''; };
    const proper = (v: string) => v.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
    const rp = row.receiver_parts || {};
    const packed = (v: any) => Array.isArray(v) ? v.map((x: any) => typeof x === 'object' ? `${x.qty ?? x.quantity ?? ''} ${x.item ?? x.name ?? ''}`.trim() : x).join(', ') : t(v);
    const boxes = (Array.isArray(o.order_box) ? [...o.order_box] : []).sort((a, b) => (+a.box_num || 0) - (+b.box_num || 0))
        .map((b: any) => ({ weight: +b.o_box_weight > 0 ? String(+b.o_box_weight) : '', packed: packed(b.o_box_packed_items) }));
    return {
        date: t(o.order_date), booked: proper(t(o.booking_branch)), items: t(row.contents), sid: t(row.shipper_id_no), rid: t(rp.id_no ?? row.receiver_id_no),
        house: t(rp.house), street: t(rp.street), landmark: t(rp.landmark), po: t(rp.po), district: t(rp.district), state: t(rp.state), pin: t(rp.pin),
        boxes: boxes.length ? boxes : Array.from({ length: Math.max(1, +row.pieces || 1) }, () => ({ weight: '', packed: '' }))
    };
}

function CloseBtn({ noShrink = false }: { noShrink?: boolean }) {
    const dismiss = useDismissSafe();
    return <button type="button" onClick={dismiss} aria-label="Close" className={`w-9 h-9 rounded-full bg-gray-50 hover:bg-gray-100 flex items-center justify-center text-gray-500${noShrink ? '' : ' flex-shrink-0'}`}><Icon name="x" /></button>;
}
function CancelBtn({ text = 'Cancel' }: { text?: string }) {
    const dismiss = useDismissSafe();
    return <button type="button" className="btn btn-light" onClick={dismiss}>{text}</button>;
}
