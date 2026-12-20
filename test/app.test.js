import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createApp } from '../src/app.js';
import { buildQuery } from '../src/github.js';

const realFetch = globalThis.fetch;
const item = {
  full_name: 'a/b', html_url: 'https://github.com/a/b', description: null, language: 'Python',
  stargazers_count: 5, forks_count: 1, license: null, archived: false, pushed_at: '2026-01-01T00:00:00Z',
};
const explanation = { summary: 's', audience: 'a', features: [], requirements: [], steps: [] };
const gemini = (value) =>
  Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] });

let server, base, calls, handler;

beforeEach(async () => {
  delete process.env.GEMINI_API_KEY;
  delete process.env.GITHUB_TOKEN;
  calls = [];
  // Podstawione API: testy nie wychodzą do internetu.
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return handler(String(url), options);
  };
  const store = new Map();
  server = createApp({ cache: { get: async (k) => store.get(k), set: async (k, v) => store.set(k, v) } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  server.closeAllConnections();
  server.close();
});

async function get(path) {
  const res = await realFetch(base + path);
  return { status: res.status, body: await res.json() };
}

test('buildQuery składa filtry', () => {
  assert.equal(
    buildQuery({ text: ' video ', language: 'Jupyter Notebook', minStars: 10, pushedAfter: '2026-01-01' }),
    'video language:"Jupyter Notebook" stars:>=10 pushed:>=2026-01-01',
  );
});

test('wyszukiwanie działa bez klucza AI', async () => {
  handler = () => Response.json({ total_count: 1, items: [item] });
  const { status, body } = await get('/api/search?q=video&ai=1');
  assert.equal(status, 200);
  assert.equal(body.repos[0].fullName, 'a/b');
  assert.equal(calls.length, 1);
});

test('AI układa zapytanie, a puste wyniki uruchamiają kolejne', async () => {
  process.env.GEMINI_API_KEY = 'test';
  handler = (url) => {
    if (url.includes('googleapis')) return gemini({ queries: ['rare thing', 'thing'], language: 'Python' });
    const empty = url.includes('rare');
    return Response.json({ total_count: empty ? 0 : 1, items: empty ? [] : [item] });
  };
  const { body } = await get('/api/search?q=cos&ai=1');
  assert.equal(body.query, 'thing');
  assert.equal(body.language, 'Python');
});

test('awaria AI nie blokuje wyszukiwania', async () => {
  process.env.GEMINI_API_KEY = 'test';
  handler = (url) =>
    url.includes('googleapis')
      ? new Response('{}', { status: 429 })
      : Response.json({ total_count: 1, items: [item] });
  const { status, body } = await get('/api/search?q=video&ai=1');
  assert.equal(status, 200);
  assert.equal(body.query, 'video');
  assert.match(body.warning, /limit/i);
});

test('limit GitHuba daje czytelny błąd 429', async () => {
  handler = () => new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
  assert.equal((await get('/api/search?q=video')).status, 429);
});

test('złe dane wejściowe są odrzucane bez pytania API', async () => {
  process.env.GEMINI_API_KEY = 'test';
  for (const path of [
    '/api/search?q=', '/api/search?q=a&minStars=x', '/api/search?q=a&pushedAfter=wczoraj',
    '/api/explain?repo=a', '/api/explain?repo=a/..', '/api/explain?repo=a/b/c',
  ]) assert.equal((await get(path)).status, 400, path);
  assert.equal(calls.length, 0);
});

test('opis działa bez README i jest zapamiętywany', async () => {
  process.env.GEMINI_API_KEY = 'test';
  handler = (url) => {
    if (url.includes('googleapis')) return gemini(explanation);
    return url.endsWith('/readme') ? new Response('{}', { status: 404 }) : Response.json(item);
  };
  const first = await get('/api/explain?repo=a/b');
  assert.equal(first.body.hasReadme, false);
  assert.deepEqual(first.body.explanation, explanation);
  assert.equal((await get('/api/explain?repo=a/b')).body.cached, true);
  assert.equal(calls.filter((c) => c.url.includes('googleapis')).length, 1);
});

test('pliki spoza listy nie są udostępniane', async () => {
  assert.equal((await get('/.env')).status, 404);
  assert.equal((await get('/..%2f.env')).status, 404);
});
