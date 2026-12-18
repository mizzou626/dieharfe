// All screens. Everything is built with h()/textContent: item text is never parsed as HTML.

import { h, icon, harpMark } from './dom.js';
import { priceToInput, validateForm } from './model.js';
import { siteUrl } from './config.js';
import { clamp, cropWindow, ZOOM_MIN, ZOOM_MAX } from './image.js';

// ---------------------------------------------------------------- images

// Site photo -> (just uploaded, not deployed yet) GitHub raw copy -> placeholder.
export function wireImageFallback(img, imagePath, rawBase) {
  let step = 0;
  img.addEventListener('error', () => {
    step += 1;
    if (step === 1 && imagePath && !imagePath.startsWith('blob:')) img.src = rawBase + imagePath;
    else if (step === 2) img.src = siteUrl('images/placeholder.svg');
  });
}

// ---------------------------------------------------------------- toast

export function createToaster() {
  const region = h('div', { class: 'toast-region', role: 'status', 'aria-live': 'polite' });
  let timer = null;
  return {
    el: region,
    show(message, { action, kind = 'info', duration = 6000 } = {}) {
      clearTimeout(timer);
      region.replaceChildren(
        h(
          'div',
          { class: `toast toast-${kind}` },
          h('span', { class: 'toast-text' }, message),
          action &&
            h('button', {
              class: 'toast-action',
              type: 'button',
              text: action.label,
              onclick: () => {
                region.replaceChildren();
                action.onClick();
              },
            }),
        ),
      );
      timer = setTimeout(() => region.replaceChildren(), duration);
    },
  };
}

// ---------------------------------------------------------------- dialogs

function modal(className, ...children) {
  const dialog = h('dialog', { class: className }, ...children);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close(); // tap outside
  });
  dialog.showModal();
  return dialog;
}

export function confirmDialog({ title, body, confirmLabel, cancelLabel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    let answer = false;
    const dialog = modal(
      'dialog-card',
      h('h2', { class: 'dialog-title', text: title }),
      body && h('p', { class: 'dialog-body', text: body }),
      h(
        'div',
        { class: 'dialog-actions' },
        h('button', { class: 'btn btn-quiet', type: 'button', text: cancelLabel, onclick: () => dialog.close() }),
        h('button', {
          class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`,
          type: 'button',
          text: confirmLabel,
          onclick: () => {
            answer = true;
            dialog.close();
          },
        }),
      ),
    );
    dialog.addEventListener('close', () => resolve(answer));
  });
}

export function openMenu({ repoLabel, onInstall, onSignOut }) {
  const dialog = modal(
    'dialog-menu',
    h('p', { class: 'menu-caption' }, 'Connected to ', h('strong', { text: repoLabel })),
    onInstall &&
      h('button', { class: 'menu-item', type: 'button', onclick: () => { dialog.close(); onInstall(); } }, icon('download'), 'Add to home screen'),
    h('button', { class: 'menu-item menu-item-danger', type: 'button', onclick: () => { dialog.close(); onSignOut(); } }, icon('lock'), 'Disconnect this phone'),
  );
}

// ---------------------------------------------------------------- switch + field helpers

function switchRow({ label, hint, checked }) {
  let on = checked;
  const button = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(on), 'aria-labelledby': `sw-${label}` }, h('span', { class: 'switch-thumb' }));
  button.addEventListener('click', () => {
    on = !on;
    button.setAttribute('aria-checked', String(on));
  });
  const el = h(
    'div',
    { class: 'switch-row' },
    h('div', { class: 'switch-text' }, h('span', { class: 'switch-label', id: `sw-${label}`, text: label }), h('span', { class: 'hint', text: hint })),
    button,
  );
  return { el, get value() { return on; } };
}

const fieldError = (id) => h('p', { class: 'error', id: `${id}-error`, hidden: true });

function showError(input, errorEl, message) {
  errorEl.hidden = !message;
  errorEl.textContent = message ?? '';
  if (message) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
}

// ---------------------------------------------------------------- product sheet (add / edit)

export function openProductSheet({ product, categories, limits, imageSrc, rawBase, preparePhoto, onSave, onDelete, onClosed }) {
  const isEdit = !!product;
  const initial = {
    name: product?.name ?? '',
    price: product ? priceToInput(product.price) : '',
    category: product?.category ?? categories[0].value,
    desc: product?.desc ?? '',
  };
  let photo = null; // a newly chosen photo (already shrunk)
  let busy = false;
  let closed = false;

  // --- photo
  const photoBox = h('div', { class: 'photo-box' });
  const photoError = fieldError('photo');
  const takePhoto = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'visually-hidden', tabIndex: -1 });
  const pickPhoto = h('input', { type: 'file', accept: 'image/*', class: 'visually-hidden', tabIndex: -1 });
  let photoStatus = '';
  let editor = null; // the photo she just picked, so she can move and resize it
  let crop = { zoom: 1, x: 0.5, y: 0.5 };
  let rendering = Promise.resolve(); // the saved copy follows the picture; Save waits for it

  // Re-make the shrunk JPEG from the current zoom and position.
  function renderPhoto() {
    const mine = editor;
    const snapshot = { ...crop };
    rendering = mine.render(snapshot).then(
      (result) => {
        if (editor !== mine) return;
        photo = result;
        photoStatus = `Photo ready (${Math.max(1, Math.round(result.bytes / 1024))} KB)`;
        const status = photoBox.querySelector('.photo-status');
        if (status) status.textContent = photoStatus;
      },
      (err) => showError(photoBox, photoError, err.message),
    );
    return rendering;
  }

  function photoEditor() {
    const canvas = h('canvas', { class: 'photo-canvas', width: 600, height: 400, role: 'img', 'aria-label': 'Photo of the item. Drag to move it.' });
    const paint = () => editor.paint(canvas, crop);
    const zoom = h('input', { type: 'range', class: 'zoom', min: ZOOM_MIN, max: ZOOM_MAX, step: 0.01, value: crop.zoom, 'aria-label': 'Make the photo bigger or smaller' });
    zoom.addEventListener('input', () => { crop.zoom = Number(zoom.value); paint(); });
    zoom.addEventListener('change', renderPhoto);

    let drag = null;
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      drag = { px: e.clientX, py: e.clientY, x: crop.x, y: crop.y };
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      // One screen pixel moves the photo by the same distance on the picture.
      const { sw, sh } = cropWindow(editor.srcW, editor.srcH, crop);
      const rect = canvas.getBoundingClientRect();
      crop.x = clamp(drag.x - ((e.clientX - drag.px) * sw) / rect.width / editor.srcW, 0, 1);
      crop.y = clamp(drag.y - ((e.clientY - drag.py) * sh) / rect.height / editor.srcH, 0, 1);
      paint();
    });
    const endDrag = () => { if (drag) { drag = null; renderPhoto(); } };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);

    const nudge = (delta) => { crop.zoom = clamp(crop.zoom + delta, ZOOM_MIN, ZOOM_MAX); zoom.value = crop.zoom; paint(); renderPhoto(); };
    const reset = () => { crop = { zoom: 1, x: 0.5, y: 0.5 }; zoom.value = 1; paint(); renderPhoto(); };
    paint();
    return h(
      'div',
      { class: 'photo-editor' },
      h('div', { class: 'photo-frame photo-frame-edit' }, canvas),
      h(
        'div',
        { class: 'zoom-row' },
        h('button', { class: 'btn btn-outline zoom-btn', type: 'button', 'aria-label': 'Smaller', onclick: () => nudge(-0.1) }, '−'),
        zoom,
        h('button', { class: 'btn btn-outline zoom-btn', type: 'button', 'aria-label': 'Bigger', onclick: () => nudge(0.1) }, '+'),
        h('button', { class: 'btn btn-outline zoom-reset', type: 'button', onclick: reset }, 'Reset'),
      ),
    );
  }

  function drawPhoto() {
    const src = photo?.previewUrl ?? (product ? imageSrc(product) : null);
    const img = !editor && src && h('img', { class: 'photo-img', alt: 'Photo of the item', src });
    if (img && !photo) wireImageFallback(img, product.image, rawBase);
    photoBox.replaceChildren(...[
      editor
        ? photoEditor()
        : src
          ? h('div', { class: 'photo-frame' }, img)
          : h('div', { class: 'photo-empty' }, icon('camera', 'photo-empty-icon'), h('span', { text: 'Add a photo' })),
      photoStatus && h('p', { class: 'hint photo-status', text: photoStatus }),
      editor && h('p', { class: 'hint', text: 'Drag the photo to move it. Slide to make it bigger or smaller. This is how it will look on the website.' }),
      !editor && src && h('p', { class: 'hint', text: 'This is how it looks on the website. Retake or choose a photo to change it.' }),
      h(
        'div',
        { class: 'photo-buttons' },
        h('button', { class: 'btn btn-outline', type: 'button', onclick: () => takePhoto.click() }, icon('camera'), src ? 'Retake' : 'Take a photo'),
        h('button', { class: 'btn btn-outline', type: 'button', onclick: () => pickPhoto.click() }, icon('image'), 'Choose a photo'),
      ),
    ].filter(Boolean)); // replaceChildren would print "false"/"null" as text
  }

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    photoError.hidden = true;
    photoStatus = 'Getting your photo ready…';
    drawPhoto();
    try {
      editor = await preparePhoto(file);
      crop = { zoom: 1, x: 0.5, y: 0.5 };
      photo = null;
      drawPhoto();
      await renderPhoto();
      return;
    } catch (err) {
      editor = null;
      photoStatus = '';
      showError(photoBox, photoError, err.message);
    }
    drawPhoto();
  }
  takePhoto.addEventListener('change', onFile);
  pickPhoto.addEventListener('change', onFile);

  // --- fields
  const name = h('input', { id: 'f-name', type: 'text', value: initial.name, autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'next', 'aria-describedby': 'f-name-error' });
  const nameError = fieldError('f-name');
  const price = h('input', { id: 'f-price', type: 'text', inputMode: 'decimal', value: initial.price, placeholder: '0.00', autocomplete: 'off', enterkeyhint: 'next', 'aria-describedby': 'f-price-error' });
  const priceError = fieldError('f-price');
  const desc = h('textarea', { id: 'f-desc', rows: 4, value: initial.desc, autocapitalize: 'sentences', 'aria-describedby': 'f-desc-error' });
  const descError = fieldError('f-desc');
  const counter = h('span', { class: 'counter' });
  const updateCounter = () => {
    counter.textContent = `${desc.value.length} / ${limits.desc}`;
    counter.classList.toggle('over', desc.value.length > limits.desc);
  };
  desc.addEventListener('input', updateCounter);
  updateCounter();

  const categoryRadios = categories.map((c) =>
    h('label', { class: 'chip' }, h('input', { type: 'radio', name: 'category', value: c.value, checked: c.value === initial.category }), h('span', { text: c.label })),
  );
  const inStock = switchRow({ label: 'In stock', hint: 'Turn this off when it is sold out.', checked: product ? product.inStock !== false : true });
  const featured = switchRow({ label: 'Show on the home page', hint: 'Puts it in “A Few Favorites”.', checked: !!product?.featured });

  const formError = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const saveBtn = h('button', { class: 'btn btn-primary btn-wide', type: 'submit' });
  const setSaveLabel = (text) => { saveBtn.textContent = text; };
  setSaveLabel(isEdit ? 'Save changes' : 'Add to website');

  const selectedCategory = () => categoryRadios.map((l) => l.firstChild).find((r) => r.checked)?.value ?? '';
  const readValues = () => ({
    name: name.value,
    price: price.value,
    category: selectedCategory(),
    desc: desc.value,
    featured: featured.value,
    inStock: inStock.value,
    hasPhoto: !!photo,
  });
  const isDirty = () => !!photo || name.value !== initial.name || price.value !== initial.price || desc.value !== initial.desc || selectedCategory() !== initial.category || (isEdit && (featured.value !== !!product.featured || inStock.value !== (product.inStock !== false)));

  function setBusy(value, label) {
    busy = value;
    saveBtn.disabled = value;
    sheet.classList.toggle('is-busy', value);
    if (label) setSaveLabel(label);
  }

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    formError.hidden = true;
    await rendering; // pick up the last move or zoom
    const values = readValues();
    const errors = validateForm(values, { requirePhoto: !isEdit, limits });
    showError(name, nameError, errors.name);
    showError(price, priceError, errors.price);
    showError(desc, descError, errors.desc);
    photoError.hidden = !errors.photo;
    photoError.textContent = errors.photo ?? '';
    categoryError.hidden = !errors.category;
    categoryError.textContent = errors.category ?? '';
    const firstBad = (errors.photo && takePhoto) || (errors.name && name) || (errors.price && price) || (errors.desc && desc);
    if (Object.keys(errors).length) {
      (errors.photo ? photoBox.querySelector('button') : firstBad)?.focus();
      return;
    }
    setBusy(true, 'Saving…');
    try {
      await onSave(values, photo, (step) => setSaveLabel(step === 'photo' ? 'Uploading photo…' : 'Saving to the website…'));
      close({ saved: true });
    } catch (err) {
      formError.textContent = err.message;
      formError.hidden = false;
      setBusy(false, isEdit ? 'Save changes' : 'Add to website');
      formError.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  const categoryError = fieldError('f-category');
  // Errors disappear as soon as she starts fixing the field.
  name.addEventListener('input', () => showError(name, nameError));
  price.addEventListener('input', () => showError(price, priceError));
  desc.addEventListener('input', () => showError(desc, descError));
  categoryRadios.forEach((label) => label.addEventListener('change', () => { categoryError.hidden = true; }));
  const form = h(
    'form',
    { class: 'sheet-body', noValidate: true, onsubmit: submit },
    h('section', { class: 'field' }, h('span', { class: 'label', text: 'Photo' }), photoBox, photoError, takePhoto, pickPhoto),
    h('div', { class: 'field' }, h('label', { for: 'f-name', class: 'label', text: 'Name' }), name, nameError),
    h('div', { class: 'field' }, h('label', { for: 'f-price', class: 'label', text: 'Price' }), h('div', { class: 'money' }, h('span', { class: 'money-sign', text: '$' }), price), priceError),
    h('fieldset', { class: 'field' }, h('legend', { class: 'label', text: 'Category' }), h('div', { class: 'chips' }, categoryRadios), categoryError),
    h('div', { class: 'field' }, h('div', { class: 'label-row' }, h('label', { for: 'f-desc', class: 'label', text: 'Description' }), counter), desc, h('p', { class: 'hint', text: 'Tell people what makes it special: colors, beads, charms.' }), descError),
    h('div', { class: 'switches' }, inStock.el, featured.el),
    formError,
    isEdit &&
      h('button', {
        class: 'btn btn-danger-outline',
        type: 'button',
        onclick: async () => {
          if (busy) return;
          const ok = await confirmDialog({ title: `Delete “${product.name}”?`, body: 'It will disappear from the website. You can undo it right after.', confirmLabel: 'Delete', cancelLabel: 'Keep it', danger: true });
          if (!ok) return;
          setBusy(true);
          try {
            await onDelete();
            close({ deleted: true });
          } catch (err) {
            formError.textContent = err.message;
            formError.hidden = false;
            setBusy(false);
          }
        },
      }, icon('trash'), 'Delete this item'),
  );

  // --- the sheet itself
  const closeBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => attemptClose() }, icon('close'));
  const sheet = h(
    'div',
    { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sheet-title', tabIndex: -1 },
    h('header', { class: 'sheet-head' }, closeBtn, h('h2', { id: 'sheet-title', class: 'sheet-title', text: isEdit ? 'Edit item' : 'New item' }), h('span', { class: 'sheet-head-spacer' })),
    form,
    h('footer', { class: 'sheet-foot' }, h('button', { class: 'btn btn-primary btn-wide', type: 'button', onclick: () => form.requestSubmit() }, '')),
  );
  // One real submit button (Enter key), mirrored in the sticky footer.
  const footBtn = sheet.querySelector('.sheet-foot button');
  footBtn.replaceWith(saveBtn);
  saveBtn.setAttribute('form', '');
  saveBtn.type = 'button';
  saveBtn.addEventListener('click', () => form.requestSubmit());

  async function attemptClose() {
    if (busy || closed) return;
    if (isDirty()) {
      const discard = await confirmDialog({ title: 'Throw away your changes?', body: 'What you typed on this screen will not be saved.', confirmLabel: 'Throw away', cancelLabel: 'Keep editing', danger: true });
      if (!discard) {
        history.pushState({ harfeSheet: true }, ''); // the back button already popped our entry
        return;
      }
    }
    close({});
  }

  function onPop() {
    if (history.state?.harfeSheet) return;
    attemptClose();
  }
  function onKey(e) {
    if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      attemptClose();
    }
  }

  function close(result) {
    if (closed) return;
    closed = true;
    window.removeEventListener('popstate', onPop);
    document.removeEventListener('keydown', onKey);
    sheet.remove();
    document.documentElement.classList.remove('no-scroll');
    if (history.state?.harfeSheet) history.back();
    onClosed?.(result);
  }

  history.pushState({ harfeSheet: true }, '');
  window.addEventListener('popstate', onPop);
  document.addEventListener('keydown', onKey);
  drawPhoto();
  document.body.append(sheet);
  document.documentElement.classList.add('no-scroll');
  sheet.focus();
  return { close };
}

// ---------------------------------------------------------------- setup (connect this phone)

export function createSetupScreen({ repoLabel, onConnect }) {
  const token = h('input', { id: 'token', type: 'password', class: 'token-input', placeholder: 'github_pat_…', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, 'aria-describedby': 'token-status' });
  const status = h('p', { class: 'form-error', id: 'token-status', role: 'alert', hidden: true });
  const reveal = h('button', { class: 'icon-btn token-reveal', type: 'button', 'aria-label': 'Show the key' }, icon('eye'));
  reveal.addEventListener('click', () => {
    const show = token.type === 'password';
    token.type = show ? 'text' : 'password';
    reveal.replaceChildren(icon(show ? 'eyeOff' : 'eye'));
    reveal.setAttribute('aria-label', show ? 'Hide the key' : 'Show the key');
  });
  const connect = h('button', { class: 'btn btn-primary btn-wide', type: 'submit', text: 'Connect' });

  const form = h(
    'form',
    { class: 'setup-form', noValidate: true },
    h('label', { for: 'token', class: 'label', text: 'Shop key' }),
    h('div', { class: 'token-row' }, token, reveal),
    status,
    connect,
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = token.value.trim();
    if (!value) {
      status.textContent = 'Paste the shop key first.';
      status.hidden = false;
      token.focus();
      return;
    }
    status.hidden = true;
    connect.disabled = true;
    connect.textContent = 'Checking…';
    try {
      await onConnect(value);
    } catch (err) {
      status.textContent = err.message;
      status.hidden = false;
      connect.disabled = false;
      connect.textContent = 'Connect';
    }
  });

  const el = h(
    'main',
    { class: 'setup' },
    h('div', { class: 'setup-card' },
      harpMark('setup-harp'),
      h('p', { class: 'script setup-script', text: 'shop manager' }),
      h('h1', { class: 'setup-title', text: 'Connect your shop' }),
      h('p', { class: 'setup-lead' }, 'This app changes what people see on the Die Harfe website. Paste the shop key a grown-up made for you, and you’re ready.'),
      form,
      h('details', { class: 'howto' },
        h('summary', { text: 'For a grown-up: how to make the key' }),
        h('ol', {},
          h('li', {}, 'Sign in to GitHub as the owner of ', h('strong', { text: repoLabel }), '.'),
          h('li', {}, 'Open ', h('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener', text: 'github.com/settings/personal-access-tokens/new' }), '.'),
          h('li', {}, 'Name it “Die Harfe phone” and pick an expiry (up to a year; you’ll make a new one then).'),
          h('li', {}, 'Under ', h('em', { text: 'Repository access' }), ' choose ', h('em', { text: 'Only select repositories' }), ' and pick just the shop.'),
          h('li', {}, 'Under ', h('em', { text: 'Repository permissions' }), ' set ', h('em', { text: 'Contents' }), ' to ', h('em', { text: 'Read and write' }), '.'),
          h('li', {}, 'Press ', h('em', { text: 'Generate token' }), ', copy it, and paste it above.'),
        ),
        h('p', { class: 'hint', text: 'The key lives only on this phone. You can switch it off any time in GitHub’s token settings.' }),
      ),
    ),
  );
  return { el, focus: () => token.focus() };
}

// ---------------------------------------------------------------- main list

const FILTERS = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'in', label: 'In stock', test: (p) => p.inStock !== false },
  { id: 'out', label: 'Sold out', test: (p) => p.inStock === false },
];

const LIVE_TEXT = {
  saving: 'Saving…',
  publishing: 'Updating the website…',
  live: 'Live on the website',
  slow: 'Still updating. This can take a few minutes.',
};

export function createListScreen({ imageSrc, rawBase, onEdit, onAdd, onToggleStock, onRefresh, onMenu }) {
  let filter = 'all';
  let query = '';
  let last = { products: [], phase: 'loading', offline: false, syncing: 0, live: 'idle' };

  const liveChip = h('span', { class: 'live-chip', hidden: true, role: 'status' });
  const refresh = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Refresh', onclick: () => onRefresh() }, icon('refresh'));
  const menu = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Menu', onclick: () => onMenu() }, icon('more'));
  const topbar = h(
    'header',
    { class: 'topbar' },
    h(
      'div',
      { class: 'topbar-row' },
      h('div', { class: 'brand' }, harpMark('brand-harp'), h('div', { class: 'brand-text' }, h('span', { class: 'brand-name', text: 'Die Harfe' }), h('span', { class: 'brand-sub script', text: 'shop manager' }))),
      h('div', { class: 'topbar-actions' }, refresh, menu),
    ),
    liveChip,
  );

  const search = h('input', { type: 'search', class: 'search-input', placeholder: 'Search items', 'aria-label': 'Search items', autocomplete: 'off', oninput: (e) => { query = e.target.value; draw(); } });
  const segment = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Show' });
  const banner = h('p', { class: 'banner', hidden: true, role: 'status', text: 'You’re offline, so you can look around but not make changes.' });
  const summary = h('p', { class: 'summary' });
  const grid = h('ul', { class: 'grid' });
  const empty = h('div', { class: 'empty', hidden: true });
  const fab = h('button', { class: 'fab', type: 'button', onclick: () => onAdd() }, icon('plus'), 'Add item');

  const main = h(
    'main',
    { class: 'content' },
    banner,
    h('div', { class: 'toolbar' }, h('label', { class: 'search' }, icon('search'), search), segment),
    summary,
    grid,
    empty,
  );
  const el = h('div', { class: 'app' }, topbar, main, fab);

  function tile(p) {
    const inStock = p.inStock !== false;
    const img = h('img', { class: 'tile-img', alt: '', loading: 'lazy', decoding: 'async', src: imageSrc(p) });
    wireImageFallback(img, p.image, rawBase);
    return h(
      'li',
      { class: `tile${inStock ? '' : ' is-sold-out'}` },
      h(
        'button',
        { class: 'tile-main', type: 'button', 'aria-label': `Edit ${p.name}`, onclick: () => onEdit(p.id) },
        h('span', { class: 'tile-photo' }, img, h('span', { class: 'sticker', text: p.price }), !inStock && h('span', { class: 'badge', text: 'Sold out' }), p.featured && h('span', { class: 'star', title: 'Shown on the home page' }, icon('star'))),
        h('span', { class: 'tile-name', text: p.name }),
      ),
      h(
        'button',
        { class: 'stock', type: 'button', role: 'switch', 'aria-checked': String(inStock), 'aria-label': `${p.name}: ${inStock ? 'in stock' : 'sold out'}. Tap to change.`, onclick: () => onToggleStock(p) },
        h('span', { class: 'stock-dot' }),
        inStock ? 'In stock' : 'Sold out',
      ),
    );
  }

  function draw() {
    const { products, phase, offline } = last;
    banner.hidden = !offline;

    segment.replaceChildren(
      ...FILTERS.map((f) =>
        h('button', { class: 'seg', type: 'button', 'aria-pressed': String(filter === f.id), onclick: () => { filter = f.id; draw(); } }, f.label, h('span', { class: 'seg-count', text: String(products.filter(f.test).length) })),
      ),
    );

    const q = query.trim().toLowerCase();
    const test = FILTERS.find((f) => f.id === filter).test;
    const shown = products.filter((p) => test(p) && (!q || p.name.toLowerCase().includes(q)));
    const soldOut = products.filter((p) => p.inStock === false).length;
    summary.textContent = phase === 'ready' ? `${products.length} items · ${soldOut} sold out` : '';
    summary.hidden = phase !== 'ready' || !products.length;

    grid.replaceChildren(...shown.map(tile));

    empty.hidden = true;
    if (phase === 'loading' && !products.length) {
      empty.hidden = false;
      empty.replaceChildren(h('p', { class: 'empty-title', text: 'Getting your shop…' }));
    } else if (phase === 'failed') {
      empty.hidden = false;
      empty.replaceChildren(h('p', { class: 'empty-title', text: 'The shop didn’t load.' }), h('p', { class: 'hint', text: last.error?.message ?? '' }), h('button', { class: 'btn btn-outline', type: 'button', text: 'Try again', onclick: () => onRefresh() }));
    } else if (!products.length) {
      empty.hidden = false;
      empty.replaceChildren(h('p', { class: 'empty-title', text: 'No items yet.' }), h('p', { class: 'hint', text: 'Press “Add item” to put your first one on the website.' }));
    } else if (!shown.length) {
      empty.hidden = false;
      empty.replaceChildren(h('p', { class: 'empty-title', text: 'Nothing matches.' }), h('p', { class: 'hint', text: 'Try a different word or filter.' }));
    }

    const liveKey = last.syncing > 0 ? 'saving' : last.live;
    liveChip.hidden = liveKey === 'idle';
    liveChip.dataset.state = liveKey;
    liveChip.textContent = LIVE_TEXT[liveKey] ?? '';
    refresh.classList.toggle('is-spinning', last.phase === 'loading');
  }

  return {
    el,
    update(snapshot) {
      last = snapshot;
      draw();
    },
  };
}
