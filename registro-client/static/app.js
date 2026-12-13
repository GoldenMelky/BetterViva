"use strict";

/* ---------- Archivio locale (IndexedDB) ---------- */
const DB_NAME = "registroplus", STORE = "kv";

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function kv(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const result = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(result.result);
    tx.onerror = () => reject(tx.error);
  });
}
const dbGet = (k) => kv("readonly", (s) => s.get(k));
const dbSet = (k, v) => kv("readwrite", (s) => s.put(v, k));
const dbDelete = (k) => kv("readwrite", (s) => s.delete(k));
const dbClear = async () => {
  Notifications.clear();
  News.reset();
  appDataPrefetchStarted = false;
  apiRefreshStarted.clear();
  await kv("readwrite", (s) => s.clear());
  cacheScope = null;
};

/* ---------- Credenziali cifrate ----------
   La chiave AES è NON esportabile: il browser la usa ma nessuno script
   può leggerne i byte. Protegge da copie dei dati, non da uno script
   malevolo attivo nella pagina (per questo il server imposta una CSP rigida). */
async function saveCredentials(username, password) {
  if (!crypto.subtle) return; // contesto non sicuro (HTTP): niente WebCrypto
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify({ username, password }));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data);
  await dbSet("cred", { key, iv, ct });
}
async function loadCredentials() {
  if (!crypto.subtle) return null;
  const rec = await dbGet("cred");
  if (!rec) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: rec.iv }, rec.key, rec.ct);
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    await dbClear();
    return null;
  }
}

/* ---------- Chiamate al backend ---------- */
// Errore di una richiesta di login (rete, 429, 5xx, credenziali rifiutate).
// `invalid` è vero solo se il server ha risposto 401 (credenziali rifiutate).
class LoginError extends Error {
  constructor(message, invalid = false, badUsername = false) {
    super(message); this.invalid = invalid; this.badUsername = badUsername;
  }
}

// Codice utente ClasseViva (lettera + 8 numeri + lettera) oppure email: stesso controllo del backend.
const USERNAME_CODE_RE = /^[A-Za-z][0-9]{8}[A-Za-z]$/;
const USERNAME_EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
function isValidUsername(username) {
  return USERNAME_CODE_RE.test(username) || USERNAME_EMAIL_RE.test(username);
}

// Frase che spiega cosa manca: i tre casi più comuni (di solito la lettera
// finale) più un suggerimento per ogni altra forma, così il dialogo di aiuto
// non resta mai muto (es. 7 cifre → hint vuoto).
function usernameHint(username) {
  const value = username.trim();
  if (!value) return "";
  if (/^[A-Za-z][0-9]{8}$/.test(value)) return "Sembra che manchi la lettera finale.";
  if (/^[0-9]{8}[A-Za-z]$/.test(value)) return "Sembra che manchi la lettera iniziale.";
  if (/^[0-9]{8}$/.test(value)) return "Sembra che manchino la lettera iniziale e quella finale.";
  // solo cifre ma quantità sbagliata (es. 7 o 9 cifre)
  if (/^[0-9]+$/.test(value)) return `Il codice utente ha 8 cifre: ne hai inserite ${value.length}.`;
  // solo lettere: nel codice utente le cifre sono 8
  if (/^[A-Za-z]+$/.test(value)) return "Il codice utente contiene 8 numeri: qui non c'è nessuna cifra.";
  // sembra un'email ma il formato non è completo
  if (value.includes("@")) return "Sembra un'email ma il formato non è valido: controlla la chiocciola e il dominio dopo il punto.";
  // lettere e cifre ma non nel formato atteso (es. 7 cifre con la lettera)
  if (/[0-9]/.test(value)) return "Il codice utente è una lettera, 8 numeri e una lettera finale: ricontrolla di averlo copiato per intero.";
  return "Il formato non è riconosciuto: il codice utente è una lettera, 8 numeri e una lettera finale, oppure la tua email.";
}

function showUsernameHelp(username = "") {
  Analytics.feature("username_help_open");
  $("username-help-hint").textContent = usernameHint(username);
  const dialog = $("username-help-dialog");
  if (!dialog.open) dialog.showModal();
  const media = $("username-help-media");
  const img = media.querySelector("img");
  const spinner = $("username-help-spinner");
  if (img.complete && img.naturalWidth > 0) {
    spinner.hidden = true;
  } else {
    spinner.hidden = false;
    img.addEventListener("load", () => { spinner.hidden = true; }, { once: true });
  }
}
// La sessione non è rinnovabile: serve il form di login. Si lancia SOLO per un
// 401 sul login o se non ci sono credenziali salvate, mai per errori del server.
class LoginRequired extends Error {}

let syncRequests = 0;
let syncFailed = false;
let lastSyncAt = null;
let lastSyncSavedAt = 0;
let connectionToastTimer = null;

// L'ultimo aggiornamento riuscito resta salvato: serve a mostrarlo anche se all'avvio il server non risponde
dbGet("last-sync").then((value) => {
  if (Number.isFinite(value) && !lastSyncAt) {
    lastSyncAt = new Date(value);
    renderSyncStatus();
  }
}).catch(() => {});

function markSynced() {
  lastSyncAt = new Date();
  if (lastSyncAt.getTime() - lastSyncSavedAt > 15000) {
    lastSyncSavedAt = lastSyncAt.getTime();
    dbSet("last-sync", lastSyncSavedAt).catch(() => {});
  }
}

// "alle 14:32" se è di oggi, "ieri alle 14:32", altrimenti "il 12/11 alle 14:32"
function lastSyncLabel(date) {
  const time = new Intl.DateTimeFormat("it-IT", { hour: "2-digit", minute: "2-digit" }).format(date);
  const dayStart = (value) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((dayStart(new Date()) - dayStart(date)) / 86400000);
  if (days <= 0) return `alle ${time}`;
  if (days === 1) return `ieri alle ${time}`;
  const day = new Intl.DateTimeFormat("it-IT", { day: "2-digit", month: "2-digit" }).format(date);
  return `il ${day} alle ${time}`;
}

// Spinner di caricamento (al posto delle scritte "Caricamento…"); `cls` è la classe del contenitore
function createSpinner(cls = "", tag = "p") {
  const wrapper = document.createElement(tag);
  if (cls) wrapper.className = cls;
  const spinner = document.createElement("span");
  spinner.className = "spinner";
  spinner.setAttribute("role", "status");
  spinner.setAttribute("aria-label", "Caricamento");
  wrapper.append(spinner);
  return wrapper;
}

// Nome di una materia cliccabile (nelle sheet): apre la schermata della materia
function createSubjectLink(name, subjectId) {
  const link = document.createElement("button");
  link.type = "button";
  link.className = "subject-link";
  link.textContent = name;
  link.setAttribute("aria-label", `Apri la materia ${name}`);
  link.addEventListener("click", () => openSubject(subjectId));
  return link;
}

function openSubject(subjectId) {
  if (subjectId == null) return;
  const go = () => {
    navigateTo("subjects");
    Subjects.open(subjectId);
  };
  // se c'è una sheet aperta la si chiude prima (passa dalla history), poi si cambia schermata
  if (Sheet.close()) window.addEventListener("bv-sheet-close", go, { once: true });
  else go();
}

function showConnectionToast(message) {
  const toast = $("connection-toast");
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(connectionToastTimer);
  connectionToastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 5000);
}

function renderSyncStatus() {
  const text = $("sync-text");
  const offline = !navigator.onLine || syncFailed;
  const updating = !offline && (syncRequests > 0 || !lastSyncAt);
  $("sync-spinner").classList.toggle("spinning", updating);
  if (offline) {
    text.textContent = lastSyncAt
      ? `Impossibile connettersi al server. Ultimo aggiornamento ${lastSyncLabel(lastSyncAt)}`
      : "Impossibile connettersi al server.";
  } else if (updating) {
    text.textContent = "Aggiornamento…";
  } else {
    text.textContent = `Aggiornato ${lastSyncLabel(lastSyncAt)}`;
  }
}

async function requestWithStatus(request) {
  if (syncRequests === 0) syncFailed = false;
  syncRequests++;
  renderSyncStatus();
  try {
    const response = await request();
    if (response.ok || response.status < 500) markSynced();
    else {
      syncFailed = true;
      showConnectionToast(navigator.onLine
        ? "Impossibile connettersi al server."
        : "Sei offline. Controlla la connessione.");
    }
    return response;
  } catch (error) {
    syncFailed = true;
    showConnectionToast(navigator.onLine
      ? "Impossibile connettersi al server."
      : "Sei offline. Controlla la connessione.");
    throw error;
  } finally {
    syncRequests--;
    renderSyncStatus();
  }
}

async function postLogin(username, password) {
  let res;
  try {
    res = await requestWithStatus(() => fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }));
  } catch {
    throw new LoginError("Connessione non riuscita. Controlla la rete e riprova.");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new LoginError(body.detail || "Accesso non riuscito.", res.status === 401 || res.status === 400, res.status === 400);
  return body;
}

// Rinnovo silenzioso: se il token è scaduto, rifà il login con le credenziali custodite
let renewing = null;
function silentLogin() {
  renewing ||= (async () => {
    const cred = await loadCredentials();
    if (!cred) throw new LoginRequired(""); // nessuna credenziale salvata: mostra il form
    try {
      return await postLogin(cred.username, cred.password);
    } catch (e) {
      if (e.invalid) { // 401 sul login: password cambiata, serve un nuovo accesso
        await dbClear();
        throw new LoginRequired("Le credenziali salvate non sono più valide. Accedi di nuovo.");
      }
      throw e; // rete / 429 / 5xx: NON è un rifiuto, non si passa dal login
    }
  })().finally(() => { renewing = null; });
  return renewing;
}

let cacheScope = null;
const cacheRefreshes = new Map();
const cacheMisses = new Map();
const apiRefreshStarted = new Set();
const cacheVersions = new Map();
const cacheKey = (scope, path) => `api-cache:${scope}:${path}`;
const cacheVersionKey = (scope, path) => `${scope}:${path}`;

async function clearApiCache(scope = cacheScope) {
  if (!scope) return;
  const prefix = `api-cache:${scope}:`;
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    const request = store.getAllKeys();
    request.onsuccess = () => request.result
      .filter((key) => typeof key === "string" && key.startsWith(prefix))
      .forEach((key) => store.delete(key));
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

async function setCacheScope(scope) {
  const previous = await dbGet("api-cache-scope");
  if (previous && previous !== scope) await clearApiCache(previous);
  if (previous !== scope) apiRefreshStarted.clear();
  await dbSet("api-cache-scope", scope);
  cacheScope = scope;
}

function cachedResponse(data) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

async function loadCachedProfile() {
  try {
    const scope = await dbGet("api-cache-scope");
    if (!scope) return null;
    const cached = await dbGet(cacheKey(scope, "/api/me"));
    return cached?.data?.cache_scope === scope ? cached.data : null;
  } catch (error) {
    console.error("Impossibile leggere il profilo dalla cache locale.", error);
    return null;
  }
}

// API requests renew an expired session once. GET responses are cached per account.
async function fetchApi(path, options) {
  return requestWithStatus(async () => {
    let res = await fetch(path, options);
    if (res.status === 401) {
      await silentLogin();
      res = await fetch(path, options);
    }
    if (res.status >= 400 && res.status !== 401) Analytics.apiError(path, res.status);
    return res;
  });
}

function emitCacheEvent(name, detail) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

function sameJsonValue(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right)
      && left.length === right.length
      && left.every((value, index) => sameJsonValue(value, right[index]));
  }
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key, index) => key === rightKeys[index]
      && sameJsonValue(left[key], right[key]));
}

function cachePathsAffectedByMutation(path) {
  if (/^\/api\/noticeboard\/[^/]+\/\d+\/read$/.test(path)) return ["/api/noticeboard"];
  if (/^\/api\/notes\/[A-Z]{4}\/\d+\/read$/.test(path)) return ["/api/notes"];
  if (/^\/api\/events\/[0-9a-f]{12}\/(?:done|kind)$/.test(path)) return ["/api/events"];
  if (/^\/api\/manual-events(?:\/[a-f0-9]{24})?$/.test(path)) return ["/api/events"];
  if (/^\/api\/absences\/justifications(?:\/\d+)?$/.test(path)) {
    return ["/api/absences", "/api/absences/justifications"];
  }
  if (path === "/api/setup") {
    return ["/api/me", "/api/events", "/api/timetable", "/api/setup/timetable"];
  }
  if (path === "/api/subjects") {
    return ["/api/me", "/api/events", "/api/timetable", "/api/setup/timetable", "/api/grades"];
  }
  if (path === "/api/settings/grade-average-mode") return ["/api/me", "/api/grades"];
  if (path === "/api/settings/color-prompt-dismissed") return ["/api/me"];
  if (path === "/api/settings/theme") return ["/api/me"];
  if (path === "/api/settings/rooms") return ["/api/me", "/api/timetable"];
  return [];
}

// Funzioni usate che passano da una modifica al backend: si registrano qui, in un posto solo.
// (Le altre — interfaccia senza chiamate al server — chiamano Analytics.feature() dove accadono.)
function trackMutation(path, method, options) {
  let body = {};
  try { body = JSON.parse(options.body || "{}") || {}; } catch { /* corpo non JSON */ }
  if (/^\/api\/events\/[0-9a-f]{12}\/done$/.test(path)) Analytics.feature("task_done_toggle", body.done ? "done" : "undone");
  else if (/^\/api\/manual-events(?:\/[a-f0-9]{24})?$/.test(path)) {
    const action = method === "POST" ? "created" : method === "DELETE" ? "deleted" : "updated";
    const type = ["compito", "commento", "verifica", "interrogazione"].includes(body.type) ? body.type : "";
    Analytics.feature(`manual_event_${action}`, type);
  }
  else if (/^\/api\/noticeboard\/[^/]+\/\d+\/read$/.test(path)) Analytics.feature(options.body ? "notice_reply" : "notice_opened");
  else if (/^\/api\/notes\/[A-Z]{4}\/\d+\/read$/.test(path)) Analytics.feature("note_opened");
  else if (path === "/api/absences/justifications") Analytics.feature("justification_created", ["assenza", "ritardo", "uscita"][body.evtType] || "");
  else if (/^\/api\/absences\/justifications\/\d+$/.test(path)) Analytics.feature(method === "DELETE" ? "justification_deleted" : "justification_updated");
  else if (path === "/api/settings/theme") {
    Analytics.feature("theme_mode_changed", body.mode);
    Analytics.feature("theme_accent_changed", body.accent);
  } else if (path === "/api/settings/rooms") Analytics.feature("rooms_toggle", body.enabled ? "on" : "off");
  else if (path === "/api/settings/grade-average-mode") Analytics.feature("average_mode_changed", body.mode);
  else if (path === "/api/settings/color-prompt-dismissed") Analytics.feature("color_prompt_dismissed");
}

function invalidateApiCache(paths, scope = cacheScope) {
  if (!scope) return;
  for (const path of paths) {
    const key = cacheVersionKey(scope, path);
    cacheVersions.set(key, (cacheVersions.get(key) || 0) + 1);
    apiRefreshStarted.delete(`${scope}:${path}`);
  }
}

function refreshCachedApi(path, scope, options = {}, force = false) {
  if (!scope) return Promise.resolve();
  const refreshKey = `${scope}:${path}`;
  if (cacheRefreshes.has(refreshKey)) return cacheRefreshes.get(refreshKey);
  if (!force && apiRefreshStarted.has(refreshKey)) return Promise.resolve();

  apiRefreshStarted.add(refreshKey);
  const versionKey = cacheVersionKey(scope, path);
  const version = cacheVersions.get(versionKey) || 0;
  let succeeded = false;
  const pending = (async () => {
    const response = await fetchApi(path, options);
    if (!response.ok) throw new Error(`Risposta API ${response.status}`);
    const data = await response.clone().json();
    if (scope !== cacheScope || version !== (cacheVersions.get(versionKey) || 0)) return;
    const previous = await dbGet(cacheKey(scope, path));
    await dbSet(cacheKey(scope, path), { data });
    if (!sameJsonValue(previous?.data, data)) {
      emitCacheEvent("bv-api-cache-update", { path, previous: previous?.data || null, data });
    }
    succeeded = true;
  })()
    .catch((error) => emitCacheEvent("bv-api-cache-error", { path, error }))
    .finally(() => {
      cacheRefreshes.delete(refreshKey);
      if (!succeeded) apiRefreshStarted.delete(refreshKey);
      if (scope === cacheScope && version !== (cacheVersions.get(versionKey) || 0)) {
        api(path, options).catch((error) => {
          console.error("Impossibile riaggiornare la cache API dopo una modifica.", error);
        });
      }
    });
  cacheRefreshes.set(refreshKey, pending);
  return pending;
}

async function cacheSuccessfulResponse(path, response, scope, version) {
  if (!response.ok) return response;
  let data;
  try {
    data = await response.clone().json();
  } catch (error) {
    console.error("Impossibile salvare la risposta API nella cache locale.", error);
    return response;
  }
  if (scope === cacheScope) {
    if (version !== (cacheVersions.get(cacheVersionKey(scope, path)) || 0)) return null;
    try {
      const previous = await dbGet(cacheKey(scope, path));
      await dbSet(cacheKey(scope, path), { data });
      if (!previous || !sameJsonValue(previous.data, data)) {
        emitCacheEvent("bv-api-cache-update", { path, previous: previous?.data || null, data });
      }
    }
    catch (error) {
      console.error("Impossibile salvare la risposta API nella cache locale.", error);
    }
  }
  return response;
}

async function api(path, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  if (method !== "GET") {
    const response = await fetchApi(path, options);
    if (response.ok) {
      invalidateApiCache(cachePathsAffectedByMutation(path));
      trackMutation(path, method, options);
    }
    return response;
  }

  const scope = cacheScope;
  if (!scope || !path.startsWith("/api/")) {
    return fetchApi(path, options);
  }

  let cached = null;
  try { cached = await dbGet(cacheKey(scope, path)); }
  catch (error) { console.error("Impossibile leggere la cache API locale.", error); }

  if (!cached) {
    const refreshKey = `${scope}:${path}`;
    if (!cacheMisses.has(refreshKey)) {
      const version = cacheVersions.get(cacheVersionKey(scope, path)) || 0;
      const pending = (async () => {
        const response = await fetchApi(path, options);
        const cachedResponse = await cacheSuccessfulResponse(path, response, scope, version);
        return { response: cachedResponse || response, retry: cachedResponse === null };
      })();
      cacheMisses.set(refreshKey, pending);
    }
    const pending = cacheMisses.get(refreshKey);
    let result;
    try { result = await pending; }
    finally {
      if (cacheMisses.get(refreshKey) === pending) cacheMisses.delete(refreshKey);
    }
    if (result.retry) return api(path, options);
    if (result.response.ok) apiRefreshStarted.add(refreshKey);
    return result.response.clone();
  }

  refreshCachedApi(path, scope, options);
  return cachedResponse(cached.data);
}

async function refreshCachedApiEndpoints() {
  const scope = cacheScope;
  if (!scope) return;
  try {
    const db = await openDb();
    const keys = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const request = tx.objectStore(STORE).getAllKeys();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const prefix = `api-cache:${scope}:`;
    const paths = keys
      .filter((key) => typeof key === "string" && key.startsWith(prefix))
      .map((key) => key.slice(prefix.length))
      .filter((path) => path.startsWith("/api/")
        && !/^\/api\/noticeboard\/[^/]+\/\d+\/content$/.test(path));
    await Promise.all(paths.map((path) => refreshCachedApi(path, scope, {}, true)));
  } catch (error) {
    console.error("Impossibile riaggiornare gli endpoint API al ritorno nell’app.", error);
  }
  await Notifications.refreshBadge();
  News.check();
}

/* ---------- Interfaccia ---------- */
const $ = (id) => document.getElementById(id);
const titleCase = (s) => s.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
let debugMode = new URLSearchParams(location.search).get("debug") === "1";
let currentView = null;
let appHistoryInitialized = false;
let currentProfile = null;
let profileSheetAction = null;

window.addEventListener("bv-sheet-close", () => {
  const action = profileSheetAction;
  profileSheetAction = null;
  action?.();
});

window.addEventListener("bv-enable-debug-mode", () => {
  debugMode = true;
  $("menu-debug").hidden = false;
});

window.addEventListener("offline", () => {
  syncFailed = true;
  renderSyncStatus();
  showConnectionToast("Sei offline. Controlla la connessione.");
});

window.addEventListener("online", renderSyncStatus);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshCachedApiEndpoints();
});

$("logo-button").addEventListener("click", () => {
  Analytics.feature("manual_refresh");
  if (cacheScope) refreshCachedApiEndpoints();
});

const avatarViews = new Set(["home", "grades", "subjects", "absences", "noticeboard", "notes", "setup", "settings","debug"]);
const menuViews = new Set(["home", "grades", "subjects", "absences", "noticeboard", "notes", "settings", "debug"]);

// Menu: su schermi stretti è il pulsante flottante con le voci a icone; su tablet in orizzontale
// (iPad) diventa una sidebar fissa e retraibile sotto la title bar
const sidebarQuery = window.matchMedia("(min-width: 1024px) and (orientation: landscape)");

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

// Apertura/chiusura del pulsante flottante: le voci entrano a cascata dal basso e,
// alla chiusura, ricadono verso il pulsante prima di sparire
let fabTimer = 0;
function setFabOpen(open) {
  const menu = $("app-menu"), button = $("menu-button");
  clearTimeout(fabTimer);
  button.setAttribute("aria-expanded", String(open));
  button.classList.toggle("is-open", open);
  if (open) {
    const items = [...menu.querySelectorAll(".menu-item:not(.menu-collapse):not([hidden])")];
    items.forEach((item, i) => {
      item.style.setProperty("--o", i);                    // ordine di uscita (dall'alto)
      item.style.setProperty("--i", items.length - 1 - i); // ordine di entrata (dal pulsante)
    });
    menu.classList.remove("closing");
    menu.hidden = false;
    return;
  }
  if (menu.hidden) return;
  if (reducedMotion.matches) {
    menu.hidden = true;
    return;
  }
  const count = menu.querySelectorAll(".menu-item:not(.menu-collapse):not([hidden])").length;
  menu.classList.add("closing");
  fabTimer = setTimeout(() => {
    menu.hidden = true;
    menu.classList.remove("closing");
  }, 200 + count * 18);
}

// Sidebar: il cerchio rosso della voce attiva "cade a goccia" da una voce all'altra
let dropY = null;
function placeMenuDrop(animate) {
  const menu = $("app-menu"), drop = $("menu-drop");
  const icon = menu.querySelector('.menu-item[aria-current="page"] .menu-icon');
  if (menu.hidden || !icon || !document.body.classList.contains("has-sidebar")) {
    drop.hidden = true;
    dropY = null;
    return;
  }
  const m = menu.getBoundingClientRect(), r = icon.getBoundingClientRect();
  const y = r.top - m.top - menu.clientTop + menu.scrollTop;
  const from = dropY;
  dropY = y;
  drop.getAnimations().forEach((a) => a.cancel());
  drop.hidden = false;
  drop.style.left = `${r.left - m.left - menu.clientLeft}px`;
  drop.style.transform = `translateY(${y}px)`;
  if (!animate || from === null || from === y || reducedMotion.matches) return;
  const dist = Math.abs(y - from);
  drop.animate([
    { transform: `translateY(${from}px) scale(1, 1)`, easing: "cubic-bezier(.5, 0, .9, .6)" },                 // si stacca piano
    { transform: `translateY(${from + (y - from) * .8}px) scale(.8, 1.32)`, offset: .6, easing: "ease-out" }, // si allunga cadendo
    { transform: `translateY(${y}px) scale(1.22, .78)`, offset: .8 },                                         // impatto: si schiaccia
    { transform: `translateY(${y}px) scale(.94, 1.07)`, offset: .92 },
    { transform: `translateY(${y}px) scale(1, 1)` },
  ], { duration: 380 + Math.min(dist, 320) * .6 });
}

function syncMenuMode(view = currentView) {
  const menu = $("app-menu");
  const sidebar = sidebarQuery.matches && menuViews.has(view);
  const wasVisible = !menu.hidden;
  document.body.classList.toggle("has-sidebar", sidebar);
  $("menu-button").hidden = sidebarQuery.matches || !menuViews.has(view);
  for (const item of menu.querySelectorAll(".menu-item")) {
    if (item.id === `menu-${view}`) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  if (sidebar) {
    clearTimeout(fabTimer);
    menu.classList.remove("closing");
    menu.hidden = false;
  } else if (!sidebarQuery.matches && menuViews.has(view)) {
    setFabOpen(false);   // modalità pulsante: se era aperto si chiude con l'animazione
  } else {
    clearTimeout(fabTimer);
    menu.classList.remove("closing");
    menu.hidden = true;
    $("menu-button").setAttribute("aria-expanded", "false");
    $("menu-button").classList.remove("is-open");
  }
  placeMenuDrop(wasVisible);
}

sidebarQuery.addEventListener("change", () => {
  $("app-menu").hidden = true;   // cambio di modalità: niente animazioni di chiusura
  syncMenuMode();
  window.dispatchEvent(new Event("resize"));   // le viste a scorrimento (home, voti, calendario) ricalcolano le posizioni
});

// altezza della title bar: la sidebar parte subito sotto
const topBar = document.querySelector(".top");
if (window.ResizeObserver) {
  new ResizeObserver(() => {
    document.documentElement.style.setProperty("--header-h", `${topBar.offsetHeight}px`);
  }).observe(topBar);
}

function profileInitials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : parts[0][0])
    .toLocaleUpperCase("it-IT");
}

function openProfile() {
  Analytics.feature("profile_open");
  const content = $("profile-sheet-template").content.cloneNode(true);
  const profile = currentProfile || {};
  const name = profile.name || "Informazione non disponibile";
  const initials = profileInitials(profile.name);
  content.querySelector(".profile-initials").textContent = initials;
  content.querySelector(".profile-name").textContent = name;
  content.querySelectorAll("[data-profile]").forEach((field) => {
    const key = field.dataset.profile;
    const value = key === "class_name"
      ? profile.class_name || profile.class_desc || profile.classroom
      : profile[key];
    field.textContent = value || "Non disponibile";
  });
  content.querySelector(".profile-settings").addEventListener("click", () => {
    Analytics.feature("profile_settings_open");
    profileSheetAction = () => {
      navigateTo("settings");
      Settings.open(appBack);
    };
    Sheet.close();
  });
  content.querySelector(".profile-logout").addEventListener("click", async () => {
    const confirmed = await Sheet.confirm(
      "Uscire da questo dispositivo?",
      "Le credenziali salvate verranno cancellate.",
      "Esci",
    );
    if (!confirmed) return;
    profileSheetAction = logout;
    Sheet.close();
  });
  // Su schermi stretti le icone di novità e feedback non stanno nell'header:
  // vivono nella sheet (voci .profile-extra) con lo stesso comportamento
  // dei pulsanti corrispondenti: la sheet si chiude e l'azione parte dopo.
  content.querySelector(".profile-news")?.addEventListener("click", () => {
    profileSheetAction = () => Notifications.open();
    Sheet.close();
  });
  content.querySelector(".profile-feedback")?.addEventListener("click", () => {
    profileSheetAction = openFeedbackDialog;
    Sheet.close();
  });
  content.querySelector(".profile-name").id = "profile-title";
  Sheet.open(content);
  document.querySelector(".sheet").setAttribute("aria-labelledby", "profile-title");
}

// Cambio schermata: il contenuto uscente scivola verso il basso dissolvendosi, poi quello nuovo
// sale dal basso aumentando l'opacità. L'uscente è una copia "fantasma" della vista (solo grafica),
// così il cambio vero resta immediato e il resto del codice trova subito la vista pronta.
const viewGhosts = new Set();

function createViewGhost(el) {
  if (!el || el.hidden || reducedMotion.matches) return null;
  const rect = el.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const ghost = el.cloneNode(true);
  ghost.classList.add("view-ghost");
  ghost.inert = true;
  ghost.setAttribute("aria-hidden", "true");
  Object.assign(ghost.style, {
    top: `${rect.top}px`, left: `${rect.left}px`, width: `${rect.width}px`, height: `${rect.height}px`,
  });
  document.body.append(ghost);
  // le pagine scorrevoli (pannelli, carosello voti, filtri) restano dove l'utente le aveva lasciate
  const from = el.querySelectorAll("*"), to = ghost.querySelectorAll("*");
  from.forEach((node, i) => {
    if (node.scrollLeft || node.scrollTop) {
      to[i].scrollLeft = node.scrollLeft;
      to[i].scrollTop = node.scrollTop;
    }
  });
  return ghost;
}

function playViewChange(ghost, incoming) {
  for (const g of viewGhosts) g.remove();
  viewGhosts.clear();
  for (const v of document.querySelectorAll("main > section")) v.getAnimations().forEach((a) => a.cancel());
  if (ghost) {
    viewGhosts.add(ghost);
    ghost.animate(
      [{ opacity: 1, transform: "translateY(0)" }, { opacity: 0, transform: "translateY(28px)" }],
      { duration: 170, easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" },
    ).finished.then(() => { ghost.remove(); viewGhosts.delete(ghost); }, () => {});
  }
  // `top` e non `transform`: una trasformazione sposterebbe anche la barra fissa delle assenze
  incoming.classList.add("view-entering");
  incoming.animate(
    [{ opacity: 0, top: "36px" }, { opacity: 1, top: "0px" }],
    { duration: 300, delay: ghost ? 120 : 0, easing: "cubic-bezier(.2, .8, .2, 1)", fill: "backwards" },
  ).finished.then(() => incoming.classList.remove("view-entering"), () => incoming.classList.remove("view-entering"));
}

const plainViews = new Set(["login", "setup"]);

function show(view) {
  const animate = currentView && currentView !== view && !plainViews.has(currentView) && !plainViews.has(view);
  const ghost = animate ? createViewGhost($(`view-${currentView}`)) : null;
  document.body.classList.toggle("auth-flow", view === "login" || view === "setup");
  $("view-login").hidden = view !== "login";
  $("view-setup").hidden = view !== "setup";
  $("view-settings").hidden = view !== "settings";
  $("view-home").hidden = view !== "home";
  $("view-grades").hidden = view !== "grades";
  $("view-subjects").hidden = view !== "subjects";
  $("view-absences").hidden = view !== "absences";
  $("view-noticeboard").hidden = view !== "noticeboard";
  $("view-notes").hidden = view !== "notes";
  $("view-debug").hidden = view !== "debug";
  $("avatar").hidden = !avatarViews.has(view);
  $("mode-toggle").hidden = view !== "home";
  $("feedback-button").hidden = !avatarViews.has(view);
  $("notifications-button").hidden = !avatarViews.has(view);
  $("menu-debug").hidden = !debugMode;
  syncMenuMode(view);
  $("status").textContent = "";
  if (view !== currentView && view !== "debug") Analytics.screen(view);
  currentView = view;
  if (animate && !reducedMotion.matches) playViewChange(ghost, $(`view-${view}`));
  syncBackButton();
  Notifications.refreshBadge();
  if (!appHistoryInitialized) {
    history.replaceState({ bvApp: true, view }, "");
    appHistoryInitialized = true;
  }
}

function navigateTo(view) {
  if (currentView !== view) history.pushState({ bvApp: true, view }, "");
  show(view);
}

function replaceView(view) {
  history.replaceState({ bvApp: true, view }, "");
  appHistoryInitialized = true;
  show(view);
}

function showHome(promptColors = false) {
  replaceView("home");
  Home.load();
  prefetchSecondaryData();
  News.check();
  if (promptColors === true) Settings.promptColorSetup(() => showHome());
  InstallPrompt.show();
}

let appDataPrefetchStarted = false;
function prefetchSecondaryData() {
  if (appDataPrefetchStarted || !cacheScope) return;
  appDataPrefetchStarted = true;
  for (const path of ["/api/grades", "/api/noticeboard", "/api/notes", "/api/absences", "/api/absences/justifications/config", "/api/absences/justifications"]) {
    api(path).then(async (response) => {
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.detail || `Impossibile aggiornare ${path}.`);
      }
      await response.json();
    }).catch((error) => {
      console.error(`Impossibile precaricare ${path}.`, error);
      emitCacheEvent("bv-api-cache-error", { path, error });
      if (error instanceof LoginRequired) showLogin(error.message);
    });
  }
}

// Dopo l'accesso: se manca l'orario dell'anno in corso parte il setup, altrimenti la home
async function enter(profileResponse = null) {
  let me = null;
  try {
    const res = profileResponse || await fetchApi("/api/me");
    if (!res.ok) throw new Error(`Profilo non disponibile (${res.status}).`);
    me = await res.json();
  } catch (e) {
    if (e instanceof LoginRequired) return showLogin(e.message);
    if (await restoreOfflineHome()) return;
    // Errore del server o di rete: non è un rifiuto, quindi niente schermata di login
    // a meno che l'utente non ci sia già (accesso appena fatto dal form).
    const msg = "Server non raggiungibile. Riprova quando la connessione è disponibile.";
    if (currentView === "login") return showLogin(msg);
    $("status").textContent = msg;
    return;
  }
  currentProfile = me;
  Analytics.start(me);
  Theme.sync(me.theme);
  $("avatar").textContent = profileInitials(me.name);
  $("avatar").setAttribute("aria-label", `Apri il profilo di ${me.name || "utente"}`);
  if (me.cache_scope) {
    try {
      await setCacheScope(me.cache_scope);
      await dbSet(cacheKey(me.cache_scope, "/api/me"), { data: me });
    } catch (error) {
      cacheScope = null;
      console.error("Impossibile inizializzare la cache locale per questo account.", error);
    }
  }
  if (me && me.setup_needed) {
    replaceView("setup");
    Setup.start(me.first_name || titleCase((me.name || "").split(" ")[0]), showHome);
  } else {
    showHome(!!me?.color_setup_pending);
  }
}

async function restoreOfflineHome() {
  try {
    const scope = await dbGet("api-cache-scope");
    if (!scope) return false;
    const db = await openDb();
    const keys = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const request = tx.objectStore(STORE).getAllKeys();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (!keys.includes(`api-cache:${scope}:/api/events`)) {
      return false;
    }
    cacheScope = scope;
    showHome();
    return true;
  } catch (error) {
    console.error("Impossibile ripristinare la sessione offline dalla cache locale.", error);
    return false;
  }
}

function showLogin(message = "") {
  currentProfile = null;
  $("avatar").textContent = "";
  $("password").type = "password";
  $("password-toggle").setAttribute("aria-pressed", "false");
  $("password-toggle").setAttribute("aria-label", "Mostra password");
  const err = $("login-error");
  err.textContent = message;
  err.hidden = !message;
  replaceView("login");
  InstallPrompt.show();
}

// Viste con il pulsante home/indietro integrato (non home, accesso e setup)
const backViews = ["subjects", "absences", "noticeboard", "notes", "settings", "debug"];

// Sotto-schermata = dettaglio di una materia (voti, materie): lì il pulsante diventa "indietro"
function isSubScreen(view = currentView) {
  if (view === "grades") return Grades.isDetail();
  if (view === "subjects") return Subjects.isDetail();
  return false;
}

const VIEW_TITLES = Object.freeze({
  subjects: "Materie",
  absences: "Assenze",
  noticeboard: "Bacheca",
  notes: "Note",
  settings: "Impostazioni",
  debug: "Debug notifiche",
});

function setViewTitle(view, text) {
  const bar = $(`view-${view}`)?.querySelector(".view-bar");
  if (bar) bar.querySelector(".view-title").textContent = text;
}

function syncBackButton() {
  const bar = $(`view-${currentView}`)?.querySelector(".view-bar");
  if (!bar) return;
  const button = bar.querySelector(".view-back");
  const title = bar.querySelector(".view-title");
  const sub = isSubScreen();
  const label = sub ? "Indietro" : "Vai alla home";
  button.dataset.mode = sub ? "back" : "home";
  button.setAttribute("aria-label", label);
  button.title = label;
  // Imposta il titolo se non è già impostato da un sotto-scherm
  if (!title.textContent && VIEW_TITLES[currentView]) {
    title.textContent = VIEW_TITLES[currentView];
  }
}

// Pulsante home/indietro "sciolto" (stesso markup di .view-back): lo usa la schermata dei voti, dove sta sulla riga delle tab
function createViewBackButton(view) {
  const button = $("view-back-template").content.querySelector(".view-back").cloneNode(true);
  const sub = isSubScreen(view);
  const label = sub ? "Indietro" : "Vai alla home";
  button.dataset.mode = sub ? "back" : "home";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.addEventListener("click", viewBack);
  return button;
}

function viewBack() {
  if (Sheet.close()) return;
  if (isSubScreen()) return history.back();   // il popstate chiude il dettaglio (Grades/Subjects.handleBack)
  showHome();
}

function appBack() {
  if (Sheet.close()) return;
  if (currentView === "setup" && Setup.back()) return;
  if (currentView === "subjects" && history.state?.subjectId != null) return history.back();
  if (currentView === "debug") return showHome();
  if (currentView === "settings") return showHome();
  if (currentView === "home") return history.back();
  if (history.state?.bvApp) history.back();
  else showHome();
}

function restoreView(view, state = null) {
  if (view === "home") showHome();
  else if (view === "grades") Grades.open();
  else if (view === "subjects") Subjects.open(state?.subjectId ?? null);
  else if (view === "absences") Absences.open();
  else if (view === "noticeboard") Noticeboard.open();
  else if (view === "notes") Notes.open();
  else if (view === "settings") Settings.open(appBack);
  else if (view === "debug" && debugMode) {
    show("debug");
    Notifications.refreshDebugPanel();
  }
  else if (view === "setup") show("setup");
  else showLogin();
}

window.addEventListener("popstate", (event) => {
  if (Sheet.handleBack()) return;
  if (currentView === "setup" && Setup.back()) {
    history.pushState({ bvApp: true, view: "setup" }, "");
    return;
  }
  if (currentView === "grades" && Grades.handleBack()) return;
  // il dettaglio materia torna all'elenco solo se la voce precedente è l'elenco stesso
  // (aperta da una sheet, la materia ha come precedente un'altra schermata)
  if (currentView === "subjects" && event.state?.view === "subjects" && Subjects.handleBack()) return;
  const view = event.state?.bvApp ? event.state.view : null;
  if (currentView === "settings" && view === "grades") return showHome();
  if (view) return restoreView(view, event.state);
  if (currentView === "setup") {
    history.pushState({ bvApp: true, view: "setup" }, "");
    return;
  }
  if (currentView !== "home") showHome();
});

window.addEventListener("bv-api-cache-error", ({ detail }) => {
  if (detail.path === "/api/timetable" || detail.path === "/api/setup/timetable") {
    $("status").textContent = "Dati salvati mostrati; impossibile aggiornarli dal server.";
  }
});

window.addEventListener("bv-notification-open", ({ detail }) => {
  if (detail?.view === "home") {
    showHome();
    Home.openEventById(detail.eventId).then((opened) => {
      if (!opened && detail.event) EventSheet.showEvent(detail.event);
      else if (!opened) Home.goToDate(detail.date);
    }).catch((error) => {
      console.error("Impossibile aprire l’evento dalla notifica.", error);
      $("status").textContent = "Impossibile aprire questo evento.";
    });
  } else if (detail?.view === "grades") {
    navigateTo("grades");
    Grades.open().then(() => Grades.openGradeByIdentity(detail.gradeIdentity, detail.grade))
      .catch((error) => {
        console.error("Impossibile aprire il voto dalla notifica.", error);
        $("status").textContent = "Impossibile aprire questo voto.";
      });
  } else if (detail?.view === "noticeboard") {
    navigateTo("noticeboard");
    Noticeboard.open().then(() => Noticeboard.openEntryByIdentity(detail.evtCode, detail.pubId))
      .then((opened) => {
        if (!opened) $("status").textContent = "Questo avviso non è più disponibile.";
      }).catch((error) => {
        console.error("Impossibile aprire l’avviso dalla notifica.", error);
        $("status").textContent = "Impossibile aprire questo avviso.";
      });
  } else if (detail?.view === "news") {
    News.openItem(detail.news);
  } else if (detail?.view === "notes") {
    navigateTo("notes");
    Notes.open().then(() => Notes.openEntryByIdentity(detail.evtCode, detail.evtId))
      .then((opened) => {
        if (!opened) $("status").textContent = "Questa nota non è più disponibile.";
      }).catch((error) => {
        console.error("Impossibile aprire la nota dalla notifica.", error);
        $("status").textContent = "Impossibile aprire questa nota.";
      });
  }
});

async function logout() {
  Analytics.feature("logout");
  Analytics.flush();
  await requestWithStatus(() => fetch("/api/logout", { method: "POST" })).catch(() => {});
  await dbClear();
  $("password").value = "";
  showLogin();
}

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("login-btn");
  btn.disabled = true;
  btn.textContent = "Accesso in corso…";
  $("login-error").hidden = true;
  try {
    const username = $("username").value.trim();
    const password = $("password").value;
    // "testuser" è l'utente di prova gestito dal backend
    if (username !== "testuser" && !isValidUsername(username)) {
      Analytics.error("login_bad_format");
      showUsernameHelp(username);
      throw new LoginError("Il codice utente non è nel formato corretto.");
    }
    await postLogin(username, password);
    Analytics.feature("login", $("remember").checked ? "remember" : "no_remember");
    if ($("remember").checked) await saveCredentials(username, password);
    else await dbClear();
    const previousScope = await dbGet("api-cache-scope");
    if (previousScope) {
      await clearApiCache(previousScope);
      await dbDelete("api-cache-scope");
    }
    cacheScope = null;
    $("password").value = "";
    await enter();
  } catch (err) {
    if (err instanceof LoginError && !err.badUsername && !/formato corretto/.test(err.message)) {
      Analytics.error(err.invalid ? "login_failed" : "login_unreachable");
    } else if (err instanceof LoginError && err.badUsername) Analytics.error("login_bad_format");
    showLogin(err.message);
    if (err.badUsername) showUsernameHelp($("username").value.trim());
  } finally {
    btn.disabled = false;
    btn.textContent = "Accedi";
  }
});

$("password-toggle").addEventListener("click", (event) => {
  const input = $("password");
  const visible = input.type === "password";
  input.type = visible ? "text" : "password";
  Analytics.feature("password_visibility_toggle", visible ? "shown" : "hidden");
  event.currentTarget.setAttribute("aria-pressed", String(visible));
  event.currentTarget.setAttribute("aria-label", visible ? "Nascondi password" : "Mostra password");
});

$("avatar").addEventListener("click", openProfile);

for (const view of backViews) {
  const bar = $("view-back-template").content.firstElementChild.cloneNode(true);
  bar.querySelector(".view-back").addEventListener("click", viewBack);
  $(`view-${view}`).prepend(bar);
}
syncBackButton();
function openFeedbackDialog() {
  Analytics.feature("feedback_open");
  $("feedback-dialog").showModal();
  syncFeedbackSend();
  $("feedback-message").focus();
}
$("feedback-button").addEventListener("click", openFeedbackDialog);
// Con la textarea vuota il submit nativo (`required`) mostra solo una bubble
// che in alcuni contesti non è osservabile: l'utente non capiva se il pulsante
// era rotto o se il messaggio era partito. "Invia" resta disabilitato finché
// non c'è un messaggio (CSS .feedback-actions button:disabled), e si riattiva
// al primo carattere.
function syncFeedbackSend() {
  $("feedback-send").disabled = !$("feedback-message").value.trim();
}
$("feedback-message").addEventListener("input", syncFeedbackSend);
$("username-help-close").addEventListener("click", () => $("username-help-dialog").close());
$("feedback-close").addEventListener("click", () => $("feedback-dialog").close());
$("feedback-dialog").addEventListener("close", () => {
  $("feedback-form").reset();
  $("feedback-status").textContent = "";
  syncFeedbackSend();
});
$("feedback-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const send = $("feedback-send");
  const status = $("feedback-status");
  send.disabled = true;
  status.classList.remove("success");
  status.textContent = "Invio in corso…";
  try {
    const response = await fetchApi("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: $("feedback-message").value }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.detail || "Impossibile inviare il feedback. Riprova.");
    $("feedback-message").value = "";
    status.classList.add("success");
    Analytics.feature("feedback_sent");
    status.textContent = "Grazie! Il tuo feedback è stato inviato.";
  } catch (error) {
    status.textContent = error instanceof LoginError
      ? "Sessione scaduta. Accedi di nuovo."
      : error.message || "Impossibile inviare il feedback. Riprova.";
  } finally {
    // dopo un invio riuscito la textarea è vuota: il pulsante resta disabilitato
    syncFeedbackSend();
  }
});
$("menu-button").addEventListener("click", (e) => {
  Analytics.feature("menu_open");
  const menu = $("app-menu");
  setFabOpen(menu.hidden || menu.classList.contains("closing"));
});
document.addEventListener("click", (e) => {
  if (sidebarQuery.matches) return;   // la sidebar resta sempre aperta
  const menu = $("app-menu");
  if (!menu.hidden && !menu.classList.contains("closing") && !menu.contains(e.target) && !e.target.closest(".menu-button")) {
    setFabOpen(false);
  }
});
const SIDEBAR_KEY = "bv-sidebar-collapsed";
function setSidebarCollapsed(collapsed, save = true) {
  document.body.classList.toggle("sidebar-collapsed", collapsed);
  const toggle = $("menu-collapse");
  const label = collapsed ? "Espandi menu" : "Riduci menu";
  toggle.setAttribute("aria-expanded", String(!collapsed));
  toggle.setAttribute("aria-label", label);
  toggle.title = label;
  if (save) {
    try { localStorage.setItem(SIDEBAR_KEY, collapsed ? "1" : "0"); } catch { /* archivio non disponibile */ }
    pulseResize(340);   // la larghezza utile delle viste cambia durante l'animazione
  }
}

// Durante l'animazione della sidebar le viste a scorrimento (home, voti, calendario)
// vengono avvisate a ogni fotogramma, così restano agganciate alla pagina giusta
function pulseResize(ms) {
  const end = performance.now() + ms;
  const tick = () => {
    window.dispatchEvent(new Event("resize"));
    if (performance.now() < end) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
try { setSidebarCollapsed(localStorage.getItem(SIDEBAR_KEY) === "1", false); } catch { /* archivio non disponibile */ }
let sidebarAnimTimer = 0;
$("menu-collapse").addEventListener("click", () => {
  clearTimeout(sidebarAnimTimer);
  document.body.classList.add("sidebar-animate");   // la transizione vale solo per il clic, non per il primo disegno
  sidebarAnimTimer = setTimeout(() => document.body.classList.remove("sidebar-animate"), 420);
  setSidebarCollapsed(!document.body.classList.contains("sidebar-collapsed"));
  Analytics.feature("sidebar_toggle", document.body.classList.contains("sidebar-collapsed") ? "collapsed" : "expanded");
});
$("menu-home").addEventListener("click", () => showHome());
$("menu-grades").addEventListener("click", () => {
  navigateTo("grades");
  Grades.open();
});
$("menu-subjects").addEventListener("click", () => {
  navigateTo("subjects");
  Subjects.open();
});
$("menu-absences").addEventListener("click", () => {
  navigateTo("absences");
  Absences.open();
});
$("menu-noticeboard").addEventListener("click", () => {
  navigateTo("noticeboard");
  Noticeboard.open();
});
$("menu-notes").addEventListener("click", () => {
  navigateTo("notes");
  Notes.open();
});
$("menu-settings").addEventListener("click", () => {
  navigateTo("settings");
  Settings.open(appBack);
});
$("menu-debug").addEventListener("click", () => {
  if (!debugMode) return;
  navigateTo("debug");
  Notifications.refreshDebugPanel();
});

// WebCrypto esiste solo su HTTPS o localhost: altrimenti niente salvataggio delle credenziali
if (!window.crypto?.subtle) {
  $("remember").checked = false;
  $("remember").disabled = true;
  document.querySelector(".hint").textContent =
    "Connessione non sicura (HTTP): le credenziali non possono essere salvate e dovrai accedere ogni volta. Apri il sito in HTTPS per attivare il salvataggio.";
}

/* ---------- Avvio ---------- */
(async function init() {
  Analytics.open();
  await InstallPrompt.init();
  if (!navigator.onLine) {
    syncFailed = true;
    renderSyncStatus();
    showConnectionToast("Sei offline. Controlla la connessione.");
  }
  const profileRequest = requestWithStatus(() => fetch("/api/me")).then(
    (response) => ({ response }),
    (error) => ({ error }),
  );
  const cachedProfile = await loadCachedProfile();
  if (cachedProfile) await enter(cachedResponse(cachedProfile));

  try {
    const result = await profileRequest;
    if ("error" in result) throw result.error;
    const res = result.response;
    if (res.ok) {
      if (cachedProfile) {
        const freshProfile = await res.clone().json().catch(() => null);
        if (freshProfile
          && freshProfile.cache_scope === cachedProfile.cache_scope
          && freshProfile.setup_needed === cachedProfile.setup_needed
          && freshProfile.color_setup_pending === cachedProfile.color_setup_pending) {
          try {
            await dbSet(cacheKey(freshProfile.cache_scope, "/api/me"), { data: freshProfile });
          } catch (error) {
            console.error("Impossibile aggiornare il profilo nella cache locale.", error);
          }
          return;
        }
      }
      return enter(res);
    }
    if (res.status !== 401) throw new Error(`Profilo non disponibile (${res.status}).`);
  } catch {
    if (cachedProfile && currentView === "home") return;
    if (await restoreOfflineHome()) return;
    $("status").textContent = "Server non raggiungibile.";
    return;
  }
  // Sessione rifiutata (401): prova il rinnovo silenzioso, altrimenti mostra il form
  try {
    await silentLogin();
    await enter();
  } catch (e) {
    if (e instanceof LoginRequired) return showLogin(e.message);
    // login non riuscito per rete/429/5xx: non è un rifiuto delle credenziali
    if (await restoreOfflineHome()) return;
    $("status").textContent = e.message || "Server non raggiungibile.";
  }
})();
