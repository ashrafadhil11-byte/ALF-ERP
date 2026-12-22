// The last step of the Vercel build (vercel.json buildCommand): copies ONLY the files a browser needs into /site, which is
// what the website serves. Everything else in the project (server code, database scripts, tests, docs) stays private.
// A new public file or folder must be added here.
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
const PUBLIC = ['app', 'admin', 'assets', 'icons', 'index.html', 'login.html', 'track.html', 'offline.html', 'manifest.webmanifest', 'pos.webmanifest', 'pwa.js', 'sw.js'];
const out = process.argv[2] || 'site';
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const p of PUBLIC) {
    if (!existsSync(p)) throw new Error(`public-site: ${p} is missing`);
    // source maps hold the readable source: not for the public
    cpSync(p, `${out}/${p}`, { recursive: true, filter: (f) => !f.endsWith('.map') });
}
console.log(`public site: ${PUBLIC.length} items → ${out}/`);
