import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { PhoneShipmentList } from './PhoneShipmentList';
import type { Row } from '../../lib/shipmentRows';

afterEach(cleanup);
const row = (awb: string, x: Partial<Row> = {}): Row => ({ awb, booked_at: '2026-12-01', pieces: 2, weight: 10, consignee: 'Sara', shipper: 'Ali', loads: [], pay: { currency: 'OMR', total: 20, balance: 8 }, ...x });

test('a tap opens one shipment at a time; its details and buttons work', () => {
    const onDetails = vi.fn(), onWhatsApp = vi.fn();
    render(<MemoryRouter><PhoneShipmentList rows={[row('31216342', { shipper_phone: '+968 9' }), row('31216358')]} statuses={{}} onDetails={onDetails} onWhatsApp={onWhatsApp} onMenu={() => {}} empty="" /></MemoryRouter>);
    expect(screen.getAllByText('8.000 left')).toHaveLength(2);
    expect(screen.queryByText('Update')).toBeNull();
    fireEvent.click(screen.getByText('6342'));
    fireEvent.click(screen.getByLabelText('WhatsApp the sender of 31216342'));
    fireEvent.click(screen.getByLabelText('Full details of 31216342'));
    expect([onWhatsApp.mock.calls, onDetails.mock.calls]).toEqual([[['31216342']], [['31216342']]]);
    fireEvent.click(screen.getByText('6358'));
    expect(screen.queryByLabelText('Full details of 31216342')).toBeNull();
    expect(screen.queryByText('WhatsApp')).toBeNull();   // no sender phone, no button
    fireEvent.click(screen.getByText('6358'));
    expect(screen.queryByText('Update')).toBeNull();
});

test('every row shows the branch and the booking date, and where it is now when it moved', () => {
    render(<MemoryRouter><PhoneShipmentList rows={[row('1001', { branch_code: 'ALFSLL', booked_branch: 'ALFSLL' }), row('1002', { branch_code: 'ALFMCT', booked_branch: 'ALFSLL' })]} statuses={{}} onDetails={() => {}} onWhatsApp={() => {}} onMenu={() => {}} empty="" /></MemoryRouter>);
    expect(screen.getByText('ALFSLL')).toBeTruthy();
    expect(screen.getByText('ALFSLL, now ALFMCT')).toBeTruthy();
    expect(screen.getAllByText('Booked 1 Dec')).toHaveLength(2);
});
