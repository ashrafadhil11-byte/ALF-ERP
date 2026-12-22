// QR code (byte mode, error correction M, versions 1-10) drawn as SVG, no library.
// Follows ISO/IEC 18004: data + Reed-Solomon, interleave, function patterns, best of 8 masks.
const ECC_M = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];   // ECC codewords per block, by version
const BLOCKS_M = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];

function gfMul(x: number, y: number) { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z & 0xFF; }
function rsDivisor(deg: number) {
    const r = new Array(deg).fill(0); r[deg - 1] = 1; let root = 1;
    for (let i = 0; i < deg; i++) { for (let j = 0; j < deg; j++) { r[j] = gfMul(r[j], root); if (j + 1 < deg) r[j] ^= r[j + 1]; } root = gfMul(root, 2); }
    return r;
}
function rsRemainder(data: number[], div: number[]) {
    const r = div.map(() => 0);
    for (const b of data) { const f = b ^ (r.shift() as number); r.push(0); div.forEach((c, i) => { r[i] ^= gfMul(c, f); }); }
    return r;
}
const rawModules = (v: number) => { let r = (16 * v + 128) * v + 64; if (v >= 2) { const n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; } return r; };
const dataCap = (v: number) => Math.floor(rawModules(v) / 8) - ECC_M[v] * BLOCKS_M[v];
function alignPos(v: number) {
    if (v === 1) return [];
    const n = Math.floor(v / 7) + 2, size = v * 4 + 17, step = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2, r = [6];
    for (let p = size - 7; r.length < n; p -= step) r.splice(1, 0, p);
    return r;
}

/** the QR matrix (true = dark) for a text, smallest version that fits */
export function qrMatrix(text: string): boolean[][] {
    const bytes = Array.from(new TextEncoder().encode(String(text)));
    const cb = (v: number) => v < 10 ? 8 : 16;   // bits of the length field
    let v = 1; while (v <= 10 && 4 + cb(v) + bytes.length * 8 > dataCap(v) * 8) v++;
    if (v > 10) throw new Error('Text too long for a QR code');
    // data bits: mode 0100, count, bytes, terminator, pad
    const bits: number[] = []; const put = (val: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    put(4, 4); put(bytes.length, cb(v)); bytes.forEach(b => put(b, 8));
    const cap = dataCap(v) * 8;
    put(0, Math.min(4, cap - bits.length)); while (bits.length % 8) bits.push(0);
    for (let p = 0xEC; bits.length < cap; p ^= 0xEC ^ 0x11) put(p, 8);
    const data: number[] = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    // Reed-Solomon per block, then interleave
    const nb = BLOCKS_M[v], eccLen = ECC_M[v], raw = Math.floor(rawModules(v) / 8), nShort = nb - raw % nb, shortLen = Math.floor(raw / nb), div = rsDivisor(eccLen);
    const blocks: number[][] = []; for (let i = 0, k = 0; i < nb; i++) {
        const d = data.slice(k, k + shortLen - eccLen + (i < nShort ? 0 : 1)); k += d.length;
        const e = rsRemainder(d, div); if (i < nShort) d.push(0); blocks.push(d.concat(e));
    }
    const code: number[] = []; for (let i = 0; i < blocks[0].length; i++) blocks.forEach((b, j) => { if (i !== shortLen - eccLen || j >= nShort) code.push(b[i]); });
    // matrix with function patterns
    const size = v * 4 + 17;
    const m = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
    const fn = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
    const setF = (x: number, y: number, d: boolean) => { m[y][x] = d; fn[y][x] = true; };
    for (let i = 0; i < size; i++) { setF(6, i, i % 2 === 0); setF(i, 6, i % 2 === 0); }
    const finder = (cx: number, cy: number) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy)); if (x >= 0 && x < size && y >= 0 && y < size) setF(x, y, d !== 2 && d !== 4); } };
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    const ap = alignPos(v), na = ap.length;
    ap.forEach((ax, i) => ap.forEach((ay, j) => {
        if ((i === 0 && j === 0) || (i === 0 && j === na - 1) || (i === na - 1 && j === 0)) return;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setF(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
    const format = (mask: number) => {
        const d = mask; let r = d; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);   // level M = 00
        const b = ((d << 10) | r) ^ 0x5412, bit = (i: number) => ((b >>> i) & 1) === 1;
        for (let i = 0; i <= 5; i++) setF(8, i, bit(i));
        setF(8, 7, bit(6)); setF(8, 8, bit(7)); setF(7, 8, bit(8));
        for (let i = 9; i < 15; i++) setF(14 - i, 8, bit(i));
        for (let i = 0; i < 8; i++) setF(size - 1 - i, 8, bit(i));
        for (let i = 8; i < 15; i++) setF(8, size - 15 + i, bit(i));
        setF(8, size - 8, true);
    };
    format(0);
    if (v >= 7) {
        let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1F25);
        const b = (v << 12) | r;
        for (let i = 0; i < 18; i++) { const d = ((b >>> i) & 1) === 1, a = size - 11 + i % 3, c = Math.floor(i / 3); setF(a, c, d); setF(c, a, d); }
    }
    // codewords in the zig-zag
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
            const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
            if (!fn[y][x] && i < code.length * 8) { m[y][x] = ((code[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++; }
        }
    }
    // masks: try all 8, keep the lowest penalty
    const MASK = [(x: number, y: number) => (x + y) % 2 === 0, (_x: number, y: number) => y % 2 === 0, (x: number) => x % 3 === 0, (x: number, y: number) => (x + y) % 3 === 0,
        (x: number, y: number) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x: number, y: number) => x * y % 2 + x * y % 3 === 0,
        (x: number, y: number) => (x * y % 2 + x * y % 3) % 2 === 0, (x: number, y: number) => ((x + y) % 2 + x * y % 3) % 2 === 0];
    const apply = (k: number) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASK[k](x, y)) m[y][x] = !m[y][x]; };
    const penalty = () => {
        let p = 0, dark = 0;
        const line = (get: (a: number, b: number) => boolean) => {
            for (let a = 0; a < size; a++) {
                let run = 1; const s: number[] = [];
                for (let b = 0; b < size; b++) { const c = get(a, b); s.push(c ? 1 : 0); if (c) dark++; if (b > 0) { if (c === get(a, b - 1)) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; } }
                const t = s.join(''); for (const pat of ['10111010000', '00001011101']) { let k = t.indexOf(pat); while (k >= 0) { p += 40; k = t.indexOf(pat, k + 1); } }
            }
        };
        line((a, b) => m[a][b]); line((a, b) => m[b][a]);
        dark /= 2;
        for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) { const c = m[y][x]; if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) p += 3; }
        p += Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
        return p;
    };
    let best = 0, low = Infinity;
    for (let k = 0; k < 8; k++) { apply(k); format(k); const s = penalty(); if (s < low) { low = s; best = k; } apply(k); }
    apply(best); format(best);
    return m;
}

/** SVG of a QR code; `margin` is the white border in modules (4 is the standard quiet zone) */
export function qrSvg(text: string, { margin = 4, color = '#111827' }: { margin?: number; color?: string } = {}): string {
    const m = qrMatrix(text), n = m.length + margin * 2;
    let d = ''; m.forEach((row, y) => row.forEach((c, x) => { if (c) d += `M${x + margin} ${y + margin}h1v1h-1z`; }));
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path fill="${color}" d="${d}"/></svg>`;
}
