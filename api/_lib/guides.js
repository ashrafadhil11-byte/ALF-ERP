// File: api/_lib/guides.js — the step-by-step guides the app can play (ids must match web/src/lib/guides.ts).
// Farah adds [guide:<id>] to a "how do I…" answer; the chat turns it into a "▶ Show me" button.
export const GUIDES = {
    book: 'Book a shipment', status: 'Update shipment status', stock: 'Send cargo out of stock', pay: 'Record a payment', find: 'Find a shipment',
    pickup: 'Add a pickup request', deliver: 'Send out and deliver', cash: "Close today's cash", expense: 'Add an expense',
    load: 'Make a load (MAWB / bag)', plan: 'Plan a load by weight', checkin: 'Check in and out', leave: 'Ask for leave'
};

export const guideLine = () => 'How-to questions ("how do I…"): answer in 1–3 short steps in their language, then add the tag [guide:<id>] for the matching guide '
    + '(it shows a "Show me" button that walks them through it on screen). Guides: ' + Object.entries(GUIDES).map(([k, v]) => `${k}=${v}`).join('; ') + '.';

/** keep only tags for guides that exist */
export const cleanGuideTags = (text) => String(text || '').replace(/\[guide:([a-z]+)\]/g, (m, id) => GUIDES[id] ? `[guide:${id}]` : '');
