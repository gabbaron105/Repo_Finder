import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Prosta pamięć podręczna: jeden plik JSON na wpis.
export function createCache(dir) {
  const file = (key) => join(dir, createHash('sha256').update(key).digest('hex') + '.json');
  return {
    async get(key) {
      try {
        return JSON.parse(await readFile(file(key), 'utf8'));
      } catch {
        return null; // brak wpisu albo uszkodzony plik
      }
    },
    async set(key, value) {
      try {
        await mkdir(dir, { recursive: true });
        await writeFile(file(key), JSON.stringify(value));
      } catch (err) {
        console.error('Nie udało się zapisać cache:', err.message);
      }
    },
  };
}
