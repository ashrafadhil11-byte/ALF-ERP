// Code 128 (set B) barcodes drawn as SVG, no library and no network (the old label loaded JsBarcode from a CDN).
// Each symbol is 6 widths (bar, space, …) in modules; the stop symbol has 7.
export const C128 = ['212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
    '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
    '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
    '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
    '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
    '114131', '311141', '411131', '211412', '211214', '211232', '2331112'];

/** the symbol values: start B (104), the characters, the checksum, stop (106); characters outside ASCII 32-126 are left out */
export function code128Values(text: string): number[] {
    const v = [104];
    for (const ch of String(text)) { const c = ch.charCodeAt(0); if (c >= 32 && c <= 126) v.push(c - 32); }
    let sum = v[0]; for (let i = 1; i < v.length; i++) sum += v[i] * i;
    v.push(sum % 103, 106);
    return v;
}

/** SVG of a Code 128 barcode (bars only; it stretches to the width and height the page gives it) */
export function code128Svg(text: string, height = 60): string {
    let x = 10, r = '';
    for (const c of code128Values(text)) {
        const p = C128[c];
        for (let i = 0; i < p.length; i++) { const w = +p[i]; if (i % 2 === 0) r += `<rect x="${x}" y="0" width="${w}" height="${height}"/>`; x += w; }
    }
    return `<svg class="bc" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x + 10} ${height}" preserveAspectRatio="none" role="img" aria-label="Barcode ${String(text).replace(/[<>&"]/g, '')}"><g fill="#000">${r}</g></svg>`;
}
