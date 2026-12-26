import { expect, test, vi } from 'vitest';
const api = vi.fn();
vi.mock('./api', () => ({ api: (...a: unknown[]) => api(...a) }));
import { printBody } from './printMany';

const item = (awb: string, boxes: number) => ({ booking: { awb, consignee: 'R', pieces: boxes, boxes: Array.from({ length: boxes }, () => ({ weight: 5 })) }, invoice: null, branch: { branch_name: 'Salalah' } });
const pages = (html: string) => html.split('class="page').length - 1;

test('several shipments in one print: a label per box, asked for in parts', async () => {
    const many = Array.from({ length: 30 }, (_, i) => `A${i + 1}`);
    api.mockImplementation(async (u: string) => ({ items: new URLSearchParams(u.split('?')[1]).get('awbs')!.split(',').map(a => item(a, 2)) }));
    expect(pages(await printBody(many, 'labels', 'tag'))).toBe(60);
    expect(api).toHaveBeenCalledTimes(2);
    expect(pages(await printBody(['A1', 'A2'], 'invoices', 'set'))).toBe(4);
    expect(api.mock.lastCall![0]).toContain('sign=1');
});

test('a shipment that cannot be printed stops the print and is named', async () => {
    api.mockResolvedValue({ items: [item('A1', 1)] });
    await expect(printBody(['A1', 'A2'], 'labels', 'tag')).rejects.toThrow('A2');
});
