// An in-memory stand-in for the GitHub repo, with GitHub's sha rules:
// updating a file needs its current sha, otherwise the write is refused.

import { GitHubError, utf8ToBase64, base64ToUtf8 } from '../js/github.js';
import { parseProducts } from '../js/model.js';

export function createFakeRepo(files = {}) {
  const store = new Map(Object.entries(files).map(([path, b64]) => [path, { b64, sha: 'sha0' }]));
  let counter = 0;
  const log = []; // every write, in order
  const hooks = { beforeWrite: null }; // tests can sneak in a competing change

  const client = {
    async getFile(path) {
      const f = store.get(path);
      return f ? { sha: f.sha, text: base64ToUtf8(f.b64) } : null;
    },
    async getSha(path) {
      return store.get(path)?.sha ?? null;
    },
    async putFile(path, base64, message, sha) {
      hooks.beforeWrite?.(path);
      const existing = store.get(path);
      if (existing && sha !== existing.sha) {
        throw new GitHubError('conflict', `${path} does not match ${sha}`, { status: 409 });
      }
      if (!existing && sha) throw new GitHubError('conflict', 'sha given for a file that does not exist', { status: 422 });
      store.set(path, { b64: base64, sha: `sha${++counter}` });
      log.push({ op: 'put', path, message });
      return {};
    },
    async deleteFile(path, sha, message) {
      const existing = store.get(path);
      if (!existing) throw new GitHubError('notfound', 'Not Found', { status: 404 });
      if (sha !== existing.sha) throw new GitHubError('conflict', 'sha mismatch', { status: 409 });
      store.delete(path);
      log.push({ op: 'delete', path, message });
      return {};
    },
    async readProducts() {
      const file = await client.getFile('data/products.json');
      return { list: parseProducts(file.text), sha: file.sha, text: file.text };
    },
  };

  return {
    client,
    log,
    hooks,
    has: (path) => store.has(path),
    paths: () => [...store.keys()].sort(),
    products: () => parseProducts(base64ToUtf8(store.get('data/products.json').b64)),
    // simulate someone else (e.g. Tyler pushing from his laptop)
    externalWrite(path, text) {
      store.set(path, { b64: utf8ToBase64(text), sha: `sha${++counter}` });
    },
  };
}
