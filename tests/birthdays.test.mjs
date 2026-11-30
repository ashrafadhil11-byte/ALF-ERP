import test from 'node:test';
import assert from 'node:assert/strict';
import { birthdayIn, bornOn, birthdayMessages } from '../api/_lib/birthdays.js';

const people = [
    { id: 'a', full_name: 'Ali Hassan', date_of_birth: '1990-12-01' },
    { id: 'b', full_name: 'Sara K', date_of_birth: '1995-11-30' },
    { id: 'c', full_name: 'Leap Day', date_of_birth: '1992-02-29' }
];

test('29 Feb birthdays fall on 28 Feb in other years', () => {
    assert.equal(birthdayIn('1992-02-29', 2027), '02-28');
    assert.equal(birthdayIn('1992-02-29', 2028), '02-29');
    assert.equal(birthdayIn(null, 2027), null);
    assert.deepEqual(bornOn(people, '2027-02-28').map(p => p.id), ['c']);
});

test('day before and on the day: colleagues told, the person wished', () => {
    const m = birthdayMessages(people, '2026-11-30');
    // today: Sara — a wish to her, a note to Ali and Leap
    assert.match(m.find(x => x.to === 'b').text, /Happy birthday, Sara/);
    assert.equal(m.filter(x => /Today is Sara K's birthday/.test(x.text)).length, 2);
    assert.ok(m.find(x => x.to === 'a' && /\/app\/messages\?to=b/.test(x.text)));
    // tomorrow: Ali — told to the others, not to Ali
    const t = m.filter(x => /tomorrow is Ali Hassan's birthday/.test(x.text));
    assert.deepEqual(t.map(x => x.to).sort(), ['b', 'c']);
    assert.equal(birthdayMessages(people, '2026-06-01').length, 0);
});
