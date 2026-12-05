"use strict";

/* Compiti: tutti i compiti dell'agenda in una lista sola, raggruppati per scadenza.
   I dati sono gli stessi della home (/api/events + orario): li prende da Home.snapshot()
   e si ridisegna quando la home li aggiorna (evento "bv-home-render").
   Segnare un compito come fatto passa da Home.toggleDone, così home e agenda restano allineate. */
const Homework = (() => {
  const $ = (id) => document.getElementById(id);
  const root = () => $("homework-body");
  const SVG_NS = "http://www.w3.org/2000/svg";
  const WEEKDAYS = ["Dom", "Lun", "Mar", "Mer", "Gio", "Ven", "Sab"];
  const MONTHS = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];
  const PAST_DAYS = 14;                  // compiti passati non segnati: solo le ultime due settimane
  const DONE_LIMIT = 40;

  let tab = "todo";                      // "todo" | "done"
  let subject = null;                    // filtro materia (subject_id come stringa) o null
  let requested = false;

  const element = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const svg = (tag, attrs) => {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    return node;
  };

  const today = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
  const parse = (value) => { const [y, m, d] = value.split("-").map(Number); return new Date(y, m - 1, d); };
  const days = (from, to) => Math.round((to - from) / 86400000);
  const shortDate = (d) => `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;

  // Nome della materia: prima l'etichetta dell'orario (quella scelta dall'utente), poi quella di ClasseViva
  function subjectNames(tt) {
    const names = new Map();
    for (const cell of tt?.cells || []) {
      if (cell.subject_id != null && cell.label && !names.has(String(cell.subject_id))) names.set(String(cell.subject_id), cell.label);
    }
    return (e) => names.get(String(e.subject_id)) || e.subject || "Compito";
  }

  // Gruppo di scadenza di un compito da fare, rispetto a oggi (settimane da lunedì)
  function dueGroup(offset, date, now) {
    if (offset < 0) return "past";
    if (offset === 0) return "today";
    if (offset === 1) return "tomorrow";
    const weekday = (now.getDay() + 6) % 7;
    const toSunday = 6 - weekday;
    if (offset <= toSunday) return "week";
    if (offset <= toSunday + 7) return "next";
    return "later";
  }
  const GROUPS = [
    ["today", "Oggi"], ["tomorrow", "Domani"], ["week", "Questa settimana"],
    ["next", "Settimana prossima"], ["later", "Più avanti"],
  ];

  function ring(done, total) {
    const pct = total ? Math.round(done / total * 100) : 0;
    const box = element("div", "hw-ring");
    const graphic = svg("svg", { viewBox: "0 0 40 40", "aria-hidden": "true" });
    graphic.append(
      svg("circle", { class: "hw-ring-track", cx: "20", cy: "20", r: "17" }),
      svg("circle", { class: "hw-ring-fill", cx: "20", cy: "20", r: "17", pathLength: "100", "stroke-dasharray": `${pct} 100` }),
    );
    box.append(graphic, element("span", "hw-ring-value", `${pct}%`));
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", `${done} compiti in arrivo fatti su ${total}`);
    return box;
  }

  function checkIcon() {
    const icon = svg("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "3", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" });
    icon.append(svg("path", { d: "M5 12l5 5L20 7" }));
    return icon;
  }

  function paintCheck(row, check, e, name) {
    row.classList.toggle("done", !!e.done);
    check.setAttribute("aria-checked", String(!!e.done));
    check.setAttribute("aria-label", `${e.done ? "Segna da fare" : "Segna come fatto"}: ${name}`);
  }

  function row(e, name, tt, showDate, now) {
    const item = element("li", "hw-item");
    Home.paintSubject(item, e.subject_id, tt?.subjects);

    const check = element("button", "hw-check");
    check.type = "button";
    check.setAttribute("role", "checkbox");
    check.append(checkIcon());
    paintCheck(item, check, e, name);
    check.addEventListener("click", async () => {
      const before = !!e.done;
      e.done = !before; paintCheck(item, check, e, name); e.done = before;   // risposta immediata al tocco
      const result = await Home.toggleDone(e);
      if (result === null) paintCheck(item, check, e, name);            // salvataggio fallito: torna com'era
      else {
        Analytics.feature("homework_toggle", result ? "done" : "todo");
        paintCheck(item, check, e, name);
        renderHero();
      }
    });

    const body = element("button", "hw-body");
    body.type = "button";
    const top = element("span", "hw-top");
    top.append(element("span", "hw-subject", name));
    if (showDate) {
      const date = parse(e.date);
      const offset = days(now, date);
      const label = offset === 0 ? "Oggi" : offset === 1 ? "Domani" : offset === -1 ? "Ieri" : shortDate(date);
      top.append(element("span", "hw-date", label));
    }
    body.append(top, element("span", "hw-text", e.text || "Nessuna descrizione"));
    body.addEventListener("click", () => {
      Analytics.feature("homework_open_event");
      EventSheet.showEvent(e);
    });

    item.append(check, body);
    return item;
  }

  function group(title, entries, names, tt, showDate, now) {
    const section = element("section", "hw-group");
    const heading = element("h2", "hw-group-title");
    heading.append(element("span", "", title), element("span", "hw-group-count", String(entries.length)));
    const list = element("ul", "hw-list");
    entries.forEach((e) => list.append(row(e, names(e), tt, showDate, now)));
    section.append(heading, list);
    return section;
  }

  let heroBox = null;
  function renderHero() {
    const snap = Home.snapshot();
    if (!snap || !heroBox) return;
    const now = today();
    const homework = snap.events.filter(Home.isHomework);
    const upcoming = homework.filter((e) => days(now, parse(e.date)) >= 0);
    const todo = upcoming.filter((e) => !e.done);
    const tomorrow = todo.filter((e) => days(now, parse(e.date)) === 1).length;

    const text = element("div", "hw-hero-text");
    const count = element("p", "hw-count");
    count.append(element("span", "hw-count-value", String(todo.length)), element("span", "hw-count-label", todo.length === 1 ? "compito da fare" : "compiti da fare"));
    const note = tomorrow ? `${tomorrow} per domani` : todo.length ? "Niente per domani" : "Sei in pari";
    text.append(count, element("p", "hw-hero-note", note));
    heroBox.replaceChildren(text);
    if (upcoming.length) heroBox.append(ring(upcoming.length - todo.length, upcoming.length));
    const todoTab = root().querySelector('.hw-tab[data-tab="todo"] .hw-tab-count');
    if (todoTab) todoTab.textContent = todo.length ? String(todo.length) : "";
  }

  function segmented(todoCount) {
    const bar = element("div", "hw-tabs");
    bar.setAttribute("role", "tablist");
    bar.setAttribute("aria-label", "Compiti");
    for (const [id, label] of [["todo", "Da fare"], ["done", "Fatti"]]) {
      const button = element("button", "hw-tab");
      button.type = "button";
      button.dataset.tab = id;
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", String(tab === id));
      button.append(element("span", "", label));
      if (id === "todo") button.append(element("span", "hw-tab-count", todoCount ? String(todoCount) : ""));
      button.addEventListener("click", () => {
        if (tab === id) return;
        tab = id; subject = null;
        Analytics.feature("homework_tab", id);
        render();
      });
      bar.append(button);
    }
    return bar;
  }

  function subjectChips(entries, names) {
    const seen = new Map();
    entries.forEach((e) => { const k = String(e.subject_id); if (!seen.has(k)) seen.set(k, names(e)); });
    if (seen.size < 2) return null;
    const bar = element("div", "hw-subjects");
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "Filtra per materia");
    const chip = (key, label) => {
      const button = element("button", "hw-chip", label);
      button.type = "button";
      button.setAttribute("aria-pressed", String(subject === key));
      button.addEventListener("click", () => {
        subject = subject === key || key === null ? null : key;
        Analytics.feature("homework_subject_filter", subject ? "subject" : "all");
        render();
      });
      return button;
    };
    bar.append(chip(null, "Tutte"));
    [...seen].sort((a, b) => a[1].localeCompare(b[1], "it")).forEach(([key, label]) => bar.append(chip(key, label)));
    return bar;
  }

  function empty(title, text) {
    const box = element("div", "hw-empty");
    box.append(element("p", "hw-empty-title", title), element("p", "hw-empty-text", text));
    return box;
  }

  function render() {
    const body = root();
    if (!body) return;
    const snap = Home.snapshot();
    if (!snap) {
      body.replaceChildren(createSpinner("noticeboard-loading"));
      if (!requested) { requested = true; Home.load(); }
      return;
    }
    const now = today();
    const names = subjectNames(snap.tt);
    const homework = snap.events.filter(Home.isHomework);
    const offsetOf = (e) => days(now, parse(e.date));
    const byDate = (a, b) => a.date.localeCompare(b.date);

    const todo = homework.filter((e) => !e.done && offsetOf(e) >= -PAST_DAYS).sort(byDate);
    const done = homework.filter((e) => e.done).sort((a, b) => b.date.localeCompare(a.date));
    const upcomingTodo = todo.filter((e) => offsetOf(e) >= 0);
    const pool = tab === "todo" ? todo : done;
    if (subject && !pool.some((e) => String(e.subject_id) === subject)) subject = null;
    const shown = subject ? pool.filter((e) => String(e.subject_id) === subject) : pool;

    heroBox = element("div", "hw-hero");
    const controls = element("div", "hw-controls");
    controls.append(segmented(upcomingTodo.length));
    const chips = subjectChips(pool, names);
    if (chips) controls.append(chips);
    const groups = element("div", "hw-groups");
    body.replaceChildren(heroBox, controls, groups);
    renderHero();

    if (tab === "todo") {
      const buckets = new Map(GROUPS.map(([id]) => [id, []]));
      const past = [];
      shown.forEach((e) => {
        const g = dueGroup(offsetOf(e), parse(e.date), now);
        if (g === "past") past.push(e); else buckets.get(g).push(e);
      });
      for (const [id, title] of GROUPS) {
        const entries = buckets.get(id);
        if (entries.length) groups.append(group(title, entries, names, snap.tt, id !== "today" && id !== "tomorrow", now));
      }
      if (!groups.childElementCount) {
        groups.append(subject
          ? empty("Niente da fare qui", "Per questa materia non hai compiti in arrivo.")
          : empty("Niente da fare", "Nessun compito in arrivo nell'agenda. Goditi il tempo libero."));
      }
      if (past.length) {
        // compiti già scaduti e mai segnati: chiusi di default, per non riempire la lista
        const details = element("details", "hw-past");
        const summary = element("summary", "hw-past-summary");
        summary.append(element("span", "", "Non segnati nelle ultime due settimane"), element("span", "hw-group-count", String(past.length)));
        const list = element("ul", "hw-list");
        past.reverse().forEach((e) => list.append(row(e, names(e), snap.tt, true, now)));
        details.append(summary, list);
        details.addEventListener("toggle", () => { if (details.open) Analytics.feature("homework_past_open"); });
        groups.append(details);
      }
    } else {
      const upcoming = shown.filter((e) => offsetOf(e) >= 0).reverse();
      const past = shown.filter((e) => offsetOf(e) < 0).slice(0, DONE_LIMIT);
      if (upcoming.length) groups.append(group("In arrivo", upcoming, names, snap.tt, true, now));
      if (past.length) groups.append(group("Passati", past, names, snap.tt, true, now));
      if (!groups.childElementCount) {
        groups.append(empty("Ancora nessun compito fatto", "Tocca il cerchio accanto a un compito per segnarlo come fatto."));
      }
    }
  }

  function open() {
    render();
  }

  window.addEventListener("bv-home-render", () => {
    if (!$("view-homework")?.hidden) render();
  });

  return { open };
})();
