import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GUIDES, guideLine, cleanGuideTags } from '../api/_lib/guides.js';

test('Farah knows the same guides the app plays', () => {
    const web = readFileSync(new URL('../web/src/lib/guides.ts', import.meta.url), 'utf8');
    const ids = [...web.matchAll(/\{ id: '([a-z]+)', icon:/g)].map(m => m[1]);
    assert.deepEqual(ids.sort(), Object.keys(GUIDES).sort());
});

test('the prompt lists the guides; unknown tags are dropped', () => {
    assert.match(guideLine(), /book=Book a shipment/);
    assert.equal(cleanGuideTags('Do this [guide:book] [guide:nope]'), 'Do this [guide:book] ');
});
