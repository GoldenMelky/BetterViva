# BetterViva — istruzioni per agenti di codice

Webapp mobile-first (PWA) sopra le API **non documentate** di ClasseViva (Spaggiari). Backend FastAPI, frontend HTML/CSS/JS **vanilla** (niente framework, niente build, niente npm). Testi, commenti e docstring sono **in italiano**: scrivi in italiano.

## Come lavorare (leggi prima di toccare qualsiasi cosa)

1. Leggi i file che stai per modificare **per intero** prima di editarli. Non inventare nomi di funzioni, id HTML o endpoint: cercali con `grep`.
2. Una funzione o un bug alla volta. Diff **piccoli**: niente refactor, rinomine, riformattazioni o file toccati "già che ci sono".
3. Prima di scrivere codice, elenca i file che toccherai e quali checklist qui sotto si applicano. Se manca un dato (formato di una risposta di ClasseViva, scelta di design), **chiedi**: non indovinare.
4. A fine lavoro: esegui le verifiche (sezione "Verifiche"), poi riepiloga i file toccati e le checklist completate.
5. Non aggiungere dipendenze, librerie da CDN, font esterni o test automatici se non richiesti.

## Mappa dei file

**Backend (root)**
- `main.py` — tutte le route `/api/*`, sessioni in RAM (`sessions`), rate limit, header di sicurezza, serve `index.html` e `sw.js`.
- `classeviva.py` — wrapper `Utente` (una chiamata HTTP per metodo, `requests`, timeout 15s, `raise_for_status`). Qui si aggiungono i nuovi endpoint di ClasseViva.
- `db.py` — SQLite (`data/betterviva.db`, creato da solo). Tabelle: `users` (+ `options` JSON), `timetables`, `event_overrides`, `event_done`.
- `events.py` — unisce agenda + compiti in un elenco di eventi; l'`id` è `sha1(giorno|materia|testo)[:12]`.
- `verifiche.py` — `classify(text)` riconosce verifiche/interrogazioni (funzione pura, liste di regex in cima).
- `overrides.py` — applica le correzioni manuali di `kind`. `grades.py` — medie e voti. `timetable.py` — rilevamento orario, anno scolastico (1 set – 31 ago), validazione setup.
- `news/news.json` — novità/comunicazioni pubbliche (formato nel README); `main.py` le serve in `GET /api/news` (senza login) e allarga la CSP con `connect-src` verso `NEWS_EXTERNAL_ORIGINS`.
- `analytics.py` — analitica anonima: DB a parte (`data/analytics.db`), validazione di `POST /api/a`, pulizia dei testi, query della pagina admin. `admin/` (`index.html`, `admin.js`, `admin.css`) — pagina `/admin/stats` (HTTP Basic, password in `BV_ADMIN_PASSWORD`; senza variabile non esiste), servita da `main.py` fuori da `/static`.
- `sources.py` — stub inutilizzato (`NotImplementedError`): ignoralo. `text.txt` — appunti sulle API delle assenze (riferimento). `improvments.md` — backlog di idee.

**Frontend (`static/`)** — ogni vista è un modulo-IIFE globale (`const Nome = (() => {...; return {open}})()`):
- `index.html` (tutte le viste come `<section id="view-xxx" hidden>`, dialog, template), `style.css` (un'unica pagina, tema scuro rosso, variabili in `:root`).
- `app.js` — cuore: IndexedDB (`kv`), credenziali cifrate, `api()` con cache per account, rinnovo sessione, navigazione (`show`, `navigateTo`, `restoreView`, `popstate`), menu, login.
- Viste: `home.js`, `calendar.js`, `grades.js`, `subjects.js`, `absences.js`, `noticeboard.js` (bacheca), `notes.js`, `settings.js`, `setup.js`.
- `analytics.js` — client dell'analitica (`Analytics.feature/screen/error/...`), caricato **prima** di tutti gli altri moduli. Vedi la checklist H.
- `theme.js` — tema (aspetto scuro/chiaro/automatico + colore principale): caricato nell'`<head>` **prima** del CSS, imposta `data-theme`/`data-accent` su `<html>`; `Theme.controls()` è il selettore condiviso da setup e impostazioni. Il tema è in `options.theme` (`PUT /api/settings/theme`, letto da `/api/me`).
- `sheet.js` (bottom sheet `Sheet`, `EventSheet`), `notifications.js` (campanella: confronto di snapshot), `banners.js` (banner temporanei: riepilogo registro e novità; ascolta `bv-notifications-added`), `news.js` (legge `SOURCES`, unisce per `id`, crea le notifiche di tipo `news`), `richtext.js` (Markdown/HTML → DOM sicuro, senza `innerHTML`), `pwa.js` (registra il service worker), `sw.js`, `manifest.webmanifest`.
- **Ordine degli `<script>` in `index.html`:** analytics, sheet, calendar, home, grades, subjects, absences, noticeboard, notes, setup, settings, notifications, richtext, news, banners, **app**, pwa. Un modulo usato da `app.js` va caricato **prima** di `app.js`.

## Come funzionano le cose (da non rompere)

- **Login/sessione:** il server non salva la password. `POST /api/login` crea un `Utente` in RAM legato a un cookie `bv_session` (valido quanto il token, ~90 min). Il browser tiene le credenziali cifrate (AES-GCM, chiave non esportabile) in IndexedDB e, su 401, `fetchApi` fa `silentLogin()` e ripete la richiesta una volta.
- **Spaggiari blocca l'IP del server dopo 5 login falliti.** Non aggiungere login extra o retry automatici sul login. `valid_username()` blocca i formati sbagliati prima di contattare Spaggiari; `note_login_result()` azzera il contatore con l'utente di test. Il nome `testuser` usa `BV_TESTUSER`/`BV_TESTPASS` dal `.env`.
- **Cache frontend (stale-while-revalidate):** ogni GET `/api/*` fatto con `api()` viene salvato in IndexedDB (`api-cache:{scope}:{path}`), restituito subito, e aggiornato in background. Se i dati cambiano parte l'evento `bv-api-cache-update` (`detail: {path, previous, data}`): **ogni vista deve ascoltarlo e ridisegnarsi**. Errori: evento `bv-api-cache-error`. `scope` = hash dello studente (da `/api/me`); il logout cancella tutto.
- **Mutazioni:** POST/PUT/DELETE passano da `api()`; quali cache invalidare lo decide `cachePathsAffectedByMutation(path)` in `app.js`.
- **Avvio app:** `prefetchSecondaryData()` scarica in anticipo voti, bacheca, note, assenze e giustificazioni; `refreshCachedApiEndpoints()` riaggiorna tutto quando l'app torna in primo piano.
- **Cache lato server** (dentro il dict di sessione `s`): `events`, `grades`, `lessons`, `setup`, 600 s. Le mutazioni che cambiano questi dati fanno `s.pop("events", None)` ecc.; `done` sta a parte (`with_done`) per non invalidare la cache.
- **Stato in RAM:** `sessions`, `me_state_cache`, rate limit → **un solo processo** (mai `--workers` > 1); al riavvio le sessioni si perdono e il frontend rifà il login.
- **Chiave utente nel DB:** in `main.py` si usa `s["studentId"]` (mai un valore dal client). `db.update_options` fa un merge **superficiale** delle chiavi di primo livello.
- **Lettura = effetto collaterale:** aprire una nota (`leggiNota`) o un avviso (`leggiAvviso`) li segna come letti e il docente lo vede. Non farlo mai in automatico o in prefetch: solo su azione esplicita dell'utente. Le note non lette hanno testo `"..."`.
- **Banner e novità:** ogni notifica nuova (diff o `Notifications.addNews`) emette `bv-notifications-added`; `banners.js` raggruppa quelle del registro in un solo banner (attesa 1,2 s, max 4 s). Le notifiche `news` durano 14 giorni (`NEWS_RETENTION_MS`), le altre `RETENTION_MS`. Gli id già visti sono in IndexedDB (`news-seen`). Il contenuto delle novità passa sempre da `RichText.render`, mai da `innerHTML`.
- **Notifiche:** `notifications.js` confronta snapshot vecchio/nuovo per ogni path (`snapshotFor`, `diffEvents/Grades/Notices/Notes`) e salva per account. `RETENTION_MS` nel codice è 1 ora (il README dice 24: non "correggere" senza chiedere).
- **Service worker (`sw.js`):** cache-first per `/` e `/static/*`. Solo i file in `SHELL` vengono ricontrollati all'avvio e aggiornati; un file **non** in `SHELL` resta in cache per sempre alla prima versione scaricata. `/api/*` non passa mai di lì.
- **ID evento** = hash di data+materia+testo normalizzato: cambiare `_norm`/`_event` in `events.py` invalida `event_done` ed `event_overrides` già salvati.

## Regole di sicurezza e stile

- **CSP rigida** (`main.py`, `security_headers`): `script-src 'self'; style-src 'self'; img-src 'self' data:`. Quindi: **niente** `<script>` o `onclick=` inline, **niente** attributi `style="..."` o `<style>` inline (usa classi CSS; `el.style.x = ...` da JS è ammesso), niente risorse esterne.
- Testo che arriva dal server o dall'utente: **sempre `textContent`**, mai `innerHTML`. Gli helper `el(tag, cls, text)` / `element(...)` esistono già nei moduli: riusali.
- Mai loggare o salvare password, token o cookie. Mai mettere segreti nel frontend (`BV_TELEGRAM_*`, `BV_TESTPASS` restano nel `.env`).
- Risposte di ClasseViva: formato non garantito. Valida con `isinstance`, non dare per scontate le chiavi, e traduci gli errori in `HTTPException` con messaggio italiano.
- Tema: i colori dei temi sono nei blocchi `:root[data-theme]`/`[data-accent]` in fondo a `style.css`; usa le variabili (`--bg --card --surface-2 --line --red --red-hi --muted --soft --text --error --success`), non colori hard-coded. Mobile-first; rispetta `env(safe-area-inset-*)`.
- Date: ISO `YYYY-MM-DD` nell'app, `YYYYMMDD` verso l'API ClasseViva. Python: type hints moderni (`X | None`), docstring in italiano.

## Checklist per tipo di modifica

### A) Qualsiasi nuovo file in `static/` (js, css, immagine, font)
1. Aggiungilo a `SHELL` in `sw.js`.
2. Incrementa il numero in `const CACHE = "betterviva-vN"` (necessario quando cambia la lista `SHELL`).
3. Se è uno script: `<script src="/static/...">` in `index.html` nella posizione giusta (vedi ordine sopra).
4. `git status`: assicurati che il file nuovo sia nel commit (è già successo di dimenticarne uno).

### B) Nuovo endpoint backend
1. Se chiama ClasseViva: metodo in `classeviva.py` (timeout 15, `raise_for_status`), poi route in `main.py`.
2. Route con `def` (non `async def`, `requests` è bloccante), `s = current_session(request)` per prima, parametri di percorso validati con regex come quelli esistenti.
3. `try/except (requests.RequestException, KeyError, ValueError, TypeError)` → `log.exception(...)` + `HTTPException(502, "messaggio italiano")`; controlla la forma della risposta con `isinstance`.
4. Body con modello Pydantic e limiti (`Field(max_length=...)`).
5. Se serve cache lato server: dict in `s` con timestamp (600 s) e `s.pop(...)` nelle mutazioni collegate.
6. Frontend: chiamala con `api("/api/...")` (non `fetch`). Se è una mutazione, aggiungi il path a `cachePathsAffectedByMutation()` con i GET da invalidare. Se serve già all'avvio, aggiungila a `prefetchSecondaryData()`. Se aprirla ha effetti collaterali (come le note), escludila dal prefetch e da `refreshCachedApiEndpoints` (vedi la regex per `noticeboard/.../content`).
7. Aggiorna il `README.md` (sezione Sicurezza e privacy / TODO) se cambia ciò che il server salva o come funzionano i dati.

### C) Nuova schermata / vista (modello: `notes.js`, ultima aggiunta)
1. `index.html`: `<section id="view-xxx" hidden aria-label="...">` con `<div id="xxx-body">`; voce in `<nav id="app-menu">`.
2. `static/xxx.js` con `const Xxx = (() => {...; return { open }})()`; ascolta `bv-api-cache-update` per il proprio path (e `bv-sheet-close` se usa le sheet).
3. `app.js`: aggiungi la riga `$("view-xxx").hidden = ...` in `show()`; il nome in `avatarViews` e `menuViews`; il ramo in `restoreView()`; il click del menu (`navigateTo("xxx"); Xxx.open();`); se ha sotto-stati/back, il ramo in `appBack()` e `popstate` (modello: `Grades.handleBack`, `Subjects.handleBack`).
4. CSS: nuova sezione **in fondo** a `style.css`, con un commento di intestazione (`/* Nome */`) e solo variabili del tema.
5. Checklist A (SW + script tag). Checklist B per gli endpoint.
6. Notifiche, se la vista ha dati che cambiano: vedi D.

### D) Nuovo tipo di notifica
Tutto in `notifications.js`: `xxxSnapshot(data)` + ramo in `snapshotFor`, `diffXxx(previous, current)` + ramo in `processUpdate`, etichetta/gruppo (`groupLabel`), eventuale voce nel pannello debug (`loadDebugData`, `addDebugNotification`, `refreshDebugPanel`). In `app.js`: ramo `view === "xxx"` nel listener `bv-notification-open` e un `Xxx.openEntryByIdentity(...)` nella vista.

### E) Dati per utente nel database
- Impostazione semplice → chiave in `options` (`db.update_options`, merge superficiale!) e, se serve all'avvio, in `/api/me` + path `/api/me` in `cachePathsAffectedByMutation`. Dopo la scrittura aggiorna `me_state_cache` con `update_me_state(...)`.
- Dati strutturati → nuova tabella in `SCHEMA` (`CREATE TABLE IF NOT EXISTS ... ON DELETE CASCADE`). **Non esistono migrazioni**: per aggiungere colonne a tabelle esistenti serve un `ALTER TABLE` controllato in `init_db()`. Se la tabella dipende dall'utente, `delete_user` la cancella già a cascata.
- Chiave sempre `studentId` dalla sessione.

### F) Correzione di un bug
1. **Riproduci prima** (o spiega come riprodurlo) e individua la causa con `grep`/lettura; non correggere a tentativi.
2. Escludi la cache: molti "bug" sono dati vecchi di IndexedDB o del service worker (DevTools → Application → Service Workers: Unregister, poi Storage → Clear site data).
3. Fix minimo. Poi cerca lo stesso schema nei moduli gemelli (`notes.js`, `noticeboard.js`, `absences.js`, `grades.js` condividono molte idee) e dì se vale anche lì, senza modificarli di tua iniziativa.
4. Se tocchi `events.py` / `verifiche.py`, verifica con casi reali di testo (`python -c "from verifiche import classify; print(classify('...'))"`).
5. Se il bug nasce da un cambio di formato dell'API di ClasseViva, rendi il codice tollerante invece di assumere la nuova forma.

### H) Analitica: ogni funzione va loggata (regola sempre valida)
Ogni funzione che l'utente può usare **deve** registrare un evento con `Analytics.feature("nome_funzione", "valore?")`, nel punto in cui l'azione avviene. Una funzione senza log è una modifica incompleta, come una senza checklist A.
1. **Nome**: `snake_case`, solo `a-z0-9_`, max 40 caratteri, descrive la funzione (`grade_calculator_open`, `theme_mode_changed`, `home_mode_switch`). **Valore** (opzionale, max 40 caratteri, `A-Za-z0-9_ .:/+-`): solo una scelta tra poche opzioni (`dark`, `on/off`, `prev/next`, un preset di colore). **Mai** testo libero, nomi, esadecimali, id, date o numeri di identificazione: sarebbero un'impronta.
2. **Dove**: azioni che passano da una modifica al backend (`api()` con POST/PUT/DELETE) → un ramo in `trackMutation()` in `app.js`, **non** nel modulo. Tutto il resto (filtri, schede, calcolatori, interruttori locali, pulsanti) → `Analytics.feature(...)` nel gestore di click/change.
3. **Schermate**: `show(view)` registra già ogni vista. Sotto-schermate e passi (dettaglio materia, passi del setup) → `Analytics.screen("nome")`. Una nuova vista (checklist C) è registrata da sola: controlla solo che il nome compaia nella pagina admin.
4. **Errori**: errori HTTP (≥400, tranne 401) li registra `fetchApi`; errori nuovi e significativi → `Analytics.error("nome", "valore?")`. Gli errori di riconoscimento verifiche/interrogazioni li gestisce `Analytics.correction()` (chiamata da `setKind` in `sheet.js`): se cambi `verifiche.py` o la scheda evento, mantieni quel flusso.
5. **Anonimato (non negoziabile)**: nessun id utente/sessione, nessun IP o user agent, nessun legame tra dati diversi; `studentId` e i dati dell'account non devono mai arrivare ad `analytics.py`. I dati opzionali (testi eventi, materie rinominate) partono solo se `Analytics.getPrefs().extra` è attivo (già controllato in `labelEvents/correction/renames`): non aggirarlo.
6. **Se aggiungi un tipo di dato** (nuova tabella o colonna): schema in `analytics.py`, sezione nella pagina admin (`admin.js`) e README (sezione Analitica). Una nuova funzione normale **non** richiede modifiche al server: i nomi sono validati per formato, non per elenco.
7. `BUILD` in `analytics.js` va tenuto uguale al numero di `CACHE` in `sw.js` (`betterviva-vN` → `"vN"`).
8. Il login usa `Analytics.setExtra()` con la casella `#analytics-optin` (opzionale, spenta di default); le due opzioni si cambiano anche in Impostazioni → Privacy. L'analitica di base è attiva di default e si disattiva solo da lì.

### G) Cambi ad autenticazione, cookie, CSP o rate limit
Fermati e chiedi conferma: sono le parti più delicate (blocco IP di Spaggiari, credenziali cifrate nel browser).

## Verifiche (non ci sono test automatici)
- Python: `python -m py_compile main.py analytics.py classeviva.py db.py events.py grades.py timetable.py verifiche.py overrides.py`
- JavaScript: `node --check static/NOME.js` per ogni file toccato.
- Avvio locale: `BV_SECURE_COOKIE=0 uvicorn main:app --reload --port 8000` (servono `.env` con `BV_TESTUSER`/`BV_TESTPASS`; login con utente `testuser`). WebCrypto e service worker funzionano solo su HTTPS o `localhost`.
- Dopo modifiche a `sw.js`/`SHELL`: ricarica con "Update on reload" attivo o deregistra il service worker.

## Cose note (non sono bug da correggere di iniziativa)
- `requirements.txt` è incompleto (mancano `requests` e `python-dotenv`; `httpx` non è usato): se aggiungi dipendenze aggiornalo e dillo.
- Non c'è `.gitignore`: **non committare** `.env`, `data/`, `samples/`, `__pycache__/`.
- `style.css` dichiara il font "Dongle" ma il file non è nel repo; `figtree-latin-wght-normal.woff2` non è in `SHELL`.
- `/api/me` restituisce `school`, ricavato da `whoami` o da `GET /students/{id}/card` (`Utente.card()`): i nomi delle chiavi (`schName`, `schDedication`, `schCity`) vanno verificati con una risposta reale; `_find_school()` in `main.py` è tollerante.
- `subjects.json` (nomi corti delle materie) è opzionale e non è nel repo.
