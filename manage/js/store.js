// App state: the shop's item list, optimistic updates, and "is it live yet?" tracking.
// No DOM here, so it can be tested in Node.

import { applyOp, serializeProducts } from './model.js';
import { publish } from './publish.js';

const CACHE_KEY = 'harfe.cache.v1';

// While a change is being saved, show it right away. A photo is shown from the phone's memory.
function toDisplayOp(op) {
  if (!op.photo) return op;
  const url = op.photo.previewUrl;
  return op.kind === 'add'
    ? { ...op, product: { ...op.product, image: url } }
    : { ...op, changes: { ...op.changes, image: url } };
}

export function createStore({ getClient, storage, config, fetchLive, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let server = []; // what GitHub has
  const pending = []; // changes still being saved, shown optimistically
  const localPhotos = new Map(); // repo path -> blob URL, so a new photo shows before the site has deployed it
  let chain = Promise.resolve(); // saves run one at a time, in order
  let liveRun = 0;
  let liveTimer = null;
  const listeners = new Set();

  let state = { phase: 'loading', offline: false, error: null, syncing: 0, live: 'idle' };

  const displayList = () =>
    pending.reduce((list, entry) => {
      try {
        return applyOp(list, entry.display);
      } catch {
        return list; // the real save will report the problem
      }
    }, server);

  const snapshot = () => ({ ...state, products: displayList(), syncing: pending.length });
  const emit = () => listeners.forEach((fn) => fn(snapshot()));
  const set = (patch) => {
    state = { ...state, ...patch };
    emit();
  };

  function saveCache() {
    try {
      storage.setItem(CACHE_KEY, JSON.stringify({ at: now(), list: server }));
    } catch {
      /* storage full or unavailable: not essential */
    }
  }
  function readCache() {
    try {
      const c = JSON.parse(storage.getItem(CACHE_KEY));
      return Array.isArray(c?.list) ? c : null;
    } catch {
      return null;
    }
  }

  function watchLive(expectedList) {
    const run = ++liveRun;
    clearTimer(liveTimer);
    const expected = serializeProducts(expectedList);
    const started = now();
    set({ live: 'publishing' });
    const tick = async () => {
      if (run !== liveRun) return;
      try {
        const text = (await fetchLive()).replace(/\r\n/g, '\n');
        if (run !== liveRun) return;
        if (text === expected) {
          set({ live: 'live' });
          liveTimer = setTimer(() => run === liveRun && set({ live: 'idle' }), 6000);
          return;
        }
      } catch {
        /* offline or not deployed yet: keep trying */
      }
      if (now() - started > config.live.giveUpMs) {
        set({ live: 'slow' });
        return;
      }
      liveTimer = setTimer(tick, config.live.intervalMs);
    };
    liveTimer = setTimer(tick, config.live.intervalMs);
  }

  return {
    subscribe(fn) {
      listeners.add(fn);
      fn(snapshot());
      return () => listeners.delete(fn);
    },
    get snapshot() {
      return snapshot();
    },
    localPhoto: (path) => localPhotos.get(path),

    // Reads the list from GitHub. Auth/permission problems are thrown (the app shows the setup
    // screen); a flaky connection falls back to the last list we saw.
    async load() {
      set({ phase: 'loading', error: null });
      try {
        const { list } = await getClient().readProducts();
        server = list;
        saveCache();
        set({ phase: 'ready', offline: false });
      } catch (err) {
        if (['auth', 'forbidden', 'notfound'].includes(err.kind)) throw err;
        const cached = readCache();
        if (cached) {
          server = cached.list;
          set({ phase: 'ready', offline: true });
        } else {
          set({ phase: 'failed', error: err });
        }
      }
    },

    // Queue one change. Resolves when it is safely on GitHub; rejects (after undoing the
    // on-screen change) if it could not be saved.
    dispatch(op, { onProgress } = {}) {
      const entry = { op, display: toDisplayOp(op) };
      pending.push(entry);
      emit();
      const task = chain.then(() => publish(getClient(), op, { onProgress }));
      chain = task.catch(() => {});
      const drop = () => pending.splice(pending.indexOf(entry), 1);
      return task.then(
        (result) => {
          if (op.photo && result.image) localPhotos.set(result.image, op.photo.previewUrl);
          drop();
          server = result.list;
          saveCache();
          emit();
          if (result.changed) watchLive(result.list);
          return result;
        },
        (err) => {
          drop();
          emit();
          throw err;
        },
      );
    },
  };
}
