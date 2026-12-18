// The save pipeline. One call = one change to the shop.
//
//   1. upload the new photo (if any)          -> the site never points at a missing image
//   2. read the FRESHEST products.json
//   3. apply the change to that fresh list    -> edits made elsewhere are never overwritten
//   4. write it back with the sha we read     -> GitHub refuses if someone beat us to it, so we retry
//   5. delete a replaced photo (best effort)

import { CONFIG } from './config.js';
import { applyOp, describeOp, serializeProducts } from './model.js';
import { utf8ToBase64 } from './github.js';

const stamp = (now) => now().toString(36).slice(-6);

async function uploadPhoto(client, op, imageDir, now) {
  const id = op.kind === 'add' ? op.product.id : op.id;
  const clean = `${imageDir}/${id}.jpg`;
  // Replacements, and anything that would overwrite an existing file, get a fresh name so
  // browsers and the CDN never show the old picture.
  const needsFreshName = op.kind === 'edit' || (await client.getSha(clean)) !== null;
  const path = needsFreshName ? `${imageDir}/${id}-${stamp(now)}.jpg` : clean;
  await client.putFile(path, op.photo.base64, `Manager: photo for "${id}"`);
  return path;
}

export async function publish(
  client,
  op,
  { onProgress = () => {}, maxAttempts = 4, now = Date.now, paths = CONFIG } = {},
) {
  let finalOp = op;

  if (op.photo) {
    onProgress('photo');
    const image = await uploadPhoto(client, op, paths.imageDir, now);
    finalOp =
      op.kind === 'add'
        ? { ...op, product: { ...op.product, image } }
        : { ...op, changes: { ...op.changes, image } };
  }

  onProgress('saving');
  for (let attempt = 1; ; attempt++) {
    const { list, sha } = await client.readProducts();
    const next = applyOp(list, finalOp);
    const text = serializeProducts(next);
    if (text === serializeProducts(list)) return { list, changed: false, image: null };

    try {
      await client.putFile(paths.productsPath, utf8ToBase64(text), `Manager: ${describeOp(finalOp, list)}`, sha);
    } catch (err) {
      if (err.kind === 'conflict' && attempt < maxAttempts) continue; // somebody saved first: re-read and retry
      throw err;
    }

    // The new list is live in the repo. Tidy up the old picture if nothing uses it any more.
    const old = op.kind === 'edit' ? op.previousImage : null;
    const newImage = finalOp.changes?.image;
    if (old && newImage && old !== newImage && old.startsWith(`${paths.imageDir}/`) && !next.some((p) => p.image === old)) {
      try {
        const oldSha = await client.getSha(old);
        if (oldSha) await client.deleteFile(old, oldSha, `Manager: remove old photo ${old}`);
      } catch {
        /* an orphaned file is harmless */
      }
    }
    return { list: next, changed: true, image: finalOp.changes?.image ?? finalOp.product?.image ?? null };
  }
}
