// A page that could not open. Usually a new release: an app left open (the installed phone app stays in the
// background for days) asks for a page file of the old release, which is gone. Then it reloads once by itself and
// gets the new release. Anything else shows a message and a Reload button, never a blank white screen.
import { useRouteError } from 'react-router-dom';

const KEY = 'alf_release_reload';
let reloadingNow = false;   // a reload already started (the error screen may draw more than once)

/** A page file (script) of an older release that is no longer there. */
export function isStaleRelease(e: unknown) {
    return /dynamically imported module|Importing a module script failed|error loading dynamically imported|Unable to preload|MIME type|ChunkLoadError|Failed to fetch dynamically/i.test(String((e as Error)?.message || e));
}

/** Reload to the new release, at most once a minute (never a reload loop). true when it reloads. */
export function reloadForNewRelease() {
    try {
        const last = Number(sessionStorage.getItem(KEY) || 0);
        if (Date.now() - last < 60_000) return false;
        sessionStorage.setItem(KEY, String(Date.now()));
    } catch { /* private mode: still reload once */ }
    reloadingNow = true;
    location.reload();
    return true;
}

export function RouteError() {
    const err = useRouteError();
    const reloading = isStaleRelease(err) && (reloadingNow || reloadForNewRelease());
    if (reloading) return <p className="m-auto text-sm text-gray-500 p-8" data-route-error="reloading">Updating to the latest version…</p>;
    return (
        <div className="m-auto max-w-sm w-full rounded-3xl bg-white p-6 text-center shadow-[0_20px_50px_-20px_rgba(17,24,39,0.35)]" data-route-error role="alert">
            <p className="text-lg font-extrabold text-gray-900">This page could not open</p>
            <p className="text-sm text-gray-500 mt-1.5">Check the connection and reload. If it happens again, tell your admin.</p>
            <button type="button" onClick={() => location.reload()} className="mt-5 w-full h-12 rounded-2xl bg-[#E86D58] text-white font-bold active:scale-[0.98] transition-transform">Reload</button>
            <button type="button" onClick={() => location.replace('/app/super-dashboard')} className="mt-2 w-full h-11 rounded-2xl text-sm font-bold text-gray-500">Go to Home</button>
        </div>
    );
}
