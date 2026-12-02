// Customer tracking lives on its own site (github: track-alf, Vercel: track-alf.vercel.app), so customers never get
// the ERP's address. Every link we send to a customer is built here.
export const TRACK_SITE = 'https://track-alf.vercel.app';

/** short link: https://track-alf.vercel.app/t/32216127 (+ ?r=<token> on the delivery review link) */
export const trackLink = (awb?: string | null, reviewToken?: string | null) =>
    `${TRACK_SITE}/t/${encodeURIComponent(String(awb || '').trim())}${reviewToken ? `?r=${encodeURIComponent(reviewToken)}` : ''}`;
