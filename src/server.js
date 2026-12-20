import { fileURLToPath } from 'node:url';
import { aiEnabled, aiModel } from './ai.js';
import { createApp } from './app.js';
import { createCache } from './cache.js';

const port = Number(process.env.PORT) || 3000;
const cache = createCache(fileURLToPath(new URL('../.cache', import.meta.url)));

// Tylko ten komputer: nikt z sieci nie zużyje Twoich limitów.
createApp({ cache }).listen(port, '127.0.0.1', () => {
  console.log(`Działa: http://localhost:${port}`);
  console.log(aiEnabled() ? `AI: ${aiModel()}` : 'AI wyłączone (brak GEMINI_API_KEY w .env)');
});
