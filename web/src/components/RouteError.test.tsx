import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { RouteError, isStaleRelease } from './RouteError';

// a page that fails to open (the same error screen catches a page file that fails to load). The page throws while
// drawing: data routers' loaders need a browser Request, which the test DOM does not have.
const routerWith = (err: Error) => {
    const Boom = () => { throw err; };
    return createMemoryRouter([{ errorElement: <RouteError />, children: [{ path: '/', element: <Boom /> }] }]);
};

describe('a page that cannot open never leaves a blank screen', () => {
    beforeEach(() => { sessionStorage.clear(); });
    afterEach(cleanup);
    it('knows an old release\'s missing page file', () => {
        expect(isStaleRelease(new TypeError('Failed to fetch dynamically imported module: https://x/app/assets/Login-OLD.js'))).toBe(true);
        expect(isStaleRelease(new TypeError('Importing a module script failed.'))).toBe(true);   // iPhone Safari
        expect(isStaleRelease(new Error('Cannot read properties of undefined'))).toBe(false);
    });
    it('an old release: reloads once to the new one', async () => {
        const reload = vi.fn();
        Object.defineProperty(window, 'location', { value: { ...window.location, reload }, writable: true });
        render(<RouterProvider router={routerWith(new TypeError('Importing a module script failed.'))} />);
        expect(await screen.findByText(/Updating to the latest version/)).toBeTruthy();
        expect(reload).toHaveBeenCalledTimes(1);
    });
    it('any other error: a message and a Reload button', async () => {
        render(<RouterProvider router={routerWith(new Error('boom'))} />);
        expect(await screen.findByText('This page could not open')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    });
});
