import test from 'node:test';
import assert from 'node:assert/strict';
import { cropWindow, clamp, PHOTO_ASPECT, ZOOM_MIN, ZOOM_MAX } from '../js/image.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test('zoom 1 on a landscape photo fills the frame and keeps the full height', () => {
  const w = cropWindow(4000, 1000, { zoom: 1, x: 0.5, y: 0.5 });
  near(w.sh, 1000);
  near(w.sw / w.sh, PHOTO_ASPECT);
  near(w.sx + w.sw / 2, 2000);
});

test('zoom 1 on a portrait photo keeps the full width and centres the frame', () => {
  const w = cropWindow(1000, 4000, { zoom: 1 });
  near(w.sw, 1000);
  near(w.sh, 1000 / PHOTO_ASPECT);
  near(w.sy + w.sh / 2, 2000);
});

test('zooming in shows a smaller part, zooming out a bigger one', () => {
  const base = cropWindow(3000, 2000, { zoom: 1 });
  near(cropWindow(3000, 2000, { zoom: 2 }).sw, base.sw / 2);
  near(cropWindow(3000, 2000, { zoom: 0.5 }).sw, base.sw * 2);
});

test('zoom and position are kept inside their limits', () => {
  assert.equal(cropWindow(3000, 2000, { zoom: 99 }).sw, cropWindow(3000, 2000, { zoom: ZOOM_MAX }).sw);
  assert.equal(cropWindow(3000, 2000, { zoom: 0 }).sw, cropWindow(3000, 2000, { zoom: ZOOM_MIN }).sw);
  assert.equal(clamp(5, 0, 1), 1);
});

test('the frame cannot slide past the photo edge when zoomed in', () => {
  const right = cropWindow(3000, 2000, { zoom: 2, x: 7, y: -3 });
  near(right.sx + right.sw, 3000);
  near(right.sy, 0);
});

test('a shrunk photo may sit anywhere inside the white, but not leave it', () => {
  const w = cropWindow(3000, 2000, { zoom: 0.5, x: 0.5, y: 0.5 });
  near(w.sx, -1500);
  near(cropWindow(3000, 2000, { zoom: 0.5, x: 1 }).sx, 0);
  near(cropWindow(3000, 2000, { zoom: 0.5, x: 0 }).sx, -3000);
});
