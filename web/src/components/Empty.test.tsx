import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Empty, EmptyRow } from './Empty';

describe('Empty', () => {
    it('says what is missing, what to do, and offers the next step', () => {
        const go = vi.fn();
        render(<Empty title="No expenses yet" hint="Tap Add expense." action={{ label: 'Add expense', onClick: go }} />);
        expect(screen.getByText('No expenses yet')).toBeTruthy();
        expect(screen.getByText('Tap Add expense.')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: /Add expense/ }));
        expect(go).toHaveBeenCalledOnce();
    });
    it('fills a whole table row', () => {
        const { container } = render(<table><tbody><EmptyRow cols={5} title="Nothing here" /></tbody></table>);
        expect(container.querySelector('td')?.getAttribute('colspan')).toBe('5');
    });
});
