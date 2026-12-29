// The service types of a booking. The same list for the server: api/_lib/services.js.
export const SERVICES = ['Door to Door', 'Door to Port', 'Express', 'Economy', 'Document'];
/** what one service costs for a destination and cargo type (from /api/accounts?view=booking_options). own: it has its own rate card */
export type ServicePrice = { service: string; text: string | null; own: boolean };
