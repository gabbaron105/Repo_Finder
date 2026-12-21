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

const user = {
  login: 'Ala', html_url: 'https://github.com/Ala', type: 'User', name: null, bio: null, company: null, blog: '',
  public_repos: 3, followers: 7, following: 1, created_at: '2020-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
};
const userRepos = [
  { ...item, full_name: 'Ala/star', stargazers_count: 50, language: 'Go', pushed_at: '2026-03-01T00:00:00Z' },
  { ...item, full_name: 'Ala/small', stargazers_count: 2, language: 'Go' },
  { ...item, full_name: 'Ala/copied', stargazers_count: 999, language: 'C', fork: true },
];
const search = (total = 1) => Response.json({ total_count: total, items: total ? [item] : [] });

// Podstawiony GitHub: rozpoznaje adresy, reszta trafia do handlera testu.
function github(url, { users = {}, readme = 404 } = {}) {
  const path = new URL(url).pathname;
  if (path.startsWith('/search/')) return search();
  if (path.endsWith('/readme')) return readme === 404 ? new Response('{}', { status: 404 }) : new Response(readme);
  const m = path.match(/^\/users\/([^/]+)(\/repos)?$/);
  if (m) {
    const u = users[m[1].toLowerCase()];
    if (!u) return new Response('{}', { status: 404 });
    return Response.json(m[2] ? u.repos : u.profile);
  }
  return Response.json(item);
}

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
  handler = (url) => github(url);
  const { status, body } = await get('/api/search?q=video+editor&ai=1');
  assert.equal(status, 200);
  assert.equal(body.repos[0].fullName, 'a/b');
  assert.equal(body.user, null);
  assert.equal(calls.length, 1); // to nie login, więc bez szukania profilu
});

test('dokładna nazwa użytkownika pokazuje też profil', async () => {
  handler = (url) => github(url, { users: { ala: { profile: user } } });
  const { body } = await get('/api/search?q=ala');
  assert.equal(body.user.login, 'Ala');
  assert.equal(body.repos.length, 1);
  // na kolejnych stronach profil nie jest już sprawdzany
  calls = [];
  assert.equal((await get('/api/search?q=ala&page=2')).body.user, null);
  assert.equal(calls.length, 1);
});

test('nieistniejący profil lub błąd profilu nie psuje wyszukiwania', async () => {
  handler = (url) => github(url);
  const { status, body } = await get('/api/search?q=nikt');
  assert.equal(status, 200);
  assert.equal(body.user, null);
  assert.equal(body.repos.length, 1);
});

test('AI układa zapytanie, a puste wyniki uruchamiają kolejne', async () => {
  process.env.GEMINI_API_KEY = 'test';
  handler = (url) => {
    if (url.includes('googleapis')) return gemini({ queries: ['rare thing', 'thing'], language: 'Python' });
    if (url.includes('/users/')) return new Response('{}', { status: 404 });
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
      : github(url);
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
    '/api/user?login=', '/api/user?login=-ala', '/api/user?login=a/b', '/api/user?login=' + 'a'.repeat(40),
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

test('profil bez AI: statystyki liczone bez forków', async () => {
  handler = (url) => github(url, { users: { ala: { profile: user, repos: userRepos } } });
  const { status, body } = await get('/api/user?login=ala');
  assert.equal(status, 200);
  assert.equal(body.analysis, null);
  assert.match(body.aiError, /GEMINI_API_KEY/);
  assert.equal(body.stats.totalStars, 52);
  assert.equal(body.stats.forks, 1);
  assert.deepEqual(body.stats.languages, [{ name: 'Go', repos: 2 }]);
  assert.deepEqual(body.stats.topRepos.map((r) => r.fullName), ['Ala/star', 'Ala/small']);
  assert.equal(body.stats.lastPush, '2026-03-01T00:00:00Z');
  assert.equal(body.stats.partial, false);
});

test('analiza AI profilu: wymyślone projekty i forki są odrzucane, wynik zapamiętany', async () => {
  process.env.GEMINI_API_KEY = 'test';
  let prompt;
  handler = (url, options) => {
    if (url.includes('googleapis')) {
      prompt = JSON.parse(options.body).contents[0].parts[0].text;
      return gemini({
        summary: 's', skills: ['Go'], activity: 'a',
        highlights: [{ repo: 'STAR', why: 'dobry' }, { repo: 'nie-istnieje', why: 'x' }, { repo: 'copied', why: 'fork' }],
      });
    }
    return github(url, { users: { ala: { profile: user, repos: userRepos } }, readme: '# Cześć, jestem Ala' });
  };
  const first = await get('/api/user?login=ala');
  assert.deepEqual(first.body.analysis.highlights, [{ repo: 'Ala/star', url: item.html_url, why: 'dobry' }]);
  assert.match(prompt, /jestem Ala/);
  assert.equal(calls.some((c) => c.url.endsWith('/repos/Ala/Ala/readme')), true);
  assert.equal((await get('/api/user?login=ala')).body.cached, true);
  assert.equal(calls.filter((c) => c.url.includes('googleapis')).length, 1);
});

test('profil: błąd AI nadal pokazuje statystyki, brak profilu daje 404', async () => {
  process.env.GEMINI_API_KEY = 'test';
  handler = (url) =>
    url.includes('googleapis')
      ? new Response('{}', { status: 429 })
      : github(url, { users: { ala: { profile: user, repos: userRepos } } });
  const { status, body } = await get('/api/user?login=ala');
  assert.equal(status, 200);
  assert.equal(body.stats.totalStars, 52);
  assert.match(body.aiError, /limit/i);
  assert.equal((await get('/api/user?login=nikt')).status, 404);
});
