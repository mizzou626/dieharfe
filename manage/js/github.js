// Minimal GitHub "contents" API client. Fetch is injected so tests can fake GitHub.

import { parseProducts } from './model.js';

export class GitHubError extends Error {
  constructor(kind, message, { status, detail } = {}) {
    super(message);
    this.name = 'GitHubError';
    this.kind = kind; // auth | forbidden | ratelimit | notfound | conflict | invalid | server | network
    this.status = status;
    this.detail = detail;
  }
}

// What a 10-year-old (or a tired parent) should read when something fails.
export function friendlyMessage(err) {
  switch (err?.kind) {
    case 'auth':
      return "GitHub didn't accept this key. It may have expired or been copied wrong. Ask a grown-up for a new one.";
    case 'forbidden':
      return 'This key can look at the shop but is not allowed to change it. A grown-up needs to give it “Contents: Read and write” permission.';
    case 'ratelimit':
      return 'GitHub needs a short break. Try again in a few minutes.';
    case 'notfound':
      return "This key can't find the shop's files. It needs access to the Die Harfe repository.";
    case 'conflict':
      return 'Someone changed the shop at the same moment. Please try again.';
    case 'network':
      return "Can't reach the internet. Check your connection and try again.";
    case 'server':
      return 'GitHub is having trouble right now. Try again in a minute.';
    default:
      return err?.message || 'Something went wrong. Please try again.';
  }
}

// ---------- base64 (UTF-8 safe) ----------

export function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function base64ToBytes(b64) {
  const binary = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export const utf8ToBase64 = (text) => bytesToBase64(new TextEncoder().encode(text));
export const base64ToUtf8 = (b64) => new TextDecoder().decode(base64ToBytes(b64));

// ---------- client ----------

function classify(status, message, headers) {
  if (status === 401) return 'auth';
  if (status === 403 || status === 429) {
    const limited = status === 429 || headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(message);
    return limited ? 'ratelimit' : 'forbidden';
  }
  if (status === 404) return 'notfound';
  if (status === 409) return 'conflict';
  if (status === 422) return /sha/i.test(message) ? 'conflict' : 'invalid';
  if (status >= 500) return 'server';
  return 'invalid';
}

const encodePath = (path) => path.split('/').map(encodeURIComponent).join('/');

export function createClient({ token, owner, repo, branch, apiBase, productsPath, fetchImpl = globalThis.fetch.bind(globalThis) }) {
  const repoUrl = `${apiBase}/repos/${owner}/${repo}`;

  async function api(method, path, body) {
    const headers = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body) headers['Content-Type'] = 'application/json';

    let res;
    try {
      // no-store: GitHub marks API responses cacheable for ~60s, which would hand us a stale
      // sha right after a save and make the next save fail.
      res = await fetchImpl(repoUrl + path, {
        method,
        headers,
        cache: 'no-store',
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (cause) {
      throw new GitHubError('network', "Can't reach GitHub.", { detail: String(cause) });
    }

    let json = null;
    try {
      json = await res.json();
    } catch {
      /* empty or non-JSON body */
    }
    if (res.ok) return json;

    const message = json?.message ?? `GitHub answered ${res.status}`;
    throw new GitHubError(classify(res.status, message, res.headers), message, { status: res.status, detail: message });
  }

  const contentsUrl = (path) => `/contents/${encodePath(path)}?ref=${encodeURIComponent(branch)}`;

  // -> { sha, text } or null when the file does not exist.
  async function getFile(path) {
    try {
      const file = await api('GET', contentsUrl(path));
      if (file.encoding !== 'base64') throw new GitHubError('invalid', 'That file is too large to open here.');
      return { sha: file.sha, text: base64ToUtf8(file.content) };
    } catch (err) {
      if (err.kind === 'notfound') return null;
      throw err;
    }
  }

  // Just the sha (used for images, whose bytes we never need to read back).
  async function getSha(path) {
    try {
      return (await api('GET', contentsUrl(path))).sha;
    } catch (err) {
      if (err.kind === 'notfound') return null;
      throw err;
    }
  }

  return {
    // Repo info; used by the setup screen to check the key can see the shop.
    getRepo: () => api('GET', ''),
    getFile,
    getSha,

    // content is already base64. Pass sha when replacing an existing file.
    putFile: (path, base64, message, sha) =>
      api('PUT', `/contents/${encodePath(path)}`, { message, content: base64, branch, ...(sha ? { sha } : {}) }),

    deleteFile: (path, sha, message) =>
      api('DELETE', `/contents/${encodePath(path)}`, { message, sha, branch }),

    async readProducts() {
      const file = await getFile(productsPath);
      if (!file) throw new GitHubError('notfound', `${productsPath} is missing from the repository.`);
      return { list: parseProducts(file.text), sha: file.sha, text: file.text };
    },
  };
}
