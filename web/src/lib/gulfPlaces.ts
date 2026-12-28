// Built-in places for the Gulf countries other than Oman (Oman: admin/components/oman-places.js, with postal codes).
// country → region → cities and towns, main city first, one spelling each. 'Mecca|Makkah' = the name saved, and another
// name people type for it. A place split between two regions is under both (Sitra, Masafi).
// The outside list (countriesnow.space) repeats places ("Al Hufuf" / "Al Hufūf"), misses many and still shows regions
// that no longer exist, so these countries do not use it.
//
// Sources (December 2026):
//  UAE      Wikipedia "List of cities in the United Arab Emirates", "Al Ain Region"; the seven Al Dhafra towns also at
//           https://u.ae/en/about-the-uae/the-seven-emirates/abu-dhabi and DMT "Plan Al Dhafra"
//  Saudi    Wikipedia "List of governorates of Saudi Arabia" (2022 census) and "List of cities and towns in Saudi Arabia"
//  Qatar    Wikipedia "List of cities in Qatar" and "Municipalities of Qatar" (the eight since 2014/15)
//  Kuwait   Wikipedia "Areas of Kuwait" (areas with PACI figures)
//  Bahrain  Wikipedia "Governorates of Bahrain" (four since September 2014) and each governorate's settlements
type Region = { name: string; places: string[]; also?: string[] };

/** 'Dubai, Hatta' → ['Dubai', 'Hatta'] ; also = other names the same region is saved under */
const r = (name: string, places: string, also = ''): Region => ({ name, places: places.split(', '), also: also ? also.split(', ') : [] });

export const GULF: Record<string, { country: string; regions: Region[] }> = {
    AE: {
        country: 'United Arab Emirates', regions: [
            r('Dubai', 'Dubai, Deira, Bur Dubai, Al Satwa, Al Quoz, Al Qusais, Jebel Ali, Al Khawaneej, Al Awir, Al Ruwayyah, Lahbab, Al Lisaili, Hatta'),
            r('Abu Dhabi', "Abu Dhabi, Al Ain, Musaffah, Mohammed Bin Zayed City, Khalifa City, Bani Yas, Al Shamkha, Al Falah, Al Shahama, Al Rahba, Al Samha, Al Wathba, Al Ajban, Madinat Zayed, Ruwais|Al Dhannah, Ghayathi, Liwa, Al Mirfa, Al Sila, Delma Island|Dalma, Habshan, Sweihan, Al Hayer, Al Shwaib, Nahel, Al Faqa, Al Yahar, Remah, Mezyad, Al Wagan, Al Qua'a"),
            r('Sharjah', 'Sharjah, Al Khan, Khor Fakkan, Kalba, Al Dhaid, Al Hamriyah, Al Madam, Dibba Al Hisn, Mleiha, Al Bataeh, Zubarah'),
            r('Ajman', 'Ajman, Masfout, Al Manama'),
            r('Umm Al Quwain', 'Umm Al Quwain, Falaj Al Mualla, Al Rafaah, Al Salamah'),
            r('Ras Al Khaimah', "Ras Al Khaimah, Al Rams, Al Jazirah Al Hamra, Al Ghail, Masafi, Digdaga, Adhen, Al Jeer, Ghalilah, Khor Khwair, Khatt, Shaam, Al Hamraniyah, Asimah, Al Qor, Huwaylat"),
            r('Fujairah', 'Fujairah, Dibba Al Fujairah, Masafi, Al Bidya, Murbah|Mirbah, Qidfa, Al Aqah, Dhadna, Sakamkam, Al Bithnah, Al Halah'),
        ],
    },
    SA: {
        country: 'Saudi Arabia', regions: [
            r('Riyadh', "Riyadh, Al Kharj|Al Saih, Al Dawadmi, Al Majmaah, Diriyah, Wadi Al Dawasir, Al Zulfi, Afif, Al Quwayiyah, Al Muzahimiyah, Al Dilam, Layla|Al Aflaj, Shaqra, Hotat Bani Tamim, Rumah, Al Sulayyil, Al Rayn, Dhurma, Huraymila, Thadiq, Al Ghat, Al Hariq, Marat"),
            r('Makkah', 'Mecca|Makkah, Jeddah, Taif, Al Qunfudhah, Rabigh, King Abdullah Economic City, Bahrah, Al Jumum, Al Lith, Al Ardiyat, Khulais, Ranyah, Turubah, Al Khurmah, Adham, Al Muwayh, Maysan, Al Kamil', 'Mecca'),
            r('Madinah', "Medina|Madinah, Yanbu, Al Ula, Badr, Mahd Al Dhahab, Khaybar, Al Hunakiyah, Wadi Al Fara, Al Ais", 'Medina'),
            r('Eastern Province', 'Dammam, Al Khobar, Dhahran, Hofuf|Al Ahsa, Al Mubarraz, Jubail, Hafar Al Batin, Qatif, Saihat, Safwa, Tarout, Ras Tanura, Khafji, Nariyah, Abqaiq|Buqayq, Qaryat Al Ulya', 'Ash Sharqiyah, Eastern'),
            r('Qassim', "Buraydah|Buraidah, Unaizah, Ar Rass, Al Bukayriyah, Al Badai, Al Mithnab, Al Nabhaniyah, Asyah, Riyadh Al Khabra, Uyun Al Jiwa, Dhariyah, Uqlat Al Suqur, Al Shimasiyah"),
            r('Asir', "Abha, Khamis Mushait, Muhayil, Bisha, Ahad Rafidah, Balqarn, Sarat Abidah, Rijal Almaa, Al Majaridah, Bariq, Al Namas, Tathlith, Dhahran Al Janub, Al Birk, Tarib, Al Harajah, Tanomah, Al Amwah"),
            r('Tabuk', "Tabuk, Umluj, Al Wajh, Duba, Tayma, Haql, Al Bad, NEOM"),
            r('Hail', 'Hail, Al Hait, Baqaa, Al Shinan, Al Shamli, Sumaira, Al Sulaimi, Mawqaq, Al Ghazalah'),
            r('Northern Borders', 'Arar, Rafha, Turaif, Al Uwayqilah', 'Al Hudud Ash Shamaliyah'),
            r('Jazan', 'Jazan|Jizan, Sabya, Abu Arish, Samtah, Ahad Al Masarihah, Baish, Al Ardah, Al Darb, Damad, Al Dayer, Al Tuwal, Al Eidabi, Harub, Fayfa, Al Rayth, Farasan, Al Harth', 'Jizan'),
            r('Najran', 'Najran, Sharurah, Hubuna, Yadamah, Thar, Badr Al Janub, Khubash'),
            r('Al Bahah', 'Al Bahah, Baljurashi, Al Mikhwah, Al Aqiq, Qilwah, Al Mandaq, Al Qura, Bani Hasan, Al Hajrah', 'Baha'),
            r('Al Jouf', 'Sakaka, Qurayyat, Tabarjal, Dumat Al Jandal, Suwayr', 'Al Jawf'),
        ],
    },
    QA: {
        country: 'Qatar', regions: [
            r('Doha', "Doha, Industrial Area, The Pearl, West Bay|Al Dafna, Al Sadd, Old Airport, Najma, Al Mansoura, Bin Mahmoud, Bin Omran, Nuaija, Umm Ghuwailina, Al Hilal, New Salata, Madinat Khalifa, Al Markhiya, Mushayrib|Msheireb, Al Thumama, Duhail, Umm Lekhba, Al Messila, Onaiza", 'Ad Dawhah'),
            r('Al Rayyan', 'Al Rayyan, Al Gharrafa, Abu Hamour, Ain Khaled, Al Waab, Al Aziziya, Muaither, Al Sailiya, Bani Hajer, Al Wajba, Al Luqta, Mesaimeer, Al Mamoura, Izghawa, Mebaireek, Al Karaana, Abu Samra'),
            r('Al Wakrah', 'Al Wakrah, Al Wukair, Mesaieed, Al Mashaf, Birkat Al Awamer, Al Kharrara, Shagra'),
            r('Umm Salal', 'Umm Salal Mohammed, Umm Salal Ali, Al Kharaitiyat, Bu Fasseela'),
            r('Al Daayen', 'Lusail, Al Daayen, Al Kheesa, Umm Qarn, Al Sakhama, Al Ebb, Wadi Al Banat, Rawdat Al Hamama', 'Az Zaayin'),
            r('Al Khor', 'Al Khor, Al Thakhira, Ras Laffan, Simaisma, Al Ghuwariyah', 'Al Khawr, Al Khor and Al Thakhira, Al Khawr wa Adh Dhakhirah'),
            r('Al Shahaniya', 'Al Shahaniya, Dukhan, Umm Bab, Al Jemailiya, Rawdat Rashed, Al Utouriya, Al Nasraniya', 'Ash Shihaniyah'),
            r('Al Shamal', 'Madinat Al Shamal|Al Ruwais, Abu Dhalouf, Al Zubarah, Fuwayrit, Madinat Al Kaaban', 'Madinat Ash Shamal'),
        ],
    },
    KW: {
        country: 'Kuwait', regions: [
            r('Al Asimah', 'Kuwait City, Sharq, Jibla, Mirqab, Shuwaikh, Shuwaikh Industrial Area, Bneid Al Gar, Dasma, Daiya, Mansouriya, Abdullah Al Salem, Nuzha, Faiha, Shamiya, Rawda, Adailiya, Khaldiya, Kaifan, Qadsiya, Qortuba, Surra, Yarmouk, Granada, Sulaibikhat, North West Sulaibikhat, Doha, Nahdha, Qairawan', 'Capital, Al Kuwayt, Kuwait'),
            r('Hawalli', 'Hawalli, Salmiya, Jabriya, Rumaithiya, Salwa, Bayan, Mishref, Shaab, Hateen, Salam, Zahra, Shuhada, Siddiq, Mubarak Al Abdullah, Bidaa, Anjafa', 'Hawally'),
            r('Farwaniya', 'Farwaniya, Khaitan, Jleeb Al Shuyoukh, Abdullah Al Mubarak, Sabah Al Nasser, Ferdous, Ardiya, Ardiya Industrial Area, Andalus, Rabiya, Al Riggai, Ishbiliya, Omariya, Rehab, Al Rai, Dajeej', 'Al Farwaniyah'),
            r('Al Ahmadi', 'Al Ahmadi, Fahaheel, Mangaf, Mahboula, Abu Halifa, Fintas, Egaila, Sabahiya, Riqqa, Hadiya, Dhaher, Jaber Al Ali, Fahad Al Ahmad, Ali Sabah Al Salem, Mina Abdulla, Shuaiba, Sabah Al Ahmad, Sabah Al Ahmad Sea City, Wafra, Wafra Residential, Khairan, Zoor, Bnaider, Julaia, Nuwaiseeb', 'Ahmadi'),
            r('Al Jahra', 'Al Jahra, Saad Al Abdullah, Jaber Al Ahmad, Sulaibiya, Sulaibiya Industrial Area, Qasr, Oyoun, Naeem, Nasseem, Taima, Waha, Amghara, Al Mutlaa, Kabd, Abdali, Salmi, Subiya', 'Jahra'),
            r('Mubarak Al Kabeer', 'Mubarak Al Kabeer, Sabah Al Salem, Al Qurain, Al Qusour, Al Adan, Al Masayel, Abu Ftaira, Abu Al Hasaniya, Fnaitees, Messila, Subhan', 'Mubarak Al Kabir'),
        ],
    },
    BH: {
        country: 'Bahrain', regions: [
            r('Capital', "Manama, Jidhafs, Sanabis, Zinj, Seef, Juffair, Hoora, Gudaibiya, Umm Al Hassam, Bilad Al Qadeem, Karbabad, Tubli, Sanad, Jurdab, Jid Ali, Sitra, Eker, Ma'ameer, Nabih Saleh", 'Al Asimah, Al Manamah'),
            r('Muharraq', 'Muharraq, Al Hidd, Busaiteen, Arad, Galali, Samaheej, Al Dair, Amwaj Islands, Diyar Al Muharraq', 'Al Muharraq'),
            r('Northern', "Hamad Town, A'ali, Salman Town, Budaiya, Diraz, Saar, Janabiya, Barbar, Bani Jamra, Salmabad, Buri, Hamala, Jasra, Malkiya, Karzakan, Dumistan, Dar Kulaib, Shahrakan, Sadad, Karrana, Jannusan, Muqaba, Shakhura, Al Qadam, Sehla", 'Ash Shamaliyah'),
            r('Southern', 'Riffa, Isa Town, Zallaq, Awali, Askar, Jaww, Al Dur, Sakhir, Khalifa City, Nuwaidrat, Sitra, Durrat Al Bahrain, Hawar Islands', 'Al Janubiyah'),
        ],
    },
};

export type GulfPlace = { name: string; also: string; region: string };
const place = (s: string, region: string): GulfPlace => { const [name, also = ''] = s.split('|'); return { name, also, region }; };

/** 'Al-Madinah Region', "Ha'il", 'Ash Sharqiyah Province' → one plain form, so names saved from other lists still match */
const key = (s: string) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f'’‘ʿʾ`]/g, '').toLowerCase().replace(/-/g, ' ')
    .replace(/ (emirate|region|province|governorate|municipality)$/, '').replace(/^al /, '').trim();

const byCountry = (name: string) => Object.values(GULF).find(g => g.country === name);
export const gulfRegions = (iso2: string) => GULF[iso2]?.regions.map(x => x.name);

/** the region's places ([] when the region is not known); undefined for a country that is not built in */
export function gulfPlaces(country: string, region: string): GulfPlace[] | undefined {
    const g = byCountry(country);
    if (!g) return undefined;
    const x = g.regions.find(x => [x.name, ...(x.also || [])].some(n => key(n) === key(region)));
    return x ? x.places.map(p => place(p, x.name)) : [];
}

/** every place of the country once; one that is split keeps both regions */
export function allGulfPlaces(country: string): GulfPlace[] | undefined {
    const out = new Map<string, GulfPlace>();
    const g = byCountry(country);
    for (const x of g?.regions || []) for (const s of x.places) {
        const p = place(s, x.name), had = out.get(p.name);
        if (had) had.region += ' / ' + x.name; else out.set(p.name, p);
    }
    return g && [...out.values()];
}
