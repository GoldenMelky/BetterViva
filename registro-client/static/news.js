"use strict";

/* Novità e comunicazioni di BetterViva (aggiornamenti dell'app, avvisi agli utenti).
   Il client interroga più fonti indipendenti e ne unisce i risultati per `id`:
   se una è irraggiungibile (es. il server è giù) le altre funzionano lo stesso.
   Per aggiungere una fonte: URL qui sotto + origine in NEWS_EXTERNAL_ORIGINS (main.py, CSP). */
const News = (() => {
  const SOURCES = [
    "/api/news",
    "https://raw.githubusercontent.com/GoldenMelky/BetterViva/main/news/news.json",
  ];
  const SEEN_KEY = "news-seen";
  const FETCH_TIMEOUT_MS = 8000;
  const MIN_INTERVAL_MS = 5 * 60 * 1000;
  const FIRST_RUN_DAYS = 7;   // al primo avvio si mostrano solo le novità recenti
  const MAX_SEEN = 200;
  const DEFAULTS = {
    update: { title: "Il progetto originale si è aggiornato", subtitle: "Tocca per scoprire cosa c'è di nuovo" },
    announcement: { title: "Comunicazione dal progetto originale", subtitle: "Tocca per leggerla" },
  };
  const $ = (id) => document.getElementById(id);
  let lastCheck = 0;
  let running = null;

  const todayIso = () => new Date().toLocaleDateString("sv-SE");   // YYYY-MM-DD in ora locale
  const daysAgoIso = (days) => new Date(Date.now() - days * 86_400_000).toLocaleDateString("sv-SE");
  const short = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");
  const isoDay = (value) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "");

  // Formato di una voce: vedi README ("Novità e comunicazioni"). Tutto ciò che arriva da fuori è validato qui.
  function normalize(raw) {
    if (!raw || typeof raw !== "object") return null;
    if (typeof raw.id !== "string" || !/^[\w.\-]{1,64}$/.test(raw.id)) return null;
    const type = raw.type === "announcement" ? "announcement" : "update";
    const expires = isoDay(raw.expires);
    if (expires && expires < todayIso()) return null;
    const content = Array.isArray(raw.content)
      ? raw.content.filter((row) => typeof row === "string").join("\n")
      : raw.content;
    return {
      id: raw.id,
      type,
      title: short(raw.title, 120) || DEFAULTS[type].title,
      subtitle: short(raw.subtitle, 200) || DEFAULTS[type].subtitle,
      date: isoDay(raw.date),
      expires,
      format: raw.format === "html" ? "html" : "markdown",
      content: short(content, 20000),
    };
  }

  async function fetchSource(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      // fetch diretto (non api()): sono fonti pubbliche, senza cookie, senza cache per account
      const response = await fetch(url, { signal: controller.signal, cache: "no-store", credentials: "omit" });
      if (!response.ok) throw new Error(`Richiesta non riuscita (${response.status}).`);
      const data = await response.json();
      return (Array.isArray(data?.items) ? data.items : []).map(normalize).filter(Boolean);
    } finally {
      clearTimeout(timer);
    }
  }

  async function run() {
    const scope = cacheScope;
    const results = await Promise.allSettled(SOURCES.map(fetchSource));
    for (const result of results) {
      if (result.status === "rejected") console.warn("Fonte novità non raggiungibile.", result.reason);
    }
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    if (!fulfilled.length) return;   // offline: non conta come controllo, si riprova presto
    lastCheck = Date.now();

    const merged = new Map();   // la prima fonte che nomina un id vince
    for (const result of fulfilled) {
      for (const item of result.value) if (!merged.has(item.id)) merged.set(item.id, item);
    }
    if (!merged.size || scope !== cacheScope) return;

    const stored = await dbGet(SEEN_KEY);
    const seen = new Set(Array.isArray(stored?.ids) ? stored.ids : []);
    let fresh = [...merged.values()].filter((item) => !seen.has(item.id));
    if (!stored) {
      const cutoff = daysAgoIso(FIRST_RUN_DAYS);
      fresh = fresh.filter((item) => item.date && item.date >= cutoff);
    }
    // dalla più recente: nella lista a pari istante resta in alto
    fresh.sort((left, right) => right.date.localeCompare(left.date));
    if (fresh.length) await Notifications.addNews(fresh);
    if (scope !== cacheScope) return;
    await dbSet(SEEN_KEY, { ids: [...new Set([...seen, ...merged.keys()])].slice(-MAX_SEEN) });
  }

  function check({ force = false } = {}) {
    if (!cacheScope) return Promise.resolve();
    if (running) return running;
    if (!force && Date.now() - lastCheck < MIN_INTERVAL_MS) return Promise.resolve();
    running = run()
      .catch((error) => console.error("Impossibile controllare le novità.", error))
      .finally(() => { running = null; });
    return running;
  }

  function reset() {
    lastCheck = 0;
  }

  function openItem(raw) {
    const item = normalize(raw);
    const dialog = $("news-dialog");
    if (!item || !dialog) return;
    Analytics.feature("news_open");
    $("news-title").textContent = item.title;
    const date = $("news-date");
    date.hidden = !item.date;
    date.textContent = item.date ? new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "long", year: "numeric" })
      .format(new Date(`${item.date}T12:00:00`)) : "";
    const body = $("news-body");
    body.replaceChildren(RichText.render(item.content, item.format));
    body.hidden = !body.childNodes.length;
    if (!dialog.open) dialog.showModal();
    body.scrollTop = 0;
  }

  // Debug: simula l'arrivo di un aggiornamento (notifica + banner)
  async function simulate() {
    const item = normalize({
      id: `debug-${Date.now().toString(36)}`,
      type: "update",
      date: todayIso(),
      content: [
        "## Aggiornamento di prova",
        "Questo è un **aggiornamento** di prova con [un link](https://github.com/GoldenMelky/BetterViva).",
        "",
        "- primo punto",
        "- secondo punto",
      ],
    });
    await Notifications.addNews([item]);
    await Notifications.refreshDebugPanel();
  }

  $("news-close")?.addEventListener("click", () => $("news-dialog").close());
  $("debug-add-news")?.addEventListener("click", () => simulate().catch((error) => console.error(error)));

  return { check, reset, openItem };
})();
