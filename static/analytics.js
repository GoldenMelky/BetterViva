"use strict";

/* Analitica anonima di BetterViva (vedi analytics.py e la sezione «Analitica» del README).

   - Niente id utente o di sessione: il server riceve solo contatori e dati senza chiave in comune.
   - Due livelli: BASE (attiva di default, si disattiva in Impostazioni) e DATI EXTRA
     (attivi con la base): testi degli eventi e nomi delle materie rinominate.
   - Le preferenze e lo stato dei ping stanno in localStorage (sopravvivono al logout).
   - L'invio non passa da `api()`: non serve la sessione e un errore non deve mai vedersi.

   REGOLA: ogni funzione nuova dell'app va registrata con Analytics.feature("nome", "valore?").
   Vedi AGENTS.md → «Analitica». */
const Analytics = (() => {
  const PREFS_KEY = "bv-analytics-prefs";
  const STATE_KEY = "bv-analytics-state";
  const ENDPOINT = "/api/a";
  const BUILD = "v20";                 // tienilo uguale al numero di CACHE in sw.js
  const MAX_SENT = 3000;
  const FLUSH_MS = 5000;
  const REOPEN_MS = 30 * 60 * 1000;    // tornare nell'app dopo 30 minuti conta come una nuova apertura

  const read = (key, fallback) => {
    try { return { ...fallback, ...JSON.parse(localStorage.getItem(key) || "{}") }; } catch { return fallback; }
  };
  const write = (key, value) => {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage non disponibile */ }
  };

  const storedPrefs = read(PREFS_KEY, { base: true, extra: true });
  let prefs = { base: !!storedPrefs.base, extra: true };
  const saved = read(STATE_KEY, { d: "", w: "", m: "", sent: [], renames: [] });
  const state = { d: saved.d, w: saved.w, m: saved.m };
  const sentTexts = new Set(Array.isArray(saved.sent) ? saved.sent : []);
  const sentRenames = new Set(Array.isArray(saved.renames) ? saved.renames : []);
  const queue = new Map();
  let timer = 0;
  let blocked = false;          // utente di prova: niente analitica
  let pinging = false;
  let hiddenAt = 0;

  const persist = () => write(STATE_KEY, {
    ...state, sent: [...sentTexts].slice(-MAX_SENT), renames: [...sentRenames].slice(-500),
  });
  const baseOn = () => prefs.base && !blocked;
  const extraOn = () => prefs.base && !blocked;
  const today = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  const cleanName = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 40);
  const cleanValue = (value) => String(value ?? "").replace(/[^A-Za-z0-9_ .:/+-]/g, "_").slice(0, 40);

  function send(payload, beacon = false) {
    const body = JSON.stringify(payload);
    try {
      if (beacon && navigator.sendBeacon) {
        return Promise.resolve(navigator.sendBeacon(ENDPOINT, new Blob([body], { type: "application/json" })));
      }
      return fetch(ENDPOINT, {
        method: "POST", headers: { "Content-Type": "application/json" }, body,
        keepalive: body.length < 60000, credentials: "omit",
      }).then((response) => response.ok, () => false);
    } catch {
      return Promise.resolve(false);
    }
  }

  function flush(beacon = false) {
    clearTimeout(timer);
    timer = 0;
    if (!queue.size || !baseOn()) { queue.clear(); return; }
    const events = [...queue.values()].slice(0, 60);
    for (const event of events) queue.delete(`${event.k}|${event.n}|${event.v}`);
    send({ events }, beacon).then((ok) => {
      // se l'invio fallisce (offline) gli eventi tornano in coda, entro un limite
      if (ok || beacon) return;
      for (const event of events) if (queue.size < 200) track(event.k, event.n, event.v, event.c);
    });
    if (queue.size) timer = setTimeout(() => flush(), FLUSH_MS);
  }

  function track(kind, name, value = "", count = 1) {
    if (!baseOn()) return;
    const event = { k: kind, n: cleanName(name), v: cleanValue(value), c: Math.min(50, count) };
    if (!event.n) return;
    const key = `${event.k}|${event.n}|${event.v}`;
    const existing = queue.get(key);
    if (existing) existing.c = Math.min(50, existing.c + event.c);
    else queue.set(key, event);
    if (queue.size >= 40) flush();
    else if (!timer) timer = setTimeout(() => flush(), FLUSH_MS);
  }

  const screen = (name) => track("screen_open", name);
  const feature = (name, value = "") => track("feature_used", name, value);
  const error = (name, value = "") => track("error", name, value);

  // "/api/events/ab12cd34ef56/kind" -> "/api/events/:id/kind"
  function normalizePath(path) {
    return String(path).split("?")[0]
      .replace(/\/[0-9a-f]{12}(?=\/|$)/g, "/:id")
      .replace(/\/\d+(?=\/|$)/g, "/:n")
      .replace(/\/[A-Z]{4}(?=\/|$)/g, "/:c");
  }
  const apiError = (path, status) => error("api_error", `${status} ${normalizePath(path)}`.slice(0, 40));

  function open() {
    track("app_open", "app_open");
  }

  function environment(profile) {
    const ua = navigator.userAgent || "";
    let os = "other";
    if (/android/i.test(ua)) os = "android";
    else if (/iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) os = "ios";
    else if (/windows/i.test(ua)) os = "windows";
    else if (/mac os/i.test(ua)) os = "macos";
    else if (/linux|x11|cros/i.test(ua)) os = "linux";
    const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    const width = window.innerWidth;
    const theme = profile?.theme ? `${profile.theme.mode}-${profile.theme.accent}` : "default";
    return [
      ["build", BUILD], ["os", os], ["display", standalone ? "pwa" : "browser"],
      ["screen", width < 600 ? "phone" : width < 1024 ? "tablet" : "desktop"],
      ["theme", theme], ["avg_mode", profile?.grade_average_mode || "all_grades"],
      ["rooms", profile?.rooms_enabled ? "on" : "off"],
    ].map(([n, v]) => ({ k: "env", n, v, c: 1 }));
  }

  // Dopo l'accesso: un ping al giorno (e uno a settimana / al mese) per contare gli utenti senza identificarli
  async function start(profile) {
    blocked = profile?.analytics_enabled === false;
    if (!baseOn() || pinging) return;
    const now = today();
    const since = (iso) => (iso ? Math.floor((Date.parse(now) - Date.parse(iso)) / 864e5) : Infinity);
    const ping = { d: state.d !== now, w: since(state.w) >= 7, m: since(state.m) >= 30 };
    if (!ping.d && !ping.w && !ping.m) return;
    pinging = true;
    const payload = { ping, events: ping.d ? environment(profile) : [] };
    if (ping.d) {
      payload.ping.school = profile?.school || null;
      try {
        const res = await api("/api/subjects");
        const data = res.ok ? await res.json() : null;
        payload.ping.subjects = (data?.subjects || []).map((s) => s.original_name).filter((n) => typeof n === "string");
      } catch { payload.ping.subjects = []; }
    }
    const ok = await send(payload);
    pinging = false;
    if (!ok) return;
    if (ping.d) state.d = now;
    if (ping.w) state.w = now;
    if (ping.m) state.m = now;
    persist();
  }

  /* ---- Dati extra: testi degli eventi e rinominazioni ---- */

  // Da dove arriva l'evento: "agenda", "homework" o "agenda+homework" (undefined se non si sa)
  function sourceOf(e) {
    const list = Array.isArray(e.source) ? e.source.filter((s) => s === "agenda" || s === "homework").sort() : [];
    return list.length ? list.join("+") : undefined;
  }

  // Eventi che l'app ha riconosciuto come verifica/interrogazione: una volta sola per evento
  function labelEvents(events) {
    if (!extraOn() || !Array.isArray(events)) return;
    const fresh = events
      .filter((e) => e && e.id && e.kind && !e.manual && e.text && !sentTexts.has(e.id))
      .slice(0, 100);
    if (!fresh.length) return;
    send({ labels: fresh.map((e) => ({ text: e.text.slice(0, 600), detected: e.kind, source: sourceOf(e) })) }).then((ok) => {
      if (!ok) return;
      for (const e of fresh) sentTexts.add(e.id);
      persist();
    });
  }

  // Cosa aveva riconosciuto l'algoritmo prima della correzione (null se non si sa)
  function detectedKind(e) {
    if (e.auto_kind !== undefined) return e.auto_kind || "none";
    return e.manual ? null : e.kind || "none";
  }

  // L'utente ha corretto il tipo di un evento (newKind: verifica | interrogazione | null = «non è una prova»).
  // Il conteggio dell'errore è base; il testo viene inviato con i dati extra.
  function correction(e, newKind) {
    const detected = detectedKind(e);
    const corrected = newKind || "none";
    feature("event_kind_set", corrected);
    const positive = (v) => v === "verifica" || v === "interrogazione";
    if (positive(detected) && corrected === "none") error("classify_false_positive");
    else if (detected === "none" && positive(corrected)) error("classify_false_negative");
    else if (positive(detected) && positive(corrected) && detected !== corrected) error("classify_swap");
    if (extraOn() && e.text) {
      send({ labels: [{ text: e.text.slice(0, 600), detected: detected === null ? undefined : detected, corrected, source: sourceOf(e) }] });
    }
  }

  // Materie rinominate: coppie {original, renamed}; una sola volta per coppia
  function renames(pairs) {
    if (!extraOn()) return;
    const fresh = pairs.filter((p) => p.original && p.renamed && !sentRenames.has(`${p.original}>${p.renamed}`)).slice(0, 60);
    if (!fresh.length) return;
    send({ renames: fresh.map((p) => ({ original: p.original.slice(0, 100), renamed: p.renamed.slice(0, 100) })) }).then((ok) => {
      if (!ok) return;
      for (const p of fresh) sentRenames.add(`${p.original}>${p.renamed}`);
      persist();
    });
  }

  /* ---- Preferenze ---- */
  const getPrefs = () => ({ ...prefs });
  function setBase(on) {
    prefs = { ...prefs, base: !!on };
    write(PREFS_KEY, prefs);
    if (!on) { queue.clear(); clearTimeout(timer); timer = 0; }
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      flush(true);
    } else if (hiddenAt && Date.now() - hiddenAt >= REOPEN_MS) {
      hiddenAt = 0;
      open();
    }
  });
  window.addEventListener("pagehide", () => flush(true));

  return { track, screen, feature, error, apiError, open, start, labelEvents, correction, renames, flush, getPrefs, setBase };
})();
