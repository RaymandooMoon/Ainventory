import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeOrderScreenshot, normalizeOutfitPhoto } from '../../server/multiGarmentVision.js';
import { cleanOrderText, normalizePurchaseDate, normalizeLinePrice } from '../../server/orderPrivacy.js';

const line = { name: '[Label] 501 진', size: 'Size M', price_amount: '₩39,900', currency: 'KRW',
  price_basis: 'paid', purchase_date: '2024.2.29', status: 'bought', is_wearable: true, quantity: 1, part: 'bottom', cut_off: false };
const order = (...lines: unknown[]) => normalizeOrderScreenshot({ is_order_history: true, lines }, '2026-01-01');
const garment = { person: 1, part: 'top', name_en: 'Shirt', name_ko: '셔츠', subcategory: 'shirt',
  color_name: '회색', color_hex: '#abc', box_2d: [0,0,500,500], visible: 'full', type_certain: true, color_certain: true };
const mask = { image: 'webp', kind: 'mask' };

describe('multi garment readings', () => {
  it('keeps the largest person, prioritizes clothes, sorts by box area and caps at eight', () => {
    const items = [{ ...garment, person: 2 }, { ...garment, part: 'hat', box_2d: [0,0,900,900] },
      ...Array.from({ length: 9 }, (_, i) => ({ ...garment, name_en: String(i), box_2d: [0,0,500,200+i] }))];
    const result = normalizeOutfitPhoto({ people: 2, items }, { lang: 'en' });
    assert.equal(result.people, 2);
    assert.deepEqual(result.items.map(i => i.name), ['8','7','6','5','4','3','2','1']);
  });
  it('uses only known attributes, maps parts, and marks uncertain or missing pixels', () => {
    const items = [garment, { ...garment, part: 'dress', subcategory: 'mystery', color_hex: 'no', material: 'other', fit: 'odd',
      seasons: ['winter'], visible: 'partly', type_certain: false, color_certain: false, blurred: true, box_2d: [0,0,100,100] },
    ...['bag','hat','jewelry','other'].map(part => ({ ...garment, part }))];
    const result = normalizeOutfitPhoto({ people: 1, items }, { cutouts: [mask, { kind: 'crop', image: '' }] });
    assert.deepEqual(result.items.map(i => i.category), ['top','top','accessory','accessory','jewelry']);
    assert.equal(result.items[4].part, 'accessory');
    const [first, second] = result.items;
    assert.equal(first.sure, true);
    assert.equal(first.color_hex, '#AABBCC');
    assert.equal(first.name, '셔츠');
    assert.equal(second.sure, false);
    assert.deepEqual([second.material, second.fit, second.color_hex, second.subcategory, second.seasons], ['', '', '', '', []]);
    assert.deepEqual(second.check.sort(), ['blurred','color_uncertain','no_cutout','partly_hidden','small','type_uncertain']);
    assert.equal(result.items[2].sure, false);
    assert.deepEqual(result.items[2].check, ['no_cutout']);
  });
  it('applies the small threshold independently and preserves allowed details', () => {
    const common = { ...garment, material: 'knit', fit: 'slim', seasons: ['가을', '겨울', 'invalid'] };
    const { items } = normalizeOutfitPhoto({ items: [150, 149].map(width => ({ ...common, box_2d: [0,0,100,width] })) },
      { cutouts: [mask, mask] });
    assert.equal(items[0].sure, true);
    assert.deepEqual([items[0].fit, items[0].material, items[0].seasons], ['slim','Knit',['가을','겨울']]);
    assert.equal(items[1].sure, false);
    assert.deepEqual(items[1].check, ['small']);
  });
  it('returns only a garment containing the tap, including on a second wearer', () => {
    const raw = { people: 2, items: [garment, { ...garment, person: 2, part: 'outer', box_2d: [600,600,900,900] }] };
    assert.deepEqual(normalizeOutfitPhoto(raw, { point: { x: .7, y: .7 } }).items.map(i => i.part), ['outer']);
    assert.deepEqual(normalizeOutfitPhoto(raw, { point: { x: .2, y: .8 } }).items, []);
  });
  it('takes the line amount unchanged, unwraps the brand and normalizes the last size', () => {
    const [item, changed] = order(line, { ...line, size: 'L → XL', price_amount: null, order_total: 99000, purchase_date: '2026-01-02' }).items;
    assert.deepEqual([item.name, item.brand, item.size, item.quantity, item.purchase_date, item.sure], ['501 진', 'Label', 'M', 1, '2024-02-29', true]);
    assert.deepEqual(item.price, { amount: 39900, currency: 'KRW', basis: 'paid' });
    assert.deepEqual(item.proof, { kind: 'order_screenshot', verified: false });
    assert.equal(changed.size, 'XL');
    assert.equal(changed.price, null);
    assert.equal(changed.purchase_date, null);
    assert.deepEqual(changed.check.sort(), ['date_missing','price_uncertain','size_changed']);
    assert.equal(normalizeLinePrice({ ...line, price_basis: 'order_total' }), null);
    assert.equal(normalizeLinePrice({ ...line, price_amount: '1234 5678 9012 3456' }), null);
    assert.equal(normalizePurchaseDate('2023-02-29'), null);
    assert.equal(normalizePurchaseDate('2024년 3월 1일'), '2024-03-01');
  });
  it('never reads the sum of several pieces as the price of one', () => {
    const [item] = order({ ...line, quantity: 2, price_amount: 78000 }).items;
    assert.deepEqual([item.quantity, item.price, item.sure, item.check], [2, null, false, ['price_uncertain']]);
  });
  it('leaves out a garment without a name or a place in the photo', () => {
    const items = [{ ...garment, name_ko: ' ', name_en: '' }, { ...garment, box_2d: [] }, { ...garment, name_ko: '' }];
    assert.deepEqual(normalizeOutfitPhoto({ people: 1, items }).items.map(i => i.name), ['Shirt']);
  });
  it('sets aside returns, cancellations and non-clothes, flags exchanges and clipped names', () => {
    const result = order(...['returned','cancelled','exchanged'].map(status => ({ ...line, status })),
      { ...line, is_wearable: false }, { ...line, cut_off: true, size: '' });
    assert.deepEqual(result.excluded.map(i => i.reason), ['returned','cancelled','not_clothing']);
    assert.equal(result.items[0].status, 'unknown');
    assert.deepEqual(result.items[0].check, ['status_unclear']);
    assert.deepEqual(result.items[1].check.sort(), ['name_cut_off','size_missing']);
    assert.ok(result.items.every(i => !i.sure));
    assert.deepEqual(normalizeOrderScreenshot({ is_order_history: false, lines: [line] }, '2026-01-01').items, []);
  });
  it('removes private strings everywhere, including inside a product or an excluded line', () => {
    for (const secret of ['010.1234.5678', '+82 10 9876 5432', '0 1 0 1 2 3 4 5 6 7 8', '(555) 123-4567',
      'sample+1@example.invalid', 'email: test @ example.invalid', 'Order ID: ABC-789', 'ORDER_NO: 1234567', '주문번호 AB-1234-5678', 'Order #X123456', 'ORD-2024-12345', '12345678',
      '4111 1111 1111 1111', '1234.5678.9012.3456', '**** **** **** 1234', '1234 xxxx xxxx 9876', 'P.O. Box 456', '101동 304호', '카드 1234-****-****-5678',
      '서울특별시 강남구 예시로 123 101동 102호', '123 Example Street', '배송지: 예시동 45-6', '수령인: 가가가', 'Recipient: Jane Roe', 'Address: Example Lane', 'Ship to Jane Roe']) {
      assert.equal(cleanOrderText(secret), '', secret);
      const name = 'Knit ' + secret;
      const product = { ...line, name, size: secret, brand: secret, color_name: secret, subcategory: secret };
      const result = normalizeOrderScreenshot({ is_order_history: true, shop: secret, lines: [product, { ...product, status: 'returned' }, { ...line, name: secret }] }, '2026-01-01');
      assert.equal(result.shop, null);
      assert.deepEqual(result.excluded, [{ name: 'Knit', reason: 'returned' }]);
      assert.deepEqual(result.items.map(i => [i.name, i.brand, i.size, i.color_name, i.subcategory]), [['Knit','','','','']], secret);
    }
    assert.equal(cleanOrderText('W32 L30 010.1234.5678 denim'), 'W32 L30 denim');
    for (const name of ['201ml', '501 진', 'W32 L30', 'Address Print T-Shirt', 'Order Made Jacket', 'Customer Service Cap']) assert.equal(cleanOrderText(name), name);
  });
});
