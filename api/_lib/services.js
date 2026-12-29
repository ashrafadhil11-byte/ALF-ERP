// File: api/_lib/services.js — the service types of a booking. The same list for the browser: web/src/lib/services.ts.
export const SERVICES = ['Door to Door', 'Door to Port', 'Express', 'Economy', 'Document'];
/** the service as it is saved, or null when it is not one of ours */
export const serviceOf = (v) => SERVICES.find(s => s.toLowerCase() === String(v ?? '').trim().toLowerCase()) || null;
