import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEmail, dueEmails, sendOnOf, validEmail, DEFAULT_SEND_ON } from '../api/_lib/customerEmail.js';

const b = { awb: '311000045', shipper: 'Ali Hassan', consignee: 'Fathima S.', origin_city: 'Salalah', dest_city: 'Kochi', dest_country: 'India',
    pieces: 3, chargeable_weight: 42.5, booked_at: '2026-11-30T08:00:00Z', branch_code: 'ALFSLL' };

test('chosen updates: default, a list, none', () => {
    assert.deepEqual(sendOnOf(undefined), DEFAULT_SEND_ON);
    assert.deepEqual(sendOnOf('BOOKED, delivered'), ['BOOKED', 'DELIVERED']);
    assert.deepEqual(sendOnOf('NONE'), ['NONE']);   // nothing matches
});

test('only chosen updates, with a good address, not sent before', () => {
    const list = [
        { ...b, current_status_code: 'DELIVERED', shipper_email: 'ali@example.com' },
        { ...b, awb: '2', current_status_code: 'IN_TRANSIT', shipper_email: 'x@example.com' },          // not chosen
        { ...b, awb: '3', current_status_code: 'BOOKED', shipper_email: 'not-an-email' },               // bad address
        { ...b, awb: '4', current_status_code: 'BOOKED', customers: { email: 'saved@example.com' } },   // from the customer
        { ...b, awb: '5', current_status_code: 'OUT_FOR_DELIVERY', shipper_email: 'y@example.com' }     // sent before
    ];
    const due = dueEmails(list, DEFAULT_SEND_ON, new Set(['5|OUT_FOR_DELIVERY']));
    assert.deepEqual(due.map(x => [x.b.awb, x.to]), [['311000045', 'ali@example.com'], ['4', 'saved@example.com']]);
    assert.equal(validEmail('a@b.co'), true);
    assert.equal(validEmail('a@b'), false);
});

test('the email: subject, greeting, details, tracking link, no raw HTML from data', () => {
    const m = buildEmail({ ...b, consignee: '<script>x</script>' }, 'OUT_FOR_DELIVERY', { site_url: 'https://erp.example.com/', branch_phone: '+968 2321 0000' });
    assert.match(m.subject, /Out for delivery today — 311000045/);
    assert.match(m.html, /Hello Ali,/);
    assert.match(m.html, /https:\/\/erp\.example\.com\/app\/track\?awb=311000045/);
    assert.match(m.html, /\+968 2321 0000/);
    assert.ok(!m.html.includes('<script>x'));
    assert.match(m.text, /Track: https:\/\/erp\.example\.com\/app\/track\?awb=311000045/);
    assert.match(buildEmail(b, 'IMPORT_CUSTOMS').html, /cleared by customs/);
});
