# Repo Finder

Wyszukiwarka ciekawych projektów z GitHuba. Wpisujesz zwykłym zdaniem, czego szukasz, a AI wyjaśnia, czym jest projekt i jak go uruchomić.

Gdy wpiszesz dokładną nazwę użytkownika GitHuba, zobaczysz też jego profil ze statystykami i analizą AI.

## Uruchomienie

Wymaga Node.js 22.9 lub nowszego. Nie ma zależności do instalowania.

1. Skopiuj `.env.example` jako `.env`.
2. Wpisz w nim darmowy klucz z [Google AI Studio](https://aistudio.google.com). Bez klucza działa samo wyszukiwanie.
3. Uruchom `npm start` i otwórz http://localhost:3000.

Testy: `npm test`

## Dobrze wiedzieć

- Na darmowym planie Gemini Google może wykorzystywać wysyłane treści do ulepszania swoich produktów.
