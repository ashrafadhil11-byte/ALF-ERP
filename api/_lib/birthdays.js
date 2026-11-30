// File: api/_lib/birthdays.js — colleagues' birthdays, told by Farah in each person's chat.
// The morning job (≈ 6 am Oman) posts: "tomorrow is X's birthday" (the day before) and "today is X's birthday"
// (on the day) to every active colleague, and a wish to X. Born on 29 Feb → 28 Feb in other years.
// The birthday card itself is shown by the app (web/src/components/BirthdayCard.tsx).
import { serviceHeaders } from './auth.js';
import { postFromAssistant } from './ai-tasks.js';

const rest = () => `${process.env.SUPABASE_URL}/rest/v1`;
const first = (n) => String(n || '').trim().split(/\s+/)[0] || 'a colleague';
const leap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** "MM-DD" of this person's birthday in year y (29 Feb → 28 Feb when y is not a leap year) */
export function birthdayIn(dob, y) {
    const md = String(dob || '').slice(5, 10);
    if (!/^\d\d-\d\d$/.test(md)) return null;
    return md === '02-29' && !leap(y) ? '02-28' : md;
}

/** who has a birthday on this day (YYYY-MM-DD) */
export const bornOn = (people, day) => people.filter(p => birthdayIn(p.date_of_birth, +day.slice(0, 4)) === day.slice(5, 10));

/** the messages for one day: [{ to, text }] */
export function birthdayMessages(people, today) {
    const tomorrow = new Date(Date.parse(today + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10);
    const out = [];
    for (const b of bornOn(people, today)) {
        out.push({ to: b.id, text: `🎂🎉 Happy birthday, ${first(b.full_name)}! Wishing you a wonderful year ahead — from all of us at Al-Farha Cargo. 🎈` });
        for (const c of people) if (c.id !== b.id) out.push({ to: c.id, text: `🎉 Today is ${b.full_name}'s birthday! Send ${first(b.full_name)} a wish 🎂  /app/messages?to=${b.id}` });
    }
    for (const b of bornOn(people, tomorrow)) {
        for (const c of people) if (c.id !== b.id) out.push({ to: c.id, text: `🎈 Heads up: tomorrow is ${b.full_name}'s birthday 🎂` });
    }
    return out;
}

/** run once each morning (the carrier-sync cron) */
export async function birthdayNotes(today) {
    const r = await fetch(`${rest()}/employees?active=not.is.false&date_of_birth=not.is.null&select=id,full_name,date_of_birth`, { headers: serviceHeaders() });
    if (!r.ok) throw new Error(`employees: ${r.status}`);
    let sent = 0;
    for (const m of birthdayMessages(await r.json(), today)) {
        try { await postFromAssistant(m.to, m.text); sent++; } catch (e) { console.error('[birthdays]', e.message); }
    }
    return { sent };
}
