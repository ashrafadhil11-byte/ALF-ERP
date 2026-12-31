import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
// Stylesheets first: Tailwind, then the shared ui.css, then each page's own CSS (imported by the pages below),
// the same order as the old pages (app.css → ui.css → the page's <style>).
import './index.css';
import '../../admin/components/ui.css'; // the one shared stylesheet, used by old and new pages alike
import { queryClient } from './lib/query';
import { router } from './App';
import { installWheelGuard } from './lib/wheelGuard';
import { installNoZoom } from './lib/noZoom';
import { reloadForNewRelease } from './components/RouteError';
import { startEarly } from './lib/warm';
import { PageSkeleton } from './components/Skeleton';
import '../../admin/components/countries.js'; // window.ALF_COUNTRIES (same data file as the old pages)
import '../../admin/components/oman-places.js'; // window.ALF_OMAN, ALF_OMAN_SEARCH

startEarly();          // the Home numbers start downloading now, while the page's code loads (lib/warm.ts)
installNoZoom();       // two fingers never zoom the app on a phone (lib/noZoom.ts)
installWheelGuard();   // the mouse wheel never changes a number box (lib/wheelGuard.ts)
// a file of an older release failed to load (the app was left open over an update): reload once to the new release
window.addEventListener('vite:preloadError', (e) => { if (reloadForNewRelease()) e.preventDefault(); });

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <QueryClientProvider client={queryClient}>
            <RouterProvider router={router} fallbackElement={<PageSkeleton />} />
        </QueryClientProvider>
    </StrictMode>
);
