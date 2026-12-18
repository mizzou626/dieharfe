// Wires the store to the screens. This is the only file that knows about both.

import { CONFIG, siteUrl } from './config.js';
import { createClient, friendlyMessage } from './github.js';
import { createStore } from './store.js';
import { slugify, uniqueId, fieldsFromForm, ModelError } from './model.js';
import { preparePhoto, PhotoError } from './image.js';
import { createToaster, createListScreen, createSetupScreen, openProductSheet, openMenu, confirmDialog } from './views.js';

const TOKEN_KEY = 'harfe.token';
const repoLabel = `${CONFIG.owner}/${CONFIG.repo}`;
const root = document.getElementById('app');
const toaster = createToaster();

const readToken = () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } };
let token = readToken();
let deferredInstall = null;
let sheetOpen = false;

const makeClient = (t = token) => createClient({ token: t, ...CONFIG });

async function fetchLive() {
  const res = await fetch(`${siteUrl(CONFIG.livePath)}?cb=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`live site answered ${res.status}`);
  return res.text();
}

const store = createStore({ getClient: () => makeClient(), storage: localStorage, config: CONFIG, fetchLive });

const imageSrc = (p) => {
  if (!p.image) return siteUrl('images/placeholder.svg');
  if (p.image.startsWith('blob:')) return p.image;
  return store.localPhoto(p.image) ?? siteUrl(p.image);
};

const messageFor = (err) => (err instanceof ModelError || err instanceof PhotoError ? err.message : friendlyMessage(err));

// A key that stopped working sends her back to the connect screen with an explanation.
function handleLoadError(err) {
  if (['auth', 'forbidden', 'notfound'].includes(err.kind)) showSetup(friendlyMessage(err));
  else toaster.show(messageFor(err), { kind: 'error' });
}
function reportError(err) {
  if (err.kind === 'auth') showSetup(friendlyMessage(err));
  else toaster.show(messageFor(err), { kind: 'error' });
}

// ---------------------------------------------------------------- screens

let unsubscribe = null;

function showSetup(note) {
  unsubscribe?.();
  unsubscribe = null;
  const setup = createSetupScreen({
    repoLabel,
    async onConnect(value) {
      const client = makeClient(value);
      try {
        await client.getRepo();
        await client.readProducts();
      } catch (err) {
        throw new Error(friendlyMessage(err));
      }
      token = value;
      localStorage.setItem(TOKEN_KEY, value);
      showList();
    },
  });
  root.replaceChildren(setup.el, toaster.el);
  if (note) toaster.show(note, { kind: 'error', duration: 12000 });
}

function showList() {
  const list = createListScreen({
    imageSrc,
    rawBase: CONFIG.rawBase,
    onEdit: (id) => openEditor(id),
    onAdd: () => openEditor(null),
    onToggleStock: toggleStock,
    onRefresh: () => store.load().then(() => toaster.show('Your shop is up to date.')).catch(handleLoadError),
    onMenu: () =>
      openMenu({
        repoLabel,
        onInstall: deferredInstall && (() => { deferredInstall.prompt(); deferredInstall = null; }),
        async onSignOut() {
          const ok = await confirmDialog({ title: 'Disconnect this phone?', body: 'You’ll need the shop key again to make changes.', confirmLabel: 'Disconnect', danger: true });
          if (!ok) return;
          localStorage.removeItem(TOKEN_KEY);
          localStorage.removeItem('harfe.cache.v1');
          token = '';
          showSetup();
        },
      }),
  });
  root.replaceChildren(list.el, toaster.el);
  unsubscribe?.();
  unsubscribe = store.subscribe((snap) => list.update(snap));
  store.load().catch(handleLoadError);
}

// ---------------------------------------------------------------- actions

function toggleStock(p) {
  const nowInStock = p.inStock === false; // she is switching it to this
  const change = (inStock) => store.dispatch({ kind: 'edit', id: p.id, changes: { inStock } });
  toaster.show(nowInStock ? `“${p.name}” is back in stock.` : `“${p.name}” is marked sold out.`, {
    action: { label: 'Undo', onClick: () => change(!nowInStock).catch(reportError) },
  });
  change(nowInStock).catch(reportError);
}

function changedFields(product, fields) {
  const changes = {};
  for (const [key, value] of Object.entries(fields)) {
    const current = key === 'inStock' ? product.inStock !== false : key === 'featured' ? !!product.featured : product[key];
    if (current !== value) changes[key] = value;
  }
  return changes;
}

function openEditor(id) {
  const products = store.snapshot.products;
  const product = id ? products.find((p) => p.id === id) : null;
  if (sheetOpen || (id && !product)) return;
  sheetOpen = true;

  openProductSheet({
    product,
    categories: CONFIG.categories,
    limits: CONFIG.limits,
    imageSrc,
    rawBase: CONFIG.rawBase,
    preparePhoto: (file) => preparePhoto(file, CONFIG.photo),

    async onSave(values, photo, onProgress) {
      const fields = fieldsFromForm(values);
      let op;
      if (!product) {
        const newId = uniqueId(slugify(fields.name), store.snapshot.products.map((p) => p.id));
        op = { kind: 'add', product: { id: newId, ...fields, image: '' }, photo };
      } else {
        const changes = changedFields(product, fields);
        if (!photo && !Object.keys(changes).length) return; // nothing changed
        op = { kind: 'edit', id: product.id, changes, ...(photo ? { photo, previousImage: product.image } : {}) };
      }
      try {
        await store.dispatch(op, { onProgress });
      } catch (err) {
        if (err.kind === 'auth') showSetup(friendlyMessage(err));
        throw new Error(messageFor(err));
      }
      toaster.show(product ? 'Saved. The website will update in about a minute.' : `“${fields.name}” was added. It will show on the website in about a minute.`);
    },

    async onDelete() {
      const index = store.snapshot.products.findIndex((p) => p.id === product.id);
      const copy = { ...product };
      try {
        await store.dispatch({ kind: 'remove', id: product.id });
      } catch (err) {
        throw new Error(messageFor(err));
      }
      toaster.show(`“${copy.name}” was deleted.`, {
        action: { label: 'Undo', onClick: () => store.dispatch({ kind: 'insert', product: copy, index }).catch(reportError) },
      });
    },

    // The browser's back step may still be finishing; wait a moment before allowing another sheet.
    onClosed: () => setTimeout(() => { sheetOpen = false; }, 120),
  });
}

// ---------------------------------------------------------------- boot

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e;
});

// Coming back to the app: pick up anything changed elsewhere.
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (token && !sheetOpen && Date.now() - hiddenAt > 60_000) store.load().catch(() => {});
});

if (token) showList();
else showSetup();

if ('serviceWorker' in navigator && !CONFIG.siteBase) { // the Android app bundles its files, no cache needed
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
