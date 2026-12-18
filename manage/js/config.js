// Everything that is specific to this shop lives here.
// Never make any of this overridable from the URL: the app sends a secret key to `apiBase`.

export const CONFIG = {
  owner: 'mizzou626',
  repo: 'dieharfe',
  branch: 'main',
  apiBase: 'https://api.github.com',

  productsPath: 'data/products.json',
  imageDir: 'images',

  // Where the public site lives. Empty = the app is served from /manage/ on the site itself,
  // so site files are one level up. The Android app bundles these files instead, and its
  // build sets this to 'https://dieharfe.shop/'.
  siteBase: '',
  // The copy of products.json that visitors actually get; used to tell when a save is live.
  livePath: 'data/products.json',
  // Fallback for photos that were just uploaded and are not deployed yet.
  rawBase: 'https://raw.githubusercontent.com/mizzou626/dieharfe/main/',

  // Keep in sync with the filter chips in merchandise.html.
  categories: [
    { value: 'clips', label: 'Hair Clips' },
    { value: 'frenchhairpins', label: 'French Hair Pins' },
  ],

  photo: { maxEdge: 1200, quality: 0.8 },
  limits: { name: 60, desc: 280 },
  live: { intervalMs: 6000, giveUpMs: 4 * 60 * 1000 },
};

// A file on the public website (photos, live products.json).
export const siteUrl = (path) => (CONFIG.siteBase || '../') + path;
