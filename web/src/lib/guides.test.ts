import { describe, expect, it } from 'vitest';
import { GUIDES, LANGS, UI, guideFor } from './guides';
import { PAGES } from './pages';

describe('guides', () => {
    const langs = LANGS.map(([k]) => k);
    it('every title, step and button has all four languages', () => {
        const texts = [...GUIDES.flatMap(g => [g.title, ...g.steps.map(s => s.text)]), ...Object.values(UI)];
        for (const t of texts) for (const l of langs) expect(t[l]?.trim().length, `${t.en} / ${l}`).toBeGreaterThan(0);
    });
    it('steps point at real pages; ids are unique', () => {
        const files = new Set(PAGES.map(p => p.file));
        for (const g of GUIDES) for (const s of g.steps) expect(files.has(s.page)).toBe(true);
        expect(new Set(GUIDES.map(g => g.id)).size).toBe(GUIDES.length);
    });
    it('staff do not see manager / head-office guides', () => {
        const ids = GUIDES.filter(g => guideFor(g, 'staff')).map(g => g.id);
        expect(ids).toContain('book');
        expect(ids).not.toContain('cash');
        expect(ids).not.toContain('plan');
        expect(GUIDES.filter(g => guideFor(g, 'super_admin'))).toHaveLength(GUIDES.length);
    });
});
