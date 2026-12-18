// Pure product-list logic: no DOM, no network. Runs in the browser and in Node tests.

export class ModelError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ModelError';
    this.code = code; // 'exists' | 'missing'
  }
}

// ---------- ids ----------

export function slugify(name) {
  const slug = String(name ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return slug || 'item';
}

export function uniqueId(base, taken) {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
}

// ---------- prices ----------

export function parsePrice(raw) {
  let s = String(raw ?? '').trim().replace(/^\$/, '').trim();
  if (s === '') return { ok: false, error: 'Add a price.' };
  if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.'); // "1,50"
  if (!/^(?:\d{1,3}(?:\.\d{1,2})?|\.\d{1,2})$/.test(s)) {
    return { ok: false, error: 'Use a price like 2 or 1.50.' };
  }
  const cents = Math.round(parseFloat(s) * 100);
  if (cents <= 0) return { ok: false, error: 'The price has to be more than $0.' };
  return { ok: true, cents };
}

export function formatPrice(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}

// "$2.50" -> "2.50" for the form field. Tolerates legacy values like "50¢".
export function priceToInput(price) {
  const text = String(price ?? '');
  const n = parseFloat(text.replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(n)) return '';
  return (text.includes('¢') ? n / 100 : n).toFixed(2);
}

// ---------- form ----------

export function validateForm(values, { requirePhoto, limits }) {
  const errors = {};
  const name = (values.name ?? '').trim();
  if (!name) errors.name = 'Give your item a name.';
  else if (name.length > limits.name) errors.name = `Keep the name under ${limits.name} letters.`;

  const price = parsePrice(values.price);
  if (!price.ok) errors.price = price.error;

  if (!values.category) errors.category = 'Pick a category.';
  if ((values.desc ?? '').trim().length > limits.desc) {
    errors.desc = `Keep the description under ${limits.desc} letters.`;
  }
  if (requirePhoto && !values.hasPhoto) errors.photo = 'Add a photo so people can see it.';
  return errors;
}

// Form values (already validated) -> the fields stored in products.json.
export function fieldsFromForm(values) {
  const price = parsePrice(values.price);
  if (!price.ok) throw new ModelError('invalid', price.error);
  return {
    name: values.name.trim(),
    price: formatPrice(price.cents),
    category: values.category,
    desc: (values.desc ?? '').replace(/\s+/g, ' ').trim(),
    featured: !!values.featured,
    inStock: !!values.inStock,
  };
}

// Same key order as the file on disk, so git diffs stay small.
export function buildProduct(p) {
  return {
    id: p.id,
    name: p.name,
    price: p.price,
    category: p.category,
    image: p.image,
    desc: p.desc,
    featured: !!p.featured,
    inStock: p.inStock !== false,
  };
}

// ---------- file format ----------

export function parseProducts(text) {
  const data = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error('products.json is not a list');
  return data;
}

// Matches the committed file exactly: 2-space indent, LF, trailing newline.
export function serializeProducts(list) {
  return JSON.stringify(list, null, 2) + '\n';
}

// ---------- operations ----------
// An op describes one change. applyOp is pure and is used both for the optimistic
// screen update and, against the freshest file from GitHub, for the real commit.
//   { kind: 'add',    product }
//   { kind: 'edit',   id, changes }
//   { kind: 'remove', id }
//   { kind: 'insert', product, index }     (undo of remove)

export function applyOp(list, op) {
  switch (op.kind) {
    case 'add': {
      if (list.some((p) => p.id === op.product.id)) {
        throw new ModelError('exists', 'An item with that name is already in the shop. Try a different name.');
      }
      return [...list, buildProduct(op.product)];
    }
    case 'edit': {
      const i = list.findIndex((p) => p.id === op.id);
      if (i < 0) throw new ModelError('missing', 'That item was taken off the shop by someone else.');
      const next = list.slice();
      next[i] = { ...list[i], ...op.changes };
      return next;
    }
    case 'remove':
      return list.filter((p) => p.id !== op.id);
    case 'insert': {
      if (list.some((p) => p.id === op.product.id)) return list;
      const next = list.slice();
      next.splice(Math.min(Math.max(op.index, 0), next.length), 0, op.product);
      return next;
    }
    default:
      throw new Error(`Unknown operation: ${op.kind}`);
  }
}

export function describeOp(op, list) {
  const nameOf = (id) => list.find((p) => p.id === id)?.name ?? id;
  switch (op.kind) {
    case 'add':
      return `Add "${op.product.name}"`;
    case 'remove':
      return `Remove "${nameOf(op.id)}"`;
    case 'insert':
      return `Restore "${op.product.name}"`;
    case 'edit': {
      const keys = Object.keys(op.changes).filter((k) => k !== 'image');
      const name = nameOf(op.id);
      if (keys.length === 1 && keys[0] === 'inStock') {
        return op.changes.inStock ? `Mark "${name}" back in stock` : `Mark "${name}" sold out`;
      }
      if (keys.length === 1 && keys[0] === 'featured') {
        return op.changes.featured ? `Feature "${name}" on the home page` : `Unfeature "${name}"`;
      }
      return `Update "${op.changes.name ?? name}"`;
    }
    default:
      return 'Update shop';
  }
}
