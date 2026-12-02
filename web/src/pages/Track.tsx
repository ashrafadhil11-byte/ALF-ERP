// Customer tracking now lives on its own site (track-alf.vercel.app), so customers never use the ERP's address.
// Old links (/app/track?awb=…&r=…, /track.html?awb=…) forward there, keeping the tracking number and review token.
import { useEffect } from 'react';
import { TRACK_SITE, trackLink } from '../lib/trackLink';

export function Track() {
    useEffect(() => {
        const q = new URLSearchParams(location.search);
        const awb = q.get('awb');
        location.replace(awb ? trackLink(awb, q.get('r')) : TRACK_SITE);
    }, []);
    return <p style={{ fontFamily: 'system-ui, sans-serif', textAlign: 'center', marginTop: '40vh', color: '#6B7280' }}>Opening your tracking page…</p>;
}
