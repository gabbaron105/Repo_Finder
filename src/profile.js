// Statystyki profilu liczone z danych GitHuba, bez AI.
export function summarizeProfile(user, repos) {
  const own = repos.filter((r) => !r.fork);
  const languages = new Map();
  for (const r of own) if (r.language) languages.set(r.language, (languages.get(r.language) ?? 0) + 1);

  return {
    analyzedRepos: repos.length,
    partial: user.publicRepos > repos.length, // GitHub zwrócił tylko część repozytoriów
    ownRepos: own.length,
    forks: repos.length - own.length,
    totalStars: own.reduce((sum, r) => sum + r.stars, 0),
    languages: [...languages]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, repos]) => ({ name, repos })),
    lastPush: repos.reduce((max, r) => (r.pushedAt > max ? r.pushedAt : max), '') || null,
    topRepos: [...own].sort((a, b) => b.stars - a.stars).slice(0, 6),
  };
}
