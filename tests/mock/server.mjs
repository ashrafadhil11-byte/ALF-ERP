// Local preview: serves ALF-ERP static files + fake /api responses (sample data only). Run: node tests/mock/server.mjs  → http://localhost:5178
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDaybook, mergeDaybooks, DENOMINATIONS } from '../../api/_lib/daybook.js';
// the shipment card's cases, by the last digit of the AWB: 2 no load, 3 boxes moving separately in two loads, 4 sent without a load, 5 delivered, 6 cancelled, 7 on hold with long names
function cardCase(o) {
  const b = o.booking, load = (x) => ({ kind:'mawb', mode:'air', carrier:'Oman Air', flight_no:'WY 0203', departure_date:'2026-11-19', dest_country:'India', origin_branch:'ALFSLL', closed:false, pieces:null, can_open:true, ...x });
  o.loads = [load({ id:1, mawb:'ALF12GR100EGL' })]; o.packed = [{ item:'Tea powder', qty:3 }, { item:'Milk', qty:4 }, { item:'Clothes', qty:12 }];
  if (!o.money.invoice) o.money = { status:'partial', invoice:{ id:7, invoice_no:'INV-ALFSLL-000381', currency:'OMR', total:18.5, paid:10, balance:8.5 } };
  const box = (n, weight, code, status, x = {}) => ({ piece_no:n, weight, status_code:code, status, ...x });
  switch (/^AFC/.test(b.awb) ? b.awb.slice(-1) : '') {
    case '1': b.source = 'alfarhaonline'; b.boxes = [{ weight:5 }, { weight:4.2 }, { weight:3.3 }]; b.pieces = 3; break;
    case '2': o.loads = []; o.packed = []; o.money = { status:'none', invoice:null }; Object.assign(b, { current_status:'Received at Branch', current_status_code:'RECEIVED', current_stage:3, fwd_agent:null, fwd_docket:null, carrier_synced_at:null }); break;
    case '3': o.loads = [load({ id:1, mawb:'910-55500016', pieces:[1, 2] }), load({ id:9, kind:'container', mode:'sea', mawb:'MSKU 482190-4', pieces:[3], can_open:false })]; b.pieces = 3;
      o.pieces = [box(1, 5, 'IN_TRANSIT', 'In-Transit'), box(2, 4.2, 'OUT_FOR_DELIVERY', 'Out for Delivery', { delivery_agent:'DTDC Kochi', delivery_docket:'D-88120' }), box(3, 3.3, 'RECEIVED', 'Received at Branch', { carrier_piece_id:'JD014600012345678901' })]; b.current_stage = 5; b.current_status = 'In-Transit'; break;
    case '4': o.loads = []; Object.assign(b, { current_stage:5, current_status:'In-Transit', package_type:'Sea Freight', delivery_agent:'DTDC Kochi', delivery_docket:'D-88121', carrier_error:'Tracking number not found' }); break;
    case '5': Object.assign(b, { current_stage:8, current_status:'Delivered', current_status_code:'DELIVERED' }); o.money = { status:'paid', invoice:{ id:8, invoice_no:'INV-ALFSLL-000382', currency:'OMR', total:18.5, paid:18.5, balance:0 } }; break;
    case '6': o.loads = []; Object.assign(b, { current_status:'Cancelled', current_status_code:'CANCELLED', current_stage:2 }); break;
    case '7': Object.assign(b, { current_status:'On Hold', current_status_code:'ON_HOLD', shipper:'Mohammed Abdul Rahman Al Balushi Trading and Contracting', consignee:'Sri Venkateswara Lakshmi Narasimha Subramaniam Krishnamurthy', dest_city:'Thiruvananthapuram Rural', consignee_phone:'+91 98434 688140', shipper_phone:'+968 9123 4567',
      consignee_address:'House 12, Third Cross Street, Near Government Higher Secondary School, Payyannur Post Office, Kannur District, Kerala 670307, India', boxes:Array.from({ length:11 }, (_, i) => ({ weight:10 + i })), pieces:11 }); o.packed = ['Tea powder','Milk','Clothes','Shoes','Bed sheets','Kitchen utensils','Toys','Perfume'].map((item, i) => ({ item, qty:i + 1 })); break;
  }
  return o;
}
// The sample data is dated relative to "now". The clock is frozen (same moment as tests/visual/capture.mjs) so
// screenshots repeat exactly; run with MOCK_NOW=real for a live clock, or MOCK_NOW=<ISO time> for another moment.
if (process.env.MOCK_NOW !== 'real') {
    const T = +new Date(process.env.MOCK_NOW || '2026-11-17T07:30:00Z');
    const RealDate = Date;
    globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [T])); } static now() { return T; } };
}
const ROOT = path.resolve(process.argv[2] || fileURLToPath(new URL('../..', import.meta.url))); let role = 'super_admin';
const day = (o) => new Date(Date.now() - o * 864e5).toISOString().slice(0, 10);
const dash = (r) => ({
  scope: r === 'super_admin' ? 'ALL' : 'MCT', generated_at: new Date().toISOString(),
  kpis: { active: 312, today_count: 48, today_kg: 612.5, yesterday_count: 41, month_count: 734, month_kg: 9840, last_month_count: 655, exceptions: 9, pending_inbound: 14, active_consolidations: 6 },
  revenue: r === 'staff' ? undefined : [{ currency: 'OMR', today: 412.75, month: 6120.4 }, { currency: 'INR', today: 18200, month: 254300 }],
  pipeline: [[1,40],[2,22],[3,71],[4,38],[5,64],[6,45],[7,23]].map(([stage,count]) => ({stage,count})),
  exceptions: [{code:'CUSTOMS_HOLD',label:'Customs Hold',count:5},{code:'ON_HOLD',label:'On Hold',count:3},{code:'DELIVERY_FAILED',label:'Delivery Attempt Failed',count:1}],
  branches: r === 'super_admin' ? [['SLL','Salalah HQ',22,341,4520,140,96],['MCT','Muscat',18,262,3610,112,71],['SHR','Sohar',8,131,1710,60,30]].map(([branch_code,branch_name,today,month,month_kg,active,events_today])=>({branch_code,branch_name,branch_status:'Optimal',today,month,month_kg,active,events_today})) : [{branch_code:'MCT',branch_name:'Muscat',branch_status:'Optimal',today:18,month:262,month_kg:3610,active:112,events_today:71}],
  daily: Array.from({length:14},(_,i)=>({day:day(13-i),count:[31,44,38,0,52,47,39,41,55,36,0,49,41,48][i]})),
  latest: Array.from({length:8},(_,i)=>({awb:'AFC-8492'+(10-i),branch_code:['SLL','MCT','SHR'][i%3],booked_at:new Date(Date.now()-i*17*6e4).toISOString(),consignee:['Abdul Rahman','Fathima S.','Mohammed Riyas','Joseph M.','Salim Al-Harthy','Anita K.','Ravi P.','Noor A.'][i],dest_country:['India','Nepal','India','Sri Lanka','UAE','India','Nepal','Pakistan'][i],dest_city:'Kerala',current_status:i==2?'Customs Hold':i==5?'Delivered':'Shipment Booked',current_status_code:i==5?'DELIVERED':'BOOKED'})),
  staff_today: [['Ali',34],['Fathima',27],['Rashid',19],['System',12]].map(([name,updates])=>({name,updates})),
  sla: { delivered_month: 418, avg_days_to_deliver: 6.4, overdue_10d: 7 },
  integrations: r === 'staff' ? [] : [{name:'Al-Farha Online Orders',kind:'order_source',active:true,last_status:'ok',last_sync_at:new Date().toISOString()},{name:'SMSA Express',kind:'carrier',active:true,last_status:'error',last_error:'API key is not set',last_sync_at:new Date().toISOString()},{name:'DHL Express',kind:'carrier',active:false}],
  me: { role: r, branch: 'MCT', name: 'Test User', is_driver: false }
});
const ints = { integrations: [{id:'1',name:'Al-Farha Online Orders',kind:'order_source',adapter:'alfarhaonline',base_url:'https://api-direct.alfarhaonline.com',config:{},active:true,last_status:'ok',last_sync_at:new Date().toISOString(),secret_set:['api_key']},{id:'2',name:'SMSA Express',kind:'carrier',adapter:'smsa',base_url:null,config:{},active:false,secret_set:[]}],
  adapters: [{id:'alfarhaonline',label:'Al-Farha Online (order details)',kinds:['order_source'],secretFields:['api_key'],configFields:['fallback_url']},{id:'generic_rest',label:'Generic REST API',kinds:['other'],secretFields:['header_name','header_value'],configFields:['test_path']},{id:'smsa',label:'SMSA (coming soon)',planned:true,secretFields:['api_key'],configFields:[]}] };
const types = { '.html':'text/html', '.js':'text/javascript', '.svg':'image/svg+xml', '.css':'text/css', '.png':'image/png', '.webmanifest':'application/manifest+json' };
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/__role') { role = u.searchParams.get('r'); return res.end('ok'); }
  const send = (o) => { res.setHeader('Content-Type','application/json'); res.end(JSON.stringify(o)); };
  // ---------- Backups + AI assistant (sample) ----------
  if (u.pathname === '/api/backups') {
    if (req.method === 'POST') return send({ success: true, name: 'alf-erp-2026-11-19-21-40.json.gz', tables: 54, rows: 1287, bytes: 184320 });
    if (u.searchParams.get('download')) return send({ url: '#' });
    return send({ keep: 14, backups: ['19-02-00', '18-02-00', '17-02-00'].map((t, i) => ({ name: `alf-erp-2026-11-${t}.json.gz`, size: 180000 - i * 4000 })) });
  }
  if (u.pathname === '/api/packing') {        // sample packing list (kept while the server runs)
    const P = globalThis.__packing ||= { next: 3, items: [{ id: 1, piece_no: 1, item: 'Clothes', qty: 6 }, { id: 2, piece_no: 1, item: 'Shoes', qty: 2 }] };
    if (req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { const j = JSON.parse(b || '{}');
      if (j.action === 'add') { const same = P.items.find(i => i.piece_no === j.piece_no && i.item.toLowerCase() === String(j.item).toLowerCase());
        if (same) { same.qty += +j.qty || 1; return send({ item: same, merged: true }); }
        const it = { id: ++P.next, piece_no: j.piece_no, item: String(j.item).charAt(0).toUpperCase() + String(j.item).slice(1), qty: +j.qty || 1, value: j.value ?? null }; P.items.push(it); return send({ item: it }); }
      const it = P.items.find(i => i.id === +j.id);
      if (j.action === 'delete') { P.items = P.items.filter(i => i.id !== +j.id); return send({ success: true }); }
      if (it && 'qty' in j) it.qty = +j.qty;
      if (it && 'value' in j) it.value = j.value === '' ? null : +j.value;
      send({ item: it }); }); return; }
    return send({ shipment: { awb: u.searchParams.get('awb'), shipper: 'Abdul Rahman', consignee: 'Fathima S.', dest_city: 'Kochi', dest_country: 'India', pieces: 3, branch_code: 'ALFSLL' },
      boxes: [1, 2, 3], items: P.items, common: ['Clothes', 'Shoes', 'Bags', 'Bed sheets', 'Blankets', 'Kitchen utensils', 'Toys', 'Books', 'Cosmetics', 'Dry food', 'Spices', 'Dates', 'Electronics', 'Perfume'] });
  }
  if (u.pathname === '/api/todos') {          // sample to-do list (kept while the server runs)
    const T = globalThis.__todos ||= [
      { id: 1, title: 'Call the agent about MAWB EAG-01', due_date: new Date(Date.now() - 864e5).toISOString().slice(0, 10), source: 'me', done_at: null, created_at: new Date().toISOString() },
      { id: 2, title: 'Check 311000045 at customs', due_date: new Date().toISOString().slice(0, 10), link: 'shipments.html?awb=311000045', source: 'farah', done_at: null, created_at: new Date().toISOString() },
      { id: 3, title: 'Order more boxes for Sohar', due_date: null, source: 'me', done_at: null, created_at: new Date().toISOString() }];
    if (req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { const j = JSON.parse(b || '{}'); const t = T.find(x => x.id === +j.id);
      if (j.action === 'add') { const n = { id: T.length + 10, title: j.title, due_date: j.due_date || null, source: 'me', done_at: null, created_at: new Date().toISOString() }; T.push(n); return send({ todo: n }); }
      if (t && j.action === 'done') t.done_at = new Date().toISOString();
      if (t && j.action === 'undo') t.done_at = null;
      if (t && j.action === 'delete') T.splice(T.indexOf(t), 1);
      send({ success: true }); }); return; }
    return send({ todos: T });
  }
  if (u.pathname === '/api/assistant') {
    if (req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { const j = JSON.parse(b || '{}');
      const C = globalThis.__chat;
      if (j.action === 'reply' && C) { const last = [...C.M].reverse().find(m => m.thread_id === +j.thread && m.sender_id === 'u1');
        const job = /out for delivery/i.test(last?.body || '');
        const m = { id: C.next(), thread_id: +j.thread, sender_id: null, sender_name: 'Farah', reply_to: null, system: false, created_at: new Date().toISOString(), deleted_at: null,
          body: job ? 'Sure, Test! I got these two ready — please check and tap **Confirm** 👍' : /how do i/i.test(last?.body || '') ? 'Easy! 😊 Tap **+** at the top, choose **Record payment**, scan the AWB, then enter the amount and save.\n[guide:pay]' : 'There are **2 shipments** in customs right now:\n311000001 — Kochi\n311000002 — Delhi',
          ai_actions: job ? [{ id: 'p1', kind: 'status', title: 'Change 2 shipments to "Out for Delivery"', lines: ['311000001 — Ravi, IN (now: Arrived at Destination Hub)', '311000002 — Sam, IN (now: Arrived at Destination Hub)'], state: 'ready' }] : null };
        return setTimeout(() => { C.M.push(m); send({ message: m }); }, 1200); }
      if ((j.action === 'run' || j.action === 'cancel') && C) { const m = C.M.find(x => x.id === +j.message); const a = m?.ai_actions?.find(x => x.id === j.id);
        if (a) { a.state = j.action === 'run' ? 'done' : 'cancelled'; a.result = j.action === 'run' ? 'Done — 2 shipments updated.' : 'Cancelled — nothing was changed.'; }
        return send({ message: { id: m?.id, ai_actions: m?.ai_actions }, ok: true, result: a?.result }); }
      if (/out for delivery/i.test(j.question || '')) return send({ answer: 'I prepared the update — please check it and tap **Confirm**.', tools: ['propose_status_update'],
        actions: [{ id: 'p1', kind: 'status', title: 'Change 2 shipments to "Out for Delivery"', lines: ['311000001 — Ravi, IN (now: Arrived at Destination Hub)', '311000002 — Sam, IN (now: Arrived at Destination Hub)', 'location: Kochi'], payload: { awbs: ['311000001', '311000002'], code: 'OUT_FOR_DELIVERY' } }] });
      send({ answer: 'There are **2 shipments** in customs:\n311000001 — Kochi\n311000002 — Delhi', tools: ['count_shipments', 'find_shipments'] }); }); return; }
    if (u.searchParams.get('ready')) globalThis.__aiReady = u.searchParams.get('ready') === '1';   // ?ready=1 switches the sample assistant on for this run
    return send({ ready: globalThis.__aiReady === true, provider: globalThis.__aiReady ? { name: 'Groq', adapter: 'openai_compat', model: 'openai/gpt-oss-120b' } : null });
  }
  // ---------- Daily summary (sample) ----------
  if (u.pathname === '/api/summary') {
    const day = u.searchParams.get('date') || new Date().toISOString().slice(0, 10);
    const B = (branch, branch_name, x) => ({ day, branch, branch_name, bookings: 0, kg: 0, invoiced: {}, received: {}, expenses: {}, cash_closed: false, delivered: 0, delivery_failed: 0, pickups: 0, pickups_done: 0, pickups_open: 0, exceptions: 0, waiting: { cargo_in: 0, cash_in: 0, payment_requests: 0, materials_in: 0 }, unpaid: {}, unpaid_count: 0, ...x });
    const list = [B('ALFSLL', 'Al-Farha Cargo Salalah', { bookings: 12, kg: 186.5, invoiced: { OMR: 248.4 }, received: { 'OMR cash': 160.2, 'OMR card': 54 }, expenses: { OMR: 12.5 }, cash_closed: true, delivered: 3, pickups: 4, pickups_done: 3, pickups_open: 1, exceptions: 1, unpaid: { OMR: 96.5 }, unpaid_count: 4, waiting: { cargo_in: 1, cash_in: 0, payment_requests: 0, materials_in: 0 } }),
                  B('ALFSNY', 'Al-Farha Cargo Sannayya', { bookings: 7, kg: 92, invoiced: { OMR: 131 }, received: { 'OMR cash': 120 }, delivered: 1, delivery_failed: 1, unpaid: { OMR: 11 }, unpaid_count: 1, waiting: { cargo_in: 0, cash_in: 1, payment_requests: 2, materials_in: 1 } })];
    return send({ day, today: new Date().toISOString().slice(0, 10), branches: list, total: { ...B(null, null, { bookings: 19, kg: 278.5, invoiced: { OMR: 379.4 }, received: { 'OMR cash': 280.2, 'OMR card': 54 }, expenses: { OMR: 12.5 }, delivered: 4, delivery_failed: 1, pickups: 4, pickups_done: 3, pickups_open: 1, exceptions: 1, unpaid: { OMR: 107.5 }, unpaid_count: 5, waiting: { cargo_in: 1, cash_in: 1, payment_requests: 2, materials_in: 1 } }), branches: 2, cash_not_closed: ['ALFSNY'] } });
  }
  // ---------- Pickups (sample) ----------
  if (u.pathname === '/api/pickups') {
    if (req.method === 'POST') return send({ success: true, pickup: { id: 9, pickup_no: 'PKP-ALFSNY-000009', pickup_date: new Date().toISOString().slice(0, 10) } });
    const d0 = new Date().toISOString().slice(0, 10), dm = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
    const P = [
      { id: 1, pickup_no: 'PKP-ALFSNY-000001', branch_code: 'ALFSNY', customer_name: 'Ahmed Al Rawahi', phone: '+968 9123 4567', address: 'Bldg 22, Way 3011, Al Khuwair', city: 'Muscat', pickup_date: d0, slot: 'morning', pieces: 3, weight_kg: 40, dest_country: 'India', status: 'requested', notes: 'Call before coming' },
      { id: 2, pickup_no: 'PKP-ALFSNY-000002', branch_code: 'ALFSNY', customer_name: 'Fathima Rahman', phone: '+968 9555 1212', address: 'Villa 8, Al Mawaleh South', city: 'Seeb', pickup_date: d0, slot: 'afternoon', pieces: 2, status: 'assigned', driver_id: 'u1', driver_name: 'Rafi' },
      { id: 3, pickup_no: 'PKP-ALFSNY-000003', branch_code: 'ALFSNY', customer_name: 'Subash Tamang', phone: '+968 9777 0001', address: 'Ruwi High Street', city: 'Muscat', pickup_date: d0, slot: 'any', pieces: 1, status: 'picked_up', driver_name: 'Rafi', picked_pieces: 1 },
      { id: 4, pickup_no: 'PKP-ALFSNY-000004', branch_code: 'ALFSNY', customer_name: 'Anil Kumar', phone: '+968 9000 0000', address: 'Ghala Industrial', pickup_date: dm, slot: 'evening', status: 'requested' },
      { id: 5, pickup_no: 'PKP-ALFSNY-000005', branch_code: 'ALFSNY', customer_name: 'Mohammed Riyas', phone: '+968 9333 4444', address: 'Darsait', pickup_date: d0, slot: 'morning', status: 'booked', booking_awb: '311000045', driver_name: 'Rafi' }];
    if (u.searchParams.get('id')) return send({ pickup: P.find(x => String(x.id) === u.searchParams.get('id')) || P[2] });
    if (u.searchParams.get('mine')) return send({ pickups: P.filter(x => x.status === 'assigned') });
    return send({ date: u.searchParams.get('date') || d0, pickups: P, drivers: [{ id: 'u1', full_name: 'Rafi' }, { id: 'u9', full_name: 'Salim' }], branches: [{ branch_code: 'ALFSNY', branch_name: 'Al-Farha Cargo Sannayya' }], me: { id: 'u1', is_driver: true, manager: true, branch: 'ALFSNY' } });
  }
  // ---------- Messages (sample chat, kept in memory; the other side answers a moment after you write) ----------
  if (u.pathname === '/api/chat') {
    const realNow = () => new Date(performance.timeOrigin + performance.now()).toISOString();   // chat uses the real clock (replies must be newer than reads)
    const C = globalThis.__chat ||= (() => {
      const P = [{ id: 'u2', name: 'Muhammed Salim', role: 'branch_manager', branch: 'ALFSNY', branch_name: 'Al-Farha Cargo Sannayya' },
                 { id: 'u3', name: 'Fathima Rahman', role: 'staff', branch: 'ALFSLL', branch_name: 'Al-Farha Cargo Salalah' },
                 { id: 'u4', name: 'Rafi Kannur', role: 'staff', branch: 'AFWRSL', branch_name: 'Central Warehouse' },
                 { id: 'u5', name: 'Anitha Joseph', role: 'head_office', branch: null, branch_name: '' }];
      const ago = (m) => new Date(Date.now() - m * 60e3).toISOString();
      let id = 100;
      const msg = (t, from, name, body, m, extra = {}) => ({ id: ++id, thread_id: t, sender_id: from, sender_name: name, body, reply_to: null, system: false, created_at: ago(m), deleted_at: null, ...extra });
      const T = [
        { id: 1, kind: 'direct', title: null, members: ['u1', 'u2'], read: { u1: ago(30), u2: ago(1) } },
        { id: 2, kind: 'group', title: 'Salalah team', members: ['u1', 'u3', 'u4', 'u5'], read: { u1: ago(2000), u3: ago(5), u4: ago(400), u5: ago(5) } },
        { id: 3, kind: 'direct', title: null, members: ['u1', 'u5'], read: { u1: ago(1), u5: ago(1) } },
        { id: 4, kind: 'assistant', title: 'Farah', members: ['u1'], read: { u1: ago(5000) } }];
      const M = [
        msg(4, null, 'Farah', "Good afternoon, Test! 👋 I'm Farah, your assistant here at Al-Farha Cargo.\nAsk me anything — shipments, consolidations, money, stock, pickups, attendance — or tell me what to do (like \"mark 311000045 out for delivery\" or \"send me the daily summary every morning\"). I'll get it ready and you just tap Confirm. 😊", 4000),
        msg(2, 'u1', 'Test User', 'Test User created the group “Salalah team”', 3000, { system: true }),
        msg(2, 'u3', 'Fathima Rahman', 'Container MSKU1234567 closes tomorrow 10:00. Please send the last shipments today.', 2900),
        msg(2, 'u4', 'Rafi Kannur', 'Received 3 boxes of 311000001 at the warehouse ✅', 2890),
        msg(2, 'u5', 'Anitha Joseph', 'Thanks both. Agent bill will be split by weight 👍', 60),
        msg(3, 'u5', 'Anitha Joseph', 'Can you check the Sannayya cash transfer?', 1500),
        msg(3, 'u1', 'Test User', 'Yes, received OMR 85 — short 0.500, noted.', 1490),
        msg(1, 'u2', 'Muhammed Salim', 'Good morning! Sending week 46 cash today.', 300),
        msg(1, 'u1', 'Test User', 'Great, I will confirm when it arrives.', 290),
        msg(1, 'u2', 'Muhammed Salim', 'Bag 22, OMR 85. Also 311000002 has 1 box left here.', 25),
        msg(1, 'u2', 'Muhammed Salim', 'https://example.com/manifest.pdf', 24),
        msg(1, 'u2', 'Muhammed Salim', '📦 Shipment 311000001', 22, { awb: '311000001', card: { awb: '311000001', consignee: 'Fathima S.', dest_city: 'Kochi', dest_country: 'India', current_status: 'Received at Branch', pieces: 2, chargeable_weight: 37 } }),
        msg(1, 'u2', 'Muhammed Salim', '📎 week46-manifest.pdf', 21, { file_name: 'week46-manifest.pdf', file_type: 'application/pdf', file_size: 182000, file_url: 'https://example.com/manifest.pdf' })];
      return { P, T, M, next: () => ++id };
    })();
    const me = 'u1', who = (x) => x === me ? { id: me, name: 'Test User', role: 'super_admin', branch: null } : C.P.find(p => p.id === x);
    const view = (t) => {
      const ms = C.M.filter(m => m.thread_id === t.id), last = ms[ms.length - 1];
      return { id: t.id, kind: t.kind, title: t.title, last_message_at: last ? last.created_at : realNow(), last_message: last?.deleted_at ? '(deleted)' : last?.body, last_sender: last?.sender_name,
        unread: ms.filter(m => m.sender_id !== me && m.created_at > t.read[me] && !m.deleted_at).length, members: t.members.filter(x => x !== me).map(who) };
    };
    const unread = () => C.T.filter(t => t.members.includes(me)).reduce((n, t) => n + view(t).unread, 0);
    if (req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { const j = JSON.parse(b || '{}'); const t = C.T.find(x => x.id === +j.thread);
      if (j.action === 'read' && t) { t.read[me] = realNow(); return send({ success: true }); }
      if (j.action === 'send' && t) {
        const m = { id: C.next(), thread_id: t.id, sender_id: me, sender_name: 'Test User', body: String(j.body), reply_to: j.reply_to || null, system: false, created_at: realNow(), deleted_at: null };
        C.M.push(m); t.read[me] = m.created_at;
        const other = t.members.find(x => x !== me);
        if (t.kind === 'assistant') return send({ success: true, message: m });
        setTimeout(() => { t.read[other] = realNow(); }, 1500);
        setTimeout(() => C.M.push({ id: C.next(), thread_id: t.id, sender_id: other, sender_name: who(other).name, body: ['Noted 👍', 'OK, thanks!', 'Will do.', 'Got it ✅'][C.M.length % 4], reply_to: null, system: false, created_at: realNow(), deleted_at: null }), 3000);
        return send({ success: true, message: m });
      }
      if (j.action === 'delete') { const m = C.M.find(x => x.id === +j.id && x.sender_id === me); if (m) m.deleted_at = realNow(); return send({ success: true }); }
      if (j.action === 'direct') { let t2 = C.T.find(x => x.kind === 'direct' && x.members.includes(j.user_id)); if (!t2) { t2 = { id: C.next(), kind: 'direct', title: null, members: [me, j.user_id], read: { [me]: realNow(), [j.user_id]: realNow() } }; C.T.push(t2); } return send({ success: true, thread: t2.id }); }
      if (j.action === 'group') { const t2 = { id: C.next(), kind: 'group', title: j.title, members: [me, ...j.members], read: Object.fromEntries([me, ...j.members].map(x => [x, realNow()])) }; C.T.push(t2);
        C.M.push({ id: C.next(), thread_id: t2.id, sender_id: me, sender_name: 'Test User', body: `Test User created the group “${j.title}”`, system: true, created_at: realNow() }); return send({ success: true, thread: t2.id }); }
      if (j.action === 'rename' && t) { t.title = j.title; return send({ success: true }); }
      if (j.action === 'add' && t) { t.members.push(...j.members); return send({ success: true }); }
      if (j.action === 'leave' && t) { t.members = t.members.filter(x => x !== me); return send({ success: true }); }
      res.statusCode = 400; send({ error: 'Unknown action.' }); }); return; }
    if (u.searchParams.get('view') === 'unread') return send({ unread: unread() });
    if (u.searchParams.get('view') === 'people') return send({ people: C.P });
    const tid = +u.searchParams.get('thread');
    if (tid) { const t = C.T.find(x => x.id === tid && x.members.includes(me)); if (!t) { res.statusCode = 404; return send({ error: 'Chat not found.' }); }
      const after = +u.searchParams.get('after') || 0;
      const ms = C.M.filter(m => m.thread_id === t.id && m.id > after).map(m => m.deleted_at ? { ...m, body: '' } : m);
      return send({ thread: { id: t.id, kind: t.kind, title: t.title }, more: false, quoted: [], members: t.members.map(x => ({ ...who(x), last_read_at: t.read[x] || new Date(0).toISOString(), typing: x === 'u2' })), messages: ms }); }
    return send({ threads: C.T.filter(t => t.members.includes(me) && (t.kind === 'group' || C.M.some(m => m.thread_id === t.id))).map(view).sort((a, b) => b.last_message_at.localeCompare(a.last_message_at)), unread: unread() });
  }
  // ---------- Main Office (sample data) ----------
  if (u.pathname === '/api/main-office') {
    const tokOk = Boolean(req.headers['x-office-token']);
    const exp = new Date(performance.timeOrigin + performance.now() + 30 * 60e3).toISOString(), T = (h) => new Date(Date.now() - h * 36e5).toISOString(), D = (d) => new Date(Date.now() - d * 864e5).toISOString().slice(0, 10);
    const MO = { branch_code: 'ALFHO', branch_name: 'Al-Farha Main Office', currency: 'OMR' };
    const money = [{ account_code: '1000', name: 'Cash', kind: 'cash', currency: 'OMR', balance: 1240.5 }, { account_code: '1021', name: 'Bank Muscat — current', kind: 'bank', bank_name: 'Bank Muscat', account_no: '0412-118822-001', currency: 'OMR', balance: 18350.75 }, { account_code: '1022', name: 'NBO — savings', kind: 'bank', bank_name: 'National Bank of Oman', account_no: '7781-0021', currency: 'OMR', balance: 5200 }];
    if (req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { const j = JSON.parse(b || '{}');
      if (j.action === 'unlock' || j.action === 'set_pin') return send({ success: true, token: 'mock.' + Date.now(), expires_at: exp });
      if (!tokOk) { res.statusCode = 423; return send({ error: 'Main Office is locked — enter your PIN.' }); }
      const out = { receive: { transfer_no: 'TRF-ALFSNY-000014', difference: +j.received - 85 }, pay_request: { request_no: 'PRQ-ALFTMT-000003', expense_no: 'EXP-ALFTMT-000021' }, pay_bill: { payment_no: 'SPY-ALFSLL-000009', amount: +j.amount },
        expense: { expense_no: 'EXP-ALFHO-000012', ...(j.links ? { linked: j.links.mawb ? { consolidation_id: 22 } : { shares: j.links.awbs.map(a => ({ awb: a })) } } : {}) }, chitty_save: { id: 3 }, chitty_pay: { entry_id: 98, paid: 4500, month: 9, months: 20, still_to_pay: 5500, settled: null }, chitty_win: { entry_id: 97, settled: null }, reserve_move: { entry_id: 99, balance: j.dir === 'out' ? 2500 - j.amount : 2500 + +j.amount }, transfer: { transfer_no: 'TRF-ALFHO-000007', status: j.to_branch !== 'ALFHO' && j.to_account === '1000' ? 'sent' : 'received' }, bank_add: { account_code: '1023' }, pay_agent: { paid: +j.amount, still_owed: 4083.7 - j.amount, currency: 'OMR', payments: (j.alloc || [1, 2]).map((_, i) => ({ payment_no: 'SPY-ALFHO-00000' + (i + 1) })) }, bill_split: { bill_no: 'CST-ALFHO-000003', total: (j.shares || []).reduce((t, x) => t + +x.amount, 0) }, cash_close: { difference: (+j.counted - 1240.5).toFixed(3) }, balance_set: j.account_code === '1030' ? { account_code: '1030', was: 2500, balance: +j.amount, difference: +(+j.amount - 2500).toFixed(3) } : { account_code: j.account_code, was: 18350.75, balance: +j.amount, difference: +(+j.amount - 18350.75).toFixed(3) } }[j.action] || {};
      send({ success: true, ...out }); }); return; }
    const v = u.searchParams.get('view') || 'status';
    if (v === 'status') return send({ access: true, main_office: MO, has_pin: false, locked_until: null, unlocked: tokOk });
    if (!tokOk) { res.statusCode = 423; return send({ error: 'Main Office is locked — enter your PIN.' }); }
    const offices = [{ branch_code: 'ALFSLL', branch_name: 'Al-Farha Cargo Salalah', currency: 'OMR', owes: -420, in_transit: 0 }, { branch_code: 'ALFSNY', branch_name: 'Al-Farha Cargo Sannayya', currency: 'OMR', owes: 35.5, in_transit: 85 }, { branch_code: 'ALFTMT', branch_name: 'Al-Farha Cargo Thumrait', currency: 'OMR', owes: 180, in_transit: 0 }];
    const banks = [{ branch_code: 'ALFHO', account_code: '1021', name: 'Bank Muscat — current' }, { branch_code: 'ALFHO', account_code: '1022', name: 'NBO — savings' }, { branch_code: 'ALFSLL', account_code: '1023', name: 'Bank Dhofar — Salalah' }];
    const branches = [{ branch_code: 'ALFHO', branch_name: 'Al-Farha Main Office', branch_type: 'main_office' }, { branch_code: 'ALFSLL', branch_name: 'Al-Farha Cargo Salalah' }, { branch_code: 'ALFSNY', branch_name: 'Al-Farha Cargo Sannayya' }, { branch_code: 'ALFTMT', branch_name: 'Al-Farha Cargo Thumrait' }];
    if (v === 'overview') return send({ main_office: MO, money, offices, today: { opening: 980, cash_in: 345.5, cash_out: 85, expected: 1240.5, last_closed: D(1) }, pending: { transfers: 1, requests: 2 },
      moves: [['TRF-ALFSLL-000013 from ALFSLL', '1000', 260.5, 0, 2], ['EXP-ALFTMT-000020 paid for ALFTMT · Landlord', '1021', 0, 180, 5], ['TRF-ALFHO-000006', '1000', 0, 85, 8], ['TRF-ALFHO-000006', '1021', 85, 0, 8], ['SPY-ALFSLL-000008 for CST-ALFSLL-000004 (ALFSLL)', '1021', 0, 320, 30]]
        .map(([memo, a, dr, cr, h]) => ({ account_code: a, debit: dr, credit: cr, journal_entries: { entry_date: T(h).slice(0, 10), memo, created_by_name: 'Adhil' } })) });
    if (v === 'approvals') return send({ money,
      transfers: [{ id: 14, transfer_no: 'TRF-ALFSNY-000014', from_branch: 'ALFSNY', from_name: 'Al-Farha Cargo Sannayya', currency: 'OMR', amount: 85, sent_at: T(3), sent_by_name: 'Muhammed Salim', reference: 'Bag 22', notes: 'Week 46 cash', status: 'sent' }],
      requests: [{ id: 3, request_no: 'PRQ-ALFTMT-000003', branch_code: 'ALFTMT', branch_name: 'Al-Farha Cargo Thumrait', account_code: '5200', account_name: 'Rent', currency: 'OMR', amount: 180, payee: 'Landlord', reason: 'December rent', requested_at: T(20), requested_by_name: 'Rashid Ali' },
        { id: 4, request_no: 'PRQ-ALFSNY-000002', branch_code: 'ALFSNY', branch_name: 'Al-Farha Cargo Sannayya', account_code: '5300', account_name: 'Fuel & local transport', currency: 'OMR', amount: 12.5, payee: 'Shell', reason: 'Van fuel', requested_at: T(4), requested_by_name: 'Muhammed Salim' }] });
    if (v === 'bills') return send({ money, bills: [
      { kind: 'cost', id: 11, no: 'CST-AFWRSL-000004', date: D(11), branch_code: 'AFWRSL', branch_name: 'AL FARHA CENTRAL WAREHOUSE SLL', currency: 'OMR', total: 1793.8, owed: 1793.8, supplier_id: 5, supplier: { kind: 'agent', city: 'Muscat', services: ['air', 'sea', 'customs', 'delivery'] }, party: 'EAGLE FRIEGHT', ref: null, about: 'freight · container ALF34GR34EGL' },
      { kind: 'cost', id: 12, no: 'CST-ALFHO-000001', date: D(0), branch_code: 'ALFHO', branch_name: 'Al-Farha Main Office', currency: 'OMR', total: 2289.9, owed: 2289.9, supplier_id: 5, supplier: { kind: 'agent', city: 'Muscat', services: ['air', 'sea', 'customs', 'delivery'] }, party: 'EAGLE FRIEGHT', ref: null, about: 'freight · container ALF35GR35EGL' },
      { kind: 'cost', id: 4, no: 'CST-ALFSLL-000004', date: D(6), branch_code: 'ALFSLL', branch_name: 'Al-Farha Cargo Salalah', currency: 'OMR', total: 640, owed: 320, supplier_id: 2, supplier: { kind: 'agent', city: 'Muscat', services: ['sea', 'customs'] }, party: 'Maersk Agent', ref: 'INV-889', about: 'freight · container MSKU1234567' },
      { kind: 'cost', id: 6, no: 'CST-ALFSNY-000002', date: D(2), branch_code: 'ALFSNY', branch_name: 'Al-Farha Cargo Sannayya', currency: 'OMR', total: 95, owed: 95, supplier_id: 1, party: 'Gulf Express Logistics', ref: null, about: 'trucking · AFC-849232' },
      { kind: 'purchase', id: 9, no: 'PUR-ALFTMT-000003', date: D(1), branch_code: 'ALFTMT', branch_name: 'Al-Farha Cargo Thumrait', currency: 'OMR', total: 42, owed: 42, supplier_id: 3, supplier: { kind: 'supplier', city: 'Muscat', services: ['packing', 'materials'] }, party: 'Muscat Packaging LLC', ref: 'MP-2240', about: 'purchase' }] });
    const WT = { '31216414': 17.7, '32216415': 28.7, '311000041': 12 };
    if (v === 'awb_weights') return send({ rows: (u.searchParams.get('awbs') || '').split(',').filter(a => WT[a]).map(a => ({ awb: a, weight: WT[a] })) });
    const chitties = [{ id: 1, name: 'Muscat Kuri', organiser: 'Abdullah', currency: 'OMR', monthly_amount: 500, months: 20, start_month: '2026-04-01', total: 10000, paid: 4000, months_paid: 8, months_left: 12, still_to_pay: 6000, won_date: null, won_amount: null, settled_at: null, settled_amount: null },
      { id: 2, name: 'Family chitty', organiser: 'Rashid', currency: 'OMR', monthly_amount: 100, months: 10, start_month: '2026-06-01', total: 1000, paid: 700, months_paid: 7, months_left: 3, still_to_pay: 300, won_date: D(40), won_amount: 920, settled_at: null, settled_amount: null }];
    if (v === 'expenses') return send({ chitties, money, branches, categories: [['5000', 'Carrier / agent charges'], ['5010', 'Trucking & local transport'], ['5100', 'Salaries & wages'], ['5200', 'Rent'], ['5300', 'Fuel & local transport'], ['5400', 'Utilities & phone'], ['5900', 'Other expenses']].map(([code, name]) => ({ code, name })),
      expenses: [{ id: 21, expense_no: 'EXP-ALFTMT-000020', expense_date: D(0), branch_code: 'ALFTMT', branch_name: 'Al-Farha Cargo Thumrait', accounts: { name: 'Rent' }, paid_to: 'Landlord', notes: 'November rent', paid_from_account: '1021', currency: 'OMR', amount: 180 },
        { id: 19, expense_no: 'EXP-ALFHO-000011', expense_date: D(2), branch_code: 'ALFHO', branch_name: 'Al-Farha Main Office', accounts: { name: 'Utilities & phone' }, paid_to: 'Omantel', paid_from_account: '1000', currency: 'OMR', amount: 24.75 }] });
    if (v === 'transfers') return send({ money, banks, branches: branches.slice(1),
      transfers: [{ id: 14, transfer_no: 'TRF-ALFSNY-000014', transfer_date: D(0), from_branch: 'ALFSNY', from_name: 'Al-Farha Cargo Sannayya', from_account: '1000', to_branch: 'ALFHO', to_name: 'Al-Farha Main Office', to_account: '1000', currency: 'OMR', amount: 85, status: 'sent', reference: 'Bag 22' },
        { id: 13, transfer_no: 'TRF-ALFSLL-000013', transfer_date: D(0), from_branch: 'ALFSLL', from_name: 'Al-Farha Cargo Salalah', from_account: '1000', to_branch: 'ALFHO', to_name: 'Al-Farha Main Office', to_account: '1000', currency: 'OMR', amount: 262, received_amount: 260.5, status: 'received' },
        { id: 6, transfer_no: 'TRF-ALFHO-000006', transfer_date: D(1), from_branch: 'ALFHO', from_name: 'Al-Farha Main Office', from_account: '1000', to_branch: 'ALFHO', to_name: 'Al-Farha Main Office', to_account: '1021', currency: 'OMR', amount: 85, received_amount: 85, status: 'received', reference: 'Deposit slip 4471' }] });
    if (v === 'accounts') return send({ main_office: MO, branches, can_set_balance: role === 'super_admin', reserve: { account_code: '1030', currency: 'OMR', balance: 2500 }, money, accounts: [
      { branch_code: 'ALFHO', branch_name: 'Al-Farha Main Office', account_code: '1000', name: 'Main Office Cash', kind: 'cash', currency: 'OMR', balance: 1240.5 },
      { branch_code: 'ALFHO', branch_name: 'Al-Farha Main Office', account_code: '1021', name: 'Bank Muscat — current', kind: 'bank', bank_name: 'Bank Muscat', account_no: '0412-118822-001', currency: 'OMR', balance: 18350.75 },
      { branch_code: 'ALFHO', branch_name: 'Al-Farha Main Office', account_code: '1022', name: 'NBO — savings', kind: 'bank', bank_name: 'National Bank of Oman', account_no: '7781-0021', currency: 'OMR', balance: 5200 },
      { branch_code: 'ALFSLL', branch_name: 'Al-Farha Cargo Salalah', account_code: '1023', name: 'Bank Dhofar — Salalah', kind: 'bank', bank_name: 'Bank Dhofar', account_no: '22-881', currency: 'OMR', balance: 640 }] });
    if (v === 'split_options') return send({ branches,
      suppliers: [{ id: 1, name: 'Gulf Express Logistics', kind: 'agent', city: 'Al Mawaleh', services: ['air', 'customs', 'delivery'] }, { id: 2, name: 'Maersk Agent', kind: 'agent', city: 'Muscat', services: ['sea', 'customs'] }, { id: 5, name: 'EAGLE FRIEGHT', kind: 'agent', city: 'Muscat', services: ['air', 'sea', 'customs', 'delivery'] }, { id: 6, name: 'Aramex LLC', kind: 'agent', city: 'Muscat', services: [] }, { id: 7, name: 'Bus Transport', kind: 'agent', city: 'Muscat', services: ['trucking'] }, { id: 8, name: 'DHL Express', kind: 'agent', city: 'Muscat', services: [] }, { id: 3, name: 'Muscat Packaging LLC', kind: 'supplier', city: 'Muscat', services: ['packing', 'materials'] }],
      consolidations: [{ id: 31, kind: 'mawb', mawb: '176-44551234', dest_country: 'IN', closed: true }, { id: 7, kind: 'container', mawb: 'MSKU1234567', dest_country: 'PK', closed: false }] });
    if (v === 'split_preview') { const amt = +u.searchParams.get('amount') || 0, a1 = Math.round(amt * 550) / 1000, a2 = Math.round(amt * 300) / 1000;
      return send({ shares: [{ branch: 'ALFSLL', basis: 55, share: 0.55, amount: a1 }, { branch: 'ALFSNY', basis: 30, share: 0.3, amount: a2 }, { branch: 'ALFHO', basis: 15, share: 0.15, amount: Math.round((amt - a1 - a2) * 1000) / 1000 }] }); }
    if (v === 'statement') return send({ lines: [['Opening balance (manual journal)', 18000, 0, 400], ['TRF-ALFHO-000006', 85, 0, 8], ['SPY-ALFSLL-000008 for CST-ALFSLL-000004 (ALFSLL)', 0, 320, 30], ['EXP-ALFTMT-000020 paid for ALFTMT', 0, 180, 5]]
      .map(([memo, dr, cr, h]) => ({ debit: dr, credit: cr, journal_entries: { entry_date: T(h).slice(0, 10), memo } })) });
    if (v === 'cash') {
      const dt = D(0), at = (h, m) => `${dt}T${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:00Z`, L = (a, dr, cr = 0) => ({ account_code: a, debit: dr, credit: cr });
      const day = { opening: 980, cash_in: 345.5, cash_out: 85, expected: 1240.5, last_closed: D(1) };
      const daybook = buildDaybook(day, [
        { source: 'transfer', source_id: 14, created_at: at(6, 0), created_by_name: 'Adhil', memo: 'TRF-ALFSNY-000014 from ALFSNY', journal_lines: [L('1000', 345.5), L('1160', 0, 345.5)] },
        { source: 'payment', source_id: 2, created_at: at(6, 40), created_by_name: 'Ali', journal_lines: [L('1022', 20), L('1160', 0, 20)] },
        { source: 'expense', source_id: 9, created_at: at(9, 15), created_by_name: 'Adhil', memo: 'EXP-ALFHO-000009', journal_lines: [L('5200', 85), L('1000', 0, 85)] }],
        { payments: { 2: { receipt_no: 'RCT-ALFSLL-000089', customer_name: 'Fathima S.', method: 'card', bank: 'NBO - AKOORTH', branch_code: 'ALFSLL' } },
          expenses: { 9: { expense_no: 'EXP-ALFHO-000009', account_name: 'Rent', paid_to: 'Landlord', notes: 'December' } } });
      return send({ branch: 'ALFHO', branch_name: 'Al-Farha Main Office', date: dt, currency: 'OMR', day, days: [{ currency: 'OMR', ...day, daybook, notes_coins: DENOMINATIONS.OMR }], closings: [{ id: 2, close_date: D(1), expected: 980, counted: 980, difference: 0, closed_by_name: 'Adhil' }], can_reopen: role === 'super_admin' || role === 'head_office' });
    }
  }
  if (u.pathname === '/api/warehouse') {
    const tokOk = Boolean(req.headers['x-warehouse-token']);
    if (req.method === 'POST') { const exp = new Date(performance.timeOrigin + performance.now() + 30 * 60e3).toISOString(); return send({ success: true, token: 'mock.' + Date.now(), expires_at: exp, purchase_no: 'PUR-CWH-000004', request_no: 'SRQ-ALFSLL-000006', total: 7.5 }); }
    const v = u.searchParams.get('view') || 'status';
    if (v === 'status') return send({ access: true, warehouse: 'CWH', warehouse_name: 'Central Warehouse Muscat', currency: 'OMR', has_pin: false, locked_until: null, unlocked: tokOk });
    if (!tokOk) { res.statusCode = 423; return send({ error: 'Warehouse is locked — enter your PIN.' }); }
    const now = Date.now();
    if (v === 'cargo') return send({ cargo: [
      { awb: 'AFC-849241', consignee: 'Fathima S.', dest_city: 'Kochi', dest_country: 'India', current_status: 'Arrived at Origin Hub', boxes_total: 3, boxes: [1, 2, 3], weight: 42.5, cbm: 0.18, since: new Date(now - 5e6).toISOString() },
      { awb: 'AFC-849242', consignee: 'Anil Kumar', dest_city: 'Delhi', dest_country: 'India', current_status: 'Arrived at Origin Hub', boxes_total: 4, boxes: [1, 2], weight: 18, cbm: 0.07, since: new Date(now - 9e6).toISOString() }],
      incoming: [{ manifest_no: 'TR-ALFSLL-00014', from_branch: 'ALFSLL', created_at: new Date(now - 2e6).toISOString(), transfers: [{ status: 'pending', pieces: null, bookings: { awb: 'AFC-849243', pieces: 2 } }] }] });
    if (v === 'requests') return send({ requests: [
      { id: 5, request_no: 'SRQ-ALFSLL-000005', warehouse: 'CWH', branch_code: 'ALFSLL', currency: 'OMR', status: 'requested', lines: [{ product_id: 1, name: 'Carton box large', unit: 'pcs', qty_requested: 40 }, { product_id: 2, name: 'Bubble roll', unit: 'roll', qty_requested: 3 }], total: 0, notes: 'Weekend rush', requested_at: new Date(now - 3600e3).toISOString(), requested_by: 'Fathima Salim' },
      { id: 4, request_no: 'SRQ-ALFSNY-000004', warehouse: 'CWH', branch_code: 'ALFSNY', currency: 'OMR', status: 'dispatched', lines: [{ product_id: 1, name: 'Carton box large', unit: 'pcs', qty_requested: 20, qty_sent: 20, unit_price: 0.75 }], total: 15, requested_at: new Date(now - 2 * 864e5).toISOString(), requested_by: 'Rashid', dispatched_at: new Date(now - 864e5).toISOString() }],
      stock: [{ product_id: 1, qty: 30, sell_price: 0.75 }, { product_id: 2, qty: 12, sell_price: 4.5 }] });
    if (v === 'stock') return send({ currency: 'OMR', branches: [{ branch_code: 'ALFSLL', branch_name: 'Salalah HQ' }, { branch_code: 'ALFSNY', branch_name: 'Sannayya' }], items: [{ id: 1, sku: 'CTN-L', name: 'Carton box large', unit: 'pcs', qty: 30, avg_cost: 0.5, sell_price: 0.75, reorder_level: 50 }, { id: 2, sku: 'BUB-R', name: 'Bubble roll', unit: 'roll', qty: 12, avg_cost: 3.2, sell_price: 4.5, reorder_level: 4 }],
      moves: [{ created_at: new Date(now - 864e5).toISOString(), products: { name: 'Carton box large' }, kind: 'transfer_out', qty: -20, note: 'SRQ-ALFSNY-000004 → ALFSNY', created_by_name: 'Adhil' }, { created_at: new Date(now - 3 * 864e5).toISOString(), products: { name: 'Carton box large' }, kind: 'purchase', qty: 50, note: 'PUR-CWH-000003', created_by_name: 'Adhil' }] });
    if (v === 'purchases') return send({ suppliers: [{ id: 1, name: 'Muscat Packaging LLC' }], purchases: [{ id: 3, purchase_no: 'PUR-CWH-000003', purchase_date: new Date(now - 3 * 864e5).toISOString().slice(0, 10), bill_ref: 'MP-2231', suppliers: { name: 'Muscat Packaging LLC' }, lines: [{ qty: 50, description: 'Carton box large' }], total: 25, balance: 25, currency: 'OMR', status: 'unpaid' }] });
  }
  if (u.pathname === '/api/attendance') {
    if (req.method === 'POST') { globalThis.__ckIn = true; } if (req.method === 'POST') return send({ success: true, record: { check_in: new Date().toISOString(), check_out: new Date().toISOString(), late_min: 7, worked_min: 485 } });
    const v = u.searchParams.get('view') || 'me';
    if (v === 'status') return send({ today: new Date().toISOString().slice(0, 10), timezone: 'Asia/Muscat', record: globalThis.__ckIn ? { check_in: new Date(Date.now() - 3600e3).toISOString(), check_out: null, late_min: 12, worked_min: 0 } : null, shift: { start: '09:00', end: '18:00', grace_min: 10, weekly_off: [5] }, on_leave: null, branch: { code: 'ALFSLL', name: 'Al-Farha Cargo Salalah', has_location: false }, remind: globalThis.__ckIn ? null : 'in' });
    const today = new Date().toISOString().slice(0, 10), ym = today.slice(0, 7);
    const dstr = (d) => `${ym}-${String(d).padStart(2, '0')}`;
    const mk = (d, st, inH, outH, late = 0) => ({ employee_id: 'u1', full_name: 'Muhammed Adhil', branch: 'ALFSLL', work_date: dstr(d), status: st, check_in: inH ? `${dstr(d)}T${inH}:00Z` : null, check_out: outH ? `${dstr(d)}T${outH}:00Z` : null, late_min: late, early_min: 0, overtime_min: 0, worked_min: inH && outH ? 540 : 0, leave_type: st === 'leave' ? 'annual' : null, edited: d === 3 });
    const last = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate(), td = +today.slice(8);
    const days = Array.from({ length: last }, (_, i) => { const d = i + 1, dow = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1, d)).getUTCDay();
      if (dow === 5) return mk(d, 'off'); if (d > td) return mk(d, 'upcoming'); if (d === 4) return mk(d, 'absent'); if (d === 10 || d === 11) return mk(d, 'leave'); if (d % 6 === 0) return mk(d, 'late', '05:22', '14:05', 22); if (d === td) return mk(d, 'present', '04:58', null); return mk(d, 'present', '04:55', '14:02'); });
    if (v === 'me') return send({ today, month: ym, timezone: 'Asia/Muscat', branch: { code: 'ALFSLL', name: 'Al-Farha Cargo Salalah', has_location: true, geofence_m: 200 }, shift: { start: '09:00', end: '18:00', grace_min: 10, weekly_off: [5] }, record: null, days,
      leave: [{ id: 1, from_date: dstr(10), to_date: dstr(11), leave_type: 'annual', days: 2, status: 'approved', decided_by: 'Fathima Salim', reason: 'Family visit' }, { id: 2, from_date: dstr(27), to_date: dstr(28), leave_type: 'sick', days: 2, status: 'pending' }] });
    const team = [{ ...mk(td, 'present', '04:58', null) }, { ...mk(td, 'late', '05:31', null, 31), employee_id: 'e2', full_name: 'Sara Al Balushi' }, { ...mk(td, 'absent'), employee_id: 'e3', full_name: 'Rashid Ali' }, { ...mk(td, 'leave'), employee_id: 'e4', full_name: 'Fathima Salim' }];
    if (v === 'day') return send({ date: today, rows: team });
    if (v === 'report') return send({ from: dstr(1), to: today, rows: days.concat(team), summary: [{ employee_id: 'u1', full_name: 'Muhammed Adhil', branch: 'ALFSLL', present: 11, late: 2, absent: 1, leave: 2, off: 2, late_min: 44, early_min: 15, overtime_min: 60, worked_min: 6900 }, { employee_id: 'e2', full_name: 'Sara Al Balushi', branch: 'ALFSLL', present: 9, late: 5, absent: 0, leave: 0, off: 2, late_min: 140, early_min: 0, overtime_min: 0, worked_min: 6100 }] });
    if (v === 'leave') return send({ rows: [{ id: 2, employee_id: 'e2', full_name: 'Sara Al Balushi', branch_code: 'ALFSLL', from_date: dstr(27), to_date: dstr(28), leave_type: 'sick', days: 2, status: 'pending', reason: 'Doctor appointment' }, { id: 1, employee_id: 'u1', full_name: 'Muhammed Adhil', branch_code: 'ALFSLL', from_date: dstr(10), to_date: dstr(11), leave_type: 'annual', days: 2, status: 'approved', decided_by: 'Fathima Salim' }].filter(r => !u.searchParams.get('status') || r.status === u.searchParams.get('status')) });
    if (v === 'shifts') return send({ rows: [{ id: 'u1', full_name: 'Muhammed Adhil', branch: 'ALFSLL', role: 'super_admin', shift_start: '09:00:00', shift_end: '18:00:00', grace_min: 10, weekly_off: [5] }, { id: 'e2', full_name: 'Sara Al Balushi', branch: 'ALFSLL', role: 'staff', shift_start: '14:00:00', shift_end: '22:00:00', grace_min: 5, weekly_off: [5, 6] }] });
  }
  // branch computers + AI connector (sample)
  if (u.pathname === '/api/attendance' && u.searchParams.get('view') === 'devices') return send({ rows: [{ id: 1, branch: 'ALFSLL', name: 'Front desk PC', created_by_name: 'Muhammed Adhil', created_at: new Date(Date.now() - 3 * 864e5).toISOString(), last_used_at: new Date(Date.now() - 2 * 36e5).toISOString() }] });
  if (u.pathname === '/api/branches') return send({ branches: [{ branch_code: 'ALFSLL', branch_name: 'Al-Farha Cargo Salalah' }, { branch_code: 'ALFSNY', branch_name: 'Al-Farha Cargo Sannayya' }], managers: [] });
  if (u.pathname === '/api/oauth' && u.searchParams.get('step') === 'apps') return send({ url: 'https://alf-erp.vercel.app/api/mcp', apps: [{ id: 1, client_name: 'Claude', created_at: new Date(Date.now() - 864e5).toISOString(), last_used_at: new Date(Date.now() - 6e5).toISOString() }] });
  if (u.pathname === '/api/oauth' && u.searchParams.get('step') === 'client') return send({ client: { client_name: 'ChatGPT', redirect_ok: true } });
  if (u.pathname === '/api/activity') {
    const now = Date.now();
    return send({ page: 0, more: false, from: '', users: [{ id: 'u1', full_name: 'Muhammed Adhil', branch: null }, { id: 'e2', full_name: 'Sara Al Balushi', branch: 'ALFSLL' }], rows: [
      { at: new Date(now - 60e3).toISOString(), user_name: 'Sara Al Balushi', role: 'staff', branch: 'ALFSLL', method: 'POST', route: 'status', action: null, target: '311000041, 311000042', ok: true, status: 200, details: { body: { awbs: ['311000041', '311000042'], code: 'OUTBOUND_HUB' } }, ip: '5.36.1.2', user_agent: 'Mozilla/5.0 (Android)' },
      { at: new Date(now - 5 * 60e3).toISOString(), user_name: 'Sara Al Balushi', role: 'staff', branch: 'ALFSLL', method: 'POST', route: 'warehouse', action: 'unlock', target: null, ok: false, status: 401, error: 'Wrong PIN. 3 tries left.', details: { body: { action: 'unlock', pin: '[hidden]' } } },
      { at: new Date(now - 20 * 60e3).toISOString(), user_name: 'Muhammed Adhil', role: 'super_admin', branch: null, method: 'POST', route: 'accounts', action: 'payment', target: 'INV-ALFSLL-000097', ok: true, status: 200, details: { body: { action: 'payment', amount: 35.5, method: 'cash' } } },
      { at: new Date(now - 3600e3).toISOString(), user_name: 'Muhammed Adhil', role: 'super_admin', branch: null, method: 'PATCH', route: 'users', action: null, target: 'e2', ok: true, status: 200, details: { body: { id: 'e2', is_warehouse: true, warehouse_code: 'CWH' } } },
      { at: new Date(now - 2 * 3600e3).toISOString(), user_name: 'rashid', role: null, branch: null, method: 'POST', route: 'login', action: null, target: 'rashid', ok: false, status: 400, error: 'Invalid login credentials', details: { body: { username: 'rashid', password: '[hidden]' } } }] });
  }
  if (u.pathname === '/api/customers') {
    if (req.method === 'POST') return send({ success: true, balance: 470 });
    if (u.searchParams.get('view') === 'loyalty_settings') return send({ settings: { active: true, earn_rate: { OMR: 1 }, point_value: { OMR: 0.01 }, min_redeem: 100, tiers: [{ name: 'Silver', min: 0, bonus: 0 }, { name: 'Gold', min: 300, bonus: 25 }, { name: 'Platinum', min: 1000, bonus: 50 }], updated_by: 'Adhil' } });
    const contacts = [{ id: 1, name: 'Fathima S.', phone: '+91 98765 43210', whatsapp: '+91 98765 43210', address: 'House 12, MG Road, Payyannur, Kannur', city: 'Kannur', country: 'India', country_code: 'IN', times_used: 6, parts: { house: 'House 12', street: 'MG Road', landmark: 'Near temple', pin: '670307', po: 'Payyannur', state: 'Kerala', city: 'Kannur' } }, { id: 2, name: 'Subash Tamang', phone: '+977 9843468814', city: 'Kathmandu', country: 'Nepal', country_code: 'NP', times_used: 2, parts: {} }];
    const ali = { id: 7, customer_no: 'C000007', name: 'Ali Hassan', phone: '+968 9123 4567', civil_id: '12345678', tags: ['VIP'], blocked: false, branch_code: 'ALFSLL', first_booking_at: '2026-03-02', last_booking_at: new Date().toISOString(), stats: { shipments: 14, kg: 312, last_shipment_at: new Date().toISOString() }, balance: [{ currency: 'OMR', amount: 12.5 }] };
    if (u.searchParams.get('lookup')) return send(String(u.searchParams.get('value')).replace(/\D/g, '').endsWith('91234567') || u.searchParams.get('value') === '12345678' ? { customer: ali, contacts } : { customer: null });
    if (u.searchParams.get('id')) return send({ customer: ali, contacts, merged: [], stats: ali.stats, spent: [{ currency: 'OMR', amount: 420.5 }], balance: ali.balance,
      loyalty: { active: true, balance: 420, year_points: 420, tier: 'Gold', bonus: 25, next_tier: 'Platinum', next_at: 1000, point_value: { OMR: 0.01 }, min_redeem: 100, earn_rate: { OMR: 1 } },
      points: [{ id: 3, kind: 'redeem', points: -150, currency: 'OMR', amount: 1.5, created_at: new Date().toISOString(), invoices: { invoice_no: 'INV-ALFSLL-000096' }, note: 'Paid on INV-ALFSLL-000096' }, { id: 2, kind: 'earn', points: 60, created_at: new Date(Date.now() - 2 * 864e5).toISOString(), invoices: { invoice_no: 'INV-ALFSLL-000097' } }, { id: 1, kind: 'adjust', points: 50, note: 'Welcome gift', created_at: new Date(Date.now() - 30 * 864e5).toISOString() }],
      bookings: [{ awb: '311000041', booked_at: new Date().toISOString(), consignee: 'Fathima S.', dest_city: 'Kannur', dest_country: 'India', pieces: 3, chargeable_weight: 20, current_status: 'Consolidated (MAWB)' }],
      invoices: [{ id: 97, invoice_no: 'INV-ALFSLL-000097', awb: '311000041', issued_at: new Date().toISOString(), currency: 'OMR', total: 48, paid: 35.5, balance: 12.5, status: 'partial' }] });
    return send({ page: 0, more: false, customers: [ali, { id: 8, customer_no: 'C000008', name: 'Sara Al Balushi', phone: '+968 9555 1212', civil_id: null, tags: [], blocked: true, stats: { shipments: 2, kg: 18, last_shipment_at: new Date(Date.now() - 20 * 864e5).toISOString() }, balance: [] }] });
  }
  if (u.pathname === '/api/status' && req.method === 'GET') {
    if (u.searchParams.get('boxes')) { const a = u.searchParams.get('boxes').toUpperCase(), mine = cargoStock().rows.find(r => r.awb === a); if (!mine && a.startsWith('XX')) { res.statusCode = 404; return send({ error:`AWB ${a} not found.` }); } const moving = globalThis.mockTransfers, n = mine?.boxes_total || moving?.held.find(h => h.awb === a)?.boxes_total || +moving?.trips.flatMap(m => m.transfers).find(t => t.bookings.awb === a)?.bookings.pieces || (cargoStock().away[a] || a.endsWith('1') ? 1 : 3);
      return send({ booking: { awb: a, consignee: 'Fathima S.', branch_code: 'ALFSLL' }, boxes: Array.from({ length: n }, (_, i) => ({ piece_no: i + 1, weight: [10, 6, 4][i], l: [50, 40, 30][i], w: 40, h: 30, status: 'Received at Branch' })) }); }
    return send({ statuses: [{ code:'CONSOLIDATED', label:'Consolidated (MAWB)', stage:3, requires:[] }, { code:'DEPARTED_ORIGIN', label:'Departed Origin', stage:4, requires:[] }, { code:'ASSIGNED_TO_AGENT', label:'Assigned Forwarding Agent', stage:3, requires:['agent_docket'] }, { code:'HANDED_TO_AGENT', label:'Handed to Forwarding Agent', stage:4, requires:[] }, { code:'BOOKED', label:'Shipment Booked', stage:1, requires:[] }, { code:'RECEIVED_BRANCH', label:'Received at Branch', stage:2, requires:[] }, { code:'SORTING', label:'Sorting in Progress', stage:3, requires:[] }, { code:'EXPORT_CUSTOMS', label:'Awaiting Export Customs', stage:4, requires:[] }, { code:'IN_TRANSIT', label:'In Transit', stage:5, requires:[] }, { code:'IMPORT_CUSTOMS', label:'Awaiting Import Customs', stage:6, requires:[] }, { code:'OUT_FOR_DELIVERY', label:'Out for Delivery', stage:7, requires:[] }, { code:'DELIVERED', label:'Delivered', stage:8, requires:[] }, { code:'CUSTOMS_HOLD', label:'Customs Hold', is_exception:true, requires:['remark'] }, { code:'ON_HOLD', label:'On Hold', is_exception:true, requires:['remark'] }], agents: [{ id: 1, name: 'Gulf Express Logistics' }, { id: 2, name: 'SMSA' }] });
  }
  if (u.pathname === '/api/consolidation' && req.method === 'GET' && u.searchParams.get('id') === '7') {
    const box = (n, st) => ({ piece_no: n, weight: [10, 6, 4][n - 1], l: [50, 40, 30][n - 1], w: 40, h: 30, status: st });
    return send({ consolidation: { id: 7, mawb: 'MSKU1234567', kind: 'container', container_size: '40HC', carrier: 'Maersk', vessel: 'Maersk Elba', voyage: '245E', bl_no: 'MAEU998877', seal_no: 'S-5521', eta: '2026-12-02', dest_country: 'India', origin_branch: 'ALFHO', origin_name: 'Al-Farha Main Office', main_office: true, closed: false },
      items: [
        { awb: 'AFC-849231', consignee: 'Fathima S.', dest_city: 'Kochi', weight: 20, current_status: 'Consolidated (MAWB)', boxes_in: [1, 2], boxes_total: 3, in_pieces: 2, in_weight: 16, boxes: [box(1, 'Consolidated (MAWB)'), box(2, 'Consolidated (MAWB)'), box(3, 'Received at Branch')] },
        { awb: 'AFC-849232', consignee: 'Anil Kumar', dest_city: 'Kochi', weight: 30, current_status: 'Consolidated (MAWB)', boxes_in: null, boxes_total: 1, in_pieces: 1, in_weight: 30, boxes: [box(1, 'Consolidated (MAWB)')] } ],
      costs: [{ id: 1, bill_no: 'CST-ALFSLL-000001', cost_type: 'freight', description: 'Ocean freight', currency: 'OMR', amount: 100, paid: 60, status: 'partial', bill_ref: 'INV-77', suppliers: { name: 'Maersk Agent' } }, { id: 2, bill_no: 'CST-ALFSLL-000002', cost_type: 'customs', currency: 'OMR', amount: 20, paid: 20, status: 'paid', suppliers: null }],
      branch_shares: [{ branch: 'ALFSLL', name: 'Al-Farha Cargo Salalah', share: 0.3 }, { branch: 'ALFSNY', name: 'Al-Farha Cargo Sannayya', share: 0.7 }],
      allocation: [{ awb: 'AFC-849231', basis: 0.108, share: 0.3, currency: 'OMR', allocated: 36 }, { awb: 'AFC-849232', basis: 0.252, share: 0.7, currency: 'OMR', allocated: 84 }] });
  }
  if (u.pathname === '/api/accounts' && req.method === 'GET' && u.searchParams.get('view') === 'statement') return send({ party: { id: +u.searchParams.get('party'), name: 'Maersk Agent', kind: 'agent', phone: '+968 2400 1111', email: 'ops@agent.example', city: 'Muscat', country: 'Oman' },
    branch: u.searchParams.get('branch') || null, from: u.searchParams.get('from'), to: u.searchParams.get('to'), currencies: [{ currency: 'OMR', opening: 40, billed: 290, paid: 240, closing: 90, oldest_unpaid: '2026-11-18', lines: [
      { date: '2026-11-05', kind: 'bill', ref: 'CST-ALFSLL-000002', their_ref: 'INV-77', branch: 'ALFSLL', what: 'Freight · CONTAINER MSKU1234567', billed: 250, paid: 0, balance: 290 },
      { date: '2026-11-08', kind: 'payment', ref: 'SP-ALFSLL-000004', their_ref: 'TT-1', branch: 'ALFSLL', what: 'Paid · cash for CST-ALFSLL-000002', billed: 0, paid: 200, balance: 90 },
      { date: '2026-11-10', kind: 'bill', ref: 'CST-ALFSNY-000003', their_ref: '', branch: 'ALFSNY', what: 'Customs & clearance · AWB AFC-849232', billed: 40, paid: 0, balance: 130 },
      { date: '2026-11-11', kind: 'payment', ref: 'SP-MO-000001', their_ref: '', branch: 'ALFMO', what: 'Paid · bank for CST-ALFSNY-000003', billed: 0, paid: 40, balance: 90 }] }] });
  if (u.pathname === '/api/accounts' && req.method === 'GET' && ['parties','costs','profit','inventory','requests','internal'].includes(u.searchParams.get('view'))) {
    const v = u.searchParams.get('view');
    if (v === 'parties') return send({ can_set_opening: role === 'super_admin' || role === 'head_office', parties: [{ id: 1, name: 'Maersk Agent', kind: 'agent', contact_person: 'Ravi', phone: '+968 2400 1111', email: 'ops@agent.example', payment_terms_days: 30, services: ['sea', 'customs'], active: true, owed: [{ currency: 'OMR', balance: 40 }], openings: [{ id: 7, bill_no: 'CST-ALFSNY-000001', branch_code: 'ALFSNY', currency: 'OMR', amount: 25, paid: 0, bill_date: '2026-11-30' }] }, { id: 2, name: 'Gulf Packaging', kind: 'supplier', phone: '+968 2400 0000', payment_terms_days: 0, services: ['materials'], active: true, owed: [] }] });
    if (v === 'costs') return send({ bills: [{ id: 1, bill_no: 'CST-ALFSLL-000001', bill_date: '2026-11-16', consolidations: { mawb: 'MSKU1234567', kind: 'container' }, cost_type: 'freight', description: 'Ocean freight', suppliers: { name: 'Maersk Agent' }, currency: 'OMR', amount: 100, balance: 40, status: 'partial', bill_ref: 'INV-77' }, { id: 3, bill_no: 'CST-ALFSLL-000003', bill_date: '2026-11-15', bookings: { awb: 'AFC-849232' }, cost_type: 'trucking', currency: 'OMR', amount: 5, balance: 0, status: 'paid' }], consolidations: [{ id: 7, mawb: 'MSKU1234567', kind: 'container' }, { id: 1, mawb: '176-12345675', kind: 'mawb' }], parties: [{ id: 1, name: 'Maersk Agent', kind: 'agent' }] });
    if (v === 'profit') return send({ rows: [{ awb: 'AFC-849232', branch_code: 'ALFSLL', booked_at: new Date().toISOString(), consignee: 'Anil Kumar', dest_country: 'India', currency: 'OMR', revenue: 150, direct_cost: 5, allocated_cost: 84, profit: 61 }, { awb: 'AFC-849231', branch_code: 'ALFSLL', booked_at: new Date().toISOString(), consignee: 'Fathima S.', dest_country: 'India', currency: 'OMR', revenue: 30, direct_cost: 0, allocated_cost: 36, profit: -6 }] });
    if (v === 'inventory') return send({ branches: [{ branch_code: 'CWH', branch_name: 'Central Warehouse', currency: 'OMR', branch_type: 'warehouse' }, { branch_code: 'ALFSNY', branch_name: 'Sannayya', currency: 'OMR', branch_type: 'branch' }],
      stock: [{ branch_code: 'CWH', product_id: 1, qty: 70, avg_cost: 0.5, reorder_level: 100, products: { name: 'Carton large', unit: 'pcs' } }, { branch_code: 'ALFSNY', product_id: 1, qty: 20, avg_cost: 0.75, reorder_level: 10, products: { name: 'Carton large', unit: 'pcs' } }],
      moves: [{ created_at: new Date().toISOString(), branch_code: 'ALFSNY', products: { name: 'Carton large', unit: 'pcs' }, kind: 'transfer_in', qty: 30, unit_cost: 0.75, note: 'SRQ-ALFSNY-000001 from CWH' }, { created_at: new Date().toISOString(), branch_code: 'CWH', products: { name: 'Carton large', unit: 'pcs' }, kind: 'transfer_out', qty: -30, unit_cost: 0.5, note: 'SRQ-ALFSNY-000001 → ALFSNY' }] });
    if (v === 'requests') return send({ my_branch: null, warehouses: [{ branch_code: 'CWH', branch_name: 'Central Warehouse', currency: 'OMR' }], warehouse_stock: [{ branch_code: 'CWH', product_id: 1, qty: 70, sell_price: 0.75, products: { name: 'Carton large', unit: 'pcs' } }],
      requests: [{ id: 5, request_no: 'SRQ-ALFSNY-000002', warehouse: 'CWH', branch_code: 'ALFSNY', status: 'requested', lines: [{ product_id: 1, name: 'Carton large', qty_requested: 40 }], total: 0, requested_at: new Date().toISOString(), requested_by: 'Mgr' }, { id: 4, request_no: 'SRQ-ALFSNY-000001', warehouse: 'CWH', branch_code: 'ALFSNY', status: 'received', currency: 'OMR', lines: [{ product_id: 1, name: 'Carton large', qty_requested: 40, qty_sent: 30, unit_price: 0.75 }], total: 22.5, requested_at: new Date(Date.now() - 864e5).toISOString() }] });
    if (v === 'internal') return send({ can_set_owed: role === 'super_admin', balances: [{ warehouse: 'CWH', branch_code: 'ALFSNY', currency: 'OMR', owed: 2.5 }], settlements: [
      { settled_at: new Date().toISOString(), warehouse: 'CWH', branch_code: 'ALFSNY', method: 'transfer', kind: 'settle', reference: 'TRF-ALFSNY-000002', currency: 'OMR', amount: 129.3 },
      { settled_at: new Date().toISOString(), warehouse: 'CWH', branch_code: 'ALFSNY', method: 'adjust', kind: 'owed_set', reference: 'Invoices before the ERP', currency: 'OMR', amount: 108.65 },
      { settled_at: new Date().toISOString(), warehouse: 'CWH', branch_code: 'ALFSNY', method: 'bank', kind: 'settle', currency: 'OMR', amount: 20 }] });
  }
  if (u.pathname === '/api/postal-lookup') return import('node:url').then(url => import(url.pathToFileURL(path.join(ROOT,'api/_lib/postal.js')).href)).then(m=>m.lookupPostal(u.searchParams.get('code'),u.searchParams.get('countryCode'))).then(o=>send({...o,count:o.locations.length}));
  if (u.pathname === '/api/delivery') {
    const bk = (awb, i) => ({ awb, consignee: ['Fathima S.','Mohammed Ali','Subash Tamang','Anil Kumar'][i%4], consignee_phone: '+91 98765 4321'+i, receiver_whatsapp: '+91 98765 4321'+i, consignee_address: 'House 12, MG Road, Payyannur', dest_city: ['Kannur','Kochi','Kathmandu','Delhi'][i%4], dest_country: i===2?'Nepal':'India', pieces: 1+i%3, weight: 8+i, amount: i===1?'45':null, payment_method: i===1?'credit':'cash', current_status_code: ['ARRIVED_DEST_HUB','READY_FOR_COLLECTION','DELIVERY_FAILED','IMPORT_CLEARED'][i%4], current_status: ['Arrived at Destination Hub','Available for Pickup at Destination','Delivery Attempt Failed','Import Customs Cleared'][i%4], branch_code: 'ALFKNR' });
    if (req.method === 'POST') { let b=''; req.on('data',c=>b+=c); req.on('end',()=>{ const j=JSON.parse(b||'{}'); send(j.action==='dispatch' ? { success:true, dispatched: j.awbs.length } : j.action==='complete' ? { success:true, awb:j.awb, attempt:1, outcome:j.outcome, review_token: j.outcome==='delivered' ? 'a'.repeat(32) : null } : { success:true }); }); return; }
    if (u.searchParams.get('awb')) return send({ deliveries: [{ attempt:1, mode:'driver', driver_name:'Rashid', status:'failed', failure_reason:'Customer not reachable', assigned_at:new Date(Date.now()-864e5).toISOString(), completed_at:new Date(Date.now()-8e7).toISOString(), completed_by_name:'Rashid' }, { attempt:2, mode:'agent', agent_name:'Blue Dart', agent_ref:'BD77812', status:'delivered', received_by:'Fathima S.', receiver_relation:'Self', completed_at:new Date().toISOString(), completed_by_name:'Ali', pod_photo_url:'/icons/icon-512.png', pod_signature_url:'/icons/icon-192.png', lat:11.87, lng:75.37 }] });
    const out = ['AFC-849210','AFC-849209','AFC-849208'].map((a,i)=>({ id:i+1, awb:a, attempt: i===2?2:1, mode: i===1?'agent':'driver', driver_name: i===1?null:'Rashid Ali', agent_name: i===1?'Blue Dart':null, agent_ref: i===1?'BD77812':null, driver_id: i===0?'u1':'x', assigned_at: new Date().toISOString(), bookings: bk(a,i) }));
    if (u.searchParams.get('mine')) return send({ out: out.filter(d=>d.driver_id==='u1'), reasons: ['Customer not reachable','Wrong / incomplete address','Other'] });
    return send({ ready: ['AFC-849201','AFC-849202','AFC-849203','AFC-849204','AFC-849205'].map(bk), out,
      done: [{ id:9, awb:'AFC-849190', attempt:1, mode:'driver', status:'delivered', driver_name:'Rashid Ali', received_by:'Anil Kumar', completed_at:new Date().toISOString(), pod_photo:'x', pod_signature:'y', bookings:{ consignee:'Anil Kumar', consignee_phone:'+91 9000000000', review_token:'a'.repeat(32), reviewed_at:null } }, { id:10, awb:'AFC-849191', attempt:2, mode:'agent', status:'failed', agent_name:'DTDC', failure_reason:'Customer refused', completed_at:new Date().toISOString(), bookings:{} }],
      drivers: [{ id:'u1', full_name:'Rashid Ali', branch:'ALFKNR' }, { id:'u2', full_name:'Shameer K', branch:'ALFKNR' }],
      reasons: ['Customer not reachable','Customer not available','Wrong / incomplete address','Customer refused','Other'], me: { id:'u1', role, is_driver: true } });
  }
  if (u.pathname === '/api/login') { let b=''; req.on('data',c=>b+=c); req.on('end',()=>{ const j=JSON.parse(b||'{}');   // sample sign-in: any user except "bad"
    if (j.username === 'bad') { res.statusCode = 401; return send({ error: 'Invalid username or password.' }); }
    // the installed app's PIN (sample PIN 482913)
    if (j.action === 'pin_setup') return /^\d{6}$/.test(j.pin || '') ? send({ success: true, device_id: '11111111-2222-3333-4444-555555555555', device_secret: 'mock-secret' }) : (res.statusCode = 400, send({ error: 'The PIN must be 6 digits.' }));
    if (j.action === 'pin_forget') return send({ success: true });
    if (j.action === 'pin') return j.pin === '482913' ? send({ access_token: 'h.eyJzdWIiOiJ1MSJ9.s', user: { id: 'u1' }, role: 'super_admin', name: 'Muhammed Adhil' }) : (res.statusCode = 401, send({ error: 'Wrong PIN. 4 tries left.' }));
    if (j.device) return send({ access_token: 'h.eyJzdWIiOiJ1MSJ9.s', refresh_token: 'rt', user: { id: 'u1' }, role: 'super_admin', name: 'Muhammed Adhil' });
    send({ session: { access_token: 'h.eyJzdWIiOiJ1MSJ9.s', user: { id: 'u1' } }, role: 'super_admin', is_warehouse: false }); }); return; }
  if (u.pathname === '/api/track') {
    if (req.method === 'POST') return send({ success: true, awb: 'AFC-849190' });
    return send({ awb: (u.searchParams.get('awb')||'').toUpperCase(), status: 'Delivered', stage: 8, origin: 'Salalah, Oman', destination: 'Kannur, India', pieces: 2, booked_at: new Date(Date.now()-6*864e5).toISOString(), delivered_at: new Date().toISOString(),
      events: [['Delivered','Kannur',0],['Out for Delivery','Kannur',3],['At Destination Hub','Kochi',30],['Import Cleared','Kochi',50],['In Transit','Dubai',90],['Booked','Salalah',140]].map(([status,location,h])=>({ status, location, at: new Date(Date.now()-h*36e5).toISOString() })),
      review: { done: false, rating: null, can_review: Boolean(u.searchParams.get('r')) } });
  }
  if (u.pathname === '/api/visitors') {     // sample visits, the same every time
    const from = Date.parse(u.searchParams.get('from')), n = Math.round((Date.parse(u.searchParams.get('to')) - from) / 864e5) + 1;
    const days = Array.from({ length: n }, (_, i) => { const v = Math.round(22 + 11 * Math.sin(i / 2.3) + (i * 7) % 9); return { day: new Date(from + i * 864e5).toISOString().slice(0, 10), visits: v, people: Math.round(v * .72) }; });
    const visits = days.reduce((s, d) => s + d.visits, 0), p = Math.round(visits * .41), part = (a) => a.map(([k, f]) => ({ k, n: Math.round(p * f) }));
    return send({ visits, people: p, came_back: Math.round(p * .34), shipments: Math.round(p * .8), missing: 17, staff: 46, since: new Date(from).toISOString(), days,
      hours: Array.from({ length: 24 }, (_, h) => ({ hour: h, visits: Math.round(visits / 40 * Math.max(.1, Math.sin((h - 5) / 6))) })),
      devices: part([['Android phone', .58], ['iPhone', .31], ['Computer', .09], ['iPad', .02]]), countries: part([['OM', .52], ['IN', .33], ['AE', .06], ['BD', .04], ['', .02]]), langs: part([['en', .44], ['ml', .28], ['ar', .14], ['hi', .09], ['bn', .05]]), via: [{ k: 'link', n: Math.round(visits * .7) }, { k: 'typed', n: Math.round(visits * .2) }, { k: 'recent', n: Math.round(visits * .1) }],
      top: [['311000001', 'Fathima S.', 'Kochi, India', 'In-Transit', 14], ['311000003', 'Rahim Uddin', 'Dhaka, Bangladesh', 'Import Customs', 11], ['AFC-849190', 'Mohammed Abdul Rahman Al Balushi', 'Kannur, India', 'Out for Delivery', 8]].map(([awb, consignee, dest, status, v], i) => ({ awb, consignee, dest, status, visits: v, looks: v + 5, people: Math.ceil(v / 4), last_at: new Date(Date.now() - i * 5e6).toISOString() })),
      not_found: [{ awb: '3110O0001', n: 3, last_at: new Date().toISOString() }, { awb: 'ALF', n: 1, last_at: new Date(Date.now() - 9e7).toISOString() }] });
  }
  // phone scanner (api/_routes/scanner.js): pairs + relayed scans in memory
  if (u.pathname === '/api/scanner') {
    const S = globalThis.__scan ||= { pairs: [], scans: [], seq: 0 };
    const pairOf = (id) => S.pairs.find(p => p.id === id && !p.closed);
    if (req.method === 'GET') {
      const v = u.searchParams.get('view');
      if (v === 'waiting') return send({ items: S.pairs.filter(p => !p.closed && Date.now() - p.seen < 90e3).map(p => ({ id: p.id, label: p.label, branch_code: 'ALFSLL', created_at: p.created, joined: !!p.phone })) });
      const p = pairOf(u.searchParams.get('id'));
      if (!p) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: 'This scanner link has ended.' })); }
      if (v === 'pull') { p.seen = Date.now(); const after = +u.searchParams.get('after') || 0; return send({ open: true, phone: !!p.phone, scans: S.scans.filter(x => x.pair === p.id && x.id > after && x.ok === null).map(x => ({ id: x.id, code: x.code })) }); }
      const mine = S.scans.filter(x => x.pair === p.id);
      return send({ open: Date.now() - p.seen < 90e3, label: p.label, count: mine.filter(x => x.ok).length, recent: mine.slice(-5).reverse().map(({ id, code, ok, msg }) => ({ id, code, ok, msg })) });
    }
    let b = ''; req.on('data', c => b += c); req.on('end', () => {
      const j = JSON.parse(b || '{}');
      if (j.action === 'open') { const p = { id: crypto.randomUUID(), label: j.label, created: new Date().toISOString(), seen: Date.now() }; S.pairs.push(p); return send({ id: p.id, label: p.label }); }
      const p = pairOf(j.id);
      if (!p) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: 'This scanner link has ended.' })); }
      if (j.action === 'close') p.closed = true;
      if (j.action === 'join') p.phone = true;
      if (j.action === 'leave') p.phone = false;
      if (j.action === 'scan') { const x = { id: ++S.seq, pair: p.id, code: String(j.code).trim(), ok: null, msg: null }; S.scans.push(x); return send({ scan_id: x.id }); }
      if (j.action === 'answer') { const x = S.scans.find(y => y.id === +j.scan_id); if (x) { x.ok = j.ok; x.msg = j.msg; } }
      send({ success: true });
    });
    return;
  }
  if (u.pathname === '/api/notifications') {
    if (req.method === 'POST') return send({ success: true });
    const t = (m) => new Date(Date.now() - m * 6e4).toISOString();
    return send({ unread: 6, items: [
      { id:'cs-1', kind:'cash', title:'Cash on the way · OMR 85.000 from ALFSNY', body:'TRF-ALFSNY-000014 · Bag 22 · sent by Muhammed Salim · confirm when you count it', at:t(2), href:'main-office.html?tab=approvals', unread:true },
      { id:'pq-1', kind:'request', title:'Payment request · ALFTMT · OMR 180.000', body:'PRQ-ALFTMT-000003 · Landlord · December rent', at:t(3), href:'main-office.html?tab=approvals', unread:true },
      { id:'cr-9', kind:'warn', title:'Main Office confirmed your cash · OMR 84.500', body:'TRF-ALFSNY-000013 · short OMR 0.500 · Adhil', at:t(8), href:'accounts.html?tab=money', unread:true },
      { id:'md-1', kind:'done', title:'ALFSNY received TR-ALFSLL-00011', body:'Ali', at:t(20), href:'consolidation.html?tab=outbound', unread:false },
      { id:'tr-1', kind:'inbound', title:'4 shipments coming from ALFSLL', body:'TR-ALFSLL-00012 · sent by Ali', at:t(4), href:'consolidation.html?tab=inbound', unread:true },
      { id:'ev-1', kind:'exception', title:'Delivery Attempt Failed · AFC-849208', body:'Attempt 1: Customer not reachable · Rashid', at:t(35), href:'shipments.html?awb=AFC-849208', unread:true },
      { id:'ev-2', kind:'review', title:'New review · AFC-849190', body:'5★ • Fast delivery, thank you', at:t(90), href:'shipments.html?awb=AFC-849190', unread:true },
      { id:'cr-1', kind:'carrier', title:'Carrier sync problem · AFC-849170', body:'SMSA Timed out after 8s', at:t(60*26), href:'shipments.html?awb=AFC-849170', unread:false } ] });
  }
  // Loads and Stock share one set of test cargo, kept while the server runs: loads can be made, filled, closed and sent out
  if (u.pathname === '/api/consolidation' && u.searchParams.get('view') === 'match') return send({ bookings: u.searchParams.get('awbs').split(',').flatMap(a => { const x = cargoStock().rows.find(r => r.awb === a) || cargoStock().away[a]; return x ? [{ awb:a, dest_country:x.dest_country, cargo:x.cargo }] : []; }) });
  // /__role?r=ops: Operations staff of Salalah, every branch only after the PIN
  const opsOn = role === 'ops' && Boolean(req.headers['x-ops-token']);
  if (u.pathname === '/api/consolidation' && u.searchParams.get('view') === 'ops_status') return send({ is_operations: role === 'ops', unlocked: opsOn, has_pin: true, locked_until: null });
  if (u.pathname === '/api/consolidation' && !u.searchParams.get('view') && !u.searchParams.get('for')) return mockLoads(req, res, u, send);
  if (u.pathname === '/api/stock') {
    const T = (d) => new Date(Date.now() - d * 864e5).toISOString();
    const S = cargoStock();
    const load = (id) => { const r = S.rows.filter(x => x.load_id === id), c = S.loads.find(x => x.id === id); return r.length && c ? { ...c, whole:true, shipments:r.length, boxes:r.reduce((n,x)=>n+x.boxes.length,0), weight:r.reduce((n,x)=>n+x.weight,0) } : null; };
    const choices = { agents:[{ id:1, name:'Eagle Freight', kind:'agent', city:'Muscat' }], statuses:[['DEPARTED_HUB','Departed Hub'],['EXPORT_CUSTOMS','Awaiting Export Customs'],['HANDED_TO_AGENT','Handed to Forwarding Agent'],['CARRIER_COLLECTED','Collected by Carrier'],['DEPARTED_ORIGIN','Departed Origin'],['IN_TRANSIT','In Transit']].map(([code,label])=>({ code,label })) };
    if (req.method === 'POST') { let b=''; req.on('data',c=>b+=c); req.on('end',()=>{ const j=JSON.parse(b||'{}');
      if (j.action === 'still_here') { S.rows.forEach(r => { if (j.awbs.includes(r.awb)) r.seen_at = T(0); }); return send({ success:true, checked:j.awbs.length }); }
      if (j.action === 'put_back') { const s = S.sent.find(x => x.id === j.id), i = s.items.find(x => x.awb === j.awb); i.back_at = T(0); const now = S.rows.find(r => r.awb === j.awb); if (now) now.boxes = [...now.boxes, ...i.pieces].sort(); else S.rows.unshift({ ...i.row, boxes:i.pieces }); return send({ success:true, awb:j.awb, boxes:i.pieces.length }); }
      if (j.kind === 'agent' && !j.docket && !j.dockets) { res.statusCode = 400; return send({ error:`Enter the docket number for ${j.items?.[0]?.awb || 'AFC-849231'}.` }); }
      const items = j.load ? S.rows.filter(r => r.load_id === j.load).map(r => ({ awb:r.awb, pieces:r.boxes })) : j.items, name = choices.statuses.find(s => s.code === j.code)?.label;
      S.sent.unshift({ id:S.sent.length + 1, branch_code:j.branch, kind:j.kind, agent:j.agent || null, mawb:load(j.load)?.mawb || null, out_at:j.at || T(0), created_by_name:'Ali', items:items.map(i => { const r = S.rows.find(x => x.awb === i.awb); return { awb:i.awb, consignee:r.consignee, pieces:i.pieces, back_at:null, current_status:name || r.current_status, row:{ ...r } }; }) });
      items.forEach(i => { const r = S.rows.find(x => x.awb === i.awb); r.boxes = r.boxes.filter(n => !i.pieces.includes(n)); }); S.rows = S.rows.filter(r => r.boxes.length);
      send({ success:true, id:S.sent[0].id, awbs:items.map(i => i.awb), shipments:items.length, boxes:items.reduce((n,i)=>n+i.pieces.length,0) }); }); return; }
    if (u.searchParams.get('view') === 'sent') { const f = u.searchParams.get('find'); return send({ sent:S.sent.map(s => ({ ...s, items:s.items.filter(i => !f || i.awb === f) })).filter(s => s.items.length) }); }
    if (u.searchParams.get('load')) return send({ load:load(+u.searchParams.get('load')), ...choices });
    const all = role === 'ops' ? opsOn && u.searchParams.get('for') === 'load' : role !== 'staff', at = role === 'ops' && !all ? 'ALFSLL' : u.searchParams.get('branch') || (role === 'staff' ? 'ALFSLL' : 'ALL');
    return send({ branch:at, can_switch: all, branches:[['ALFSLL','Al-Farha Cargo Salalah'],['ALFSNY','Al-Farha Cargo Sannayya'],['AFWRSL','AL FARHA CENTRAL WAREHOUSE SLL']].map(([branch_code,branch_name])=>({ branch_code,branch_name })), rows:at === 'ALL' ? S.rows : S.rows.filter(r => r.branch === at), loads:S.loads.map(l => load(l.id)).filter(Boolean), ...choices });
  }
  if (u.pathname === '/api/transfers') {
    // remembers what was sent and received until the server stops
    const branches = [{branch_code:'ALFSLL',branch_name:'Al-Farha Cargo Salalah',is_hub:true},{branch_code:'ALFSNY',branch_name:'Al-Farha Cargo Sannayya'},{branch_code:'AFWRSL',branch_name:'AL FARHA CENTRAL WAREHOUSE SLL'},{branch_code:'ALFKOC',branch_name:'Al-Farha Cargo Kochi',is_hub:true}];
    const ago = ms => new Date(Date.now() - ms).toISOString();
    const T = globalThis.mockTransfers ||= (() => {
      const names = ['Fathima S.','Mohammed Ali','Subash Tamang','Anil Kumar','Meera Krishnan Unnithan Nair','Ravi Patel','Salma B.','Bikash Gurung'], places = [['Kannur','India'],['Kochi','India'],['Kathmandu','Nepal'],['Delhi','India'],['Thiruvananthapuram','India'],['Ahmedabad','India'],['Dubai','United Arab Emirates'],['Pokhara','Nepal']];
      const held = names.map((consignee, i) => ({ awb:`AFC-84922${i+1}`, consignee, dest_city:places[i][0], dest_country:places[i][1], pieces:i===3?2:1+i%4, boxes:i===3?[3,4]:Array.from({length:1+i%4},(_,k)=>k+1), boxes_total:1+i%4, weight:5+i*3.4, booked_at:ago(864e5 * [2,1,6,16,23,4,0,9][i] + 36e5), current_status:i===5?'Ready for Export':'Received at Branch' }));
      held.forEach(h => { const r = cargoStock().rows.find(x => x.awb === h.awb); if (r && h.boxes.length === h.boxes_total) { h.boxes_total = h.pieces = r.boxes_total; h.boxes = Array.from({ length:r.boxes_total }, (_, k) => k + 1); } });
      const t = (awb, consignee, pieces, extra = {}) => ({ status:'pending', bookings:{ awb, consignee, pieces, weight:6 }, ...extra });
      return { held, next:14, trips:[
        { id:12, manifest_no:'TR-ALFSLL-00012', from_branch:'ALFSLL', to_branch:'ALFSNY', status:'partial', vehicle:'Van 12', driver:'Rafi', seal_no:'S-889', created_at:ago(26e6), transfers:[t('AFC-849301','Fathima S.',1,{status:'received'}), t('AFC-849302','Vinod Nair',1), t('AFC-849303','Biju Thomas',3), t('AFC-849304','Haseena K.',3,{pieces:[1,2]})] },
        { id:13, manifest_no:'TR-ALFKOC-00013', from_branch:'ALFKOC', to_branch:'ALFSNY', status:'in_transit', vehicle:'Truck 4', driver:'Shafi', created_at:ago(3e6), transfers:[t('AFC-849311','Joseph P.',1), t('AFC-849313','Sunitha Pillai',3)] },
        { id:11, manifest_no:'TR-ALFSNY-00011', from_branch:'ALFSNY', to_branch:'ALFSLL', status:'received', created_at:ago(864e5), transfers:[t('AFC-849401','Nisar',1,{status:'received'}), t('AFC-849402','Omar',2,{status:'received'})] },
        { id:10, manifest_no:'TR-ALFSNY-00010', from_branch:'ALFSNY', to_branch:'AFWRSL', status:'in_transit', created_at:ago(7e6), transfers:[t('AFC-849403','Asha',1), t('AFC-849404','Latha',2), t('AFC-849405','Rajan',1)] }] };
    })();
    if (req.method === 'POST') { let b=''; req.on('data',c=>b+=c); req.on('end',()=>{ const j=JSON.parse(b||'{}');
      if (j.action === 'outbound') {
        const id = T.next++, m = { id, manifest_no:`TR-${j.branch}-000${id}`, from_branch:j.branch, to_branch:j.to_branch, status:'in_transit', vehicle:j.vehicle, driver:j.driver, seal_no:j.seal, created_at:ago(0), transfers:[] };
        j.awbs.forEach(a => { const h = T.held.find(x => x.awb === a); if (!h) return; const go = j.pieces?.[a] || h.boxes; m.transfers.push({ status:'pending', pieces:go.length < h.boxes_total ? go : null, bookings:{ awb:a, consignee:h.consignee, dest_city:h.dest_city, dest_country:h.dest_country, pieces:h.boxes_total, weight:h.weight } }); const stay = h.boxes.filter(n => !go.includes(n)); h.weight = h.weight * stay.length / h.boxes.length; h.boxes = stay; h.pieces = stay.length; });
        T.held = T.held.filter(h => h.boxes.length); T.trips.unshift(m); return send({ success:true, id, manifest_no:m.manifest_no, count:j.awbs.length });
      }
      send({ success:true, results:j.awbs.map(a => { for (const m of T.trips) { const t = m.transfers.find(x => x.bookings.awb === a); if (!t) continue; if (m.to_branch !== j.branch) return { awb:a, result:'wrong_branch', to_branch:m.to_branch }; if (t.status === 'received') return { awb:a, result:'already_here' };
        const sent = t.pieces || Array.from({ length:+t.bookings.pieces }, (_, i) => i + 1), miss = j.pieces?.[a] ? sent.filter(n => !j.pieces[a].includes(n)) : []; t.status = 'received'; if (miss.length) t.missing_pieces = miss; m.status = m.transfers.every(x => x.status === 'received') ? 'received' : 'partial'; return miss.length ? { awb:a, result:'received_short', missing:miss } : { awb:a, result:'received' }; } return { awb:a, result:a.startsWith('XX') ? 'not_found' : 'not_expected' }; }) }); }); return; }
    if (u.searchParams.get('id')) { const m = T.trips.find(x => x.id === +u.searchParams.get('id')) || T.trips[0]; return send({ manifest:{ ...m, created_by_name:'Ali' }, items:m.transfers.map(t => ({ ...t, bookings:{ shipper:'Abdul Rahman', dest_city:'Kannur', dest_country:'India', ...t.bookings } })) }); }
    const branch = u.searchParams.get('branch') || 'ALFSNY';
    return send({ branch, can_switch: role !== 'staff', branches, held:branch === 'ALFSNY' ? T.held : [], incoming:T.trips.filter(m => m.to_branch === branch && m.status !== 'received').sort((a, b) => a.created_at.localeCompare(b.created_at)), outgoing:T.trips.filter(m => m.from_branch === branch) });
  }
  if (u.pathname === '/api/consolidation' && u.searchParams.get('view') === 'plan_options') return send({
    branches: [{ branch_code: 'ALFSLL', branch_name: 'Al-Farha Cargo Salalah', shipments: 5 }, { branch_code: 'ALFSNY', branch_name: 'Al-Farha Cargo Sannayya', shipments: 3 }, { branch_code: 'AFWRSL', branch_name: 'Central Warehouse', shipments: 0 }],
    destinations: [{ dest: 'India', shipments: 8, kg: 612.4 }, { dest: 'Nepal', shipments: 2, kg: 48 }] });
  if (u.pathname === '/api/consolidation' && u.searchParams.get('view') === 'plan') {
    const max = +u.searchParams.get('max_kg') || 399;
    const c = (awb, d, kg, n, at, rcv, extra = {}) => ({ awb, booked_at: `2026-11-${d}T08:00:00Z`, weight: kg, boxes: Array.from({ length: n }, (_, i) => i + 1), boxes_total: n, at_branches: [at], consignee: rcv, boxes_elsewhere: 0, ...extra });
    const all = [c('311000041', '20', 96.5, 4, 'ALFSLL', 'Fathima S.'), c('311000042', '21', 140, 5, 'ALFSNY', 'Ravi Kumar'), c('311000043', '22', 182, 6, 'ALFSLL', 'Anu Joseph'),
      c('311000044', '23', 62.3, 2, 'ALFSLL', 'Sam Mathew'), c('311000045', '24', 410, 9, 'ALFSNY', 'Big Move Ltd'), c('311000046', '24', 33, 3, 'ALFSLL', 'Rafi K', { boxes_elsewhere: 1 }), c('311000047', '25', 48.6, 2, 'ALFSNY', 'Meera')];
    const picked = [], waiting = [], too_heavy = [], split = []; let used = 0;
    for (const x of all) { if (x.boxes_elsewhere) split.push({ ...x, reason: '1 more box not here — kept together' }); else if (x.weight > max) too_heavy.push({ ...x, reason: `${x.weight} kg alone is over the ${max} kg limit` }); else if (used + x.weight <= max) { picked.push(x); used += x.weight; } else waiting.push({ ...x, reason: `does not fit — ${Math.round((max - used) * 100) / 100} kg left` }); }
    return send({ dest: u.searchParams.get('dest'), branches: [], max_kg: max, total_kg: Math.round(used * 100) / 100, free_kg: Math.round((max - used) * 100) / 100, shipments: picked.length, boxes: picked.reduce((s, x) => s + x.boxes.length, 0), picked, waiting, too_heavy, split });
  }
  if (u.pathname === '/api/accounts' && req.method === 'GET' && ['quote','booking_options','pricing','materials','purchases'].includes(u.searchParams.get('view'))) {
    const v = u.searchParams.get('view');
    if (v === 'quote') {
      if (u.searchParams.get('dest') !== 'IN') return send({ quote: null, missing: ['General'], message: 'No rate set for this destination. Type the freight price.' });
      let boxes = []; try { boxes = JSON.parse(u.searchParams.get('boxes') || '[]'); } catch (e) {}
      const g = {}; boxes.forEach(b => { (g[b.commodity || 'GEN'] ||= []).push(b); });
      const lines = Object.entries(g).map(([c, l]) => { const kg = Math.max(l.reduce((s,b)=>s+(+b.weight||0),0), l.reduce((s,b)=>s+(+b.l||0)*(+b.w||0)*(+b.h||0)/5000,0)); const rate = c === 'ELEC' ? 2.5 : ({ 'Door to Port': 1.6, Express: 2.4 })[u.searchParams.get('service')] || 1.8; return { commodity: c, description: `Freight${u.searchParams.get('service') ? ' · ' + u.searchParams.get('service') : ''}${c==='ELEC'?' · Electronics':''} (${Math.round(kg*100)/100} kg × ${rate})`, amount: Math.round(Math.max(5, kg*rate)*1000)/1000 }; });
      return send({ quote: { amount: lines.reduce((s,l)=>s+l.amount,0), currency:'OMR', lines, unmatched:0 }, missing: [] });
    }
    if (v === 'booking_options') return send({
      service_prices: u.searchParams.get('dest') === 'IN' ? Object.fromEntries(['1','2'].map(c => [c, ['Door to Door','Door to Port','Express','Economy','Document'].map(service => ({ service, text: `${({ 'Door to Port': '1.600', Express: '2.400' })[service] || '1.800'} a kg`, own: service === 'Express' || service === 'Door to Port' }))])) : null,
      packages: [{ id:1, name:'TV up to 55"', price:45, includes:'Wooden box, customs duty, freight', dest_country_code:'IN' }, { id:2, name:'Washing machine', price:60, includes:'Packing, customs, freight', dest_country_code:'*' }],
      charges: [{ id:1, name:'Handling', basis:'per_box', price:2, cargo_type_code:'1', dest_country_code:'*', auto_add:true }, { id:3, name:'Handling', basis:'per_box', price:2.5, cargo_type_code:'2', dest_country_code:'*', auto_add:true }, { id:2, name:'Documentation', basis:'per_shipment', price:1, cargo_type_code:'*', dest_country_code:'*', auto_add:false }, { id:4, name:'Insurance', basis:'per_shipment', price:1.5, cargo_type_code:'1', dest_country_code:'*', auto_add:false }],
      materials: [{ product_id:1, name:'Carton box — large', unit:'pcs', price:1.2, qty:186 }, { product_id:2, name:'Bubble roll', unit:'m', price:0.2, qty:null }],
      commodities: [{ code:'GEN', name:'General' }, { code:'ELEC', name:'Electronics' }, { code:'DOC', name:'Documents' }] });
    if (v === 'pricing') return send({
      destinations:[{country_code:'IN',country_name:'India'},{country_code:'NP',country_name:'Nepal'}], cargo_types:[{code:'1',name:'Air'},{code:'2',name:'Sea'}],
      commodities:[{code:'GEN',name:'General',active:true},{code:'ELEC',name:'Electronics',active:true}],
      cards:[{ id:1, branch_code:'ALFSLL', dest_country_code:'IN', cargo_type_code:'1', commodity:'*', service_type:'*', method:'per_kg', currency:'OMR', rate:1.8, min_charge:5, bands:[], sizes:[], active:true },
             { id:7, branch_code:'ALFSLL', dest_country_code:'IN', cargo_type_code:'1', commodity:'*', service_type:'Express', method:'per_kg', currency:'OMR', rate:2.4, min_charge:5, bands:[], sizes:[], active:true },
             { id:4, branch_code:'ALFSLL', dest_country_code:'IN', cargo_type_code:'1', commodity:'ELEC', method:'per_kg', currency:'OMR', rate:2.5, min_charge:5, bands:[], sizes:[], active:true },
             { id:5, branch_code:'ALFSLL', dest_country_code:'IN', cargo_type_code:'2', commodity:'*', method:'per_cbm', currency:'OMR', rate:120, min_charge:0, bands:[], sizes:[], active:true },
             { id:6, branch_code:'ALFSLL', dest_country_code:'*', cargo_type_code:'*', commodity:'*', method:'box_size', currency:'OMR', rate:0, min_charge:0, bands:[], sizes:[{name:'Small',l:40,w:30,h:30,price:8},{name:'Medium',l:60,w:40,h:40,price:15}], active:true }],
      packages:[{ id:1, branch_code:'ALFSLL', dest_country_code:'IN', name:'TV up to 55"', price:45, includes:'Wooden box, customs duty, freight', active:true }],
      charges:[{ id:1, branch_code:'ALFSLL', name:'Handling', basis:'per_box', price:0.5, active:true }, { id:2, branch_code:'ALFSLL', name:'Documentation', basis:'per_shipment', price:1, active:true }] });
    if (v === 'materials') return send({ branch: u.searchParams.get('branch'), currency:'OMR',
      suppliers:[{ id:1, name:'Gulf Packaging', phone:'+968 2400 0000', active:true }],
      products:[{ id:1, sku:'CTN-L', name:'Carton box — large', unit:'pcs', track_stock:true, active:true, sell_price:1.2, avg_cost:0.5, qty:186, reorder_level:50 },
                { id:3, sku:'CTN-S', name:'Carton box — small', unit:'pcs', track_stock:true, active:true, sell_price:0.6, avg_cost:0.25, qty:12, reorder_level:40 },
                { id:2, sku:'BUB', name:'Bubble roll', unit:'m', track_stock:false, active:true, sell_price:0.2, avg_cost:0, qty:0, reorder_level:0 },
                { id:4, sku:'TAPE', name:'Packing tape', unit:'roll', track_stock:false, active:true, sell_price:0, avg_cost:0, qty:0, reorder_level:0 }],
      carton_sales:[{ id:2, sale_no:'CTN-ALFSLL-000002', currency:'OMR', total:4.8, created_at:new Date().toISOString(), created_by_name:'Ali', lines:[{ description:'Carton box — large', qty:4, rate:1.2 }] },
        { id:1, sale_no:'CTN-ALFSLL-000001', currency:'OMR', total:1.2, void:true, void_reason:'entered twice', created_at:new Date(Date.now()-864e5).toISOString(), created_by_name:'Ali', lines:[{ description:'Carton box — large', qty:1, rate:1.2 }] }],
      moves:[{ created_at:new Date().toISOString(), products:{name:'Carton box — large'}, kind:'sale', qty:-3, note:'INV-ALFSLL-000098' }, { created_at:new Date(Date.now()-864e5).toISOString(), products:{name:'Carton box — large'}, kind:'purchase', qty:100, note:'PUR-ALFSLL-000004' }] });
    if (v === 'purchases') return send({ suppliers:[{ id:1, name:'Gulf Packaging', active:true }], owed:[{ supplier_id:1, currency:'OMR', balance:30 }],
      purchases:[{ id:4, purchase_no:'PUR-ALFSLL-000004', purchase_date:new Date().toISOString().slice(0,10), suppliers:{name:'Gulf Packaging'}, bill_ref:'B-77', lines:[{qty:100,description:'Carton box — large'},{qty:1,description:'Bubble roll'}], currency:'OMR', total:60, paid:30, balance:30, status:'partial' }] });
  }
  if (u.pathname === '/pos') { res.statusCode = 302; res.setHeader('Location', '/app/till'); return res.end(); }
  // ---------- POS tablets (sample: one tablet at a time) ----------
  if (u.pathname === '/api/pos') {
    const P = globalThis.__pos ||= { code: null, token: null, tablets: [], staff: [{ id: 1, name: 'Aisha' }, { id: 2, name: 'Salim' }], n: 2 };
    const bad = (error, s = 400, x = {}) => { res.statusCode = s; return send({ error, ...x }); };
    const mine = (String(req.headers.cookie || '').match(/alf_pos=([^;]+)/) || [])[1], tab = P.tablets.find(t => t.token === mine);
    if (req.method === 'GET') {
      if (u.searchParams.get('view') === 'manage') return send({ branch: 'ALFSLL', name: 'Al-Farha Cargo Salalah', tablets: P.tablets.map(({ token, ...t }) => t), staff: P.staff });
      if (!tab) return send({ status: mine && mine === P.token ? 'waiting' : 'removed' });
      return send({ status: 'active', tablet: tab.name, staff: P.staff, branch: 'ALFSLL', name: 'Al-Farha Cargo Salalah', address: 'Al Saada St, Salalah, Dhofar', phone: '+968 2320 0000', currency: 'OMR', accounts: [{ account_code: '1022', name: 'NBO - AKOORTH', pos: true, main_office: true }], products: [{ id: 1, name: 'Carton box — large', unit: 'pcs', sell_price: 1.2, track_stock: true, qty: 186 }, { id: 2, name: 'Carton box — small', unit: 'pcs', sell_price: 0.6, track_stock: true, qty: 12 }] });
    }
    let s = ''; req.on('data', c => s += c); req.on('end', () => {
      const j = JSON.parse(s || '{}'), now = new Date().toISOString();
      if (j.action === 'start') { P.token = Math.random().toString(16).slice(2).padEnd(64, '0'); P.code = String(Math.floor(Math.random() * 1e6)).padStart(6, '0'); res.setHeader('Set-Cookie', `alf_pos=${P.token}; Path=/api/pos; HttpOnly; Secure; SameSite=Strict`); return send({ code: P.code, expires_at: new Date(Date.now() + 6e5).toISOString() }); }
      if (j.action === 'sale') { if (!tab) return bad('This tablet is not active any more. Ask your manager for a new code.', 403, { removed: true }); const t = j.lines.reduce((x, l) => x + l.qty * l.rate, 0); P.last = j; return send(j.kind === 'invoice' ? { success: true, invoice_no: `INV-ALFSLL-000${++P.n + 200}`, total: t, payment: { receipt_no: 'RCT-ALFSLL-000091' } } : { success: true, sale_no: `CTN-ALFSLL-00000${++P.n}`, total: t }); }
      if (j.action === 'lookup') return P.code && String(j.code).replace(/\D/g, '') === P.code ? send({ device: 'Android tablet · Chrome', place: 'Salalah, OM', minutes: 0, same_network: false }) : bad('That code is wrong or has expired. Check the tablet.');
      if (j.action === 'activate') { if (!P.code || String(j.code).replace(/\D/g, '') !== P.code) return bad('That code is wrong or has expired. Check the tablet.'); P.tablets.unshift({ id: `t${++P.n}`, name: j.name || 'POS tablet', token: P.token, activated_at: now, activated_by: 'Test User', last_seen_at: null }); P.code = P.token = null; return send({ success: true, name: P.tablets[0].name, branch_name: 'Al-Farha Cargo Salalah' }); }
      if (j.action === 'remove') P.tablets = P.tablets.filter(t => t.id !== j.id);
      if (j.action === 'staff_add') P.staff.push({ id: ++P.n, name: j.name.trim() });
      if (j.action === 'staff_remove') P.staff = P.staff.filter(x => x.id !== j.id);
      send({ success: true });
    });
    return;
  }
  if (u.pathname === '/api/accounts' && req.method === 'GET' && u.searchParams.get('view') === 'counter_sale') return send({ branch: 'ALFSLL', name: 'Al-Farha Cargo Salalah', address: 'Al Saada St, Salalah, Dhofar', phone: '+968 2320 0000', currency: 'OMR', ...(role === 'staff' ? {} : { branches: [{ code: 'ALFSLL', name: 'Al-Farha Cargo Salalah' }, { code: 'ALFSNY', name: 'Al-Farha Cargo Sannayya' }] }), products: [
    { id: 1, name: 'Carton box — large', unit: 'pcs', sell_price: 1.2, track_stock: true, qty: 186 }, { id: 2, name: 'Carton box — small', unit: 'pcs', sell_price: 0.6, track_stock: true, qty: 12 }] });
  if (u.pathname === '/api/accounts' && req.method === 'GET' && u.searchParams.get('view') === 'money') {
    const b = u.searchParams.get('branch') || 'ALFSNY', T = (h) => new Date(Date.now() - h * 36e5).toISOString();
    return send({ branch: b, main_office: { branch_code: 'ALFHO', branch_name: 'Al-Farha Main Office', currency: 'OMR' },
      materials_drawer: b === 'ALFSLL',
      money_moves: b === 'ALFSNY',
      warehouse: b === 'ALFSNY' ? { code: 'AFWRSL', owed: 129.3, on_the_way: 0, left: 129.3 } : null,
      money: [{ account_code: '1000', name: 'Cash', kind: 'cash', currency: 'OMR', balance: 214.25 }, ...(b === 'ALFSLL' ? [{ account_code: '1001', name: 'Cash — packing materials', kind: 'cash', currency: 'OMR', balance: 16.75 }, { account_code: '1023', name: 'Bank Dhofar — Salalah', kind: 'bank', currency: 'OMR', balance: 640 }] : [])],
      office: { branch_code: b, owes: 35.5, in_transit: 85, currency: 'OMR' },
      destinations: [{ account_code: '1000', name: 'Main Office Cash' }, { account_code: '1021', name: 'Bank Muscat — current (Bank Muscat)' }],
      categories: [['5200', 'Rent'], ['5300', 'Fuel & local transport'], ['5400', 'Utilities & phone'], ['5900', 'Other expenses']].map(([code, name]) => ({ code, name })),
      transfers: [{ id: 14, transfer_no: `TRF-${b}-000014`, transfer_date: T(3).slice(0, 10), from_branch: b, from_account: '1000', to_branch: 'ALFHO', to_account: '1000', currency: 'OMR', amount: 85, status: 'sent', reference: 'Bag 22' },
        { id: 15, transfer_no: 'TRF-ALFHO-000008', transfer_date: T(1).slice(0, 10), from_branch: 'ALFHO', from_account: '1000', to_branch: b, to_account: '1000', currency: 'OMR', amount: 50, status: 'sent', sent_by_name: 'Adhil' },
        { id: 9, transfer_no: `TRF-${b}-000009`, transfer_date: T(170).slice(0, 10), from_branch: b, from_account: '1000', to_branch: 'ALFHO', to_account: '1021', currency: 'OMR', amount: 300, received_amount: 300, status: 'received' }],
      requests: [{ id: 4, request_no: `PRQ-${b}-000002`, requested_at: T(4), requested_by_name: 'Muhammed Salim', accounts: { name: 'Fuel & local transport' }, payee: 'Shell', reason: 'Van fuel', currency: 'OMR', amount: 12.5, status: 'requested' },
        { id: 2, request_no: `PRQ-${b}-000001`, requested_at: T(90), requested_by_name: 'Muhammed Salim', accounts: { name: 'Utilities & phone' }, payee: 'Omantel', reason: 'Internet', currency: 'OMR', amount: 23, status: 'paid', decided_by_name: 'Adhil' }] });
  }
  if (u.pathname === '/api/accounts') {
    const v = u.searchParams.get('view') || 'overview', T = (d) => new Date(Date.now() - d * 864e5).toISOString();
    if (req.method === 'POST') { let b=''; req.on('data',c=>b+=c); req.on('end',()=>{ const j=JSON.parse(b||'{}');
      if (j.action==='carton_sale') { const t = j.lines.reduce((s,l)=>s+l.qty*l.rate,0); if (j.awb==='999') { res.statusCode = 400; return send({ error:'999 is not in the ERP yet. Add the order first, or leave the AWB empty.' }); } return send(j.awb ? { success:true, awb:j.awb, invoice_no:'INV-ALFSLL-000381', currency:'OMR', total:t } : { success:true, id:3, sale_no:'CTN-ALFSLL-000003', currency:'OMR', total:t }); }
      if (j.action==='carton_void') return send({ success:true });
      if (j.action==='invoice') return send({ success:true, id:101, invoice_no:'INV-ALFSLL-000101', total:(j.lines||[]).reduce((s,l)=>s+l.qty*l.rate,0), payment: j.pay_method==='credit'?null:{ receipt_no:'RCT-ALFSLL-000090' } });
      if (j.action==='payment') return send({ success:true, receipt_no:'RCT-ALFSLL-000091', amount:+j.amount, currency:'OMR' });
      if (j.action==='expense') return send({ success:true, expense_no:'EXP-ALFSLL-000012', ...(j.links ? { linked: j.links.mawb ? { consolidation_id: 22 } : { shares: j.links.awbs.map(a => ({ awb: a })) } } : {}) });
      if (j.action==='cash_move') return send({ success:true, transfer_no:'TRF-'+(j.branch||'ALFSNY')+'-000017', status:'received' });
      if (j.action==='supplier_opening') return send({ success:true, id:8, bill_no:'CST-'+j.branch+'-000002', amount:+j.amount, currency:'OMR', was:25 });
      if (j.action==='internal_owed_set') return send({ success:true, id:2, was:2.5, owed:+j.owed, difference:+j.owed-2.5 });
      if (j.action==='cash_send') return send({ success:true, transfer_no:'TRF-'+(j.branch||'ALFSNY')+'-000016', status: j.to_account==='1000' ? 'sent' : 'received' });
      if (j.action==='pay_request') return send({ success:true, request_no:'PRQ-'+(j.branch||'ALFSNY')+'-000003' });
      if (j.action==='cash_close') return send({ success:true, difference: (+j.counted - 41.25).toFixed(3), cargo: +(+j.counted - 16.75).toFixed(3), materials: 16.75 });
      if (j.action==='cash_reopen') { if (!(role === 'super_admin' || role === 'head_office')) { res.statusCode=403; return send({ error:'Only an admin can reopen a cash closing.' }); } return send({ success:true, reopened:2, date:j.date, difference_undone:-1.25 }); }
      if (j.action==='cash_send_split') return send({ success:true, cargo: +j.cargo ? { transfer_no:'TRF-'+j.branch+'-000016' } : null, materials: +j.materials ? { transfer_no:'TRF-'+j.branch+'-000017' } : null });
      if (j.action==='journal') { const d=(j.lines||[]).reduce((s,l)=>s+(+l.debit||0)-(+l.credit||0),0); if (Math.abs(d)>0.0005) { res.statusCode=400; return send({ error:'Journal does not balance.' }); } }
      send({ success:true }); }); return; }
    const branches = [{branch_code:'ALFSLL',branch_name:'Salalah HQ',currency:'OMR'},{branch_code:'ALFSNY',branch_name:'Sannayya',currency:'OMR'},{branch_code:'ALFKNR',branch_name:'Kannur',currency:'INR'}];
    const full = role === 'super_admin' || role === 'head_office';
    if (v === 'pay_accounts') return send({ accounts: [{ account_code:'1021', name:'BANK MUSCAT - AKOORTH', bank_name:'BANK MUSCAT', pos:false, main_office:true }, { account_code:'1022', name:'NBO - AKOORTH', bank_name:'NATIONAL BANK OF OMAN (NBO)', pos:true, main_office:true }] });
    if (v === 'quote') return send({ quote: { amount: +(Math.max(5, (+u.searchParams.get('kg')||0) * 1.8)).toFixed(3), currency:'OMR', detail: `${u.searchParams.get('kg')} kg × 1.8` } });
    if (v === 'overview') return send({ full, role, my_branch: full ? null : 'ALFSLL', branch: null, from: T(15).slice(0,10), to: T(0).slice(0,10), branches,
      currencies: [ { currency:'OMR', invoiced:1842.5, collected:1590.25, cash:920.5, card:480.75, bank:189, expenses:412.3, receivable:252.25, overdue:48, income:1842.5, cost:412.3, profit:1430.2 },
                    { currency:'INR', invoiced:184500, collected:162000, cash:98000, card:44000, bank:20000, expenses:38200, receivable:22500, overdue:0, income:184500, cost:38200, profit:146300 } ] });
    const inv = [['INV-ALFSLL-000098','311000041','Abdul Rahman','+968 9123 4567',21.6,21.6,'paid','cash',0],['INV-ALFSLL-000097','312000040','Fathima S.','+968 9555 1212',48,20,'partial','credit',2],['INV-ALFSLL-000096','NP11000012','Subash Tamang','+968 9777 0001',12.5,0,'unpaid','pay_on_delivery',3],['INV-ALFSLL-000095','311000038','Anil Kumar','+968 9000 0000',30,0,'void','cash',5]]
      .map(([n,a,c,p,t,pd,s,terms,d],i)=>({ id:98-i, invoice_no:n, branch_code:'ALFSLL', awb:a, customer_name:c, customer_phone:p, currency:'OMR', total:t, paid:pd, balance:(t-pd), status:s, terms, issued_at:T(d), due_date: terms==='credit'?T(-28).slice(0,10):null }));
    if (v === 'invoices') return send({ invoices: inv });
    if (v === 'invoice') { const i = inv.find(x=>String(x.id)===u.searchParams.get('id')) || inv[1]; return send({ invoice: { ...i, lines:[{description:`Freight ${i.awb} to India · 12 kg`, qty:1, rate:i.total, amount:i.total}], subtotal:i.total, tax_rate:0, tax:0 }, discounts: globalThis.__disc || [], payments: i.paid ? [{ receipt_no:'RCT-ALFSLL-000080', method:'cash', received_at:T(1), amount:i.paid }] : [], branch:{ branch_name:'Al-Farha Cargo Salalah', address:'Al Saada St, Salalah', phone_number:'+968 23290000' }, points_used: [], loyalty: { active: true, balance: 420, year_points: 420, tier: 'Gold', bonus: 25, next_tier: 'Platinum', next_at: 1000, point_value: { OMR: 0.01 }, min_redeem: 100, earn_rate: { OMR: 1 } } }); }
    if (v === 'payments') return send({ payments: [{ id:1, receipt_no:'RCT-ALFSLL-000090', invoices:{ invoice_no:'INV-ALFSLL-000098', awb:'311000041' }, customer_name:'Abdul Rahman', method:'cash', received_at:T(0), received_by_name:'Ali', currency:'OMR', amount:21.6 }, { id:2, receipt_no:'RCT-ALFSLL-000089', invoices:{ invoice_no:'INV-ALFSLL-000097' }, customer_name:'Fathima S.', method:'card', reference:'POS 7781', received_at:T(1), currency:'OMR', amount:20, void:false }, { id:3, receipt_no:'RCT-ALFSLL-000088', invoices:null, customer_name:'Walk-in', method:'cash', received_at:T(2), currency:'OMR', amount:5, void:true, void_reason:'entered twice' }] });
    if (v === 'awb_weights') { const W = { '31216414': 17.7, '32216415': 28.7, '311000041': 12 }; return send({ rows: (u.searchParams.get('awbs') || '').split(',').filter(a => W[a]).map(a => ({ awb: a, weight: W[a] })) }); }
    const cats = [['5000','Carrier / agent charges'],['5300','Fuel & local transport'],['5500','Office & packing supplies'],['5900','Other expenses']].map(([code,name])=>({code,name}));
    if (v === 'expenses') return send({ categories: cats, expenses: [{ id:1, expense_no:'EXP-ALFSLL-000011', expense_date:T(0).slice(0,10), account_code:'5300', accounts:{name:'Fuel & local transport'}, paid_to:'Shell', method:'cash', currency:'OMR', amount:8.5 }, { id:2, expense_no:'EXP-ALFSLL-000010', expense_date:T(2).slice(0,10), account_code:'5000', accounts:{name:'Carrier / agent charges'}, paid_to:'SMSA Express', notes:'MAWB 176-12345675', method:'bank', currency:'OMR', amount:212 }] });
    if (v === 'balances') return send({ customers: [{ customer_name:'Fathima S.', customer_phone:'+968 9555 1212', currency:'OMR', balance:28, overdue:0, invoices:[inv[1]] }, { customer_name:'Subash Tamang', customer_phone:'+968 9777 0001', currency:'OMR', balance:12.5, overdue:12.5, invoices:[inv[2]] }] });
    if (v === 'cash') {
      const dt = u.searchParams.get('date'), at = (h, m) => `${dt}T${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:00Z`;
      const day = { opening:15, cash_in:34.75, cash_out:8.5, expected:41.25, last_closed:T(1).slice(0,10) };
      const L = (a, dr, cr = 0) => ({ account_code:a, debit:dr, credit:cr });
      const entries = [
        { source:'payment', source_id:1, created_at:at(5,10), created_by_name:'Ali', journal_lines:[L('1000',21.6), L('1100',0,21.6)] },
        { source:'payment', source_id:2, created_at:at(6,40), created_by_name:'Ali', journal_lines:[L('2060',20), L('1100',0,20)] },
        { source:'expense', source_id:7, created_at:at(8,5), created_by_name:'Ali', memo:'EXP-ALFSLL-000012', journal_lines:[L('5300',8.5), L('1000',0,8.5)] },
        { source:'payment', source_id:3, created_at:at(10,20), created_by_name:'Ali', journal_lines:[L('1000',13.15), L('1100',0,13.15)] } ];
      // Salalah keeps packing materials cash apart: the packing part of each cash receipt moved 1000 -> 1001
      const split = u.searchParams.get('branch') === 'ALFSLL';
      if (split) entries.push({ source:'payment', source_id:1, created_at:at(5,10), journal_lines:[L('1001',3.6), L('1000',0,3.6)] }, { source:'payment', source_id:3, created_at:at(10,20), journal_lines:[L('1001',13.15), L('1000',0,13.15)] });
      const refs = {
        payments: { 1:{ receipt_no:'RCT-ALFSLL-000088', customer_name:'Abdul Rahman', invoice_id:98 }, 2:{ receipt_no:'RCT-ALFSLL-000089', customer_name:'Fathima S.', invoice_id:97, method:'card', bank:'NBO - AKOORTH' }, 3:{ receipt_no:'RCT-ALFSLL-000090', customer_name:'Walk-in', invoice_id:101 } },
        invoices: { 98:{ invoice_no:'INV-ALFSLL-000098', lines:[{ kind:'freight', amount:18 }, { kind:'material', amount:3.6 }] }, 97:{ invoice_no:'INV-ALFSLL-000097', lines:[{ kind:'freight', amount:48 }] }, 101:{ invoice_no:'INV-ALFSLL-000101', lines:[{ kind:'material', amount:13.15 }] } },
        expenses: { 7:{ expense_no:'EXP-ALFSLL-000012', account_name:'Fuel & local transport', paid_to:'Shell', notes:'Van fuel' } } };
      const daybook = split ? mergeDaybooks(buildDaybook({ ...day, expected: 24.5 }, entries, refs), buildDaybook({ opening: 0, expected: 16.75 }, entries, refs, 'materials')) : buildDaybook(day, entries, refs);
      return send({ branch: u.searchParams.get('branch'), branch_name:'Salalah HQ', date: dt, materials_drawer: split, days: [{ currency:'OMR', ...day, daybook, notes_coins: DENOMINATIONS.OMR }],
        closings: [{ close_date:T(1).slice(0,10), currency:'OMR', expected:15.2, counted:15, difference:-0.2, closed_by_name:'Ali', denominations:{ '10':1, '5':1 } }] });
    }
    if (v === 'rates') return send({ destinations:[{country_code:'IN',country_name:'India'},{country_code:'NP',country_name:'Nepal'}], cargo_types:[{code:'1',name:'Air'},{code:'2',name:'Sea'}],
      cards:[{ id:1, branch_code:'ALFSLL', dest_country_code:'IN', cargo_type_code:'1', method:'per_kg', currency:'OMR', rate:1.8, min_charge:5, bands:[], active:true },{ id:2, branch_code:'ALFSLL', dest_country_code:'IN', cargo_type_code:'2', method:'vol_band', currency:'OMR', rate:0, min_charge:0, bands:[{upto:25,price:18},{upto:50,price:30}], extra_per_kg:0.55, active:true },{ id:3, branch_code:'ALFSLL', dest_country_code:'*', cargo_type_code:'*', method:'per_box', currency:'OMR', rate:15, min_charge:0, bands:[], active:true }] });
    const acc = [['1000','Cash on hand','asset'],['1010','Card / POS clearing','asset'],['1020','Bank','asset'],['1100','Accounts receivable','asset'],['2100','Tax payable','liability'],['3000',"Owner's equity",'equity'],['3900','Cash over / short','equity'],['4000','Freight income','income'],['5000','Carrier / agent charges','expense'],['5300','Fuel & local transport','expense']].map(([code,name,type])=>({code,name,type,active:true}));
    if (v === 'ledger') { const L=(cur,code,name,type,d,c)=>({currency:cur,account_code:code,name,type,debit:d,credit:c});
      const rows=[L('OMR','1000','Cash on hand','asset',920.5,421),L('OMR','1010','Card / POS clearing','asset',480.75,0),L('OMR','1020','Bank','asset',189,212),L('OMR','1100','Accounts receivable','asset',1842.5,1590.25),L('OMR','3000',"Owner's equity",'equity',0,200),L('OMR','4000','Freight income','income',0,1842.5),L('OMR','5000','Carrier / agent charges','expense',212,0),L('OMR','5300','Fuel & local transport','expense',200.3,0),L('OMR','3900','Cash over / short','equity',0.2,0)];
      const tb=rows.slice(); const d=tb.reduce((s,r)=>s+r.debit,0), c=tb.reduce((s,r)=>s+r.credit,0); tb.push(L('OMR','1000','Cash on hand','asset', Math.max(0,c-d), Math.max(0,d-c)));
      return send({ from:T(15).slice(0,10), to:T(0).slice(0,10), branch:null, period: rows, to_date: tb, accounts: acc }); }
    if (v === 'journal') return send({ accounts: acc, entries: [{ id:41, entry_date:T(0).slice(0,10), branch_code:'ALFSLL', currency:'OMR', source:'invoice', memo:'INV-ALFSLL-000098 · 311000041', created_by_name:'Ali', journal_lines:[{account_code:'1100',debit:21.6,credit:0},{account_code:'4000',debit:0,credit:21.6}] }, { id:42, entry_date:T(0).slice(0,10), branch_code:'ALFSLL', currency:'OMR', source:'payment', memo:'RCT-ALFSLL-000090 for INV-ALFSLL-000098', created_by_name:'Ali', journal_lines:[{account_code:'1000',debit:21.6,credit:0},{account_code:'1100',debit:0,credit:21.6}] }] });
    return send({});
  }
  if (u.pathname === '/api/dashboard') return send(dash(role));
  if (u.pathname === '/api/dashboard-layout') return send({ config: null });
  if (u.pathname === '/api/agents') {
    const AG = globalThis.__agents ||= [['RAPIDPOST','Rapid Post',null,null,3],['DPWORLD','DP World','17track','DP WORLD',6],['RAGHU','Raghu','manual',null,15],['SHREE','Shree','manual',null,14]].map(([key,name,method,carrier_name,open]) => ({ key, name, kind:'delivery', method, carrier_name, open }));
    const find = u.searchParams.get('find'), key = u.searchParams.get('key');
    if (find) return send({ couriers: [[101302,'DP WORLD','logistics.dpworld.com'],[100712,'Eagle Post','rapid-post.com'],[100347,'SHREE TIRUPATI COURIER','shreetirupaticourier.net'],[100357,'Shree Maruti Courier','shreemaruticourier.com'],[100530,'ShreeAnjani','shreeanjanicourier.com']].filter(c => (c[1] + c[2]).toLowerCase().includes(find.toLowerCase().split(' ')[0])).map(([code,name,site]) => ({ code, name, site, exact: name.toLowerCase() === find.toLowerCase() })) });
    if (key) { const a = AG.find(x => x.key === key); return send({ agent: a, open: a.open, sample: { awb:'311000041', docket: key === 'RAGHU' ? '311000041' : 'RP1846831584' } }); }
    if (req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { const j = JSON.parse(b), a = AG.find(x => x.key === j.key); Object.assign(a, { method: j.method, carrier_name: j.carrier_code ? 'Eagle Post' : null }); send({ success: true, agent: a }); }); return; }
    return send({ agents: AG });
  }
  if (u.pathname === '/api/integrations') return send(ints);
  const PT = globalThis.__types ||= ['Parcel', 'Document', 'Air Freight', 'Sea Freight', 'Freight'].map((name, i) => ({ id: i + 1, name, active: name !== 'Freight' }));
  if (u.pathname === '/api/codes' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { const j = JSON.parse(b);
    if (j.type !== 'package') return send({ success: true });
    if (PT.some(t => t.id !== j.id && t.name.toLowerCase() === j.name.trim().toLowerCase())) { res.statusCode = 400; return send({ error: `“${j.name}” is already in the list (it may be hidden).` }); }
    const item = { id: j.id || PT.length + 1, name: j.name.trim(), active: j.active !== false }, i = PT.findIndex(t => t.id === item.id);
    if (i < 0) PT.push(item); else PT[i] = item; send({ success: true, item }); }); return; }
  if (u.pathname === '/api/codes') return send(req.method==='GET' ? { package_types: PT, destinations: [['AE','United Arab Emirates','2'],['IN','India','3'],['SA','Saudi Arabia','4'],['PK','Pakistan','5'],['BD','Bangladesh','6'],['LK','Sri Lanka','7'],['PH','Philippines','8'],['EG','Egypt','9']].map(([country_code,country_name,code])=>({country_code,country_name,code,active:true})), cargo_types: [['1','Air'],['2','Sea'],['3','Road']].map(([code,name],i)=>({code,name,active:true,sort:(i+1)*10})) } : { success: true });
  if (u.pathname === '/api/create-user') return send({ success: true, user: { id: 'n1' } });
  if (u.pathname === '/api/users') return send(req.method==='GET' ? { users: [
     {id:'1',full_name:'Muhammed Adhil',username:'ashrafadhil',role:'super_admin',branch:null,contact_number:'+968 9309',recovery_email:'owner@example.com',active:true,is_driver:false,last_sign_in_at:new Date().toISOString(),email_confirmed:true,is_me:true},
     {id:'2',full_name:'Fathima Salim',username:'fathima',role:'branch_manager',branch:'MCT',contact_number:'+968 9111',recovery_email:'f@example.com',active:true,is_driver:false,last_sign_in_at:new Date(Date.now()-864e5*3).toISOString(),email_confirmed:true},
     {id:'3',full_name:'Rashid Ali',username:'rashid',role:'staff',branch:'SLL',contact_number:'+968 9222',recovery_email:'r@example.com',active:true,is_driver:true,last_sign_in_at:null,email_confirmed:false},
     {id:'4',full_name:'Old Staff',username:'old',role:'staff',branch:'SHR',recovery_email:'o@example.com',active:false,is_driver:false,email_confirmed:true}], me:{id:'1',role:'super_admin'} } : { success: true, message: 'Password reset link sent.' });
  if (u.pathname === '/api/carrier-sync') return send({ found: 3, checked: 2, updated: 2, moved: 1, skipped: 1, errors: [] });
  if (u.pathname === '/api/status' && req.method === 'GET') return send({ statuses: [
    {code:'BOOKED',label:'Shipment Booked',stage:1,is_exception:false,requires:[]},{code:'RECEIVED_BRANCH',label:'Received at Branch',stage:2,is_exception:false,requires:[]},
    {code:'SORTING',label:'Sorting in Progress',stage:3,is_exception:false,requires:[]},{code:'HANDED_TO_AGENT',label:'Handed to Forwarding Agent',stage:4,is_exception:false,requires:['agent_docket']},
    {code:'DELIVERED',label:'Delivered',stage:8,is_exception:false,requires:[]},{code:'DEPARTED_HUB',label:'Departed Hub',stage:3,is_exception:false,requires:[]},{code:'EXPORT_CUSTOMS',label:'Awaiting Export Customs',stage:4,is_exception:false,requires:[]},{code:'IN_TRANSIT',label:'In Transit',stage:5,is_exception:false,requires:[]},{code:'IMPORT_CUSTOMS',label:'Awaiting Import Customs',stage:6,is_exception:false,requires:[]},{code:'CUSTOMS_HOLD',label:'Customs Hold',stage:null,is_exception:true,requires:['remark']},{code:'ON_HOLD',label:'On Hold',stage:null,is_exception:true,requires:['remark']}] });
  if (u.pathname === '/api/status') { let x = ''; req.on('data', c => x += c); req.on('end', () => send({ success: true, updated: 2, status: 'Assigned Delivery Agent', new_agents: /rapid post/i.test(x) ? [{ key:'RAPIDPOST', name:'Rapid Post', kind:'delivery' }] : [] })); return; }
  // a MAWB number is not a shipment (Update status then looks it up as a load)
  if (u.pathname === '/api/bookings' && /^176-/.test(u.searchParams.get('awb') || '')) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: `Shipment ${u.searchParams.get('awb')} not found.` })); }
  // online signature (kept while the server runs): waiting once sent; GET /__sign?awb=… signs it as the shipper would
  const esignOf = (a) => (globalThis.__esign || {})[a] || { state: 'none' };
  if (u.pathname === '/__sign') { const a = u.searchParams.get('awb'); (globalThis.__esign ||= {})[a] = { ...esignOf(a), state: 'signed', signed_at: new Date().toISOString(), signer_name: 'Abdul Rahman', print_line: 'Accepted online' }; return send({ ok: true }); }
  if (u.pathname === '/api/bookings' && u.searchParams.get('cartons')) return send({ invoice: { id: 7, invoice_no: 'INV-ALFSLL-000381', branch_code: 'ALFSLL', currency: 'OMR',
    lines: globalThis.__cartons || [{ kind: 'freight', description: 'Freight', qty: 1, rate: 58.4, amount: 58.4 }] }, materials: [{ product_id: 5, name: 'CARTOON JUMBO - 55x55x70', price: 2.2, qty: 13 }, { product_id: 2, name: 'CARTOON SMALL - 45x45x45', price: 1.2, qty: -8 }] });
  if (u.pathname === '/api/bookings' && u.searchParams.get('esign')) return send({ esign: esignOf(u.searchParams.get('esign')) });
  if (u.pathname === '/api/bookings' && u.searchParams.get('print')) return send({ booking: { awb: u.searchParams.get('print'), booked_at: new Date().toISOString(), cargo_type_code: '1', shipper: 'Abdul Rahman', shipper_phone: '+968 9000 0000', consignee: 'Fathima S.', consignee_phone: '+91 90000 00000',
    dest_city: 'Kochi', dest_country: 'India', dest_country_code: 'IN', origin_city: 'Salalah', origin_country: 'Oman', pieces: 2, weight: 22, chargeable_weight: 22, boxes: [{ weight: 12, l: 40, w: 30, h: 30 }, { weight: 10, l: 40, w: 30, h: 20 }], receiver_parts: { house: 'Rose Villa', street: 'MG Road', pin: '682001' } },
    invoice: { invoice_no: 'INV-ALFSLL-000384', issued_at: new Date().toISOString(), currency: 'OMR', lines: [{ description: 'Freight 22 kg', qty: 1, rate: 39.7, amount: 39.7 }], total: 39.7, created_by_name: 'Aisha' }, branch: { branch_name: 'Al-Farha Cargo Salalah', phone_number: '+968 2329 0000', location: 'Salalah', country: 'Oman', currency: 'OMR' } });
  if (u.pathname === '/api/bookings' && u.searchParams.get('awb')) return send(cardCase({ money: (globalThis.__money || {})[u.searchParams.get('awb')] ? (() => { const i = globalThis.__money[u.searchParams.get('awb')]; return { status: i.balance <= 0 ? 'paid' : i.paid > 0 ? 'partial' : 'unpaid', invoice: i }; })() : { status: 'none', invoice: null }, watching: Boolean((globalThis.__watch || {})[u.searchParams.get('awb')]), booking: { awb: u.searchParams.get('awb'), boxes:[{ weight:49 }, { weight:37.9 }], shipper:'Abdul Rahman', shipper_phone:'+968 9000', consignee:'Fathima S.', origin_city:'Salalah', origin_country:'Oman', dest_city:'Kochi', dest_country:'India', package_type:'Parcel', weight:12.5, pieces:3, branch_code:'SLL', intake_mode:'drop_off', external_ref:'ALF00123', fwd_agent:'SMSA', fwd_docket:'290012345', carrier:'smsa', carrier_synced_at:new Date().toISOString(), current_status:'Handed to Forwarding Agent', current_status_code:'HANDED_TO_AGENT', current_stage:4, consignee_phone:'9843468814', consignee_address:'Gattthaghar Marg, Bhaktapur, Bagmati Province', amount: 18.5, booked_at:new Date(Date.now()-1e8).toISOString() },
    events: [{status:'Departed Facility in DUBAI',status_code:null,source:'carrier_api',event_at:new Date().toISOString(),location:'Dubai',created_by_name:'Carrier sync',remark:'SMSA'},{status:'Handed to Forwarding Agent',status_code:'HANDED_TO_AGENT',event_at:new Date(Date.now()-5e6).toISOString(),location:'SLL',created_by_name:'Ali',remark:'Agent: SMSA / 290012345'},{status:'Sorting in Progress',status_code:'SORTING',event_at:new Date(Date.now()-9e7).toISOString(),location:'SLL',created_by_name:'Ali'},{status:'Shipment Booked',status_code:'BOOKED',event_at:new Date(Date.now()-1e8).toISOString(),location:'SLL',created_by_name:'Ali',remark:'Imported from alfarhaonline'}] }));
  if (u.pathname === '/api/bookings' && req.method !== 'GET' && req.method !== 'POST') return send({ success: true, changed: ['weight'], deleted: 'X' });
  if (u.pathname === '/api/bookings' && req.method === 'POST') { let b=''; req.on('data',c=>b+=c); req.on('end',()=>{ const j=JSON.parse(b);
    if (j.action === 'discount') {
      const inv = (globalThis.__money ||= {})[j.awb]; if (!inv) { res.statusCode = 400; return send({ error: 'This shipment has no invoice yet.' }); }
      const amt = +j.amount || inv.balance; if (amt > inv.balance + 0.0005) { res.statusCode = 400; return send({ error: 'The discount is more than what is still due.' }); }
      inv.paid += amt; inv.discount = (inv.discount || 0) + amt; inv.balance = Math.round((inv.total - inv.paid) * 1000) / 1000;
      return send({ success: true, discount: { amount: amt }, money: { status: inv.balance <= 0 ? 'paid' : 'partial', invoice: inv } });
    }
    if (j.action === 'payment') {          // sample payment: the shipment's invoice (kept while the server runs)
      const M = globalThis.__money ||= {}; let inv = M[j.awb];
      if (!inv) { if (!(+j.charge > 0)) { res.statusCode = 400; return send({ error: 'This shipment has no invoice yet — enter the charge first.' }); } inv = M[j.awb] = { id: 9, invoice_no: 'INV-ALFSLL-000009', currency: 'OMR', total: +j.charge, paid: 0, balance: +j.charge, status: 'unpaid' }; }
      const amt = +j.amount || 0;
      if (amt > inv.balance + 0.0005) { res.statusCode = 400; return send({ error: `That is more than the balance (OMR ${inv.balance.toFixed(3)}).` }); }
      inv.paid += amt; if (j.discount_rest) { inv.discount = (inv.discount || 0) + inv.total - inv.paid; inv.paid = inv.total; } inv.balance = Math.round((inv.total - inv.paid) * 1000) / 1000;
      return send({ success: true, money: { status: inv.balance <= 0 ? 'paid' : inv.paid > 0 ? 'partial' : 'unpaid', invoice: inv }, receipt: amt > 0 ? { receipt_no: 'RCT-ALFSLL-000031' } : null });
    }
    // the real mapping (connectors.js) on the order the updated API document shows
    if (j.action==='watch') { globalThis.__watch = { ...(globalThis.__watch || {}), [j.awb]: j.on !== false }; return send({ success: true, watching: j.on !== false, awb: j.awb }); }
    if (j.action==='preview') { import('../../api/_lib/integrations/connectors.js').then(m => send({ exists: null, row: m.default.alfarhaonline.toBooking({ response: 'success',
      data: [{ o_unique_id: j.order_no, order_date: '2026-12-02', booking_branch: 'AL-FARHA CARGO SALALAH', cargotype: 'SEA', order_from: 'Oman', sender_name: 'NANHE KUMAR DAS', sender_id: '76927146', sender_phone: '91607441', sender_whatsappno: '',
        receiver_name: 'NATHUNI DAS', receiver_mobile: '6201902617', receiver_aadhar_id: '', receiver_housename: 'X', receiver_postoffice: 'MATIARIYA', receiver_pincode: 845455, receiver_street: 'DHUMNAGAR', receiver_district: 'WEST CHAMPARAN',
        receiver_state: 'Bihar', receiver_country: 'India', receiver_landmark: '', receiver_whatsapp: '7644938605' }],
      order_box: [{ o_box_weight: '49.00', o_box_packed_items: 'Cloths, Blanket set', box_num: 1 }, { o_box_weight: '37.90', o_box_packed_items: null, box_num: 2 }], order_item: [{ items: 'CLOTHS, UTENSILLS,', unit: 'KG' }], total_box: 2, total_weight: '86.90', grand_amount: '35.90' },
      j.order_no, { branch_code: 'ALFSLL', location: 'Salalah' }) })); return; }
    if (j.action==='cartons') { const m = j.cartons.map(c => ({ kind: 'material', ...c, amount: c.qty * c.rate })), s = m.reduce((t, c) => t + c.amount, 0); globalThis.__cartons = [{ kind: 'freight', qty: 1, rate: 58.4 - s, amount: 58.4 - s }, ...m]; return send({ success: true, cartons: s }); }
    if (j.action==='esign_send') { const e = (globalThis.__esign ||= {})[j.awb] = { state: 'waiting', sent_at: new Date().toISOString(), sent_by: 'Test User' }; return send({ phone: '+96890000000', message: 'Sign here', link: 'https://example.test/s/x', esign: e }); }
    if (j.action==='create' && j.auto_ref) { const t = (j.charge_lines || []).reduce((s, l) => s + l.qty * l.rate, 0), p = j.pay_status === 'full' ? t : j.pay_status === 'partial' ? +j.paid_amount : 0, d = j.discount_rest ? t - p : 0;   // its money, so a payment or discount can follow
      const inv = (globalThis.__money ||= {})['311000001'] = { id: 12, invoice_no: 'INV-ALFSLL-000384', currency: 'OMR', issued_at: new Date().toISOString(), total: t, paid: p + d, discount: d, balance: Math.round((t - p - d) * 1000) / 1000, status: 'partial' };
      return send({ result: 'imported', awb: '311000001', got: j, invoice: inv, money: { status: inv.balance <= 0 ? 'paid' : p ? 'partial' : 'unpaid', invoice: inv } }); }
    if (j.action==='create') return send({ result:'imported', awb: j.auto_ref ? '311000001' : j.awb, got: j });
    if (j.action==='create_many') return send({ results: j.rows.map(r=>({awb:r.awb,result:'imported'})) });
    send({ results: j.order_nos.map((o,i)=> o.startsWith('BAD') ? {order_no:o,result:'error',error:'Order not found (HTTP 404).'} : {order_no:o,awb:o,result: i%2?'refreshed':'imported',consignee:'Fathima S.',dest_country:'India',weight:12.5,pieces:3}) }); }); return; }
  if (u.pathname === '/api/bookings') {
    const LOADS = [{ id: 1, kind: 'mawb', mode: 'air', mawb: '910-48219046', flight_no: 'WY 203', carrier: 'Oman Air', departure_date: '2026-12-26', dest_country: 'India', origin_branch: 'ALFHO', closed: true, can_open: true },
      { id: 2, kind: 'mawb', mode: 'air', mawb: 'GR100MANIEGL02', carrier: 'Eagle', dest_country: 'India', origin_branch: 'ALFSLL', closed: false, can_open: true },
      { id: 3, kind: 'container', mode: 'sea', mawb: 'ALF37GR37EGL', vessel: 'MSC Aurora', departure_date: '2026-12-20', dest_country: 'India', origin_branch: 'ALFSLL', closed: false, can_open: true }];
    // extra=1: loads and payment, and a load's number in the search
    const dress = (list) => u.searchParams.get('extra') !== '1' ? list : list.map((b, i) => { const n = Number(b.awb.slice(-2)) || i, L = n % 4 === 3 ? [] : n % 4 === 2 ? [{ ...LOADS[0], pieces: [1] }, { ...LOADS[2], pieces: [2] }] : [LOADS[n % 4]];
      return { ...b, loads: L, pay: n % 5 === 4 ? null : { currency: 'OMR', total: 20.5 + n, balance: [0, 20.5 + n, 5.5, 0][n % 4] } }; });
    const plain = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (u.searchParams.get('awbs')) { const as = u.searchParams.get('awbs').split(',');
      if (u.searchParams.get('for') !== 'print') return send(({ bookings: as.map((awb, i) => ({ awb, consignee: 'Fathima S.', pieces: 1 + i % 3, current_status: 'Received at Branch' })) }));
      return send({ items: as.map((awb, i) => ({ booking: { awb, booked_at: new Date().toISOString(), cargo_type_code: '1', shipper: 'Abdul Rahman', shipper_phone: '+968 9000 0000', consignee: 'Fathima S.', consignee_phone: '+91 90000 00000', dest_city: 'Kochi', dest_country: 'India', dest_country_code: 'IN', origin_country: 'Oman', pieces: 1 + i % 3, weight: 22, boxes: Array.from({ length: 1 + i % 3 }, () => ({ weight: 11, l: 40, w: 30, h: 30 })), receiver_parts: { house: 'Rose Villa', pin: '682001' } },
        invoice: { invoice_no: 'INV-' + (i + 1), currency: 'OMR', lines: [{ description: 'Freight', qty: 1, rate: 39.7, amount: 39.7 }], total: 39.7 }, branch: { branch_name: 'Al-Farha Cargo Salalah', phone_number: '+968 2329 0000', location: 'Salalah', country: 'Oman', currency: 'OMR' }, esign: { state: 'none' } })) }); }
    if (u.searchParams.get('extra') === '1' && u.searchParams.get('q')) {
      const q = plain(u.searchParams.get('q')), term = u.searchParams.get('q').toLowerCase(), AGS = ['DP World', 'Delhivery', 'SMSA'], rows = dress(dash('super_admin').latest.map((x, i) => ({ ...x, shipper: 'Abdul Rahman', weight: 10 + i, pieces: 1 + i % 3, current_stage: 1, via: { agent: AGS[i % 3], docket: String(1846831584 + i) } }))).map(b => ([b.via.agent, b.via.docket].join(' ').toLowerCase().includes(term) ? b : { ...b, via: undefined }));
      const hit = q.length >= 4 && /\d/.test(q) ? LOADS.filter(l => plain(l.mawb).includes(q)) : [];
      const found = hit.length ? rows.filter(b => b.loads.some(l => hit.some(h => h.id === l.id))) : rows.filter(b => [b.via?.agent, b.via?.docket, b.awb, b.consignee, b.shipper, b.dest_country].join(' ').toLowerCase().includes(term));
      return send(hit.length ? { bookings: found, loads: hit.map(h => ({ ...h, shipments: found.filter(b => b.loads.some(l => l.id === h.id)).length })) } : { bookings: found, total: found.length });
    }
    const all = dash('super_admin').latest.map((x,i)=>({...x, shipper:'Abdul Rahman', weight: 10+i, pieces: 1+i%3, current_stage: x.current_status_code==='DELIVERED'?8:1, intake_mode: i==1?'pickup':'drop_off'})).map((x,i)=> i==3||i==6 ? {...x, current_stage:7, current_status: i==3?'Out for Delivery':'Assigned Delivery Agent', current_status_code: i==3?'OUT_FOR_DELIVERY':'ASSIGNED_DELIVERY_AGENT'} : x);
    if (u.searchParams.get('view') === 'counts') return send({ counts: { BOOKED: 45, RECEIVED_BRANCH: 17, SORTING: 46, EXPORT_CUSTOMS: 64, DEPARTED_ORIGIN: 144, IN_TRANSIT: 4, IMPORT_CUSTOMS: 35, OUT_FOR_DELIVERY: 2, DELIVERED: 46, ON_HOLD: 3, CUSTOMS_HOLD: 5, CANCELLED: 2 } });
    if (u.searchParams.get('status')) { const c = u.searchParams.get('status').split(','); return send({ bookings: dress(all).map((b, i) => ({ ...b, current_status_code: c[i % c.length], current_status: c[i % c.length].replace(/_/g, ' ') })) }); }
    const view = u.searchParams.get('view'), done = b => b.current_stage >= 8 || b.current_status_code === 'CANCELLED';
    if (view === 'lastmile') { const lm = all.filter(b => b.current_stage === 7); return send({ bookings: dress(lm), total: lm.length }); }
    if (view === 'active') { const act = all.filter(b => !done(b) && b.current_stage !== 7); const iss = act.filter(b => /HOLD|FAIL|RETURN/.test(b.current_status_code || '')); return send({ bookings: dress(act), total: act.length + 188, issues: iss, issues_total: iss.length }); }
    if (view === 'delivered') return send({ bookings: dress(all).filter(b => b.current_stage >= 8 && b.current_status_code !== 'CANCELLED').map(b => ({ ...b, delivered_on: new Date(Date.now() - 2 * 864e5).toISOString() })) });
    return send({ bookings: dress(all) });
  }
  if (u.pathname === '/api/branches') return send(req.method==='GET' ? { branches: [{id:'b1',branch_code:'ALFSLL',branch_name:'Al-Farha Cargo Salalah',booking_code:'1',country:'Oman',location:'Salalah',state:'Dhofar',postal_code:'211',address:'Al Saada St, Salalah, Dhofar, 211, Oman',phone_number:'+968 23290000',manager_name:'Fathima Salim',manager_id:'2',status:'Optimal',currency:'OMR',tax_name:'VAT',tax_rate:5,is_hub:true},{id:'b2',branch_code:'ALFSNY',branch_name:'Al-Farha Cargo Sannayya',booking_code:'2',country:'Oman',location:'Salalah',state:'Dhofar',phone_number:'+968 23291111',manager_name:'Unassigned',status:'Optimal',currency:'OMR',tax_name:'VAT',tax_rate:5,is_hub:false},{id:'b3',branch_code:'ALFKNR',branch_name:'Al-Farha Kannur',booking_code:'3',country:'India',location:'Kannur',state:'Kerala',phone_number:'+91 9876543210',manager_name:'Rashid Ali',status:'Dismissed',currency:'INR',tax_name:'GST',tax_rate:18,is_hub:false}], managers: [{id:'2',full_name:'Fathima Salim'},{id:'3',full_name:'Rashid Ali'}] } : { success: true });
  if (u.pathname === '/api/profile') return send({ profile: { full_name: 'Test User', role } });
  const f = path.join(ROOT, decodeURIComponent(u.pathname));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end('nf'); }
  res.setHeader('Content-Type', types[path.extname(f)] || 'application/octet-stream'); fs.createReadStream(f).pipe(res);
}).listen(5178, () => console.log('ready 5178'));

function cargoStock() {
  if (globalThis.__stock) return globalThis.__stock;
  const T = (d) => new Date(Date.now() - d * 864e5).toISOString(), day = (d) => T(-d).slice(0, 10);
  const rows = [
    ['AFC-849221','Fathima S.','Kannur','India','Air','Sorting in Progress','waiting',null,[1,2,3],3,126.6,1], ['AFC-849222','Mohammed Ali','Kochi','India','Sea','Sorting in Progress','waiting',null,[1],1,18.2,1],
    ['AFC-849223','Subash Tamang','Kathmandu','Nepal','Air','Received at Branch','waiting',null,[1,2],4,31,2], ['AFC-849224','Anil Kumar','Delhi','India','Sea','Sorting in Progress','waiting',null,[1,2],2,40.5,3],
    ['AFC-849225','Noor Ahmed','Dubai','United Arab Emirates','Road','Received at Branch','waiting',null,[1,2,3,4,5],5,92,16], ['AFC-849226','Ravi Patel','Ahmedabad','India','Air','Awaiting Export Customs','waiting',null,[1],1,12.4,4],
    ['AFC-849227','Meera Krishnan Unnithan Nair','Thiruvananthapuram','India','Air','On Hold','waiting',null,[1],1,7,21], ['AFC-849252','Biju Thomas','Kottayam','India','Air','Received at Branch','waiting',null,[1,2],2,34.5,1],
    ['AFC-849255','Haseena K.','Kannur','India','Air','Received at Branch','waiting',null,[1],1,14,1], ['AFC-849259','Vinod Nair','Kochi','India','Air','Received at Branch','waiting',null,[1,2,3,4],4,88.2,2],
    ['AFC-849260','Salma B.','Hyderabad','India','Air','Received at Branch','waiting',null,[1],1,9.6,2], ['AFC-849263','Joseph P.','Thrissur','India','Sea','Received at Branch','waiting',null,[1,2,3],3,52,3],
    ['AFC-849266','Imran Sheikh','Mumbai','India',null,'Received at Branch','waiting',null,[1],1,16.3,4], ['AFC-849271','Khalid Mansoor','Sharjah','United Arab Emirates','Road','Received at Branch','waiting',null,[1,2],2,27,2],
    ['AFC-849274','Dil Bahadur','Pokhara','Nepal','Air','Received at Branch','waiting',null,[1],1,11.5,1], ['AFC-849277','Usman Tariq','Lahore','Pakistan','Sea','Received at Branch','waiting',null,[1,2,3],3,61,5],
    ['AFC-849231','Fathima S.','Kochi','India','Air','Consolidated (MAWB)','load',1,[1,2],2,12,3], ['AFC-849232','Anil Kumar','Kochi','India','Air','Consolidated (MAWB)','load',1,[1,2],2,13,3], ['AFC-849233','Mohammed Ali','Kochi','India','Air','Consolidated (MAWB)','load',1,[1,2],2,14,3],
    ['AFC-849234','Sita Rai','Kathmandu','Nepal','Air','Consolidated (MAWB)','load',2,[1],1,9,2], ['AFC-849236','George K.','Mumbai','India','Sea','Consolidated (MAWB)','load',4,[1,2],2,38,6], ['AFC-849238','Lakshmi R.','Chennai','India','Air','Consolidated (MAWB)','load',3,[1],1,22,5],
    ['AFC-849241','Abdul Rahman','Kozhikode','India','Air','Shipment Booked','booked',null,[1,2],2,22,0], ['AFC-849242','Sam Mathew','Kollam','India','Air','Shipment Booked','booked',null,[1],1,5.5,15] ]
    .map(([awb,consignee,dest_city,dest_country,cargo,current_status,grp,load_id,boxes,boxes_total,weight,d]) => ({ branch:['AFC-849223','AFC-849227','AFC-849233','AFC-849242','AFC-849260'].includes(awb) ? 'ALFSNY' : 'ALFSLL', awb,consignee,dest_city,dest_country,cargo,current_status,grp,load_id,boxes,boxes_total,weight,seen_at:T(d),booked_at:T(d + 30) }));
  const base = { origin_branch:'ALFSLL', closed:false, created_at:T(0) };
  const loads = [ { ...base, id:1, mawb:'176-12345675', kind:'mawb', mode:'air', carrier:'Emirates SkyCargo', flight_no:'EK 0863', dest_country:'India', departure_date:day(2) }, { ...base, id:4, mawb:'MSKU7204518', kind:'container', mode:'sea', container_size:'40HC', carrier:'Maersk', vessel:'Maersk Elba', dest_country:'India', departure_date:day(9) },
    { ...base, id:2, mawb:'BAG-SLL-0012', kind:'bag', mode:'air', carrier:'Oman Air', dest_country:'Nepal' }, { ...base, id:3, mawb:'910-55500016', kind:'mawb', mode:'air', carrier:'Oman Air', flight_no:'WY 0215', dest_country:'India', closed:true, created_at:T(5), departure_date:day(-1) } ];
  // booked elsewhere: not in this stock, but can be looked up
  const away = { 'AFC-849301': { dest_country:'India', cargo:'Sea' }, 'AFC-849302': { dest_country:'India', cargo:'Air' } };
  return globalThis.__stock = { sent:[], rows, loads, away };
}

function mockLoads(req, res, u, send) {
  const S = cargoStock(), T = () => new Date().toISOString(), inside = (id) => S.rows.filter(r => r.load_id === id).sort((a, b) => (a.added_at || '').localeCompare(b.added_at || ''));
  const no = (error) => { res.statusCode = 400; send({ error }); };
  if (req.method === 'POST') { let b=''; req.on('data', c => b += c); req.on('end', () => {
    const j = JSON.parse(b || '{}'), c = S.loads.find(x => x.id === +j.id);
    if (j.action === 'ops_unlock') return send({ success:true, token:'t.t', expires_at:'2099-01-01T10:30:00.000Z' });
    if (j.action === 'create') { const mawb = String(j.mawb).toUpperCase().trim(); if (S.loads.some(x => x.mawb === mawb)) return no(`${mawb} already exists.`);
      const { action, ...x } = j, id = Math.max(7, ...S.loads.map(l => l.id)) + 1; S.loads.unshift({ ...x, id, mawb, closed:false, origin_branch:j.origin_branch || 'ALFSLL', created_at:T() }); return send({ success:true, consolidation:{ id, mawb } }); }
    if (!c) return send({ success:true });
    if (j.action === 'close' || j.action === 'reopen') { c.closed = j.action === 'close'; return send({ success:true, closed:c.closed }); }
    if (j.action === 'remove') { S.rows.filter(r => r.awb === j.awb && r.load_id === c.id).forEach(r => { r.load_id = null; r.grp = 'waiting'; }); return send({ success:true }); }
    if (j.action === 'boxes') { c.box_start = j.box_start; return send({ success:true, numbered:0 }); }
    if (j.action !== 'add') return send({ success:true });
    if (c.closed) return no(`${c.mawb} is closed — reopen it to add shipments.`);
    let added = 0;
    for (const a of j.awbs) { if (!S.rows.some(r => r.awb === a) && !S.away[a]) return no(`Booking ${a} not found`);
      const o = S.rows.find(r => r.awb === a && r.load_id && r.load_id !== c.id && !S.loads.find(l => l.id === r.load_id)?.closed); if (o) return no(`Booking ${a} is already in open consolidation ${S.loads.find(l => l.id === o.load_id).mawb}.`); }
    for (const a of j.awbs) { if (S.rows.some(r => r.awb === a && r.load_id === c.id)) continue; added++;
      const take = { load_id:c.id, grp:'load', current_status:'Consolidated (MAWB)', added_at:T() };
      if (!S.rows.some(r => r.awb === a)) { S.rows.push({ branch:'ALFSLL', awb:a, consignee:'Test Receiver', dest_city:'Mumbai', ...S.away[a], boxes:[1], boxes_total:1, weight:10, seen_at:T(), ...take }); continue; }
      for (const r of S.rows.filter(x => x.awb === a)) { const want = j.pieces?.[a] || r.boxes, go = r.boxes.filter(n => want.includes(n)), stay = r.boxes.filter(n => !want.includes(n)), each = r.weight / r.boxes.length;
        if (!go.length) continue; if (stay.length) S.rows.push({ ...r, boxes:stay, weight:each * stay.length }); Object.assign(r, take, { boxes:go, weight:each * go.length }); } }
    send({ success:true, added }); }); return; }
  const id = u.searchParams.get('id'), mawb = u.searchParams.get('mawb');
  if (id || mawb) { const c = S.loads.find(x => id ? x.id === +id : x.mawb === mawb); if (!c) return no('Consolidation not found.');
    return send({ consolidation:{ ...c, origin_name:'Al-Farha Cargo Salalah' }, costs:[], allocation:[], branch_shares:[], items:inside(c.id).map(r => ({ awb:r.awb, shipper:'Abdul Rahman', consignee:r.consignee, dest_city:r.dest_city, dest_country:r.dest_country, pieces:r.boxes_total, weight:r.weight, current_status:r.current_status,
      boxes_in:r.boxes.length < r.boxes_total ? r.boxes : null, boxes_total:r.boxes_total, in_pieces:r.boxes.length, in_weight:r.weight, boxes:Array.from({ length:r.boxes_total }, (_, i) => ({ piece_no:i + 1, status:r.current_status })) })) }); }
  return send({ branches:[{ code:'ALFHO', name:'Al-Farha Main Office', main_office:true }, { code:'AFWRSL', name:'AL FARHA CENTRAL WAREHOUSE SLL', main_office:false }, { code:'ALFSLL', name:'Al-Farha Cargo Salalah', main_office:false }],
    consolidations:[...S.loads].sort((a, b) => a.closed - b.closed).map(c => { const r = inside(c.id); return { ...c, shipments:r.length, pieces:r.reduce((n, x) => n + x.boxes.length, 0), weight:r.reduce((n, x) => n + x.weight, 0) }; }) });
}
