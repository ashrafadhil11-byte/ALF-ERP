// File: api/router.js — the Vercel function behind every route but one (Hobby plan allows 12):
// api/wa-hook.js is its own function, because Meta's signature needs the request exactly as it was sent.
// vercel.json rewrites /api/<name> → /api/router?__route=<name>; each handler lives in api/_routes/<name>.js.
// To add an endpoint: create api/_routes/<name>.js, import it below, add it to ROUTES.
import { withAudit } from './_lib/audit.js';
import accounts from './_routes/accounts.js';
import assistant from './_routes/assistant.js';
import activity from './_routes/activity.js';
import agents from './_routes/agents.js';
import mcp from './_routes/mcp.js';
import oauth from './_routes/oauth.js';
import attendance from './_routes/attendance.js';
import backups from './_routes/backups.js';
import bookings from './_routes/bookings.js';
import chat from './_routes/chat.js';
import branches from './_routes/branches.js';
import codes from './_routes/codes.js';
import consolidation from './_routes/consolidation.js';
import carrierSync from './_routes/carrier-sync.js';
import countries from './_routes/countries.js';
import createUser from './_routes/create-user.js';
import customers from './_routes/customers.js';
import dashboardLayout from './_routes/dashboard-layout.js';
import dashboard from './_routes/dashboard.js';
import delivery from './_routes/delivery.js';
import integrations from './_routes/integrations.js';
import login from './_routes/login.js';
import mainOffice from './_routes/main-office.js';
import pickups from './_routes/pickups.js';
import packing from './_routes/packing.js';
import notifications from './_routes/notifications.js';
import postalLookup from './_routes/postal-lookup.js';
import scanner from './_routes/scanner.js';
import profile from './_routes/profile.js';
import portal from './_routes/portal.js';
import pos from './_routes/pos.js';
import push from './_routes/push.js';
import status from './_routes/status.js';
import stock from './_routes/stock.js';
import summary from './_routes/summary.js';
import todos from './_routes/todos.js';
import track from './_routes/track.js';
import transfers from './_routes/transfers.js';
import users from './_routes/users.js';
import visitors from './_routes/visitors.js';
import warehouse from './_routes/warehouse.js';

const ROUTES = {
    accounts,
    assistant,
    activity,
    agents,
    mcp,
    oauth,
    attendance,
    backups,
    bookings,
    chat,
    branches,
    codes,
    consolidation,
    'carrier-sync': carrierSync,
    countries,
    'create-user': createUser,
    customers,
    'dashboard-layout': dashboardLayout,
    dashboard,
    delivery,
    integrations,
    login,
    'main-office': mainOffice,
    notifications,
    scanner,
    pickups,
    packing,
    'postal-lookup': postalLookup,
    portal,
    pos,
    profile,
    push,
    status,
    stock,
    summary,
    todos,
    track,
    transfers,
    users,
    visitors,
    warehouse
};

// Longest job (carrier sync) needs up to 60s.
export const config = { maxDuration: 60 };

export default async function handler(req, res) {
    const query = req.query || {};
    const name = String(query.__route || '').split('/')[0];
    delete query.__route; // handlers see the same query string as before
    const route = Object.prototype.hasOwnProperty.call(ROUTES, name) ? ROUTES[name] : null;
    if (!route) return res.status(404).json({ error: 'Not found' });
    // every change (POST / PUT / PATCH / DELETE) is written to the activity log — see api/_lib/audit.js
    return withAudit(name, route, req, res);
}
