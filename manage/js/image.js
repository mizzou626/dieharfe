// Phone photos are 3-5 MB. The website only ever shows them a few hundred pixels wide, so
// shrink them before upload: ~150-250 KB, which makes the whole website faster for customers.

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

// The website shows photos in wide frames, so every photo is saved as a 3:2 picture.
// She chooses which part shows: zoom 1 fills the frame, below 1 shrinks the whole photo
// onto a white background, above 1 zooms in. x/y say where the middle of the frame sits on the
// photo (0 to 1).
export const PHOTO_ASPECT = 3 / 2;
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 4;

export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

// The part of the photo (in photo pixels) that the frame shows. May hang over the edges.
export function cropWindow(srcW, srcH, { zoom = 1, x = 0.5, y = 0.5 } = {}, aspect = PHOTO_ASPECT) {
  const coverW = srcW / srcH > aspect ? srcH * aspect : srcW;
  const w = coverW / clamp(zoom, ZOOM_MIN, ZOOM_MAX);
  const h = w / aspect;
  // While the frame is smaller than the photo it can't slide past the photo's edge (no white
  // strips); when the photo is shrunk inside the frame it can sit anywhere within the white.
  const place = (center, size, full) => {
    const start = clamp(center, 0, 1) * full - size / 2;
    return size <= full ? clamp(start, 0, full - size) : clamp(start, full - size, 0);
  };
  return { sx: place(x, w, srcW), sy: place(y, h, srcH), sw: w, sh: h };
}

// Paint the window onto a canvas; whatever hangs past the photo stays white.
export function paintCrop(canvas, source, srcW, srcH, crop) {
  const ctx = canvas.getContext('2d');
  const { sx, sy, sw, sh } = cropWindow(srcW, srcH, crop);
  const kx = canvas.width / sw;
  const ky = canvas.height / sh;
  ctx.fillStyle = '#fff'; // JPEG has no transparency
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const x0 = Math.max(sx, 0);
  const y0 = Math.max(sy, 0);
  const x1 = Math.min(sx + sw, srcW);
  const y1 = Math.min(sy + sh, srcH);
  if (x1 <= x0 || y1 <= y0) return;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, x0, y0, x1 - x0, y1 - y0, (x0 - sx) * kx, (y0 - sy) * ky, (x1 - x0) * kx, (y1 - y0) * ky);
}

// Opens a photo she picked and returns something the form can draw and export from.
export async function preparePhoto(file, { maxEdge, quality }) {
  let source;
  try {
    source = await decode(file);
  } catch {
    throw new PhotoError("That photo couldn't be opened. Try taking a new one.");
  }
  const srcW = source.naturalWidth ?? source.width;
  const srcH = source.naturalHeight ?? source.height;

  return {
    srcW,
    srcH,
    paint: (canvas, crop) => paintCrop(canvas, source, srcW, srcH, crop),
    async render(crop) {
      const { sw } = cropWindow(srcW, srcH, crop);
      const width = Math.max(1, Math.min(maxEdge, Math.round(sw)));
      const height = Math.max(1, Math.round(width / PHOTO_ASPECT));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      paintCrop(canvas, source, srcW, srcH, crop);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (!blob) throw new PhotoError("That photo couldn't be prepared. Try a different one.");
      return { base64: await blobToBase64(blob), previewUrl: URL.createObjectURL(blob), width, height, bytes: blob.size };
    },
  };
}
