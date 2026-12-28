import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { citiesOf, citiesOfCountry, statesOf } from './geo';
import { GULF } from './gulfPlaces';

const fetch = vi.fn();
beforeEach(() => { fetch.mockReset(); vi.stubGlobal('fetch', fetch); });
afterEach(() => vi.unstubAllGlobals());

it.each(Object.entries(GULF))('%s: built-in regions and places, each once, without the outside service', async (cc, g) => {
    const regions = (await statesOf(cc)).map(x => x.label), all = (await citiesOfCountry(g.country)).map(x => x.label);
    expect(new Set(regions).size).toBe(regions.length);
    expect(new Set(all).size).toBe(all.length);
    for (const n of regions) {
        const names = (await citiesOf(g.country, n)).map(x => x.label);
        expect(names.length).toBeGreaterThan(2);
        expect(new Set(names).size).toBe(names.length);
        for (const x of names) { expect(all).toContain(x); expect(x).toBe(x.trim()); }
    }
    expect(fetch).not.toHaveBeenCalled();
});

it('has the number of regions each country really has', () => {
    expect(Object.fromEntries(Object.entries(GULF).map(([k, g]) => [k, g.regions.length]))).toEqual({ AE: 7, SA: 13, QA: 8, KW: 6, BH: 4 });
});

it('region names saved from the old list or a postcode lookup still find their cities', async () => {
    for (const [country, region, city] of [
        ['United Arab Emirates', 'Abu Dhabi Emirate', 'Al Ain'], ['United Arab Emirates', 'Ras al-Khaimah', 'Al Rams'],
        ['Saudi Arabia', 'Ash Sharqiyah', 'Jubail'], ['Saudi Arabia', 'Al-Madinah', 'Yanbu'], ['Saudi Arabia', 'Al Madinah Region', 'Medina'], ['Saudi Arabia', "'Asir Region", 'Abha'], ['Saudi Arabia', 'Al Jawf Region', 'Sakaka'], ['Saudi Arabia', 'Al-Qassim Region', 'Buraydah'], ['Saudi Arabia', "Ha'il Region", 'Hail'], ['Saudi Arabia', 'Jizan Region', 'Jazan'], ['Saudi Arabia', 'Makkah', 'Rabigh'], ['Saudi Arabia', 'Northern Borders Region', 'Arar'],
        ['Qatar', 'Al Rayyan Municipality', 'Al Waab'], ['Qatar', 'Madinat ash Shamal', 'Fuwayrit'], ['Qatar', 'Al-Shahaniya', 'Dukhan'],
        ['Kuwait', 'Al-Kuwayt', 'Kuwait City'], ['Kuwait', 'Al-Ahmadi', 'Fahaheel'], ['Kuwait', 'Capital Governorate', 'Sharq'], ['Kuwait', 'Mubarak Al-Kabeer Governorate', 'Sabah Al Salem'],
        ['Bahrain', 'Muharraq Governorate', 'Arad'], ['Bahrain', 'Southern Governorate', 'Riffa'],
    ]) expect((await citiesOf(country, region)).map(c => c.label), `${country}, ${region}`).toContain(city);
    expect(await citiesOf('Kuwait', 'Elsewhere')).toEqual([]);
});

it('other names are shown beside the place, so typing them finds it', async () => {
    expect((await citiesOf('Saudi Arabia', 'Makkah'))[0]).toMatchObject({ label: 'Mecca', sub: 'Makkah' });
    expect((await citiesOfCountry('Saudi Arabia')).find(x => x.label === 'Hofuf')?.sub).toBe('Al Ahsa · Eastern Province');
    expect((await citiesOfCountry('Bahrain')).find(x => x.label === 'Sitra')?.sub).toBe('Capital / Southern');
});
