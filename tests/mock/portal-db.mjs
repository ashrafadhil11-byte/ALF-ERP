// A small in-memory Supabase for the customer portal (same rules as migration 067). Used by tests/portal.test.mjs.
const json = (b, status = 200) => ({ ok: status < 400, status, json: async () => b, text: async () => JSON.stringify(b) });
const fail = (message) => json({ code: 'P0001', message }, 400);

export function portalDb({ active = true } = {}) {
    const db = {
        now: () => Date.now(), codes: new Map(), sessions: new Map(), pickups: [], calls: [], active,
        customers: [
            { id: 1, name: 'MR. MOHAMMED AL HARTHY', phone_key: '96891234567', branch_code: 'ALFSLL', blocked: false },
            { id: 2, name: 'Other Person', phone_key: '96899999999', branch_code: 'ALFMCT', blocked: false }],
        branches: [{ id: 'b1', branch_code: 'ALFSLL', location: 'Salalah', branch_name: 'Salalah HQ' }, { id: 'b2', branch_code: 'ALFMCT', location: 'Muscat', branch_name: 'Muscat' }],
        bookings: [
            { id: 'k1', customer_id: 1, awb: '3220201', booked_at: '2026-12-15T08:00:00Z', origin_city: 'Salalah', dest_city: 'Kochi', dest_country: 'India', consignee: 'Mrs. FATHIMA SALIM', consignee_phone: '+919876543210', consignee_address: 'Secret House', fwd_agent: 'SMSA', delivery_agent: 'DTDC', pieces: 3, current_status_code: 'OUT_FOR_DELIVERY', current_stage: 7, booking_pieces: [] },
            { id: 'k2', customer_id: 1, awb: '3220202', booked_at: '2026-12-12T08:00:00Z', origin_city: 'Salalah', dest_city: 'Dhaka', dest_country: 'Bangladesh', consignee: 'Rahim', pieces: 1, current_status_code: 'CUSTOMS_HOLD', current_stage: 5, booking_pieces: [] },
            { id: 'k3', customer_id: 1, awb: '3220150', booked_at: '2026-11-01T08:00:00Z', origin_city: 'Salalah', dest_city: 'Kozhikode', dest_country: 'India', consignee: 'Joseph', pieces: 2, current_status_code: 'DELIVERED', current_stage: 8, delivered_at: '2026-11-12T08:00:00Z', booking_pieces: [] },
            { id: 'k4', customer_id: 1, awb: '3220149', booked_at: '2026-10-28T08:00:00Z', origin_city: 'Salalah', dest_city: 'Lahore', dest_country: 'Pakistan', consignee: 'Imran', pieces: 1, current_status_code: 'CANCELLED', current_stage: 1, booking_pieces: [] },
            { id: 'k5', customer_id: 2, awb: '3229999', booked_at: '2026-12-01T08:00:00Z', origin_city: 'Muscat', dest_city: 'Mumbai', dest_country: 'India', consignee: 'Private', pieces: 1, current_status_code: 'BOOKED', current_stage: 1, booking_pieces: [] }]
    };
    const mine = (p) => db.customers.filter(c => c.phone_key === p);
    const rpc = {
        portal_start(b) { const at = db.now() + 6e5; db.codes.set(b.p_ref, { ...b, until: at, attempts: 0 }); return json(new Date(at).toISOString()); },
        portal_verify(b) {
            const v = db.codes.get(b.p_ref);
            if (!v) return json('unknown'); if (v.phone) return json('used'); if (v.until < db.now()) return json('expired'); if (v.attempts >= 5) return json('locked');
            if (v.p_code_hash !== b.p_code_hash) { v.attempts++; return json('wrong'); }
            v.phone = b.p_phone; return json('ok');
        },
        portal_claim(b) {
            const v = db.codes.get(b.p_ref);
            if (!v || v.p_secret_hash !== b.p_secret_hash || v.claimed) return json('expired');
            if (!v.phone) return json(v.until < db.now() ? 'expired' : 'pending');
            v.claimed = true; db.sessions.set(b.p_token_hash, v.phone); return json('ok');
        },
        portal_customers: (b) => json(mine(b.p_phone)),
        portal_bookings: (b) => json(db.bookings.filter(k => mine(b.p_phone).some(c => c.id === k.customer_id))),
        loyalty_status: () => json({ active: true, balance: 420, year_points: 420, tier: 'Gold', next_tier: 'Platinum', next_at: 1000 })
    };
    db.fetch = async (u, o = {}) => {
        const url = decodeURIComponent(String(u)), body = o.body ? JSON.parse(o.body) : undefined, q = (k) => (url.match(new RegExp(`[?&]${k}=eq\\.([^&]+)`)) || [])[1];
        db.calls.push({ url, method: o.method || 'GET', body });
        const fn = (url.match(/\/rpc\/(\w+)/) || [])[1];
        if (fn) return rpc[fn] ? rpc[fn](body) : fail(`no ${fn}`);
        if (url.includes('/integrations?')) return json(db.active ? [{ adapter: 'whatsapp_cloud', active: true, secret: { app_secret: 'app-secret', verify_token: 'verify-me' }, config: { business_number: '+968 9000 0000' } }] : []);
        if (url.includes('/portal_sessions?')) {
            const h = q('token_hash');
            if (o.method === 'DELETE') { db.sessions.delete(h); return json(null); }
            return json(db.sessions.has(h) ? [{ phone: db.sessions.get(h) }] : []);
        }
        if (url.includes('/branches?')) return json(db.branches);
        if (url.includes('/pickup_requests')) {
            if (o.method === 'POST') { const p = { ...body, pickup_no: `PKP-${db.pickups.length + 1}`, status: 'requested' }; db.pickups.push(p); return json([p], 201); }
            return json(db.pickups);
        }
        return json([]);
    };
    return db;
}
