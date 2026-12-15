// Who is signed in. Same localStorage keys as the old pages, so both versions share one sign-in.
import { forgetAll } from './warm';
export type Role = 'super_admin' | 'head_office' | 'branch_manager' | 'staff' | string;

const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };

/** The signed-in user's token payload (Supabase JWT), or null. */
export function jwtPayload(): Record<string, any> | null {
    try {
        const part = (read('cargo_auth_token') || '').split('.')[1];
        if (!part) return null;
        return JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    } catch { return null; }
}

export const session = {
    token: () => read('cargo_auth_token'),
    role: (): Role => read('cargo_user_role') || 'staff',
    name: () => read('cargo_user_name') || '',
    isWarehouse: () => read('cargo_is_warehouse') === '1',
    isCashier: () => read('cargo_is_cashier') === '1',
    isAdmin: () => ['super_admin', 'head_office'].includes(session.role()),
    signOut() {
        // the installed app keeps its PIN: it signs this person in again (appLock.ts); the kept page data goes
        forgetAll();
        for (const k of ['cargo_auth_token', 'cargo_user_role', 'cargo_is_warehouse', 'cargo_is_cashier']) localStorage.removeItem(k);
        try { sessionStorage.removeItem('alf_wh_token'); sessionStorage.removeItem('alf_mo_token'); } catch { /* ignore */ }
        location.replace('/app/login');
    }
};
