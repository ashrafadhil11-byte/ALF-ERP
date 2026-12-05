// File: api/branches.js
import { requireSession, serviceHeaders, ADMIN_ROLES } from '../_lib/auth.js';

// Optional branch settings (currency / tax / hub) — only sent fields are saved.
function financeFields(body = {}) {
    const out = {};
    if (body.currency) out.currency = String(body.currency).trim().toUpperCase().slice(0, 3);
    if (body.taxName !== undefined) out.tax_name = String(body.taxName || '').trim().slice(0, 20) || 'VAT';
    if (body.taxRate !== undefined && body.taxRate !== '') {
        const r = parseFloat(body.taxRate);
        if (Number.isFinite(r) && r >= 0 && r <= 100) out.tax_rate = r;
    }
    if (body.isHub !== undefined) out.is_hub = Boolean(body.isHub);
    // keeps packing materials cash in its own drawer (1001): counted, closed and sent on its own
    if (body.materialsDrawer !== undefined) out.materials_drawer = Boolean(body.materialsDrawer);
    // the branch may move money between its own accounts (deposit, withdraw, bank to bank)
    if (body.moneyMoves !== undefined) out.money_moves = Boolean(body.moneyMoves);
    if (body.branchType !== undefined) out.branch_type = ['warehouse', 'main_office'].includes(body.branchType) ? body.branchType : 'branch';
    // Attendance: where the branch is (staff check in within geofence metres of it)
    if (body.lat !== undefined || body.lng !== undefined) {
        const lat = body.lat === '' || body.lat == null ? null : Number(body.lat);
        const lng = body.lng === '' || body.lng == null ? null : Number(body.lng);
        const ok = (lat === null && lng === null) || (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180);
        if (ok) { out.lat = lat; out.lng = lng; }
    }
    if (body.geofence !== undefined && body.geofence !== '') {
        const g = Math.round(Number(body.geofence));
        if (g >= 30 && g <= 5000) out.geofence_m = g;
    }
    if (body.timezone && /^[A-Za-z_]+\/[A-Za-z_\-/]+$/.test(body.timezone)) out.timezone = body.timezone;
    return out;
}

export default async function handler(req, res) {
    const SUPABASE_URL = process.env.SUPABASE_URL;

    // Reading is for any signed-in employee; changing branches is admin only.
    const session = await requireSession(req, res, req.method === 'GET' ? undefined : ADMIN_ROLES);
    if (!session) return;

    try {
        const dbHeaders = serviceHeaders();

        // 2. GET: Fetch All Branches + Available Staff Managers
        if (req.method === 'GET') {
            const [branchesRes, managersRes] = await Promise.all([
                fetch(`${SUPABASE_URL}/rest/v1/branches?select=*&order=created_at.asc`, { headers: dbHeaders }),
                fetch(`${SUPABASE_URL}/rest/v1/employees?select=id,full_name,username,role,branch&order=full_name.asc`, { headers: dbHeaders })
            ]);

            const branches = branchesRes.ok ? await branchesRes.json() : [];
            const managers = managersRes.ok ? await managersRes.json() : [];

            return res.status(200).json({
                branches: Array.isArray(branches) ? branches : [],
                managers: Array.isArray(managers) ? managers : []
            });
        }

        // 3. POST: Create a New Branch
        if (req.method === 'POST') {
            const {
                branchName,
                branchCode,
                bookingCode,
                country,
                postalCode,
                postOffice,
                state,
                location,
                address,
                phoneNumber,
                managerId,
                managerName
            } = req.body;

            // Main Office and the warehouse make no bookings: their AWB digit is always 0 (unique only among branches)
            const digit = ['warehouse', 'main_office'].includes(req.body.branchType) ? '0' : String(bookingCode || '').trim().toUpperCase();
            if (!branchName || !branchCode || !digit || !country || !location || !address || !phoneNumber) {
                return res.status(400).json({ error: 'Please complete all required branch fields.' });
            }

            const fullPayload = {
                branch_name: branchName.trim(),
                branch_code: branchCode.trim().toUpperCase(),
                booking_code: digit,
                country: country.trim(),
                postal_code: (postalCode || '').trim(),
                post_office: (postOffice || '').trim(),
                state: (state || '').trim(),
                location: location.trim(),
                address: address.trim(),
                phone_number: phoneNumber.trim(),
                manager_id: managerId || null,
                manager_name: managerName || 'Unassigned',
                status: 'Optimal',
                ...financeFields(req.body)
            };

            let insertRes = await fetch(`${SUPABASE_URL}/rest/v1/branches`, {
                method: 'POST',
                headers: { ...dbHeaders, 'Prefer': 'return=representation' },
                body: JSON.stringify(fullPayload)
            });

            // Fallback if optional postal_code/post_office/state columns haven't been added via SQL yet
            if (!insertRes.ok) {
                const errData = await insertRes.json();
                const errMsg = JSON.stringify(errData);
                if (errMsg.includes('postal_code') || errMsg.includes('post_office') || errMsg.includes('state')) {
                    const basePayload = {
                        branch_name: fullPayload.branch_name,
                        branch_code: fullPayload.branch_code,
                        booking_code: fullPayload.booking_code,
                        country: fullPayload.country,
                        location: fullPayload.location,
                        address: fullPayload.address,
                        phone_number: fullPayload.phone_number,
                        manager_id: fullPayload.manager_id,
                        manager_name: fullPayload.manager_name,
                        status: 'Optimal'
                    };
                    insertRes = await fetch(`${SUPABASE_URL}/rest/v1/branches`, {
                        method: 'POST',
                        headers: { ...dbHeaders, 'Prefer': 'return=representation' },
                        body: JSON.stringify(basePayload)
                    });
                } else {
                    if (errMsg.includes('branch_code')) {
                        return res.status(400).json({ error: 'Branch Code (e.g. ALFSLL) already exists.' });
                    }
                    if (errMsg.includes('booking_code')) {
                        return res.status(400).json({ error: 'This AWB digit is already used by another branch.' });
                    }
                    return res.status(400).json({ error: errData?.message || 'Failed to create branch.' });
                }
            }

            const savedData = await insertRes.json();
            return res.status(200).json({
                success: true,
                branch: Array.isArray(savedData) ? savedData[0] : savedData
            });
        }

        // 4. PUT: Edit / Update Existing Branch Details
        if (req.method === 'PUT') {
            const {
                id,
                branchName,
                branchCode,
                bookingCode,
                country,
                postalCode,
                postOffice,
                state,
                location,
                address,
                phoneNumber,
                managerId,
                managerName,
                status
            } = req.body;

            if (!id) {
                return res.status(400).json({ error: 'Branch ID is required for updating.' });
            }

            const updatePayload = {
                branch_name: branchName.trim(),
                branch_code: branchCode.trim().toUpperCase(),
                booking_code: ['warehouse', 'main_office'].includes(req.body.branchType) ? '0' : String(bookingCode).trim().toUpperCase(),
                country: country.trim(),
                location: location.trim(),
                address: address.trim(),
                phone_number: phoneNumber.trim(),
                manager_id: managerId || null,
                manager_name: managerName || 'Unassigned',
                ...financeFields(req.body)
            };
            if (postalCode !== undefined) updatePayload.postal_code = String(postalCode || '').trim();
            if (postOffice !== undefined) updatePayload.post_office = String(postOffice || '').trim();
            if (state !== undefined) updatePayload.state = String(state || '').trim();
            if (status) updatePayload.status = status;

            const updateRes = await fetch(`${SUPABASE_URL}/rest/v1/branches?id=eq.${encodeURIComponent(id)}`, {
                method: 'PATCH',
                headers: { ...dbHeaders, 'Prefer': 'return=representation' },
                body: JSON.stringify(updatePayload)
            });

            const data = await updateRes.json();
            if (!updateRes.ok) {
                if (String(data?.message || '').includes('booking_code')) return res.status(400).json({ error: 'This AWB digit is already used by another branch.' });
                return res.status(400).json({ error: data?.message || 'Failed to update branch.' });
            }

            return res.status(200).json({
                success: true,
                branch: Array.isArray(data) ? data[0] : data
            });
        }

        // 5. PATCH: Dismiss / Close Branch or Reactivate Branch
        if (req.method === 'PATCH') {
            const { id, status } = req.body;
            if (!id || !status) {
                return res.status(400).json({ error: 'Branch ID and target status are required.' });
            }

            const patchRes = await fetch(`${SUPABASE_URL}/rest/v1/branches?id=eq.${encodeURIComponent(id)}`, {
                method: 'PATCH',
                headers: { ...dbHeaders, 'Prefer': 'return=representation' },
                body: JSON.stringify({ status })
            });

            const data = await patchRes.json();
            if (!patchRes.ok) {
                return res.status(400).json({ error: 'Failed to update branch status.' });
            }

            return res.status(200).json({
                success: true,
                branch: Array.isArray(data) ? data[0] : data
            });
        }

        return res.status(405).json({ error: 'Method not allowed' });
    } catch (err) {
        return res.status(500).json({ error: 'Internal server error connecting to database.' });
    }
}
