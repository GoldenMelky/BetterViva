# BetterViva — regole essenziali

Prima di ogni task leggi `AGENTS.md` nella root: contiene mappa dei file, checklist per tipo di modifica e verifiche.

Regole che non vanno mai dimenticate:
- Leggi un file per intero prima di modificarlo; non inventare nomi, id o endpoint (usa `grep`).
- Diff piccoli, una cosa alla volta, niente refactor non richiesti. Se non sei sicuro, chiedi.
- Frontend vanilla JS, nessun build. CSP rigida: niente script/stili inline, niente risorse esterne, testo da server solo con `textContent`.
- Ogni nuovo file in `static/` va in `SHELL` di `sw.js` (+ incremento di `CACHE`) e, se è JS, in `index.html` prima di `app.js`.
- Le chiamate dati del frontend passano da `api()`; le viste ascoltano `bv-api-cache-update`.
- Non aprire note/avvisi in automatico (segna "letto" al docente). Non aggiungere login extra verso ClasseViva.
- Ogni funzione nuova va loggata con `Analytics.feature("nome", "valore?")` (anonimo, mai testo libero o id): vedi `AGENTS.md` → checklist H.
- Scrivi in italiano. A fine task: `python -m py_compile` / `node --check` sui file toccati e riepilogo dei file modificati.
