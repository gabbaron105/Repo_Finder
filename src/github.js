import { AppError } from './errors.js';

const API = 'https://api.github.com';
const SORTS = new Set(['stars', 'updated', 'forks']);

async function request(path, accept = 'application/vnd.github+json') {
  const headers = {
    Accept: accept,
    'User-Agent': 'repo-finder',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

  let res;
  try {
    res = await fetch(API + path, { headers, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new AppError(502, 'Nie udało się połączyć z GitHubem.');
  }
  if (res.ok) return res;

  if (res.status === 401) throw new AppError(502, 'Token GITHUB_TOKEN jest nieprawidłowy.');
  if (res.status === 404) throw new AppError(404, 'Nie znaleziono na GitHubie.');
  if (res.status === 422) throw new AppError(400, 'GitHub nie rozumie tego zapytania.');
  const limited =
    res.status === 429 ||
    res.headers.get('retry-after') ||
    res.headers.get('x-ratelimit-remaining') === '0';
  if (limited) throw new AppError(429, 'Limit zapytań GitHuba wyczerpany. Spróbuj za chwilę.');
  throw new AppError(502, `GitHub zwrócił błąd ${res.status}.`);
}

function toRepo(r) {
  return {
    fullName: r.full_name,
    url: r.html_url,
    description: r.description ?? '',
    language: r.language,
    stars: r.stargazers_count,
    forks: r.forks_count,
    topics: r.topics ?? [],
    license: r.license?.spdx_id ?? null,
    archived: r.archived,
    pushedAt: r.pushed_at,
  };
}

export function buildQuery({ text, language, minStars, pushedAfter }) {
  const parts = [text.trim()];
  if (language) parts.push(`language:"${language.replaceAll('"', '')}"`);
  if (minStars > 0) parts.push(`stars:>=${minStars}`);
  if (pushedAfter) parts.push(`pushed:>=${pushedAfter}`);
  return parts.join(' ');
}

export async function searchRepos({ sort, page = 1, ...filters }) {
  const params = new URLSearchParams({ q: buildQuery(filters), per_page: '20', page: String(page) });
  if (SORTS.has(sort)) params.set('sort', sort);
  const data = await (await request(`/search/repositories?${params}`)).json();
  return { total: data.total_count, repos: data.items.map(toRepo) };
}

export async function getRepo(fullName) {
  return toRepo(await (await request(`/repos/${fullName}`)).json());
}

export async function getReadme(fullName) {
  try {
    const res = await request(`/repos/${fullName}/readme`, 'application/vnd.github.raw+json');
    return await res.text();
  } catch (err) {
    if (err.status === 404) return null; // projekt bez README
    throw err;
  }
}
