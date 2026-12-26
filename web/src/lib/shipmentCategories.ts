// All Shipments by category: the statuses grouped the way staff speak about a shipment. Uses each status's stage, so a
// status added later falls into its category by itself. Cancelled is in none (the status filter still finds it).
export type Status = { code: string; label: string; stage: number | null; is_exception?: boolean };
export type Counts = Record<string, number>;

export const CATEGORIES = [
    { id: 'origin', label: 'Origin', stages: [1, 2, 3] },
    { id: 'transit', label: 'In transit', stages: [4, 5] },
    { id: 'destination', label: 'Destination', stages: [6] },
    { id: 'lastmile', label: 'Last mile', stages: [7] },
    { id: 'delivered', label: 'Delivered', stages: [8, 9] },
    { id: 'issues', label: 'On hold and issues', stages: [] }
] as const;

export function categoryOf(s?: Status | null): string {
    if (!s || s.code === 'CANCELLED') return '';
    if (s.is_exception) return 'issues';
    return CATEGORIES.find(c => (c.stages as readonly number[]).includes(s.stage ?? 0))?.id || '';
}
export const statusesIn = (statuses: Status[], category: string) => statuses.filter(s => categoryOf(s) === category);
export const countIn = (statuses: Status[], counts: Counts, category: string) => statusesIn(statuses, category).reduce((n, s) => n + (counts[s.code] || 0), 0);
