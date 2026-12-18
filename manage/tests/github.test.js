import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createClient, GitHubError, friendlyMessage, utf8ToBase64, base64ToUtf8, bytesToBase64, base64ToBytes,
} from '../js/github.js';

test('base64 helpers round-trip UTF-8 and binary', () => {
  const text = 'LEGO® Clip — 50¢ “quoted” 日本語 🙂';
  assert.equal(base64ToUtf8(utf8ToBase64(text)), text);
  assert.equal(base64ToUtf8('aGVs\nbG8='), 'hello', 'GitHub inserts newlines into base64');
  const big = new Uint8Array(200_000).map((_, i) => i % 251);
  assert.deepEqual(base64ToBytes(bytesToBase64(big)), big, 'large binary (photos) survives');
});

// A tiny fake of fetch that records requests and replays canned responses.
function fakeFetch(...responses) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    const r = responses.shift();
    if (r instanceof Error) throw r;
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      headers: new Headers(r.headers ?? {}),
      json: async () => {
        if (r.body === undefined) throw new Error('no body');
        return r.body;
      },
    };
  };
  return { impl, calls };
}

const make = (fetchImpl, extra = {}) =>
  createClient({
    token: 'tok', owner: 'o', repo: 'r', branch: 'main', apiBase: 'https://api.test',
    productsPath: 'data/products.json', fetchImpl, ...extra,
  });

test('requests carry auth, version header, and bypass the HTTP cache', async () => {
  const f = fakeFetch({ status: 200, body: { permissions: { push: true } } });
  await make(f.impl).getRepo();
  const { url, init } = f.calls[0];
  assert.equal(url, 'https://api.test/repos/o/r');
  assert.equal(init.headers.Authorization, 'Bearer tok');
  assert.equal(init.headers['X-GitHub-Api-Version'], '2022-11-28');
  assert.equal(init.cache, 'no-store');
});

test('no Authorization header when there is no token (public reads)', async () => {
  const f = fakeFetch({ status: 200, body: {} });
  await make(f.impl, { token: '' }).getRepo();
  assert.equal('Authorization' in f.calls[0].init.headers, false);
});

test('readProducts decodes the file and returns its sha', async () => {
  const text = '[\n  {\n    "id": "a"\n  }\n]\n';
  const f = fakeFetch({ status: 200, body: { sha: 'abc', encoding: 'base64', content: utf8ToBase64(text) } });
  const r = await make(f.impl).readProducts();
  assert.deepEqual(r.list, [{ id: 'a' }]);
  assert.equal(r.sha, 'abc');
  assert.equal(f.calls[0].url, 'https://api.test/repos/o/r/contents/data/products.json?ref=main');
});

test('getFile returns null for a missing file, getSha too', async () => {
  const f = fakeFetch({ status: 404, body: { message: 'Not Found' } }, { status: 404, body: { message: 'Not Found' } });
  const c = make(f.impl);
  assert.equal(await c.getFile('images/x.jpg'), null);
  assert.equal(await c.getSha('images/x.jpg'), null);
});

test('putFile sends content, branch and (only when given) sha', async () => {
  const f = fakeFetch({ status: 200, body: {} }, { status: 201, body: {} });
  const c = make(f.impl);
  await c.putFile('data/products.json', 'QUJD', 'msg', 'oldsha');
  await c.putFile('images/new file.jpg', 'QUJD', 'msg');
  assert.deepEqual(JSON.parse(f.calls[0].init.body), { message: 'msg', content: 'QUJD', branch: 'main', sha: 'oldsha' });
  assert.equal(f.calls[0].init.method, 'PUT');
  assert.equal('sha' in JSON.parse(f.calls[1].init.body), false);
  assert.match(f.calls[1].url, /images\/new%20file\.jpg$/, 'paths are URL-encoded per segment');
});

test('errors are classified so the UI can explain them', async () => {
  const cases = [
    [{ status: 401, body: { message: 'Bad credentials' } }, 'auth'],
    [{ status: 403, body: { message: 'Resource not accessible by personal access token' } }, 'forbidden'],
    [{ status: 403, body: { message: 'API rate limit exceeded' } }, 'ratelimit'],
    [{ status: 403, body: { message: 'x' }, headers: { 'x-ratelimit-remaining': '0' } }, 'ratelimit'],
    [{ status: 429, body: { message: 'slow down' } }, 'ratelimit'],
    [{ status: 404, body: { message: 'Not Found' } }, 'notfound'],
    [{ status: 409, body: { message: 'data/products.json does not match abc' } }, 'conflict'],
    [{ status: 422, body: { message: 'Invalid request. "sha" wasn\'t supplied.' } }, 'conflict'],
    [{ status: 422, body: { message: 'Something else' } }, 'invalid'],
    [{ status: 503, body: { message: 'unavailable' } }, 'server'],
    [{ status: 502 }, 'server'], // no JSON body at all
  ];
  for (const [response, kind] of cases) {
    const c = make(fakeFetch(response).impl);
    await assert.rejects(() => c.getRepo(), (e) => e instanceof GitHubError && e.kind === kind, `${response.status} -> ${kind}`);
  }
});

test('network failure becomes a friendly "network" error', async () => {
  const c = make(fakeFetch(new TypeError('Failed to fetch')).impl);
  await assert.rejects(() => c.getRepo(), (e) => e.kind === 'network');
});

test('every error kind has a plain-language message', () => {
  for (const kind of ['auth', 'forbidden', 'ratelimit', 'notfound', 'conflict', 'network', 'server']) {
    const msg = friendlyMessage(new GitHubError(kind, 'raw'));
    assert.ok(msg.length > 20 && msg !== 'raw', kind);
  }
  assert.equal(friendlyMessage(new Error('boom')), 'boom');
});
