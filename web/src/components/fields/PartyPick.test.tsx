import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PartyPick, courierOptions, partyOptions } from './PartyPick';

afterEach(cleanup);
const LIST = [
    { id: 3, name: 'Muscat Packaging', kind: 'supplier', city: 'Muscat', services: ['materials'] },
    { id: 2, name: 'Eagle', kind: 'agent', city: 'Muscat', services: ['air', 'sea'] },
    { id: 1, name: 'Aramex', kind: 'both', city: null, services: null }
];
const names = () => screen.getAllByRole('option').map(o => o.getAttribute('data-value'));
const openIt = () => fireEvent.click(screen.getByRole('button', { name: /^Agent/ }));

describe('the agent and supplier list', () => {
    it('groups agents first, then suppliers, each A–Z, with city and services', () => {
        const o = partyOptions(LIST, { amount: p => `${p.id}.000` });
        expect(o.map(x => [x.group, x.label, x.value])).toEqual([['Agents', 'Aramex', '1'], ['Agents', 'Eagle', '2'], ['Suppliers', 'Muscat Packaging', '3']]);
        expect(o[1].note).toBe('Muscat · Air, Sea');
        expect(o[1].amount).toBe('2.000');
    });
    it('a courier that is saved is not listed twice', () => {
        expect(courierOptions(LIST.slice(1), ['ARAMEX', 'UPS']).map(x => x.value)).toEqual(['Aramex', 'Eagle', 'UPS']);
    });
    it('the chosen one is readable by id, and "none" clears it', () => {
        render(<PartyPick id="p" none="No agent" options={partyOptions(LIST)} />);
        openIt(); fireEvent.click(screen.getByText('Eagle'));
        expect((document.getElementById('p') as HTMLInputElement).value).toBe('2');
        expect(screen.queryByRole('listbox')).toBeNull();
        openIt(); fireEvent.click(screen.getAllByRole('option')[0]);
        expect((document.getElementById('p') as HTMLInputElement).value).toBe('');
    });
    it('a required one stops the form and says so', () => {
        const sent = vi.fn(e => e.preventDefault());
        render(<form onSubmit={sent}><PartyPick id="p" required options={partyOptions(LIST)} /><button>Save</button></form>);
        fireEvent.click(screen.getByText('Save'));
        expect(sent).not.toHaveBeenCalled();
        expect(screen.getByRole('alert')).toBeTruthy();
    });
    it('typing finds by name or city; a new name can be used only where allowed; Enter does not send the form', () => {
        const got = vi.fn();
        render(<PartyPick id="p" allowCustom value="" onChange={got} options={partyOptions(LIST, { byName: true })} />);
        openIt();
        const box = screen.getByRole('combobox');
        fireEvent.change(box, { target: { value: 'musc sea' } });
        expect(names()).toEqual(['Eagle', 'musc sea']);
        fireEvent.change(box, { target: { value: 'eagle' } });
        expect(names()).toEqual(['Eagle']);
        fireEvent.change(box, { target: { value: 'New Courier' } });
        expect(fireEvent.keyDown(box, { key: 'Enter' })).toBe(false);
        expect(got).toHaveBeenLastCalledWith('New Courier');
    });
    it('Esc closes only the list, and choosing marks the form as changed', () => {
        const esc = vi.fn(); document.addEventListener('keydown', esc);
        const { container } = render(<div data-guard=""><PartyPick id="p" options={partyOptions(LIST)} /></div>);
        openIt(); fireEvent.keyDown(document.querySelector('[data-party-list]')!, { key: 'Escape' });
        expect(screen.queryByRole('listbox')).toBeNull(); expect(esc).not.toHaveBeenCalled();
        openIt(); fireEvent.click(screen.getByText('Eagle'));
        expect((container.firstChild as HTMLElement).dataset.dirty).toBe('1');
        document.removeEventListener('keydown', esc);
    });
});
