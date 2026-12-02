import test from 'node:test';
import assert from 'node:assert/strict';
import CONNECTORS, { alfarhaBoxes, packedItems } from '../api/_lib/integrations/connectors.js';

// the updated Al-Farha Online response (box list at the top level, beside data)
const resp = {
    response: 'success',
    data: [{ o_unique_id: '412 0431', order_date: '2024-09-16', cargotype: 'AIR', order_from: 'Oman', sender_name: 'SANGITA TAMANG', sender_id: '120979611',
        sender_phone: '99419783', receiver_name: 'SUBASH TAMANG', receiver_mobile: '9843468814', receiver_housename: 'X', receiver_street: 'GATTTHAGHAR MARG',
        receiver_district: 'BHAKTAPUR', receiver_state: 'BAGMATI PROVINCE', receiver_country: 'Nepal', receiver_pincode: 0 }],
    order_box: [{ o_box_weight: '37.90', o_box_packed_items: 'Shoes x2, 1 baby shoes', box_num: 2 }, { o_box_weight: '49.00', o_box_packed_items: null, box_num: 1 }],
    total_box: 2,
    total_weight: '86.90'
};

test('each box number and its weight, in box order', () => {
    assert.deepEqual(alfarhaBoxes(resp).map(b => b.weight), [49, 37.9]);
    assert.deepEqual(alfarhaBoxes({}), []);
});

test('the booking gets the boxes, the box count and keeps the box list', () => {
    const row = CONNECTORS.alfarhaonline.toBooking(resp, '412 0431', { branch_code: 'ALFSLL', branch_name: 'Salalah' });
    assert.equal(row.pieces, 2);
    assert.equal(row.weight, 86.9);
    assert.deepEqual(row.boxes.map(b => b.weight), [49, 37.9]);
    assert.equal(row.raw.order_box.length, 2);
    // an older answer without a box list still works
    const old = CONNECTORS.alfarhaonline.toBooking({ ...resp, order_box: undefined }, '412 0431', { branch_code: 'ALFSLL' });
    assert.equal(old.boxes, undefined);
    assert.equal(old.pieces, 2);
});

test('packed items in the usual forms', () => {
    assert.deepEqual(packedItems('Shoes x2, 1 baby shoes'), [{ item: 'Shoes', qty: 2 }, { item: 'baby shoes', qty: 1 }]);
    assert.deepEqual(packedItems(null), []);
    assert.deepEqual(packedItems([{ name: 'Nuts', quantity: 3 }]), [{ item: 'Nuts', qty: 3 }]);
});
