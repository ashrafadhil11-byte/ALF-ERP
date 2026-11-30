import { ICONS, ICONS_DUO, NAV_ICONS, NAV_DUO, type IconName, type NavIconName } from '../lib/icons';

const ph = (cls: string, html: string) => (
    <svg className={`${cls} flex-shrink-0`} viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />
);

/** A Phosphor icon (lib/icons.ts). `duo` = duotone (soft fill), for menus and big buttons. */
export function Icon({ name, cls = 'w-4 h-4', duo = false }: { name: IconName; cls?: string; duo?: boolean }) {
    return ph(cls, (duo ? ICONS_DUO : ICONS)[name]);
}

/** A side-menu icon (duotone by default). */
export function NavIcon({ name, cls = 'w-[18px] h-[18px]', duo = true }: { name: NavIconName; cls?: string; duo?: boolean }) {
    return ph(cls, (duo ? NAV_DUO : NAV_ICONS)[name]);
}

/** Raw SVG path markup in a 24×24 line style (for the few drawings that live outside the icon table). */
export function Svg({ d, cls, sw = 2 }: { d: string; cls: string; sw?: number }) {
    return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw}
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: d }} />
    );
}
