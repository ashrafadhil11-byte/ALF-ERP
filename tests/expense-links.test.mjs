import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLinks, linkExpense, awbWeights } from '../api/_lib/expenseLinks.js';

const err = (m) => new Error(m);
const rows = [{ id: 'b1', awb: '31216414', branch_code: 'ALFSLL', chargeable_weight: 17.7 }, { id: 'b2', awb: '32216415', branch_code: 'ALFSNY', booked_branch: 'ALFSLL', weight: 28.7 }, { id: 'b3', awb: '40000001', branch_code: 'ALFTMT', weight: 5 }];
const get = async (path) => path.startsWith('consolidations') ? (path.includes('ALF35') ? [{ id: 22, origin_branch: 'ALFHO' }] : [])
    : rows.filter(r => decodeURIComponent(path).includes(`"${r.awb}"`));

test('no links → nothing to do', async () => {
    assert.equal(await resolveLinks(get, null, { account: '5010', err }), null);
    assert.equal(await resolveLinks(get, { awbs: [' '] }, { account: '5010', err }), null);
});
test('AWBs resolve, cleaned and de-duplicated', async () => {
    assert.deepEqual(await resolveLinks(get, { awbs: ['31216414', ' 32216415 ', '31216414'] }, { account: '5010', err }), { booking_ids: ['b1', 'b2'] });
});
test('only transport-type categories can be shared', async () => {
    await assert.rejects(resolveLinks(get, { awbs: ['31216414'] }, { account: '5200', err }), /transport/);
});
test('unknown AWB is named', async () => {
    await assert.rejects(resolveLinks(get, { awbs: ['31216414', '99999999'] }, { account: '5000', err }), /99999999/);
});
test('branch staff only reach their own shipments (booked there counts)', async () => {
    assert.deepEqual(await resolveLinks(get, { awbs: ['32216415'] }, { account: '5000', branch: 'ALFSLL', err }), { booking_ids: ['b2'] });
    await assert.rejects(resolveLinks(get, { awbs: ['40000001'] }, { account: '5000', branch: 'ALFSLL', err }), /40000001/);
});
test('MAWB resolves to the load; another branch cannot use it', async () => {
    assert.deepEqual(await resolveLinks(get, { mawb: 'alf35gr35egl' }, { account: '5020', err }), { consolidation_id: 22 });
    await assert.rejects(resolveLinks(get, { mawb: 'ALF35GR35EGL' }, { account: '5020', branch: 'ALFSLL', err }), /not found/);
});
test('weights for the preview', async () => {
    assert.deepEqual(await awbWeights(get, '31216414,32216415'), [{ awb: '31216414', weight: 17.7 }, { awb: '32216415', weight: 28.7 }]);
});
test('a failed link voids the expense', async () => {
    const calls = [];
    const rpc = async (fn, body) => { calls.push(fn); if (fn === 'expense_link_shipments') throw new Error('nope'); return {}; };
    await assert.rejects(linkExpense(rpc, { id: 7 }, { booking_ids: ['b1'] }, 'u'), /nope/);
    assert.deepEqual(calls, ['expense_link_shipments', 'expense_void']);
    assert.equal(await linkExpense(rpc, { id: 7 }, null, 'u'), null);
});
