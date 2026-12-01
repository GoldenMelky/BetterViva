"use strict";

/* Banner temporanei in alto, con animazione di entrata e uscita.
   - Riassunto del registro: compare quando le notifiche scoprono novità (compiti, voti, note, bacheca);
     elenca solo ciò che è davvero nuovo. Tocco: apre la lista delle notifiche.
   - Novità di BetterViva (aggiornamenti e comunicazioni): un banner per ciascuna. Tocco: apre il contenuto.
   I banner sono alimentati dall'evento `bv-notifications-added`, emesso da notifications.js. */
const Banners = (() => {
  const SUMMARY_MS = 6000;
  const NEWS_MS = 9000;
  const MAX_VISIBLE = 3;
  const QUIET_MS = 1200;      // aspetta che finiscano di arrivare i dati dell'avvio...
  const MAX_WAIT_MS = 4000;   // ...ma non oltre questo tempo
  const EXIT_MS = 300;
  const SWIPE_PX = 40;
  const NOUNS = ["compiti", "verifiche", "interrogazioni", "eventi", "voti", "note", "comunicazioni in bacheca"];
  const $ = (id) => document.getElementById(id);

  const element = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function container() {
    let stack = $("banner-stack");
    if (!stack) {
      stack = element("div", "banner-stack");
      stack.id = "banner-stack";
      stack.setAttribute("role", "region");
      stack.setAttribute("aria-live", "polite");
      stack.setAttribute("aria-label", "Notifiche");
      document.body.append(stack);
    }
    return stack;
  }

  /* ---------- Banner singolo ---------- */
  // options: { title, text, kind, duration, onOpen }
  function show(options) {
    const stack = container();
    const banner = element("div", `banner ${options.kind || ""}`.trim());
    const main = element("button", "banner-main");
    main.type = "button";
    const title = element("span", "banner-title", options.title);
    const text = element("span", "banner-text", options.text || "");
    text.hidden = !options.text;
    main.append(title, text);
    const close = element("button", "banner-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Chiudi");
    banner.append(main, close);

    let timer = null;
    let gone = false;
    const handle = { element: banner };
    const dismiss = () => {
      if (gone) return;
      gone = true;
      clearTimeout(timer);
      banner.classList.add("leaving");
      setTimeout(() => banner.remove(), EXIT_MS);
    };
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(dismiss, options.duration || SUMMARY_MS);
    };
    handle.dismiss = dismiss;
    handle.isOpen = () => !gone && banner.isConnected;
    handle.update = (next) => {
      if (gone) return;
      if (next.title !== undefined) title.textContent = next.title;
      if (next.text !== undefined) { text.textContent = next.text; text.hidden = !next.text; }
      banner.classList.remove("refreshed");
      void banner.offsetWidth;   // riavvia l'animazione di aggiornamento
      banner.classList.add("refreshed");
      arm();
    };

    main.addEventListener("click", () => {
      Analytics.feature("banner_open");
      dismiss();
      options.onOpen?.();
    });
    close.addEventListener("click", () => { Analytics.feature("banner_close"); dismiss(); });
    banner.addEventListener("pointerenter", () => clearTimeout(timer));
    banner.addEventListener("pointerleave", () => { if (!gone) arm(); });
    enableSwipeUp(banner, dismiss);

    stack.append(banner);
    // oltre il massimo, il più vecchio esce
    const open = [...stack.children].filter((node) => !node.classList.contains("leaving"));
    for (const node of open.slice(0, Math.max(0, open.length - MAX_VISIBLE))) {
      node.querySelector(".banner-close")?.click();
    }
    arm();
    return handle;
  }

  // Trascinando il banner verso l'alto lo si chiude
  function enableSwipeUp(banner, dismiss) {
    let startY = 0, dy = 0, tracking = false;
    banner.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse") return;
      tracking = true; dy = 0; startY = event.clientY;
    });
    banner.addEventListener("pointermove", (event) => {
      if (!tracking) return;
      dy = Math.min(0, event.clientY - startY);
      if (dy < -6) banner.style.transform = `translateY(${dy}px)`;
    });
    const end = () => {
      if (!tracking) return;
      tracking = false;
      banner.style.transform = "";
      if (dy <= -SWIPE_PX) dismiss();
    };
    banner.addEventListener("pointerup", end);
    banner.addEventListener("pointercancel", end);
  }

  /* ---------- Riassunto del registro ---------- */
  const categoryOf = (item) => {
    if (item.type === "event") {
      const event = item.target?.event || {};
      if (event.kind === "verifica") return "verifiche";
      if (event.kind === "interrogazione") return "interrogazioni";
      return Array.isArray(event.source) && event.source.includes("homework") ? "compiti" : "eventi";
    }
    return ({ grade: "voti", note: "note", notice: "comunicazioni in bacheca" })[item.type] || null;
  };

  const joinList = (words) => (words.length < 2
    ? words.join("")
    : `${words.slice(0, -1).join(", ")} e ${words[words.length - 1]}`);

  // "Nuovi compiti, note, voti e comunicazioni in bacheca"
  function summarize(items) {
    const by = { new: new Set(), modified: new Set(), removed: new Set() };
    for (const item of items) {
      const category = categoryOf(item);
      if (category) (by[item.change] || by.new).add(category);
    }
    const ordered = (set) => joinList(NOUNS.filter((noun) => set.has(noun)));
    const parts = [];
    if (by.new.size) parts.push(`Nuovi ${ordered(by.new)}`);
    if (by.modified.size) parts.push(`${parts.length ? "modifiche a" : "Modifiche a"} ${ordered(by.modified)}`);
    if (by.removed.size) parts.push(`${parts.length ? "rimossi" : "Rimossi"} ${ordered(by.removed)}`);
    return parts.join("; ");
  }

  let pending = [];
  let firstAt = 0;
  let timer = null;
  let summaryBanner = null;
  let summaryItems = [];

  function flush() {
    timer = null;
    firstAt = 0;
    const items = pending;
    pending = [];
    if (!items.length) return;
    if (summaryBanner?.isOpen()) {
      summaryItems = [...summaryItems, ...items];
      const text = summarize(summaryItems);
      if (text) summaryBanner.update({ text });
      return;
    }
    summaryItems = items;
    const text = summarize(items);
    if (!text) return;
    summaryBanner = show({
      title: "Novità nel registro",
      text,
      kind: "summary",
      duration: SUMMARY_MS,
      onOpen: () => Notifications.open(),
    });
  }

  function queue(items) {
    pending.push(...items);
    if (!firstAt) firstAt = Date.now();
    clearTimeout(timer);
    timer = setTimeout(flush, Math.max(0, Math.min(QUIET_MS, firstAt + MAX_WAIT_MS - Date.now())));
  }

  /* ---------- Novità di BetterViva ---------- */
  function showNews(item) {
    const news = item.target?.news;
    if (!news) return;
    show({
      title: item.title,
      text: item.description,
      kind: "news",
      duration: NEWS_MS,
      onOpen: () => {
        Notifications.markRead(item.id);
        News.openItem(news);
      },
    });
  }

  window.addEventListener("bv-notifications-added", ({ detail }) => {
    const items = Array.isArray(detail?.items) ? detail.items : [];
    items.filter((item) => item.type === "news").forEach(showNews);
    const registry = items.filter((item) => item.type !== "news");
    if (registry.length) queue(registry);
  });

  return { show };
})();
