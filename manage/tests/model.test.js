import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  slugify, uniqueId, parsePrice, formatPrice, priceToInput, validateForm, fieldsFromForm,
  buildProduct, parseProducts, serializeProducts, applyOp, describeOp, ModelError,
} from '../js/model.js';

const limits = { name: 60, desc: 280 };

test('slugify', () => {
  assert.equal(slugify('LEGO Clip'), 'lego-clip');
  assert.equal(slugify('Gem & Flower Dangle Clip'), 'gem-and-flower-dangle-clip');
  assert.equal(slugify('  Crème brûlée!!  '), 'creme-brulee');
  assert.equal(slugify('!!!'), 'item');
  assert.equal(slugify('x'.repeat(100)).length, 48);
});

test('uniqueId adds a counter only when needed', () => {
  assert.equal(uniqueId('a', ['b']), 'a');
  assert.equal(uniqueId('a', ['a']), 'a-2');
  assert.equal(uniqueId('a', ['a', 'a-2', 'a-3']), 'a-4');
});

test('parsePrice accepts friendly input', () => {
  const cents = (s) => parsePrice(s).cents;
  assert.equal(cents('2'), 200);
  assert.equal(cents('$2'), 200);
  assert.equal(cents('1.5'), 150);
  assert.equal(cents('1,50'), 150);
  assert.equal(cents('.5'), 50);
  assert.equal(cents(' $0.50 '), 50);
  assert.equal(cents('1.15'), 115); // 1.15*100 is 114.99999… in floating point
  assert.equal(cents('19.99'), 1999);
});

test('parsePrice rejects nonsense', () => {
  for (const bad of ['', '   ', 'abc', '-1', '0', '0.00', '1.234', '12345', '1.2.3', '$', '2 dollars']) {
    assert.equal(parsePrice(bad).ok, false, `"${bad}" should be rejected`);
  }
});

test('formatPrice and priceToInput', () => {
  assert.equal(formatPrice(200), '$2.00');
  assert.equal(formatPrice(50), '$0.50');
  assert.equal(priceToInput('$2.50'), '2.50');
  assert.equal(priceToInput('$0.50'), '0.50');
  assert.equal(priceToInput('50¢'), '0.50');
  assert.equal(priceToInput(''), '');
});

test('validateForm', () => {
  const good = { name: 'Star Clip', price: '1', category: 'clips', desc: '', hasPhoto: true };
  assert.deepEqual(validateForm(good, { requirePhoto: true, limits }), {});
  const errs = validateForm({ name: ' ', price: 'x', category: '', desc: 'y'.repeat(300) }, { requirePhoto: true, limits });
  assert.deepEqual(Object.keys(errs).sort(), ['category', 'desc', 'name', 'photo', 'price']);
  // editing an existing item does not need a new photo
  assert.equal(validateForm({ ...good, hasPhoto: false }, { requirePhoto: false, limits }).photo, undefined);
});

test('fieldsFromForm normalises text and price', () => {
  const f = fieldsFromForm({ name: '  Star  Clip ', price: '1.5', category: 'clips', desc: 'A  star\n clip. ', featured: 1, inStock: 0 });
  assert.deepEqual(f, { name: 'Star  Clip', price: '$1.50', category: 'clips', desc: 'A star clip.', featured: true, inStock: false });
});

test('buildProduct uses the on-disk key order', () => {
  const p = buildProduct({ inStock: true, desc: 'd', image: 'i', category: 'c', price: '$1.00', name: 'n', id: 'x' });
  assert.deepEqual(Object.keys(p), ['id', 'name', 'price', 'category', 'image', 'desc', 'featured', 'inStock']);
});

// ---------- the real file ----------

const realFile = fileURLToPath(new URL('../../data/products.json', import.meta.url));

test('real products.json survives parse -> serialize byte for byte', () => {
  const text = readFileSync(realFile, 'utf8').replace(/\r\n/g, '\n'); // Windows checkouts may use CRLF
  const list = parseProducts(text);
  assert.ok(list.length > 0);
  assert.equal(serializeProducts(list), text);
});

test('every real product has the fields the site and app rely on', () => {
  const list = parseProducts(readFileSync(realFile, 'utf8'));
  const ids = new Set();
  for (const p of list) {
    for (const key of ['id', 'name', 'price', 'category', 'image', 'desc']) assert.equal(typeof p[key], 'string', `${p.id}.${key}`);
    assert.equal(parsePrice(p.price).ok, true, `${p.id} price ${p.price}`);
    assert.equal(ids.has(p.id), false, `duplicate id ${p.id}`);
    ids.add(p.id);
  }
});

// ---------- operations ----------

const sample = () => [
  { id: 'a', name: 'A', price: '$1.00', category: 'clips', image: 'images/a.jpg', desc: 'a', featured: false, inStock: true, extra: 'keep me' },
  { id: 'b', name: 'B', price: '$2.00', category: 'clips', image: 'images/b.jpg', desc: 'b', featured: true, inStock: true },
];

test('applyOp edit changes only what it is told and keeps unknown fields', () => {
  const list = sample();
  const next = applyOp(list, { kind: 'edit', id: 'a', changes: { inStock: false } });
  assert.equal(next[0].inStock, false);
  assert.equal(next[0].extra, 'keep me');
  assert.deepEqual(Object.keys(next[0]), Object.keys(list[0]));
  assert.equal(list[0].inStock, true, 'input list is not mutated');
  assert.equal(next[1], list[1]);
});

test('applyOp add appends, and refuses duplicate ids', () => {
  const p = { id: 'c', name: 'C', price: '$3.00', category: 'clips', image: 'images/c.jpg', desc: '', featured: false, inStock: true };
  const next = applyOp(sample(), { kind: 'add', product: p });
  assert.deepEqual(next.map((x) => x.id), ['a', 'b', 'c']);
  assert.throws(() => applyOp(next, { kind: 'add', product: p }), (e) => e instanceof ModelError && e.code === 'exists');
});

test('applyOp edit of a missing item explains itself', () => {
  assert.throws(() => applyOp(sample(), { kind: 'edit', id: 'zzz', changes: {} }), (e) => e.code === 'missing');
});

test('remove then insert restores the original order', () => {
  const list = sample();
  const removed = applyOp(list, { kind: 'remove', id: 'a' });
  assert.deepEqual(removed.map((x) => x.id), ['b']);
  const restored = applyOp(removed, { kind: 'insert', product: list[0], index: 0 });
  assert.deepEqual(restored, list);
  assert.equal(applyOp(restored, { kind: 'insert', product: list[0], index: 0 }), restored, 'insert is idempotent');
  assert.equal(applyOp(removed, { kind: 'remove', id: 'a' }).length, 1, 'remove is idempotent');
});

test('describeOp gives readable commit messages', () => {
  const list = sample();
  assert.equal(describeOp({ kind: 'edit', id: 'a', changes: { inStock: false } }, list), 'Mark "A" sold out');
  assert.equal(describeOp({ kind: 'edit', id: 'a', changes: { inStock: true } }, list), 'Mark "A" back in stock');
  assert.equal(describeOp({ kind: 'edit', id: 'a', changes: { featured: true } }, list), 'Feature "A" on the home page');
  assert.equal(describeOp({ kind: 'edit', id: 'a', changes: { name: 'New', price: '$5.00', image: 'x' } }, list), 'Update "New"');
  assert.equal(describeOp({ kind: 'remove', id: 'b' }, list), 'Remove "B"');
  assert.equal(describeOp({ kind: 'add', product: { name: 'Z' } }, list), 'Add "Z"');
});
