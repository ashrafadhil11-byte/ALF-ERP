// Real, scannable Code 39 barcodes (the type a "*32216127*" barcode-font cell shows) drawn as SVG — no library.
// Each character = 9 elements (bar, space, bar, …, bar): n = narrow, w = wide; 3 of the 9 are wide.
export const CODE39: Record<string, string> = {
    '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn', '4': 'nnnwwnnnw', '5': 'wnnwwnnnn', '6': 'nnwwwnnnn',
    '7': 'nnnwnnwnw', '8': 'wnnwnnwnn', '9': 'nnwwnnwnn', A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw',
    E: 'wnnnwwnnn', F: 'nnwnwwnnn', G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn', K: 'wnnnnnnww',
    L: 'nnwnnnnww', M: 'wnwnnnnwn', N: 'nnnnwnnww', O: 'wnnnwnnwn', P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn',
    S: 'nnwnnnwwn', T: 'nnnnwnwwn', U: 'wwnnnnnnw', V: 'nwwnnnnnw', W: 'wwwnnnnnn', X: 'nwnnwnnnw', Y: 'wwnnwnnnn',
    Z: 'nwwnwnnnn', '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', '$': 'nwnwnwnnn', '/': 'nwnwnnnwn', '+': 'nwnnnwnwn',
    '%': 'nnnwnwnwn', '*': 'nwnnwnwnn'
};

/** the characters Code 39 can carry (upper-case letters, digits, - . space $ / + %) */
export const code39Text = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^0-9A-Z\-. $/+%]/g, '');

/** SVG of a Code 39 barcode with start/stop "*" and the human-readable text under it */
export function code39Svg(value: unknown, { height = 40, narrow = 1.4, ratio = 2.6, text = true } = {}): string {
    const data = code39Text(value);
    if (!data) return '';
    const chars = `*${data}*`.split('');
    const wide = narrow * ratio;
    let x = 10;                                   // quiet zone
    const bars: string[] = [];
    chars.forEach((ch, ci) => {
        CODE39[ch].split('').forEach((w, i) => {
            const width = w === 'w' ? wide : narrow;
            if (i % 2 === 0) bars.push(`<rect x="${x.toFixed(2)}" y="0" width="${width.toFixed(2)}" height="${height}"/>`);
            x += width;
        });
        if (ci < chars.length - 1) x += narrow;   // gap between characters
    });
    const w = x + 10, h = height + (text ? 14 : 0);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w.toFixed(2)} ${h}" width="${w.toFixed(0)}" height="${h}" role="img" aria-label="Barcode ${data}">`
        + `<rect width="100%" height="100%" fill="#fff"/><g fill="#000">${bars.join('')}</g>`
        + (text ? `<text x="${(w / 2).toFixed(1)}" y="${h - 2}" font-family="Arial,sans-serif" font-size="11" text-anchor="middle">*${data}*</text>` : '') + `</svg>`;
}
