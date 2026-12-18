import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../js/store.js';
import { serializeProducts } from '../js/model.js';
import { utf8ToBase64, GitHubError } from '../js/github.js';
import { createFakeRepo } from './fake-repo.js';

const item = (id, extra = {}) => ({
  id, name: id.toUpperCase(), price: '$1.00', category: 'clips', image: `images/${id}.jpg`, desc: '', featured: false, inStock: true, ...extra,
});
const config = { imageDir: 'images', productsPath: 'data/products.json', live: { intervalMs: 1000, giveUpMs: 5000 } };

// Manual clock + timers so the live watcher can be stepped through.
function makeClock() {
  let t = 0;
  const timers = [];
  return {
    now: () => t,
    setTimer: (fn, ms) => { const timer = { fn, at: t + ms }; timers.push(timer); return timer; },
    clearTimer: (timer) => { const i = timers.indexOf(timer); if (i >= 0) timers.splice(i, 1); },
    async advance(ms) {
      t += ms;
      for (;;) {
        const due = timers.filter((x) => x.at <= t).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers.splice(timers.indexOf(due), 1);
        await due.fn();
      }
    },
  };
}

function setup(list = [item('a'), item('b')], { live = async () => '' } = {}) {
  const repo = createFakeRepo({ 'data/products.json': utf8ToBase64(serializeProducts(list)) });
  const clock = makeClock();
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const store = createStore({ getClient: () => repo.client, storage, config, fetchLive: live, ...clock });
  return { repo, store, clock, storage };
}

test('load fills the list and caches it', async () => {
  const { store, storage } = setup();
  await store.load();
  assert.equal(store.snapshot.phase, 'ready');
  assert.deepEqual(store.snapshot.products.map((p) => p.id), ['a', 'b']);
  assert.ok(storage.getItem('harfe.cache.v1'));
});

test('a flaky network falls back to the cached list; a bad key does not', async () => {
  const first = setup();
  await first.store.load();
  const cached = first.storage.getItem('harfe.cache.v1');

  const offline = createStore({
    getClient: () => ({ readProducts: async () => { throw new GitHubError('network', 'x'); } }),
    storage: { getItem: () => cached, setItem() {} }, config, fetchLive: async () => '', ...makeClock(),
  });
  await offline.load();
  assert.equal(offline.snapshot.offline, true);
  assert.equal(offline.snapshot.products.length, 2);

  const badKey = createStore({
    getClient: () => ({ readProducts: async () => { throw new GitHubError('auth', 'x'); } }),
    storage: { getItem: () => cached, setItem() {} }, config, fetchLive: async () => '', ...makeClock(),
  });
  await assert.rejects(() => badKey.load(), (e) => e.kind === 'auth');
});

test('changes show instantly, before GitHub answers', async () => {
  const { store } = setup();
  await store.load();
  const done = store.dispatch({ kind: 'edit', id: 'a', changes: { inStock: false } });
  assert.equal(store.snapshot.products[0].inStock, false, 'optimistic');
  assert.equal(store.snapshot.syncing, 1);
  await done;
  assert.equal(store.snapshot.syncing, 0);
  assert.equal(store.snapshot.products[0].inStock, false);
});

test('a failed save puts the screen back and rejects', async () => {
  const { store, repo } = setup();
  await store.load();
  repo.hooks.beforeWrite = () => { throw new GitHubError('forbidden', 'nope', { status: 403 }); };
  await assert.rejects(() => store.dispatch({ kind: 'edit', id: 'a', changes: { inStock: false } }), (e) => e.kind === 'forbidden');
  assert.equal(store.snapshot.products[0].inStock, true, 'reverted');
  assert.equal(store.snapshot.syncing, 0);
});

test('rapid taps are saved one after another and none are lost', async () => {
  const { store, repo } = setup([item('a'), item('b'), item('c')]);
  await store.load();
  await Promise.all([
    store.dispatch({ kind: 'edit', id: 'a', changes: { inStock: false } }),
    store.dispatch({ kind: 'edit', id: 'b', changes: { inStock: false } }),
    store.dispatch({ kind: 'edit', id: 'c', changes: { featured: true } }),
  ]);
  assert.deepEqual(repo.products().map((p) => [p.inStock, p.featured]), [[false, false], [false, false], [true, true]]); // [inStock, featured] for a, b, c
  assert.equal(repo.log.length, 3);
  assert.equal(store.snapshot.syncing, 0);
});

test('an earlier failure does not block later saves', async () => {
  const { store, repo } = setup();
  await store.load();
  let first = true;
  repo.hooks.beforeWrite = () => { if (first) { first = false; throw new GitHubError('server', 'boom', { status: 500 }); } };
  const a = store.dispatch({ kind: 'edit', id: 'a', changes: { inStock: false } });
  const b = store.dispatch({ kind: 'edit', id: 'b', changes: { inStock: false } });
  await assert.rejects(() => a);
  await b;
  assert.deepEqual(repo.products().map((p) => p.inStock), [true, false]);
});

test('a new photo is shown from memory and remembered after saving', async () => {
  const { store } = setup();
  await store.load();
  const product = { ...item('star'), image: undefined };
  const done = store.dispatch({ kind: 'add', product, photo: { base64: 'UA==', previewUrl: 'blob:preview' } });
  assert.equal(store.snapshot.products.at(-1).image, 'blob:preview');
  const r = await done;
  assert.equal(store.snapshot.products.at(-1).image, 'images/star.jpg', 'real path once saved');
  assert.equal(store.localPhoto('images/star.jpg'), 'blob:preview');
  assert.equal(r.image, 'images/star.jpg');
});

test('live watcher: publishing -> live once the site serves the new file', async () => {
  const served = { text: serializeProducts([item('a'), item('b')]) };
  const { store, clock } = setup([item('a'), item('b')], { live: async () => served.text });
  await store.load();
  await store.dispatch({ kind: 'edit', id: 'a', changes: { inStock: false } });
  assert.equal(store.snapshot.live, 'publishing');

  await clock.advance(1000); // site still serves the old file
  assert.equal(store.snapshot.live, 'publishing');

  served.text = serializeProducts([item('a', { inStock: false }), item('b')]);
  await clock.advance(1000);
  assert.equal(store.snapshot.live, 'live');

  await clock.advance(6000);
  assert.equal(store.snapshot.live, 'idle');
});

test('live watcher gives up politely if the site is slow', async () => {
  const { store, clock } = setup([item('a')], { live: async () => '[]\n' });
  await store.load();
  await store.dispatch({ kind: 'edit', id: 'a', changes: { inStock: false } });
  for (let i = 0; i < 8; i++) await clock.advance(1000);
  assert.equal(store.snapshot.live, 'slow');
});

test('a no-op save does not start the live watcher', async () => {
  const { store } = setup([item('a', { inStock: false })]);
  await store.load();
  await store.dispatch({ kind: 'edit', id: 'a', changes: { inStock: false } });
  assert.equal(store.snapshot.live, 'idle');
});
