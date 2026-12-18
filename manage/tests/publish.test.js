import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publish } from '../js/publish.js';
import { serializeProducts, ModelError } from '../js/model.js';
import { utf8ToBase64 } from '../js/github.js';
import { GitHubError } from '../js/github.js';
import { createFakeRepo } from './fake-repo.js';

const paths = { productsPath: 'data/products.json', imageDir: 'images' };
const item = (id, extra = {}) => ({
  id, name: id.toUpperCase(), price: '$1.00', category: 'clips', image: `images/${id}.jpg`, desc: '', featured: false, inStock: true, ...extra,
});
const repoWith = (list, extraFiles = {}) =>
  createFakeRepo({ 'data/products.json': utf8ToBase64(serializeProducts(list)), ...extraFiles });
const run = (repo, op, opts = {}) => publish(repo.client, op, { paths, now: () => 1_700_000_000_000, ...opts });

test('toggling stock writes one commit with a readable message', async () => {
  const repo = repoWith([item('a'), item('b')]);
  const r = await run(repo, { kind: 'edit', id: 'a', changes: { inStock: false } });
  assert.equal(r.changed, true);
  assert.equal(repo.products()[0].inStock, false);
  assert.deepEqual(repo.log, [{ op: 'put', path: 'data/products.json', message: 'Manager: Mark "A" sold out' }]);
});

test('a change that is already in place makes no commit', async () => {
  const repo = repoWith([item('a', { inStock: false })]);
  const r = await run(repo, { kind: 'edit', id: 'a', changes: { inStock: false } });
  assert.equal(r.changed, false);
  assert.equal(repo.log.length, 0);
});

test('new item with a photo: photo is committed BEFORE the product list', async () => {
  const repo = repoWith([item('a')]);
  const steps = [];
  await run(repo, { kind: 'add', product: { ...item('star-clip'), image: undefined }, photo: { base64: 'UEhPVE8=' } }, { onProgress: (s) => steps.push(s) });
  assert.deepEqual(repo.log.map((l) => l.path), ['images/star-clip.jpg', 'data/products.json']);
  assert.deepEqual(steps, ['photo', 'saving']);
  const added = repo.products().at(-1);
  assert.equal(added.id, 'star-clip');
  assert.equal(added.image, 'images/star-clip.jpg');
  assert.deepEqual(Object.keys(added), ['id', 'name', 'price', 'category', 'image', 'desc', 'featured', 'inStock']);
});

test('a new photo never overwrites an existing file of the same name', async () => {
  const repo = repoWith([item('a')], { 'images/star-clip.jpg': 'T0xE' }); // e.g. an orphan from a deleted item
  await run(repo, { kind: 'add', product: { ...item('star-clip'), image: undefined }, photo: { base64: 'TkVX' } });
  assert.equal(repo.products().at(-1).image, 'images/star-clip-yw3v28.jpg');
  assert.ok(repo.has('images/star-clip.jpg') && repo.has('images/star-clip-yw3v28.jpg'));
});

test('replacing a photo uses a fresh filename and removes the old file', async () => {
  const repo = repoWith([item('a')], { 'images/a.jpg': 'T0xE' });
  await run(repo, { kind: 'edit', id: 'a', changes: { name: 'A2' }, photo: { base64: 'TkVX' }, previousImage: 'images/a.jpg' });
  const a = repo.products()[0];
  assert.equal(a.image, 'images/a-yw3v28.jpg');
  assert.equal(a.name, 'A2');
  assert.equal(repo.has('images/a.jpg'), false, 'old photo deleted');
  assert.equal(repo.has('images/a-yw3v28.jpg'), true);
});

test('the old photo is kept if another product still uses it', async () => {
  const repo = repoWith([item('a'), item('b', { image: 'images/a.jpg' })], { 'images/a.jpg': 'T0xE' });
  await run(repo, { kind: 'edit', id: 'a', changes: {}, photo: { base64: 'TkVX' }, previousImage: 'images/a.jpg' });
  assert.equal(repo.has('images/a.jpg'), true);
});

test('only photos inside images/ are ever deleted', async () => {
  const repo = repoWith([item('a', { image: 'css/style.css' })], { 'css/style.css': 'Ym9keQ==' });
  await run(repo, { kind: 'edit', id: 'a', changes: {}, photo: { base64: 'TkVX' }, previousImage: 'css/style.css' });
  assert.equal(repo.has('css/style.css'), true);
});

test('losing a race: re-reads the newest list and keeps the other person\'s change', async () => {
  const repo = repoWith([item('a'), item('b')]);
  let raced = false;
  repo.hooks.beforeWrite = (path) => {
    if (path === 'data/products.json' && !raced) {
      raced = true; // Tyler adds an item from his laptop at the worst moment
      repo.externalWrite('data/products.json', serializeProducts([item('a'), item('b'), item('tyler')]));
    }
  };
  const r = await run(repo, { kind: 'edit', id: 'b', changes: { inStock: false } });
  assert.equal(r.changed, true);
  assert.deepEqual(repo.products().map((p) => p.id), ['a', 'b', 'tyler']);
  assert.equal(repo.products()[1].inStock, false);
  assert.equal(raced, true);
});

test('gives up with a "conflict" error after too many lost races', async () => {
  const repo = repoWith([item('a')]);
  let n = 0;
  repo.hooks.beforeWrite = (path) => {
    if (path === 'data/products.json') repo.externalWrite(path, serializeProducts([item('a'), item(`x${n++}`)]));
  };
  await assert.rejects(
    () => run(repo, { kind: 'edit', id: 'a', changes: { inStock: false } }, { maxAttempts: 3 }),
    (e) => e instanceof GitHubError && e.kind === 'conflict',
  );
  assert.equal(n, 3);
});

test('editing an item someone deleted explains what happened', async () => {
  const repo = repoWith([item('a')]);
  await assert.rejects(
    () => run(repo, { kind: 'edit', id: 'gone', changes: { inStock: false } }),
    (e) => e instanceof ModelError && e.code === 'missing',
  );
  assert.equal(repo.log.length, 0);
});

test('adding a name that someone else just used is refused, but the photo upload is harmless', async () => {
  const repo = repoWith([item('a'), item('star-clip')]);
  await assert.rejects(
    () => run(repo, { kind: 'add', product: { ...item('star-clip'), image: undefined }, photo: { base64: 'UA==' } }),
    (e) => e.code === 'exists',
  );
  assert.equal(repo.products().length, 2);
});

test('delete, then undo (insert) puts the item back where it was', async () => {
  const before = [item('a'), item('b'), item('c')];
  const repo = repoWith(before);
  await run(repo, { kind: 'remove', id: 'b' });
  assert.deepEqual(repo.products().map((p) => p.id), ['a', 'c']);
  await run(repo, { kind: 'insert', product: before[1], index: 1 });
  assert.deepEqual(repo.products(), before);
});

test('a failed write after the photo upload surfaces the error (photo stays, list untouched)', async () => {
  const repo = repoWith([item('a')]);
  repo.hooks.beforeWrite = (path) => {
    if (path === 'data/products.json') throw new GitHubError('forbidden', 'nope', { status: 403 });
  };
  await assert.rejects(
    () => run(repo, { kind: 'add', product: { ...item('z'), image: undefined }, photo: { base64: 'UA==' } }),
    (e) => e.kind === 'forbidden',
  );
  assert.equal(repo.products().length, 1);
});
