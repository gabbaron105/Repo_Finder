import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { aiEnabled, aiModel, analyzeUser, explainRepo, planSearch } from './ai.js';
import { AppError } from './errors.js';
import { LOGIN, getReadme, getRepo, getUser, getUserRepos, searchRepos } from './github.js';
import { summarizeProfile } from './profile.js';

const STATIC = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};
const REPO_NAME = /^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/;

function toInt(value, fallback, min, max) {
  if (!value) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new AppError(400, 'Nieprawidłowa liczba.');
  return n;
}

async function search(params) {
  const text = (params.get('q') ?? '').trim();
  if (!text) throw new AppError(400, 'Wpisz, czego szukasz.');
  if (text.length > 200) throw new AppError(400, 'Zapytanie jest za długie (maks. 200 znaków).');

  const pushedAfter = params.get('pushedAfter') || '';
  if (pushedAfter && !/^\d{4}-\d{2}-\d{2}$/.test(pushedAfter)) {
    throw new AppError(400, 'Nieprawidłowa data.');
  }
  const filters = {
    language: params.get('language')?.trim() || '',
    minStars: toInt(params.get('minStars'), 0, 0, 1e9),
    pushedAfter,
    sort: params.get('sort'),
    page: toInt(params.get('page'), 1, 1, 50),
  };

  // Jeśli zapytanie wygląda jak login, sprawdzamy też, czy jest taki profil.
  const userLookup =
    filters.page === 1 && LOGIN.test(text) ? getUser(text).catch(() => null) : Promise.resolve(null);

  let queries = [text];
  let warning = null;
  if (params.get('ai') === '1' && aiEnabled()) {
    try {
      const plan = await planSearch(text);
      queries = plan.queries;
      filters.language ||= plan.language;
    } catch (err) {
      // Awaria AI nie może blokować zwykłego wyszukiwania.
      if (!(err instanceof AppError)) throw err;
      warning = `${err.message} Szukam bez AI.`;
    }
  }

  let result;
  let query;
  for (query of queries) {
    result = await searchRepos({ ...filters, text: query });
    if (result.total > 0) break;
  }
  return { ...result, query, language: filters.language, page: filters.page, warning, user: await userLookup };
}

async function explain(params, cache) {
  const name = params.get('repo') ?? '';
  if (!REPO_NAME.test(name)) throw new AppError(400, 'Nieprawidłowa nazwa projektu.');
  if (!aiEnabled()) throw new AppError(503, 'Opisy wymagają klucza GEMINI_API_KEY w pliku .env.');

  const repo = await getRepo(name);
  const key = ['v1', aiModel(), repo.fullName, repo.pushedAt].join('|');
  const cached = await cache.get(key);
  if (cached) return { ...cached, cached: true };

  const readme = await getReadme(repo.fullName);
  const result = { repo, hasReadme: Boolean(readme), explanation: await explainRepo(repo, readme) };
  await cache.set(key, result);
  return { ...result, cached: false };
}

async function userProfile(params, cache) {
  const login = params.get('login') ?? '';
  if (!LOGIN.test(login)) throw new AppError(400, 'Nieprawidłowa nazwa użytkownika.');

  const user = await getUser(login);
  const repos = await getUserRepos(user.login);
  const stats = summarizeProfile(user, repos);
  const result = { user, stats, analysis: null, aiError: null, cached: false };

  if (!aiEnabled()) return { ...result, aiError: 'Analiza AI wymaga klucza GEMINI_API_KEY w pliku .env.' };

  const key = ['user-v2', aiModel(), user.login, user.updatedAt, stats.lastPush].join('|');
  const cached = await cache.get(key);
  if (cached) return { ...result, analysis: cached, cached: true };

  try {
    // README profilu leży w repozytorium o tej samej nazwie co login. Nie jest wymagane.
    const readme = await getReadme(`${user.login}/${user.login}`).catch(() => null);
    result.analysis = await analyzeUser(user, stats, repos, readme);
    await cache.set(key, result.analysis);
  } catch (err) {
    // Bez AI nadal pokazujemy statystyki.
    if (!(err instanceof AppError)) throw err;
    result.aiError = err.message;
  }
  return result;
}

export function createApp({ cache }) {
  return createServer(async (req, res) => {
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'");

    try {
      const { pathname, searchParams } = new URL(req.url, 'http://localhost');
      if (req.method !== 'GET') throw new AppError(405, 'Dozwolone jest tylko GET.');
      if (pathname === '/api/status') return json(200, { ai: aiEnabled(), model: aiModel() });
      if (pathname === '/api/search') return json(200, await search(searchParams));
      if (pathname === '/api/user') return json(200, await userProfile(searchParams, cache));
      if (pathname === '/api/explain') return json(200, await explain(searchParams, cache));
      if (Object.hasOwn(STATIC, pathname)) {
        const [file, type] = STATIC[pathname];
        const body = await readFile(new URL(`../public/${file}`, import.meta.url));
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
        return res.end(body);
      }
      throw new AppError(404, 'Nie ma takiej strony.');
    } catch (err) {
      if (err instanceof AppError) return json(err.status, { error: err.message });
      console.error(err);
      json(500, { error: 'Nieoczekiwany błąd serwera.' });
    }
  });
}
