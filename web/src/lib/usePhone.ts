// Phones and tablets: below 1024 px, where the bottom bar shows and pages use their app layout.
import { useEffect, useState } from 'react';

export const PHONE_QUERY = '(max-width: 1023px)';

export function usePhone() {
    const [on, setOn] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(PHONE_QUERY).matches);
    useEffect(() => {
        const m = window.matchMedia?.(PHONE_QUERY);
        if (!m) return;
        const f = () => setOn(m.matches);
        m.addEventListener('change', f);
        return () => m.removeEventListener('change', f);
    }, []);
    return on;
}
