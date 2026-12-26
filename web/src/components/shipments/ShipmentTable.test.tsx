import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { LoadCards, ShipmentTable } from './ShipmentTable';
import { loadNumber, loadTotals, payText, rowsCsv, toCollect, type Load, type Row } from '../../lib/shipmentRows';

afterEach(cleanup);
const L: Load = { id: 7, kind: 'mawb', mawb: '910-48219046', flight_no: 'WY 203', departure_date: '2026-12-26', can_open: true };
const row = (n: number, x: Partial<Row> = {}): Row => ({ awb: `A${n}`, booked_at: '2026-12-01', pieces: 2, weight: 10, consignee: `R${n}`, loads: [], pay: null, ...x });
const rows = [row(1, { loads: [L], pay: { currency: 'OMR', total: 20, balance: 5.5 } }), row(2), row(3, { pay: { currency: 'INR', total: 900, balance: 900 } }), row(4)];
const base = { statuses: {}, onOpen: () => {}, onLoad: () => {}, onLabel: () => {}, onMenu: () => {}, delivered: false, empty: null };

test('Shift + click ticks the rows between; the heading box ticks every shown row', () => {
    const onSelect = vi.fn();
    render(<ShipmentTable {...base} rows={rows} selected={new Set()} onSelect={onSelect} />);
    fireEvent.click(screen.getByLabelText('Select A1'));
    fireEvent.click(screen.getByLabelText('Select A3'), { shiftKey: true });
    expect(onSelect.mock.calls.map(c => c[0].map((r: Row) => r.awb))).toEqual([['A1'], ['A1', 'A2', 'A3']]);
    fireEvent.click(screen.getByLabelText('Select all shown'));
    expect(onSelect.mock.lastCall![0]).toHaveLength(4);
});

test('the load and the payment read plainly; the load opens its shipments, not the row', () => {
    const onLoad = vi.fn(), onOpen = vi.fn();
    render(<ShipmentTable {...base} rows={rows} selected={new Set()} onSelect={() => {}} onLoad={onLoad} onOpen={onOpen} />);
    fireEvent.click(screen.getByTitle('Show everything in MAWB 910-48219046'));
    expect(onLoad).toHaveBeenCalledWith(L);
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.getByText('5.500 left')).toBeTruthy();
    expect(screen.getAllByText('Not in a load yet')).toHaveLength(3);
});

test('a split shipment counts only its boxes in this load', () => {
    const split = row(5, { pieces: 5, loads: [{ ...L, pieces: [1, 2] }] });
    expect(loadTotals(L, [rows[0], split])).toMatchObject({ boxes: 4, kg: null });
    render(<MemoryRouter><LoadCards loads={[L]} rows={[rows[0]]} branchName={() => 'Salalah'} onPick={() => {}} onSelectAll={() => {}} /></MemoryRouter>);
    expect(screen.getByText('Open load').getAttribute('href')).toContain('load=7');
});

test('numbers, money and the CSV file', () => {
    expect(loadNumber(L)).toEqual({ prefix: '910', rest: '4821 9046' });
    expect(loadNumber({ kind: 'mawb', mawb: 'GR100MANIEGL02' })).toEqual({ prefix: '', rest: 'GR100MANIEGL02' });
    expect(payText({ currency: 'OMR', total: 5, balance: 0 })).toBe('Paid');
    expect(toCollect(rows)).toBe('OMR 5.500 + INR 900.00');
    const csv = rowsCsv([row(1, { shipper: '=HYPERLINK("x")', shipper_phone: '+968 9000' })]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('"+968 9000"');
});
