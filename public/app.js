const $ = (id) => document.getElementById(id);
const form = $('form');
let current = null; // parametry ostatniego wyszukiwania
let searchId = 0; // pozwala zignorować spóźnione odpowiedzi

// Tekst trafia na stronę wyłącznie jako tekst, nigdy jako HTML.
function el(tag, text, props = {}) {
  const node = Object.assign(document.createElement(tag), props);
  if (text) node.textContent = text;
  return node;
}

async function api(path, params = {}) {
  let res;
  try {
    res = await fetch(`${path}?${new URLSearchParams(params)}`);
  } catch {
    throw new Error('Brak połączenia z serwerem aplikacji.');
  }
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

function list(title, items) {
  if (!items.length) return [];
  const ul = el('ul');
  ul.append(...items.map((item) => el('li', item)));
  return [el('h4', title), ul];
}

function renderExplanation({ explanation: e, hasReadme }) {
  const box = el('div');
  box.append(el('h4', 'Co to jest'), el('p', e.summary), el('h4', 'Dla kogo'), el('p', e.audience));
  box.append(...list('Funkcje', e.features), ...list('Wymagania', e.requirements));
  box.append(el('h4', 'Jak uruchomić'));
  if (e.steps.length) {
    const ol = el('ol');
    for (const step of e.steps) {
      const li = el('li', step.text);
      if (step.command) li.append(el('pre', step.command));
      ol.append(li);
    }
    box.append(ol, el('small', 'Opis od AI. Sprawdź komendy w README, zanim je uruchomisz.'));
  } else {
    box.append(el('p', hasReadme ? 'README nie podaje instrukcji uruchomienia.' : 'Projekt nie ma README.'));
  }
  return box;
}

function renderRepo(repo) {
  const li = el('li');
  const title = el('h3');
  title.append(el('a', repo.fullName, { href: repo.url, target: '_blank', rel: 'noopener' }));
  const info = [
    `★ ${repo.stars.toLocaleString('pl')}`,
    repo.language,
    repo.license,
    `aktywność: ${new Date(repo.pushedAt).toLocaleDateString('pl')}`,
    repo.archived && 'zarchiwizowany',
  ];
  const button = el('button', 'Wyjaśnij projekt');
  const details = el('div');
  button.onclick = async () => {
    button.disabled = true;
    details.textContent = 'AI czyta README…';
    try {
      details.replaceChildren(renderExplanation(await api('/api/explain', { repo: repo.fullName })));
      button.hidden = true;
    } catch (err) {
      details.textContent = err.message;
      button.disabled = false;
    }
  };
  li.append(title, el('p', repo.description), el('p', info.filter(Boolean).join(' · ')), button, details);
  return li;
}

async function load(params) {
  const id = ++searchId;
  $('status').textContent = 'Szukam…';
  $('more').disabled = true;
  try {
    const data = await api('/api/search', params);
    if (id !== searchId) return;
    $('results').append(...data.repos.map(renderRepo));
    const used = data.query + (data.language ? ` (${data.language})` : '');
    $('status').textContent = [
      data.warning,
      data.total ? `Znaleziono ${data.total.toLocaleString('pl')} dla: ${used}` : `Brak wyników dla: ${used}`,
    ].filter(Boolean).join(' ');
    // Kolejne strony używają już gotowego zapytania, bez ponownego pytania AI.
    current = { ...params, q: data.query, language: data.language, page: data.page };
    delete current.ai;
    // GitHub udostępnia najwyżej 1000 wyników.
    $('more').hidden = data.page * 20 >= Math.min(data.total, 1000);
  } catch (err) {
    if (id === searchId) $('status').textContent = err.message;
  } finally {
    if (id === searchId) $('more').disabled = false;
  }
}

form.onsubmit = (event) => {
  event.preventDefault();
  $('results').replaceChildren();
  $('more').hidden = true;
  load(Object.fromEntries(new FormData(form)));
};
$('more').onclick = () => load({ ...current, page: current.page + 1 });

try {
  const { ai, model } = await api('/api/status');
  form.ai.checked = ai;
  form.ai.disabled = !ai;
  $('ai-status').textContent = ai ? `AI: ${model}` : 'AI wyłączone: dodaj GEMINI_API_KEY do pliku .env.';
} catch (err) {
  $('ai-status').textContent = err.message;
}
