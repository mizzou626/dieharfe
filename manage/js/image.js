// Phone photos are 3-5 MB. The website only ever shows them a few hundred pixels wide, so
// shrink them before upload: ~150-250 KB, which makes the whole website faster for customers.

export function fitWithin(width, height, maxEdge) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function decode(file) {
  try {
    // 'from-image' applies the camera's rotation, so portrait photos are not sideways.
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // Older browsers: fall back to an <img> element.
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

export class PhotoError extends Error {}

export async function compressPhoto(file, { maxEdge, quality }) {
  let source;
  try {
    source = await decode(file);
  } catch {
    throw new PhotoError("That photo couldn't be opened. Try taking a new one.");
  }
  const srcW = source.naturalWidth ?? source.width;
  const srcH = source.naturalHeight ?? source.height;
  const { width, height } = fitWithin(srcW, srcH, maxEdge);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // JPEG has no transparency
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
  source.close?.();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new PhotoError("That photo couldn't be prepared. Try a different one.");
  return { base64: await blobToBase64(blob), previewUrl: URL.createObjectURL(blob), width, height, bytes: blob.size };
}
