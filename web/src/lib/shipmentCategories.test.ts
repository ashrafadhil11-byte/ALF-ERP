import { expect, test } from 'vitest';
import { CATEGORIES, categoryOf, countIn, statusesIn } from './shipmentCategories';

const S = (code: string, stage: number | null, is_exception = false) => ({ code, label: code, stage, is_exception });
const all = [S('BOOKED', 1), S('SORTING', 3), S('EXPORT_CUSTOMS', 4), S('IN_TRANSIT', 5), S('IMPORT_CUSTOMS', 6), S('OUT_FOR_DELIVERY', 7), S('DELIVERED', 8), S('REVIEWED', 9), S('ON_HOLD', null, true), S('CANCELLED', null, true)];

test('every status is in one category, cancelled in none', () => {
    expect(all.map(categoryOf)).toEqual(['origin', 'origin', 'transit', 'transit', 'destination', 'lastmile', 'delivered', 'delivered', 'issues', '']);
    expect(CATEGORIES.flatMap(c => statusesIn(all, c.id)).length).toBe(all.length - 1);
});

test('a category counts all its statuses', () => {
    const counts = { BOOKED: 45, SORTING: 46, ON_HOLD: 1, CANCELLED: 2 };
    expect(countIn(all, counts, 'origin')).toBe(91);
    expect(countIn(all, counts, 'issues')).toBe(1);
    expect(countIn(all, counts, 'lastmile')).toBe(0);
});
