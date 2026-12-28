import { beforeAll, describe, expect, it } from 'vitest';
import { ALL_LANDS, cargoMode, landOf, mismatch, landTabs, leaves, shortLand, waitingRows, type StockRow } from './loadBoard';

beforeAll(() => { window.ALF_COUNTRIES = [{ c: 'IN', n: 'India', d: '+91' }, { c: 'AE', n: 'United Arab Emirates', d: '+971' }, { c: 'NP', n: 'Nepal', d: '+977' }]; });
const row = (awb: string, dest_country: string | undefined, more: Partial<StockRow> = {}): StockRow => ({ branch: 'A', awb, dest_country, grp: 'waiting', boxes: [1], boxes_total: 1, weight: 1, seen_at: '2026-12-20T00:00:00Z', ...more });

describe('Loads page', () => {
    it('reads every spelling of a country as one', () => {
        expect(['IN', 'india', ' India '].map(landOf)).toEqual(['India', 'India', 'India']);
        expect(landOf('UAE')).toBe('United Arab Emirates');
        expect(shortLand(landOf('AE'))).toBe('UAE');
        expect(landOf(null)).toBe('');
    });
    it('lists only what is waiting, the oldest booking first', () => {
        expect(waitingRows([row('2', 'India'), row('1', 'India', { seen_at: '2026-12-25T00:00:00Z', booked_at: '2026-12-01T00:00:00Z' }), row('3', 'India', { grp: 'load' }), row('4', 'India', { grp: 'booked' })]).map(r => r.awb)).toEqual(['1', '2']);
    });
    it('makes the country tabs: a shipment in two branches counts once, a load alone has a tab', () => {
        const w = [row('1', 'India'), row('1', 'IN', { branch: 'B' }), row('2', 'India'), row('3', 'UAE')];
        expect(landTabs(w, [{ dest_country: 'Nepal' }, { dest_country: null }], null)).toEqual([{ land: 'India', count: 2 }, { land: 'United Arab Emirates', count: 1 }, { land: 'Nepal', count: 0 }, { land: ALL_LANDS, count: 3 }]);
    });
    it('keeps the tab being looked at when its cargo is all loaded', () => {
        expect(landTabs([], [], 'India')).toEqual([{ land: 'India', count: 0 }]);
    });
    it('says why a shipment does not belong in a load', () => {
        const load = { mode: 'air', kind: 'mawb', dest_country: 'India' };
        expect(mismatch({ cargo: 'Air', dest_country: 'IN' }, load)).toBe('');
        expect(mismatch({ cargo: 'Sea Freight', dest_country: 'India' }, load)).toBe('is Sea cargo');
        expect(mismatch({ cargo: 'Air', dest_country: 'Nepal' }, load)).toBe('goes to Nepal');
        expect(mismatch({ cargo: 'Road', dest_country: 'UAE' }, load)).toBe('is Road cargo and goes to UAE');
        expect(mismatch({ cargo: 'Sea', dest_country: 'India' }, { kind: 'container', dest_country: 'India' })).toBe('');   // an old container without a mode
        expect(mismatch({}, load)).toBe('');                                       // nothing to compare
        expect(mismatch({ cargo: 'Air', dest_country: 'Nepal' }, { ...load, dest_country: null })).toBe('');
        expect(cargoMode('Repair parts')).toBeNull();
    });
    it('says when a load leaves', () => {
        const now = new Date(2026, 11, 28, 23, 30);
        expect(leaves('2026-12-28', now)).toEqual({ text: 'leaves today', late: false });
        expect(leaves('2026-12-29', now)?.text).toBe('leaves tomorrow');
        expect(leaves('2026-12-31', now)?.text).toBe('leaves Thu 31 Dec');
        expect(leaves('2026-12-17', now)).toEqual({ text: 'was due 17 Dec', late: true });
        expect(leaves(null, now)).toBeNull();
    });
});
