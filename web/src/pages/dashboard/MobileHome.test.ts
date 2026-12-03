import { describe, expect, it } from 'vitest';
import { homeTiles } from './MobileHome';

const ids = (a: Parameters<typeof homeTiles>[0]) => homeTiles(a).map(t => t.id);

describe('mobile home tiles: only what each person may use', () => {
    it('counter staff: book, status, phone scanner', () => {
        expect(ids({ role: 'staff', isCashier: false, isDriver: false })).toEqual(['book', 'status', 'phone']);
    });
    it('a driver also gets their deliveries and pickups', () => {
        const t = homeTiles({ role: 'staff', isCashier: false, isDriver: true });
        expect(t.map(x => x.id)).toEqual(['book', 'status', 'driver', 'pickup', 'phone']);
        expect(t.find(x => x.id === 'driver')!.label).toBe('My deliveries');
    });
    it('branch manager: counter sale, deliveries and pickups, no Main Office', () => {
        expect(ids({ role: 'branch_manager', isCashier: false, isDriver: false })).toEqual(['book', 'status', 'sale', 'driver', 'pickup', 'phone']);
    });
    it('Main Office cash: super admin and cashiers only', () => {
        expect(ids({ role: 'super_admin', isCashier: false, isDriver: false })).toContain('mocash');
        expect(ids({ role: 'head_office', isCashier: false, isDriver: false })).not.toContain('mocash');
        expect(ids({ role: 'staff', isCashier: true, isDriver: false })).toContain('mocash');
    });
});
