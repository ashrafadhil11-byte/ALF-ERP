// The printed Booking cum Invoice (A4), box label (100 x 150 mm) and receipt (80 mm roll), as HTML strings.
// Designs approved by the user as mockups; see mockups/ (not committed). Never shows forwarding / delivery agent details.
import { code128Svg } from '../code128';
import { qrSvg } from '../qr';
import { trackLink } from '../trackLink';

export type Box = { weight?: number | string; l?: number | string; w?: number | string; h?: number | string; vol?: number | string };
export type Booking = {
    awb: string; booked_at?: string; cargo_type_code?: string; cargo_name?: string;
    shipper?: string; shipper_phone?: string; shipper_id_no?: string; shipper_address?: string;
    consignee?: string; consignee_phone?: string; receiver_whatsapp?: string; consignee_address?: string; receiver_pin?: string;
    /** house, street, landmark, post office only; city, state and PIN print on their own lines (falls back to consignee_address) */
    consignee_street?: string;
    receiver_state?: string; receiver_district?: string; dest_city?: string; dest_country?: string; dest_country_code?: string;
    origin_city?: string; origin_country?: string;
    boxes?: Box[] | null; pieces?: number | string; weight?: number | string; chargeable_weight?: number | string;
    contents?: string; declared_value?: number | string | null; notes?: string; created_by_name?: string;
    /** the shipper accepted the Declaration online (remote signing) */
    esign?: { at?: string; phone?: string; image?: string | null; line?: string } | null;
};
export type InvoiceLine = { description: string; qty: number | string; rate: number | string; amount: number | string };
export type Invoice = { invoice_no?: string; issued_at?: string; currency?: string; lines: InvoiceLine[]; subtotal?: number | string; tax?: number | string; tax_rate?: number | string; total?: number | string; /** given after the invoice was made; taken off the total on paper */ discount?: number | string; created_by_name?: string };
export type Branch = { branch_name?: string; address?: string; phone_number?: string; currency?: string; location?: string; country?: string };
export type InvoiceCopy = 'pdf' | 'sheet' | 'office';
export type LabelStyle = 'tag' | 'stub' | 'mini';   // mini: 50 x 25 mm price-label roll

export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const p2 = (i: number) => String(i).padStart(2, '0');
const f1 = (v: unknown) => n(v).toFixed(1);
/** OMR, KWD and BHD use 3 decimals, other currencies 2 */
export const amt = (v: unknown, cur = 'OMR') => n(v).toLocaleString('en-US', { minimumFractionDigits: ['OMR', 'KWD', 'BHD'].includes(cur) ? 3 : 2, maximumFractionDigits: ['OMR', 'KWD', 'BHD'].includes(cur) ? 3 : 2 });
const when = (iso?: string) => new Date(iso || Date.now()).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const day = (iso?: string) => new Date(iso || Date.now()).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
/** branch names are stored as "Al-Farha Cargo Salalah"; the header already says Al-Farha Cargo */
const branchShort = (br: Branch) => String(br.branch_name || '').replace(/^\s*Al[- ]Farha Cargo\s*/i, '').trim();
const street = (b: Booking) => String(b.consignee_street || b.consignee_address || '').trim();
const LOGO = () => `${typeof location !== 'undefined' ? location.origin : ''}/assets/LOGO%20BG%20W.svg`;

// ---------- mode of cargo (cargo_types: 1 Air, 2 Sea, 3 Road) ----------
const MODE_AR: Record<string, string> = { AIR: 'شحن جوي', SEA: 'شحن بحري', ROAD: 'شحن بري', LAND: 'شحن بري' };
export function cargoMode(b: Booking): { en: string; ar: string } {
    const en = ({ '1': 'AIR', '2': 'SEA', '3': 'ROAD' } as Record<string, string>)[String(b.cargo_type_code || '')] || String(b.cargo_name || '').trim().toUpperCase() || '—';
    return { en, ar: MODE_AR[en] || '' };
}

// ---------- countries: 3-letter code + Arabic name ----------
const COUNTRIES: [iso2: string, iso3: string, name: string, ar: string][] = [
    ['OM', 'OMN', 'Oman', 'عُمان'], ['AE', 'ARE', 'United Arab Emirates', 'الإمارات العربية المتحدة'], ['SA', 'SAU', 'Saudi Arabia', 'السعودية'], ['QA', 'QAT', 'Qatar', 'قطر'],
    ['KW', 'KWT', 'Kuwait', 'الكويت'], ['BH', 'BHR', 'Bahrain', 'البحرين'], ['IN', 'IND', 'India', 'الهند'], ['PK', 'PAK', 'Pakistan', 'باكستان'], ['BD', 'BGD', 'Bangladesh', 'بنغلاديش'],
    ['LK', 'LKA', 'Sri Lanka', 'سريلانكا'], ['NP', 'NPL', 'Nepal', 'نيبال'], ['PH', 'PHL', 'Philippines', 'الفلبين'], ['ID', 'IDN', 'Indonesia', 'إندونيسيا'], ['MY', 'MYS', 'Malaysia', 'ماليزيا'],
    ['TH', 'THA', 'Thailand', 'تايلاند'], ['EG', 'EGY', 'Egypt', 'مصر'], ['JO', 'JOR', 'Jordan', 'الأردن'], ['LB', 'LBN', 'Lebanon', 'لبنان'], ['SY', 'SYR', 'Syria', 'سوريا'],
    ['YE', 'YEM', 'Yemen', 'اليمن'], ['SD', 'SDN', 'Sudan', 'السودان'], ['IQ', 'IRQ', 'Iraq', 'العراق'], ['IR', 'IRN', 'Iran', 'إيران'], ['TR', 'TUR', 'Turkey', 'تركيا'],
    ['ET', 'ETH', 'Ethiopia', 'إثيوبيا'], ['KE', 'KEN', 'Kenya', 'كينيا'], ['TZ', 'TZA', 'Tanzania', 'تنزانيا'], ['SO', 'SOM', 'Somalia', 'الصومال'], ['MA', 'MAR', 'Morocco', 'المغرب'],
    ['GB', 'GBR', 'United Kingdom', 'المملكة المتحدة'], ['US', 'USA', 'United States', 'الولايات المتحدة'], ['CA', 'CAN', 'Canada', 'كندا'], ['AU', 'AUS', 'Australia', 'أستراليا'],
    ['CN', 'CHN', 'China', 'الصين'], ['SG', 'SGP', 'Singapore', 'سنغافورة'], ['AF', 'AFG', 'Afghanistan', 'أفغانستان'], ['MV', 'MDV', 'Maldives', 'جزر المالديف']];
export function country(name?: string, iso2?: string): { code: string; ar: string } {
    const key = String(iso2 || '').toUpperCase(), nm = String(name || '').trim().toLowerCase();
    const c = COUNTRIES.find(x => x[0] === key || x[1] === key) || COUNTRIES.find(x => x[2].toLowerCase() === nm);
    return c ? { code: c[1], ar: c[3] } : { code: (key.length === 3 ? key : String(name || '').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase()) || '—', ar: '' };
}

/** the Declaration printed on the customer's pre-printed sheet (the colour PDF and the office copy print it themselves) */
export const DECL_EN = 'I hereby certify that all information provided is true, accurate, and complete. I confirm that this shipment contains no flammable materials, hazardous substances, prohibited goods, or high-value items, including but not limited to alcohol, drugs, cigarettes, batteries, mobile phones, currency, gold, or jewelry. I acknowledge that the delivery timeframe provided by the company reflects normal operating conditions, and that any delays resulting from circumstances beyond the company\'s control—such as customs processes, airline operations, or destination authorities—shall not be attributed to the company. I agree to all applicable company terms, conditions, and liabilities.';
export const DECL_AR = 'أقرّ بموجب هذا بصحة ودقة واكتمال جميع المعلومات المقدّمة، وأؤكد أن هذه الشحنة لا تحتوي على مواد قابلة للاشتعال، أو مواد خطرة، أو سلع محظورة، أو سلع ثمينة، بما في ذلك على سبيل المثال لا الحصر: الكحول، أو المخدرات، أو السجائر، أو البطاريات، أو الهواتف المحمولة، أو العملات، أو الذهب، أو المجوهرات. كما أقرّ بأن الإطار الزمني للتسليم الذي تقدّمه الشركة يعكس ظروف التشغيل الاعتيادية، وأن أي تأخير ناتج عن ظروف خارجة عن سيطرة الشركة - مثل إجراءات الجمارك، أو عمليات شركات الطيران، أو سلطات الوجهة - لا يُعزى إلى الشركة. كما أوافق على جميع شروط وأحكام الشركة والتزاماتها المعمول بها.';
const SERVICES = 'Door to Door Service | Door to Port Cargo | FCL &amp; LCL | Relocation | Packing &amp; Packing Materials | Courier Service';

/** only a picture drawn on the signing page (data URL) goes on the invoice */
export const signImage = (src?: string | null) => /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(String(src || ''));

const L = (en: string, ar = '') => `<div class="k"><span>${en}</span><span class="ar">${ar}</span></div>`;
const SH = (no: string, en: string, ar: string, x = '') => `<div class="sh"><span><b>${no}</b>${en}${x}</span><span class="ar">${ar}</span></div>`;

type BoxRow = { w: number; d: string; v: number };
export function boxRows(b: Booking): BoxRow[] {
    const list = Array.isArray(b.boxes) ? b.boxes.filter(Boolean) : [];
    if (!list.length) return Array.from({ length: Math.max(1, n(b.pieces) || 1) }, () => ({ w: 0, d: '—', v: 0 }));
    return list.map(x => {
        const l = n(x.l), w = n(x.w), h = n(x.h);
        return { w: n(x.weight), d: l && w && h ? `${l}×${w}×${h}` : '—', v: n(x.vol) || (l && w && h ? Math.round(l * w * h / 5000 * 100) / 100 : 0) };
    });
}

// ============================== Booking cum Invoice ==============================
// starting type size by name length, so "United Arab Emirates" fits the box "India" fits; the page then shrinks any that still overflow
const fit = (name: unknown, steps: [number, number][]) => { const len = String(name ?? '').length; for (const [max, pt] of steps) if (len <= max) return pt; return steps[steps.length - 1][1]; };
const FIT_TAG: [number, number][] = [[10, 10.5], [14, 9], [18, 7.6], [99, 6.8]], FIT_BIG: [number, number][] = [[8, 24], [11, 20], [14, 16], [18, 13], [99, 11]];
const SIGN_LINE = (en: string, ar: string, subEn: string, subAr: string, top = '') => `<div class="sg">${top}<div class="ln"><span>${en}</span><span class="ar">${ar}</span></div><div class="sub"><span>${subEn}</span><span class="ar">${subAr}</span></div></div>`;

function boxesPanel(rows: BoxRow[], actual: number, vol: number) {
    const count = rows.length;
    const sh = (x = '') => SH('03', 'BOXES', 'الصناديق', `<small>${count} box${count === 1 ? '' : 'es'}${x}</small>`);
    const foot = `<div class="pfoot"><span>${count} boxes · ${f1(actual)} kg actual · ${f1(vol)} kg volume</span></div>`;
    if (count <= 12) return `<div>${sh()}${boxTable(rows)}${foot}</div>`;
    if (count <= 36) {
        const h = '<div><span>#</span><span>kg</span><span>L×W×H cm</span></div>';
        return `<div>${sh()}<div class="bhead">${h}${h}${h}</div><div class="bgrid">${rows.map((x, i) => `<div><b>${p2(i + 1)}</b><span>${f1(x.w)}</span><em>${x.d}</em></div>`).join('')}</div>${foot}</div>`;
    }
    const g: Record<string, { n: number; w: number; v: number }> = {};
    rows.forEach(x => { (g[x.d] ||= { n: 0, w: 0, v: 0 }); g[x.d].n++; g[x.d].w += x.w; g[x.d].v += x.v; });
    return `<div>${sh(', by size')}<table class="tbl"><tr><th>Boxes<span class="ar">العدد</span></th><th class="c">L×W×H cm<span class="ar">الأبعاد</span></th><th class="r">Weight kg<span class="ar">الوزن</span></th><th class="r">Vol. kg<span class="ar">الحجمي</span></th></tr>
        ${Object.entries(g).map(([k, x]) => `<tr><td class="num"><b>${x.n}</b> ×</td><td class="c num">${k}</td><td class="r num">${f1(x.w)}</td><td class="r num">${x.v.toFixed(2)}</td></tr>`).join('')}</table>
        <div class="pfoot note"><span>Every box is listed on page 2</span><span class="ar">كل الصناديق في الصفحة 2</span></div></div>`;
}
const boxTable = (rows: BoxRow[], start = 0) => `<table class="tbl"><tr><th>Box<span class="ar">صندوق</span></th><th class="r">Weight kg<span class="ar">الوزن</span></th><th class="c">L×W×H cm<span class="ar">الأبعاد</span></th><th class="r">Vol. kg<span class="ar">الحجمي</span></th></tr>
    ${rows.map((x, i) => `<tr><td class="num">${p2(start + i + 1)}</td><td class="r num">${f1(x.w)}</td><td class="c num">${x.d}</td><td class="r num">${x.v.toFixed(2)}</td></tr>`).join('')}</table>`;

function chargesPanel(inv: Invoice, cur: string) {
    const lines = inv.lines || [];
    const sub = inv.subtotal != null ? n(inv.subtotal) : lines.reduce((s, l) => s + n(l.amount), 0);
    const tax = n(inv.tax), off = n(inv.discount), total = (inv.total != null ? n(inv.total) : sub + tax) - off;
    return `<div>${SH('04', 'CHARGES', 'الرسوم')}
    <table class="tbl"><tr><th>Description<span class="ar">الوصف</span></th><th class="r">Qty<span class="ar">الكمية</span></th><th class="r">Rate<span class="ar">السعر</span></th><th class="r">Amount<span class="ar">المبلغ</span></th></tr>
    ${lines.length ? lines.map(l => `<tr><td style="font-weight:600">${esc(l.description)}</td><td class="r num">${esc(l.qty)}</td><td class="r num">${amt(l.rate, cur)}</td><td class="r num">${amt(l.amount, cur)}</td></tr>`).join('')
        : '<tr><td colspan="4" style="color:var(--mut)">No charge entered</td></tr>'}</table>
    <table class="tot"><tr><td><div class="lab"><span>Subtotal</span><span class="ar">المجموع الفرعي</span></div></td><td class="r num" style="width:30mm">${amt(sub, cur)}</td></tr>
    ${tax ? `<tr><td><div class="lab"><span>VAT ${esc(inv.tax_rate)}%</span><span class="ar">ضريبة القيمة المضافة</span></div></td><td class="r num">${amt(tax, cur)}</td></tr>` : ''}
    ${off ? `<tr><td><div class="lab"><span>Discount</span><span class="ar">الخصم</span></div></td><td class="r num">- ${amt(off, cur)}</td></tr>` : ''}
    <tr class="gt"><td><div class="lab"><span>Total ${esc(cur)}</span><span class="ar">الإجمالي</span></div></td><td class="r num">${amt(total, cur)}</td></tr></table></div>`;
}

function invoicePage1(b: Booking, inv: Invoice, br: Branch, copy: InvoiceCopy, bookedBy: string, pages: number) {
    const office = copy === 'office', bw = copy !== 'pdf', cur = inv.currency || br.currency || 'OMR';
    const rows = boxRows(b), actual = n(b.weight) || rows.reduce((s, x) => s + x.w, 0), vol = rows.reduce((s, x) => s + x.v, 0);
    const charge = n(b.chargeable_weight) || Math.max(actual, vol);
    const mode = cargoMode(b), to = country(b.dest_country, b.dest_country_code), from = country(b.origin_country || br.country);
    const city = b.dest_city || b.receiver_district || '', state = b.receiver_state || '';
    const printed = when();
    const idc = () => `<div class="idc"><div class="mrow"><span class="mv">${esc(mode.en)}</span><span class="ma">${mode.ar}</span><span class="k2">${L('Booking ID', 'رقم الحجز')}</span></div>
        <div class="bid">${esc(b.awb)}</div><div class="from">From <b>${esc([b.origin_city || br.location, b.origin_country || br.country].filter(Boolean).join(', '))}</b></div></div>`;
    const hero = office
        ? `<div class="fr idr st"><div class="bcc">${idc()}<div>${code128Svg(b.awb)}</div></div>
            <div class="dest">${L('Destination', 'الوجهة')}<div class="big fitw" style="font-size:${fit(b.dest_country, FIT_BIG)}pt">${esc(String(b.dest_country || '').toUpperCase())}</div>
            <div class="sub2"><span>${esc([city, state].filter(Boolean).join(', '))}</span><span class="ar">${to.ar}</span></div></div></div>`
        : `<div class="fr idr bt">${idc()}
            <div class="bcc"><div class="rt"><span>${esc(from.code)}</span><i></i><b>BY ${esc(mode.en)}</b><i></i><span>${esc(to.code)}</span></div>${code128Svg(b.awb)}<div class="t">${esc(b.awb)}</div></div>
            <div class="dest">${L('Destination', 'الوجهة')}<div class="code">${esc(to.code)}</div><div class="full fitw" style="font-size:${fit(b.dest_country, FIT_TAG)}pt">${esc(String(b.dest_country || '').toUpperCase())}</div>
            <div class="sub2"><span>${esc(city)}</span><span class="ar">${to.ar}</span></div></div></div>`;
    const sAddr = String(b.shipper_address || '').trim();
    const parties = `<div class="fr pr">
        <div class="shp">${SH('01', 'SHIPPER / CONSIGNOR', 'المرسل')}<div class="fl">
            <div class="s2 nl nt">${L('Name', 'الاسم')}<div class="v nm">${esc(b.shipper)}</div></div>
            <div class="nl">${L('Phone', 'الهاتف')}<div class="v ph">${esc(b.shipper_phone)}</div></div><div>${L('ID no.', 'رقم الهوية')}<div class="v num">${esc(b.shipper_id_no || '—')}</div></div>
            <div class="s2 nl">${L('Address', 'العنوان')}<div class="v ${sAddr ? 'addr' : 'none'}">${sAddr ? esc(sAddr) : 'No address given'}</div></div></div></div>
        <div class="rcv">${SH('02', 'RECEIVER / CONSIGNEE', 'المستلم')}<div class="fl">
            <div class="s2 nl nt">${L('Name', 'الاسم')}<div class="v nm">${esc(b.consignee)}</div></div>
            <div class="nt">${L('Phone', 'الهاتف')}<div class="v ph">${esc(b.consignee_phone)}</div></div><div class="nt">${L('WhatsApp', 'واتساب')}<div class="v ph">${esc(b.receiver_whatsapp || '—')}</div></div>
            <div class="sa nl">${L('Address', 'العنوان')}<div class="v addr">${esc(street(b) || '—')}</div></div>
            <div class="nl">${L('City', 'المدينة')}<div class="v">${esc(city || '—')}</div></div><div>${L('State', 'الولاية')}<div class="v">${esc(state || '—')}</div></div>
            <div>${L('Postal', 'الرمز')}<div class="v num">${esc(b.receiver_pin || '—')}</div></div><div>${L('Country', 'الدولة')}<div class="v hi">${esc(b.dest_country || '—')}</div></div></div></div></div>`;
    const summary = `<div class="fr sm last">
        <div>${L('Description of goods', 'وصف البضاعة')}<div class="goods">${esc(b.contents || '—')}</div></div>
        <div>${L('No. of boxes', 'عدد الصناديق')}<div class="big num">${rows.length}</div></div>
        <div>${L('Actual wt.', 'الوزن الفعلي')}<div class="big num">${f1(actual)}<small>kg</small></div></div>
        <div class="hot">${L('Chargeable', 'الوزن المحتسب')}<div class="big num">${esc(+charge.toFixed(2))}<small>kg</small></div></div>
        <div>${L('Declared value', 'القيمة المعلنة')}<div class="big num">${b.declared_value != null && b.declared_value !== '' ? amt(b.declared_value, cur) : '—'}<small>${b.declared_value != null && b.declared_value !== '' ? esc(cur) : ''}</small></div></div></div>`;
    const who = bookedBy ? `<div class="who">Booked by ${esc(bookedBy)}</div>` : '';
    const custSig = b.esign
        ? SIGN_LINE('Customer\'s signature', 'توقيع العميل', esc(b.esign.line || `Accepted online · ${b.esign.at || ''} · OTP ${b.esign.phone || ''}`), '',
            `<div class="esig">${signImage(b.esign.image) ? `<img src="${esc(b.esign.image)}" alt="Signature" style="height:10.5mm;max-width:30mm;object-fit:contain">` : '<span></span>'}<span class="st">SIGNED ONLINE</span></div>`)
        : SIGN_LINE('Customer\'s signature', 'توقيع العميل', office ? 'Accepts the Declaration below' : 'I accept the Declaration below', office ? 'يوافق على الإقرار' : 'أوافق على الإقرار أدناه');
    const sigs = office
        ? custSig + SIGN_LINE('Received &amp; checked by', 'استلم وفحص', 'Name · date', 'الاسم · التاريخ') + SIGN_LINE('Office seal &amp; sign', 'الختم والتوقيع', 'Al-Farha Cargo', 'الفرحة', who)
        : custSig + SIGN_LINE('Office seal', 'ختم المكتب', '&nbsp;', '') + SIGN_LINE('For Al-Farha Cargo', 'عن الفرحة', 'Authorised signature', 'التوقيع المعتمد', who);
    const note = String(b.notes || '').trim();
    const stub = office ? `<div class="stb"><div class="in"><div class="grp"><span class="sl">BOOKING ID</span><span class="sid">${esc(b.awb)}</span></div>
        <span class="cp">OFFICE COPY</span><div class="grp"><span class="md">${esc(mode.en)}</span><span class="sl">TO</span><span class="sc">${esc(to.code)}</span></div></div></div>` : '';
    return `<div class="inv${bw ? ' bw' : ''}${office ? ' stub full' : ''}">${stub}
    <div class="hd"><img class="logo" src="${LOGO()}" alt="Al-Farha Cargo">
        <div class="br"><b>Al-Farha Cargo${branchShort(br) ? ' · ' + esc(branchShort(br)) : ''}</b><br>${esc(br.address || '')}<br>Tel. <b>${esc(br.phone_number || '')}</b></div>
        <div class="ttl"><div class="copy">${office ? 'OFFICE COPY <span class="ar">نسخة المكتب</span>' : 'CUSTOMER COPY <span class="ar">نسخة العميل</span>'}</div>
            <div class="en">BOOKING CUM INVOICE <span class="arb ar">فاتورة الحجز</span></div>
            <div class="no">Invoice <b class="num">${esc(inv.invoice_no || '—')}</b> · ${esc(when(inv.issued_at || b.booked_at))}</div></div></div>
    ${hero}${parties}
    <div class="fr mr">${boxesPanel(rows, actual, vol)}${chargesPanel(inv, cur)}</div>
    ${summary}
    <div class="bottom${office ? ' off' : ''}">
        <div class="nbox">${L('Note', 'ملاحظة')}${note ? `<div class="tx">${esc(note)}</div>` : '<div class="lines"></div>'}</div>
        ${sigs}
        ${office ? '' : `<div class="qrb">${qrSvg(trackLink(b.awb), { margin: 0, color: bw ? '#000' : '#3B1F5E' })}<div class="cap"><span>Scan to track</span><span class="ar">امسح للتتبع</span></div></div>`}
    </div>
    <div class="foot"><span>${office ? 'Office copy · keep with the booking file' : 'Thank you for shipping with Al-Farha Cargo'}</span><span>Page 1 of ${pages} · printed ${esc(printed)}</span></div></div>`;
}

function invoicePage2(b: Booking, inv: Invoice, copy: InvoiceCopy) {
    const rows = boxRows(b), per = Math.ceil(rows.length / 3), cols = [0, 1, 2].map(k => rows.slice(k * per, (k + 1) * per));
    const actual = n(b.weight) || rows.reduce((s, x) => s + x.w, 0), vol = rows.reduce((s, x) => s + x.v, 0), charge = n(b.chargeable_weight) || Math.max(actual, vol);
    return `<div class="inv p2${copy === 'pdf' ? '' : ' bw'}">
    <div class="p2h"><img class="logo" src="${LOGO()}" alt="Al-Farha Cargo">
        <div><div class="t">BOX LIST <span class="ar">قائمة الصناديق</span></div><div class="s">Booking ID <b style="color:var(--ink)">${esc(b.awb)}</b> · ${esc(inv.invoice_no || '')} · ${esc(b.shipper)} → ${esc(b.consignee)}, ${esc(b.dest_country)}</div></div>
        <div>${code128Svg(b.awb)}</div></div>
    <div class="cols3">${cols.map((c, k) => `<div>${boxTable(c, k * per)}</div>`).join('')}</div>
    <div class="fr sm s4 last">
        <div>${L('No. of boxes', 'عدد الصناديق')}<div class="big num">${rows.length}</div></div>
        <div>${L('Actual wt.', 'الوزن الفعلي')}<div class="big num">${f1(actual)}<small>kg</small></div></div>
        <div>${L('Volume wt.', 'الوزن الحجمي')}<div class="big num">${f1(vol)}<small>kg</small></div></div>
        <div class="hot">${L('Chargeable', 'الوزن المحتسب')}<div class="big num">${esc(+charge.toFixed(2))}<small>kg</small></div></div></div>
    <div class="foot"><span>Continued from page 1</span><span>Page 2 of 2</span></div></div>`;
}

const colourDecl = () => `<div class="cdecl"><div class="band"><span>DECLARATION</span><span class="ar">إقرار</span></div><div class="b"><p>${DECL_EN}</p><p>${DECL_AR}</p></div><div class="strip">${SERVICES}</div></div>`;
const officeDecl = () => `<div class="decl st"><div class="h"><span>DECLARATION</span><span class="ar">إقرار</span></div><div class="b"><p>${DECL_EN}</p><p>${DECL_AR}</p></div></div>`;

/** every A4 page of the invoice for one copy: page 1 (+ page 2 box list above 36 boxes) */
export function invoiceHtml(b: Booking, inv: Invoice, br: Branch, copy: InvoiceCopy, bookedBy = ''): string {
    const pages = boxRows(b).length > 36 ? 2 : 1;
    // 'sheet' prints only the top 24 cm: the Declaration is already printed on the customer's paper
    const bottom = copy === 'pdf' ? colourDecl() : copy === 'office' ? officeDecl() : '';
    let html = `<div class="page">${invoicePage1(b, inv, br, copy, bookedBy, pages)}${bottom}</div>`;
    if (pages > 1) html += `<div class="page">${invoicePage2(b, inv, copy)}${copy === 'pdf' ? colourDecl() : ''}</div>`;
    return html;
}

// ============================== box label (100 x 150 mm, black only) ==============================
export function labelHtml(b: Booking, br: Branch, style: LabelStyle): string {
    const rows = boxRows(b), total = rows.length, mode = cargoMode(b), to = country(b.dest_country, b.dest_country_code);
    const city = b.dest_city || b.receiver_district || '', state = b.receiver_state || '';
    const head = `<div class="hd"><img src="${LOGO()}" alt="Al-Farha Cargo"><div class="ph">${esc(br.branch_name || '')}${br.location ? ', ' + esc(br.location) : ''}<br>Tel. <b>${esc(br.phone_number || '')}</b></div></div>`;
    return rows.map((x, i) => {
        const no = i + 1, code = `${b.awb}-${p2(no)}`;   // the barcode stays the plain booking ID, so every scanner still reads it
        if (style === 'mini') return `<div class="page"><div class="lab mini"><div class="mh"><span>AL-FARHA CARGO</span><span class="mt">${esc(mode.en)} <i>→</i> ${esc(to.code)}</span></div>
            ${code128Svg(b.awb)}<div class="mc num">${esc(code)}</div><div class="mpw num">${x.w ? f1(x.w) + ' kg' : ''}</div>
            <div class="mf"><span class="mb">BOX <b>${p2(no)}</b>/${total}</span><span class="mw num">${x.w ? f1(x.w) : '—'}<small>kg</small></span></div></div></div>`;
        const idb = `<div class="idb"><div><div class="mrow"><span class="mv">${esc(mode.en)}</span><span class="ar ma">${mode.ar}</span></div><div class="bid">${esc(b.awb)}</div></div>
            <div class="bx"><div class="k" style="justify-content:center"><span>Box</span></div><div class="n">${p2(no)}</div><div class="of">of ${total}</div></div></div>`;
        const bcd = `<div class="bcd">${code128Svg(b.awb)}<div class="t">${esc(code)}</div></div>`;
        const toBlock = `<div class="pt">${L('To · Receiver', 'إلى · المستلم')}<div class="who fit">${esc(b.consignee)}</div>
            <div class="tel">${esc(b.consignee_phone)}${b.receiver_whatsapp && b.receiver_whatsapp !== b.consignee_phone ? ' · ' + esc(b.receiver_whatsapp) : ''}</div>
            <div class="ad">${esc(street(b))}</div><div class="cs">${esc([city, state, b.receiver_pin].filter(Boolean).join(', '))} · ${esc(b.dest_country)}</div></div>`;
        const fm = `<div class="fm"><div>${L('From · Shipper', 'من · المرسل')}<div class="who">${esc(b.shipper)}</div></div><div class="tel">${esc(b.shipper_phone)}</div></div>`;
        const ft = `<div class="ft"><div>${L('Box wt.', 'الوزن')}<div class="v num">${x.w ? f1(x.w) : '—'}<small>kg</small></div></div><div>${L('Size cm', 'المقاس')}<div class="v num" style="font-size:8.6pt">${x.d}</div></div><div>${L('Booked', 'التاريخ')}<div class="v" style="font-size:8.6pt">${esc(day(b.booked_at))}</div></div></div>`;
        if (style === 'stub') return `<div class="page"><div class="lab t2"><div class="stb"><div class="in"><span class="sid">${esc(b.awb)}</span><span class="sm">${esc(mode.en)}</span><span class="sb">${p2(no)}/${total}</span></div></div><div class="fr">${head}
            <div class="dst">${L('Destination', 'الوجهة')}<div class="big fitw" style="font-size:20pt">${esc(String(b.dest_country || '').toUpperCase())}</div><div class="sb"><span>${esc(city)}${state && state !== city ? ', ' + esc(state) : ''}</span><span class="ar">${to.ar}</span></div></div>
            ${idb}${toBlock}${fm}${bcd}${ft}</div></div></div>`;
        return `<div class="page"><div class="lab t1"><div class="fr">${head}
            <div class="dst"><div class="code">${esc(to.code)}</div><div>${L('Destination', 'الوجهة')}<div class="nm fitw" style="font-size:11pt">${esc(String(b.dest_country || '').toUpperCase())}</div><div class="sb"><span>${esc(city)}</span><span class="ar">${to.ar}</span></div></div></div>
            ${idb}${bcd}${toBlock}${fm}${ft}</div></div></div>`;
    }).join('');
}

// ============================== receipt (80 mm roll) ==============================
export function receiptHtml(b: Booking, inv: Invoice | null, br: Branch): string {
    const cur = inv?.currency || br.currency || 'OMR', rows = boxRows(b), mode = cargoMode(b), to = country(b.dest_country, b.dest_country_code), from = country(b.origin_country || br.country);
    const actual = n(b.weight) || rows.reduce((s, x) => s + x.w, 0), vol = rows.reduce((s, x) => s + x.v, 0), charge = n(b.chargeable_weight) || Math.max(actual, vol);
    const off = n(inv?.discount), gross = inv ? (inv.total != null ? n(inv.total) : (inv.lines || []).reduce((s, l) => s + n(l.amount), 0)) : n((b as any).amount), total = gross - off;
    let boxes: string;
    if (rows.length <= 8) boxes = `<table><tr><th>Box</th><th class="r">kg</th><th class="r">L×W×H cm</th><th class="r">Vol kg</th></tr>${rows.map((x, i) => `<tr><td class="num">${p2(i + 1)}</td><td class="r num">${f1(x.w)}</td><td class="r num">${x.d}</td><td class="r num">${x.v.toFixed(2)}</td></tr>`).join('')}</table>`;
    else {
        const g: Record<string, { n: number; w: number; v: number }> = {};
        rows.forEach(x => { (g[x.d] ||= { n: 0, w: 0, v: 0 }); g[x.d].n++; g[x.d].w += x.w; g[x.d].v += x.v; });
        boxes = `<table><tr><th>Boxes</th><th class="r">L×W×H cm</th><th class="r">kg</th><th class="r">Vol kg</th></tr>${Object.entries(g).map(([k, x]) => `<tr><td class="num"><b>${x.n}</b> ×</td><td class="r num">${k}</td><td class="r num">${f1(x.w)}</td><td class="r num">${f1(x.v)}</td></tr>`).join('')}</table>`;
    }
    const kv = (k: string, v: string) => `<div class="kv"><div>${L(k)}</div><div class="v">${v}</div></div>`;
    const note = String(b.notes || '').trim();
    return `<div class="page"><div class="rc"><div class="top"><img src="${LOGO()}" alt="Al-Farha Cargo"><div class="br"><b>${esc(br.branch_name || '')}</b><br>${esc(br.address || '')} · Tel. <b style="white-space:nowrap">${esc(br.phone_number || '')}</b></div></div>
    <div class="ttl"><span>BOOKING RECEIPT</span><span class="ar">إيصال الحجز</span></div>
    <div class="idb"><div class="mrow"><span class="mv">${esc(mode.en)}</span><span class="ar ma">${mode.ar}</span>${L('Booking ID', 'رقم الحجز')}</div><div class="bid">${esc(b.awb)}</div>${code128Svg(b.awb)}</div>
    <div class="route"><span>${esc(from.code)}</span><i></i><span>${esc(to.code)}</span><span class="to">${esc(b.dest_country)}, ${esc(b.dest_city || '')}</span></div>
    ${kv('Date', esc(when(b.booked_at)))}
    ${kv('Sender', `<b>${esc(b.shipper)}</b><br><span class="tel">${esc(b.shipper_phone)}</span>`)}
    ${kv('Receiver', `<b>${esc(b.consignee)}</b><br><span class="tel">${esc(b.consignee_phone)}</span><br>${esc([b.dest_city, b.dest_country].filter(Boolean).join(', '))}`)}
    ${kv('Goods', esc(b.contents || '—'))}
    ${inv?.invoice_no ? kv('Invoice', `<span class="num">${esc(inv.invoice_no)}</span>`) : ''}
    <div class="sec"><span>BOXES · ${rows.length}</span><span class="ar">الصناديق</span></div>${boxes}
    <div class="sum"><div>${L('Boxes')}<div class="v num">${rows.length}</div></div><div>${L('Actual')}<div class="v num">${f1(actual)}<small>kg</small></div></div><div class="hot">${L('Charged')}<div class="v num">${esc(+charge.toFixed(2))}<small>kg</small></div></div></div>
    <table class="tot" style="margin-top:2mm">${b.declared_value != null && b.declared_value !== '' ? `<tr><td>Declared value</td><td class="r num">${amt(b.declared_value, cur)} ${esc(cur)}</td></tr>` : ''}
        ${off ? `<tr><td>Charges</td><td class="r num">${amt(gross, cur)} ${esc(cur)}</td></tr><tr><td>Discount</td><td class="r num">- ${amt(off, cur)} ${esc(cur)}</td></tr>` : ''}
        <tr class="gt"><td>TOTAL <span class="ar" style="font-size:9pt">الإجمالي</span></td><td class="r num">${gross ? `${amt(total, cur)} ${esc(cur)}` : '—'}</td></tr></table>
    ${note ? `<div class="note">${L('Note', 'ملاحظة')}<div class="v">${esc(note)}</div></div>` : ''}
    <div class="qr">${qrSvg(trackLink(b.awb), { margin: 0, color: '#000' })}<div><div class="t">Scan to track<span class="ar">امسح للتتبع</span></div><div class="s">Or keep this receipt and quote booking ID <b>${esc(b.awb)}</b>.</div></div></div>
    <div class="thx">Thank you for shipping with Al-Farha Cargo<span class="ar">شكراً لاختياركم الفرحة للشحن</span></div></div></div>`;
}
