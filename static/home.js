"use strict";

/* Home: selettore dei giorni + eventi del giorno, in due viste collegate. */
const Home = (() => {
  const SLOT = 96;                       // larghezza di una voce del selettore (px)
  const SMALL = 13 / 24;                 // scala delle voci non centrali
  const WINDOW_DAYS = 42;
  const WINDOW_SHIFT = 14;
  const INITIAL_PAST = 14;
  const WINDOW_EDGE = 7;
  const RELATIVE = ["Ieri", "Oggi", "Domani"];
  const WEEKDAYS = ["Domenica", "Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato"];
  const MONTHS = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
  const KIND = { verifica: "Verifica", interrogazione: "Interrogazione" };
  const SUBJECT_COLORS = new Set(["red", "green", "blue", "yellow", "brown", "purple", "orange", "teal", "pink"]);
  const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
  const CUSTOM_COLOR_KEY = "__custom__";
  const startDay = () => new Date().getHours() < 12 ? 0 : 1;
  const MODE_KEY = "bv_home_mode";
  const ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>';
  const ICON_PENCIL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 4 4 4"/><path d="M4 20l4-.8L19 8a2.1 2.1 0 0 0-3-3L5 16z"/></svg>';

  const SCHOOL_DAY_END = 14;             // dopo quest'ora il riepilogo passa al prossimo giorno di scuola
  let sel, panels, list, toggle, todayButton, nowBox, nowArgs = null;
  let items = [], sections = [], secDay = [], doneRefs = new Map(), eventsById = new Map();
  let windowStart = null, yearStart = null, yearEnd = null;
  let timetableData = null, homeData = null;
  let loading = false, pendingEvents = null, pendingTimetable = null, hasPendingTimetable = false;
  let loadPromise = null;
  let mode = "orario", driver = null, timer = null;
  let touching = false, glideId = 0;     // dito appoggiato / animazione del selettore in corso
  const SETTLE_MS = 120;

  const clamp = (n) => Math.max(0, Math.min(items.length - 1, n));
  const isoDate = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  // "Oggi" è la data del dispositivo, non quella dei dati: con la cache i dati possono essere di giorni fa
  const localToday = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
  const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const shiftDate = (d, days) => { const out = new Date(d); out.setDate(out.getDate() + days); return out; };
  const dayOffset = (from, to) => Math.round((Date.UTC(to.getFullYear(), to.getMonth(), to.getDate()) - Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) / 864e5);
  const dateAt = (index) => shiftDate(windowStart, index);
  const windowOffset = () => dayOffset(yearStart, windowStart);
  const lastWindowStart = () => shiftDate(yearEnd, -Math.min(WINDOW_DAYS, dayOffset(yearStart, yearEnd) + 1) + 1);

  /* ---- le due viste: come leggere/impostare la posizione ----
     p = giorno del selettore (anche frazionario). Nella vista eventi i giorni senza eventi non hanno
     sezione: sections[k] è il giorno secDay[k], e tra due sezioni p si interpola tra i loro giorni. */
  function listPos() {
    if (!sections.length) return 0;
    const st = list.scrollTop, n = sections.length;
    let k = 0;
    while (k < n - 1 && sections[k + 1].offsetTop <= st) k++;
    if (k === n - 1) return secDay[k];
    const a = sections[k].offsetTop, b = sections[k + 1].offsetTop;
    return secDay[k] + (b > a ? (st - a) / (b - a) : 0) * (secDay[k + 1] - secDay[k]);
  }
  function listSet(p) {
    if (!sections.length) return;
    p += windowOffset();
    const n = sections.length;
    let k = 0;
    while (k < n - 1 && secDay[k + 1] <= p) k++;
    if (k === n - 1 || p <= secDay[k]) { list.scrollTop = sections[k].offsetTop; return; }
    const f = (p - secDay[k]) / (secDay[k + 1] - secDay[k]);
    list.scrollTop = sections[k].offsetTop + f * (sections[k + 1].offsetTop - sections[k].offsetTop);
  }
  // a riposo su un giorno: l'elenco mostra quel giorno, o il primo successivo che ha eventi
  function listSnap(idx, smooth = false) {
    if (!sections.length) return;
    idx += windowOffset();
    const k = secDay.findIndex((d) => d >= idx);
    const top = sections[k < 0 ? sections.length - 1 : k].offsetTop;
    if (smooth) list.scrollTo({ top, behavior: "smooth" }); else list.scrollTop = top;
  }
  const panelsSet = (p) => { panels.scrollLeft = p * panels.clientWidth; };
  const views = {
    orario: { el: () => panels, get: () => panels.scrollLeft / (panels.clientWidth || 1), set: panelsSet, snap: panelsSet },
    eventi: { el: () => list, get: () => listPos() - windowOffset(), set: listSet, snap: listSnap },
  };
  const view = () => views[mode];

  /* ---- orario del giorno: [{hpos, id, name, room}] in ordine di ora ---- */
  function lessonsOf(tt, d) {
    if (!tt) return [];
    const wd = (d.getDay() + 6) % 7;                       // 0 = lunedì, come nel backend
    return tt.cells
      .filter((c) => c.weekday === wd && c.subject_id != null)
      .sort((a, b) => a.hpos - b.hpos)
      .map((c) => ({ hpos: c.hpos, id: c.subject_id, name: c.label || c.subject || "Lezione",
        room: tt.rooms_enabled && typeof c.room === "string" ? c.room : "" }));
  }

  function line(tag, cls, text) { const el = document.createElement(tag); el.className = cls; el.textContent = text; return el; }

  function colorSubject(node, subjectId, subjectConfig) {
    if (subjectId == null) {
      node.classList.add("no-subject-color");
      return;
    }
    let configuredColor = subjectConfig?.[String(subjectId)]?.color;
    // Risolve il sentinel per i colori personalizzati
    if (configuredColor === CUSTOM_COLOR_KEY) {
      configuredColor = subjectConfig?._customColors?.[CUSTOM_COLOR_KEY];
    }
    if (HEX_COLOR_RE.test(configuredColor)) {
      node.style.setProperty("--event-accent", configuredColor);   // il colore della materia è solo la barra a sinistra
      node.dataset.color = "";
    } else {
      node.dataset.color = SUBJECT_COLORS.has(configuredColor) ? configuredColor : "red";
    }
  }

  /* ---- riga di un evento: testo (apre la scheda) + checkbox se è un compito ---- */
  function eventLine(e) {
    const p = line("p", "ev", e.text || (e.manual ? ManualEvents.typeLabel(e.manual_type) : ""));
    p.tabIndex = 0; p.setAttribute("role", "button");
    const open = () => EventSheet.showEvent(e);
    p.addEventListener("click", open);
    p.addEventListener("keydown", (k) => { if (k.key === "Enter" || k.key === " ") { k.preventDefault(); open(); } });
    return p;
  }

  function paintDone(e) {
    (doneRefs.get(e.id) || []).forEach(({ row, chk }) => {
      row.classList.toggle("done", !!e.done);
      if (chk) {
        chk.setAttribute("aria-checked", String(!!e.done));
        chk.setAttribute("aria-label", `${e.done ? "Segna da fare" : "Segna come svolto"}: ${e.subject || "compito"}`);
      }
    });
  }

  // Ritorna il nuovo stato (true = svolto), o null se il salvataggio fallisce (lo stato torna com'era).
  async function toggleDone(ev) {
    const e = eventsById.get(ev.id) || ev;
    if (e.saving) return e.done;
    const want = !e.done;
    const refreshNow = () => { if (nowArgs) renderNow(...nowArgs); };   // il conteggio dei compiti da fare cambia
    e.saving = true; e.done = want; paintDone(e); refreshNow();
    try {
      const res = await api(`/api/events/${e.id}/done`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ done: want }),
      });
      if (!res.ok) throw new Error(res.status);
      return want;
    } catch (err) {
      e.done = !want; paintDone(e); refreshNow();
      if (err instanceof LoginRequired) { Sheet.close(); showLogin(err.message); }
      else {
        const status = document.getElementById("status");
        status.textContent = "Impossibile salvare. Riprova.";
        setTimeout(() => { if (status.textContent === "Impossibile salvare. Riprova.") status.textContent = ""; }, 3000);
      }
      return null;
    } finally {
      e.saving = false;
    }
  }

  const isHomework = (e) => e.manual ? e.manual_type === "compito" : !e.kind;

  function eventRow(e, compact = false) {
    const row = document.createElement("div"); row.className = "ev-row";
    if (compact) row.classList.add("ev-row-compact");
    row.append(eventLine(e));
    let chk = null;
    if (isHomework(e)) {
      chk = document.createElement("button");
      chk.type = "button"; chk.className = "chk"; chk.innerHTML = ICON_CHECK;
      chk.setAttribute("role", "checkbox");
      chk.addEventListener("click", () => toggleDone(e));
      row.append(chk);
    }
    if (e.manual) {
      const actions = document.createElement("span");
      actions.className = "manual-event-row-actions";
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "manual-event-action";
      edit.innerHTML = ICON_PENCIL;
      edit.setAttribute("aria-label", "Modifica evento manuale");
      edit.title = "Modifica evento";
      edit.addEventListener("click", () => ManualEvents.open({ event: e }));
      actions.append(edit);
      row.append(actions);
    }
    if (!doneRefs.has(e.id)) doneRefs.set(e.id, []);
    doneRefs.get(e.id).push({ row, chk });
    paintDone(e);
    return row;
  }

  const hasRow = (e) => e.text || isHomework(e) || e.manual;
  /* ---- vista orario ---- */
  function fillPanel(panel, events, lessons, subjectConfig) {
    const used = new Set();
    const addEventBadges = (heading, matching) => {
      [...new Set(matching.map((event) => event.kind).filter(Boolean))]
        .forEach((kind) => heading.append(line("span", "badge", KIND[kind] || kind)));
    };
    const makeClickable = (box, event) => {
      if (!event) return;
      box.classList.add("event-clickable");
      box.tabIndex = 0;
      box.setAttribute("role", "group");
      box.setAttribute("aria-label", `${event.subject || "Evento"}: apri i dettagli`);
      const open = () => EventSheet.showEvent(event);
      box.addEventListener("click", (click) => {
        if (click.target.closest("button, .ev")) return;
        open();
      });
      box.addEventListener("keydown", (key) => {
        if (key.target !== box || (key.key !== "Enter" && key.key !== " ")) return;
        key.preventDefault();
        open();
      });
    };
    lessons.forEach((l) => {
      const box = document.createElement("div"); box.className = "event";
      colorSubject(box, l.id, subjectConfig);
      const heading = line("h2", "", "");
      heading.append(line("span", "event-hour", `${l.hpos}°`), line("span", "event-subject", l.name));
      if (l.room) heading.append(line("span", "event-room", l.room));
      box.append(heading);
      const matching = events.filter((e) => !used.has(e) && e.subject_id === l.id);
      makeClickable(box, matching.find((e) => e.text || isHomework(e) || e.manual));
      addEventBadges(heading, matching);
      // gli eventi della materia stanno sotto la sua prima ora del giorno
      matching.forEach((e) => {
        if (used.has(e) || e.subject_id !== l.id) return;
        used.add(e);
        if (hasRow(e)) box.append(eventRow(e, true));
      });
      panel.append(box);
    });
    // eventi senza ora (giorno senza orario o materia non in orario)
    events.filter((e) => !used.has(e)).forEach((e) => {
      const box = document.createElement("div"); box.className = "event";
      colorSubject(box, e.subject_id, subjectConfig);
      const heading = line("h2", "", e.subject || "Evento");
      addEventBadges(heading, [e]);
      box.append(heading);
      makeClickable(box, e.text || isHomework(e) || e.manual ? e : null);
      if (hasRow(e)) box.append(eventRow(e, true));
      panel.append(box);
    });
    if (!panel.children.length) panel.append(line("p", "empty", "Nessun evento"));
  }

  /* ---- vista eventi: elenco verticale, con l'ora se la materia è in orario ---- */
  function fillDay(sec, d, relativeDay, events, lessons, subjectConfig) {
    if (!events.length) return false;
    const head = document.createElement("h2"); head.className = "dayhead";
    if (relativeDay >= -1 && relativeDay <= 1) {
      head.append(line("strong", "", RELATIVE[relativeDay + 1]));
    } else {
      head.append(line("strong", "", WEEKDAYS[d.getDay()]), document.createTextNode(`${d.getDate()} ${MONTHS[d.getMonth()]}`));
    }
    sec.append(head);

    const first = new Map();
    lessons.forEach((l) => { if (!first.has(l.id)) first.set(l.id, l); });
    events
      .map((e) => ({ e, l: first.get(e.subject_id) }))
      .sort((a, b) => (a.l ? a.l.hpos : 99) - (b.l ? b.l.hpos : 99))
      .forEach(({ e, l }) => {
        const card = document.createElement("div"); card.className = "evcard";
        colorSubject(card, e.subject_id, subjectConfig);
        const title = document.createElement("div"); title.className = "evtitle";
        const subject = line("h3", "", "");
        subject.append(line("span", "ev-subject-name", l ? l.name : e.subject || "Evento"));
        if (l) subject.append(line("span", "ev-hour", `${l.hpos}° ora`));
        title.append(subject);
        if (e.kind) title.append(line("span", "badge", KIND[e.kind] || e.kind));
        card.append(title);
        if (hasRow(e)) card.append(eventRow(e));
        sec.append(card);
      });
    return true;
  }

  /* ---- riepilogo "adesso": cambia con l'ora del dispositivo ----
     durante la mattina di un giorno con lezioni mostra oggi; poi il prossimo giorno di scuola
     (o il primo con eventi), con i compiti ancora da fare e le verifiche/interrogazioni. */
  function nowTarget(byDay, tt) {
    const today = localToday();
    if (new Date().getHours() < SCHOOL_DAY_END && lessonsOf(tt, today).length) return { date: today, isToday: true };
    for (let i = 1; i <= 14; i++) {
      const d = shiftDate(today, i);
      if (yearEnd && d > yearEnd) break;
      if (lessonsOf(tt, d).length || (byDay[key(d)] || []).length) return { date: d, isToday: false };
    }
    return null;
  }

  function chip(value, label, test = false) {
    const box = line("span", test ? "now-chip is-test" : "now-chip", "");
    box.append(line("strong", "", String(value)), document.createTextNode(` ${label}`));
    return box;
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  function svgEl(tag, attrs) {
    const n = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
    return n;
  }

  /* anello dei compiti svolti: quota dei compiti del giorno già segnati come fatti */
  function ring(done, total) {
    const pct = Math.round((done / total) * 100);
    const box = line("div", "now-ring", "");
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", `${done} compiti fatti su ${total}`);
    const svg = svgEl("svg", { viewBox: "0 0 40 40", "aria-hidden": "true" });
    svg.append(
      svgEl("circle", { class: "now-ring-track", cx: "20", cy: "20", r: "18" }),
      svgEl("circle", { class: "now-ring-fill", cx: "20", cy: "20", r: "18", pathLength: "100", "stroke-dasharray": `${pct} 100` }),
    );
    const text = line("span", "now-ring-text", "");
    text.append(line("span", "now-ring-value", `${pct}%`), line("span", "now-ring-label", "compiti fatti"));
    box.append(svg, text);
    return box;
  }

  function renderNow(byDay, tt) {
    if (!nowBox) return;
    nowArgs = [byDay, tt];
    const target = nowTarget(byDay, tt);
    if (!target) { nowBox.hidden = true; nowBox.replaceChildren(); return; }
    const { date, isToday } = target;
    const relative = dayOffset(localToday(), date);
    const events = byDay[key(date)] || [];
    const tests = events.filter((e) => e.kind);
    const homework = events.filter((e) => isHomework(e));
    const todo = homework.filter((e) => !e.done);
    const lessons = lessonsOf(tt, date);
    const dayName = `${WEEKDAYS[date.getDay()].toLowerCase()} ${date.getDate()} ${MONTHS[date.getMonth()]}`;

    const head = line("button", "now-head", "");
    head.type = "button";
    head.append(
      line("span", "now-kicker", isToday ? "Oggi" : relative === 1 ? "Domani" : WEEKDAYS[date.getDay()]),
      line("span", "now-date", dayName),
    );
    head.setAttribute("aria-label", `Apri ${isToday ? "oggi" : dayName} nell'agenda`);
    head.addEventListener("click", () => { Analytics.feature("home_now_open", isToday ? "today" : "next"); goToDate(key(date)); });
    const top = line("div", "now-top", "");
    top.append(head);
    if (homework.length) top.append(ring(homework.length - todo.length, homework.length));

    const chips = line("div", "now-chips", "");
    if (lessons.length) chips.append(chip(lessons.length, lessons.length === 1 ? "ora" : "ore"));
    chips.append(chip(todo.length, todo.length === 1 ? "compito da fare" : "compiti da fare"));
    if (tests.length) {
      const label = tests.every((e) => e.kind === "interrogazione")
        ? (tests.length === 1 ? "interrogazione" : "interrogazioni")
        : (tests.length === 1 ? "verifica" : "verifiche");
      chips.append(chip(tests.length, label, true));
    }

    const first = new Map();
    lessons.forEach((l) => { if (!first.has(l.id)) first.set(l.id, l); });
    const subjectName = (e) => first.get(e.subject_id)?.name || e.subject || "Evento";
    // prima le prove, poi i compiti da fare, in ordine di ora
    const queue = [...tests, ...todo]
      .sort((a, b) => (!!b.kind - !!a.kind) || ((first.get(a.subject_id)?.hpos ?? 99) - (first.get(b.subject_id)?.hpos ?? 99)));

    const stack = line("div", "now-stack", "");
    const focus = line("article", "now-focus", "");
    const lead = queue[0];
    if (lead) {
      colorSubject(focus, lead.subject_id, tt?.subjects);
      const focusTop = line("div", "now-focus-top", "");
      focusTop.append(
        line("span", "", lead.kind ? "Da preparare" : "In primo piano"),
        line("span", lead.kind ? "now-focus-kind is-test" : "now-focus-kind", lead.kind ? KIND[lead.kind] || lead.kind : "Compito"),
      );
      const foot = line("div", "now-focus-foot", "");
      const open = line("button", "pill-primary now-focus-open", "Apri");
      open.type = "button";
      open.setAttribute("aria-label", `Apri ${subjectName(lead)}`);
      open.addEventListener("click", () => { Analytics.feature("home_now_event", "focus"); EventSheet.showEvent(lead); });
      foot.append(open);
      const hour = first.get(lead.subject_id)?.hpos;
      if (hour != null) {
        const meta = line("span", "now-focus-meta", "");
        const clock = svgEl("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "aria-hidden": "true" });
        clock.append(svgEl("circle", { cx: "12", cy: "12", r: "9" }), svgEl("path", { d: "M12 7v5l3 2" }));
        meta.append(clock, document.createTextNode(`${hour}° ora`));
        foot.append(meta);
      }
      focus.append(focusTop, line("h3", "now-focus-title", subjectName(lead)));
      if (lead.text) focus.append(line("p", "now-focus-text", lead.text));
      focus.append(foot);
    } else {
      focus.classList.add("is-empty");
      focus.append(
        line("div", "now-focus-top", homework.length ? "Tutto fatto" : "Niente in programma"),
        line("h3", "now-focus-title", homework.length ? "Compiti completati" : "Nessun compito sul registro"),
      );
    }
    stack.append(focus);

    const rest = queue.slice(1);
    if (rest.length) {
      const next = line("div", "now-next", "");
      next.append(line("p", "now-next-label", "Poi"));
      rest.slice(0, 3).forEach((e) => {
        const row = line("button", "now-row", "");
        row.type = "button";
        colorSubject(row, e.subject_id, tt?.subjects);
        row.append(line("span", "now-row-subject", subjectName(e)));
        row.append(line("span", e.kind ? "now-row-kind is-test" : "now-row-kind", e.kind ? KIND[e.kind] || e.kind : "Compito"));
        row.addEventListener("click", () => { Analytics.feature("home_now_event"); EventSheet.showEvent(e); });
        next.append(row);
      });
      if (rest.length > 3) {
        const more = rest.length - 3;
        next.append(line("p", "now-more", more === 1 ? "e un'altra cosa nell'agenda" : `e altre ${more} cose nell'agenda`));
      }
      stack.append(next);
    }

    nowBox.replaceChildren(top, chips, stack);
    nowBox.hidden = false;
  }

  function paint(p) {
    items.forEach((el, i) => {
      const t = Math.max(0, 1 - Math.abs(i - p));
      el.style.transform = `scale(${SMALL + (1 - SMALL) * t})`;
      el.style.setProperty("--t", t.toFixed(3));   // colore: da --muted (lontano) a --text (al centro), vedi .day
    });
  }

  /* ---- sincronizzazione selettore ⇄ vista ----
     Regole:
     - chi viene toccato è il driver: solo lui mantiene lo snap nativo, l'altro segue senza snap;
     - lo "stop" (settle) non parte mai col dito appoggiato, solo dopo touchend + scroll fermo;
     - a riposo si riabilita prima lo snap e SOLO DOPO si scrivono le posizioni esatte
       (altrimenti il browser si "riaggancia" al target vecchio: lo scatto al rilascio);
     - i click sul giorno non usano scrollTo smooth + snap (overshoot) ma un'animazione rAF
       che muove selettore e vista nello stesso frame. */
  const scrollers = () => [sel, panels, list];
  const setSnap = (el, on) => { el.style.scrollSnapType = on ? "" : "none"; };
  const leadEl = (src) => (src === "sel" ? sel : view().el());
  const followEl = (src) => (src === "sel" ? view().el() : sel);
  const position = (src) => (src === "sel" ? sel.scrollLeft / SLOT : view().get());

  function cancelGlide() { if (glideId) { cancelAnimationFrame(glideId); glideId = 0; } }

  function arm() {                       // (ri)avvia l'attesa dello stop, mai a dito appoggiato
    clearTimeout(timer);
    if (!touching) timer = setTimeout(settle, SETTLE_MS);
  }

  function onScroll(src) {
    if (driver !== src) return;          // ignora gli scroll provocati dal follower (o dall'animazione)
    let p = position(src);
    if (src === "sel") {
      view().set(p);
    } else if (mode === "eventi") {
      const absoluteDay = listPos();
      ensureWindowForDay(absoluteDay);
      p = absoluteDay - windowOffset();
      sel.scrollLeft = p * SLOT;
    } else {
      sel.scrollLeft = p * SLOT;
    }
    paint(p);
    arm();
  }

  // A riposo sul giorno idx. writeView=false: la vista è quella che l'utente sta leggendo, non la tocco.
  function rest(idx, writeView) {
    clearTimeout(timer); cancelGlide();
    driver = null;
    scrollers().forEach((el) => setSnap(el, true));
    void sel.offsetWidth;                // applica lo snap prima di scrivere le posizioni
    sel.scrollLeft = idx * SLOT;
    if (writeView) view().snap(idx, true);
    paint(idx);
    if (idx <= WINDOW_EDGE) void shiftWindow(-1);
    else if (idx >= WINDOW_DAYS - WINDOW_EDGE - 1) void shiftWindow(1);
  }

  function settle() {                    // gesto finito e scroll fermo
    if (!driver || driver === "glide" || touching) return;
    const src = driver;
    const idx = clamp(Math.round(position(src)));
    if (src === "sel") rest(idx, true);
    else glide(idx, false);              // la vista resta dov'è, il selettore la raggiunge dolcemente
  }

  // Anima il selettore (e, se followView, anche la vista) fino al giorno `to`, un frame alla volta.
  function glide(to, followView) {
    clearTimeout(timer); cancelGlide();
    const from = sel.scrollLeft / SLOT;
    const dist = Math.abs(to - from);
    if (dist < 0.02) { rest(to, followView); return; }
    driver = "glide";
    scrollers().forEach((el) => setSnap(el, false));
    const dur = Math.min(420, 160 + 70 * Math.sqrt(dist));
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur);
      const p = from + (to - from) * (1 - Math.pow(1 - t, 3));   // easeOutCubic: arriva senza sbavature
      sel.scrollLeft = p * SLOT;
      if (followView) view().set(p);
      paint(p);
      if (t < 1) glideId = requestAnimationFrame(step);
      else { glideId = 0; rest(to, followView); }
    };
    glideId = requestAnimationFrame(step);
  }

  function take(src) {                   // chi inizia a toccare diventa il driver
    cancelGlide(); clearTimeout(timer);
    if (driver === src) return;
    driver = src;
    setSnap(leadEl(src), true);
    setSnap(followEl(src), false);
  }

  const goTo = (i) => glide(clamp(i), true);

  function applyMode(next, save = true) {
    const idx = items.length ? clamp(Math.round(sel.scrollLeft / SLOT)) : startDay();
    clearTimeout(timer); cancelGlide(); driver = null;
    scrollers().forEach((el) => setSnap(el, true));
    mode = next;
    panels.hidden = mode !== "orario";
    list.hidden = mode !== "eventi";
    toggle.dataset.mode = mode;
    toggle.querySelectorAll(".mode-option").forEach((option) => {
      option.classList.toggle("is-active", option.dataset.option === mode);
      option.setAttribute("aria-pressed", String(option.dataset.option === mode));
    });
    if (items.length) { view().snap(idx); paint(idx); }
    if (save) Analytics.feature("home_mode_switch", mode);
    if (save) { try { localStorage.setItem(MODE_KEY, mode); } catch { /* preferenza non salvata */ } }
  }

  function render(data, tt, selectedDate = null, preserveEventsScroll = false) {
    Analytics.labelEvents(data?.events);   // dati extra: testi riconosciuti come verifica/interrogazione
    const savedEventsScroll = preserveEventsScroll ? list.scrollTop : null;
    homeData = data;
    const today = localToday();
    data.today = key(today);             // anche il calendario evidenzia il giorno corretto
    yearStart = isoDate(data.start);
    yearEnd = isoDate(data.end);
    const lastStart = lastWindowStart();
    if (!windowStart || windowStart < yearStart || windowStart > lastStart) {
      windowStart = shiftDate(today, -INITIAL_PAST);
      if (windowStart < yearStart) windowStart = yearStart;
      if (windowStart > lastStart) windowStart = lastStart;
    }
    const visibleDays = Math.min(WINDOW_DAYS, dayOffset(windowStart, yearEnd) + 1);
    const byDay = {};
    eventsById = new Map();
    data.events.forEach((e) => { (byDay[e.date] ||= []).push(e); eventsById.set(e.id, e); });
    const currentSelection = items.length ? dateAt(clamp(Math.round(sel.scrollLeft / SLOT))) : shiftDate(today, startDay());
    const requestedSelection = selectedDate || currentSelection;
    let selected = requestedSelection < yearStart || requestedSelection > yearEnd
      ? shiftDate(today, startDay()) : requestedSelection;
    // Alla prima render cerca il primo giorno con lezioni, senza saltare i giorni del weekend già configurati.
    if (!items.length && !selectedDate) {
      let day = selected;
      for (let i = 0; i < 7 && lessonsOf(tt, day).length === 0; i++) day = shiftDate(day, 1);
      if (lessonsOf(tt, day).length && day <= yearEnd) selected = day;
      else {
        const wd = (selected.getDay() + 6) % 7;       // 0=lun … 6=dom
        if (wd >= 5) selected = shiftDate(selected, 7 - wd);
      }
    }
    const keep = Math.max(0, Math.min(visibleDays - 1, dayOffset(windowStart, selected)));
    sel.replaceChildren(); panels.replaceChildren(); list.replaceChildren();
    items = []; sections = []; secDay = []; doneRefs = new Map();
    for (let i = 0; i < visibleDays; i++) {
      const d = dateAt(i), relativeDay = dayOffset(today, d);
      const labels = relativeDay >= -1 && relativeDay <= 1
        ? [RELATIVE[relativeDay + 1]] : [String(d.getDate()), WEEKDAYS[d.getDay()]];

      const btn = document.createElement("button");
      btn.type = "button"; btn.className = "day";
      labels.forEach((l) => { const s = document.createElement("span"); s.textContent = l; btn.append(s); });
      btn.addEventListener("click", () => { Analytics.feature("day_select"); goTo(i); });
      sel.append(btn); items.push(btn);

      const panel = document.createElement("div");
      panel.className = "panel";
      const events = byDay[key(d)] || [], lessons = lessonsOf(tt, d);
      fillPanel(panel, events, lessons, tt?.subjects);
      panels.append(panel);

    }
    Object.keys(byDay).sort().forEach((date) => {
      const d = isoDate(date), absoluteDay = dayOffset(yearStart, d);
      const events = byDay[date], lessons = lessonsOf(tt, d);
      const sec = document.createElement("section");
      sec.className = "evday";
      fillDay(sec, d, dayOffset(today, d), events, lessons, tt?.subjects);
      list.append(sec);
      sections.push(sec);
      secDay.push(absoluteDay);
    });
    if (!sections.length) list.append(line("p", "evnone", "Nessun evento"));
    renderNow(byDay, tt);
    driver = null;
    sel.scrollLeft = keep * SLOT;
    if (savedEventsScroll === null) view().snap(keep);
    else list.scrollTop = savedEventsScroll;
    paint(keep);
    Calendar.load(data);
    window.dispatchEvent(new CustomEvent("bv-home-render"));   // la sezione Compiti si ridisegna con gli stessi dati
  }

  function ensureWindowForDay(absoluteDay) {
    if (!homeData || !yearStart || !yearEnd) return;
    const boundedDay = Math.max(0, Math.min(dayOffset(yearStart, yearEnd), Math.round(absoluteDay)));
    const date = shiftDate(yearStart, boundedDay);
    const visibleDays = Math.min(WINDOW_DAYS, dayOffset(windowStart, yearEnd) + 1);
    if (date >= windowStart && date <= dateAt(visibleDays - 1)) return;

    let nextStart = shiftDate(date, -Math.floor(WINDOW_DAYS / 2));
    if (nextStart < yearStart) nextStart = yearStart;
    const lastStart = lastWindowStart();
    if (nextStart > lastStart) nextStart = lastStart;
    if (nextStart.getTime() === windowStart.getTime()) return;

    windowStart = nextStart;
    render(homeData, timetableData, date, true);
    driver = "view";
    setSnap(list, true);
    setSnap(sel, false);
  }

  function shiftWindow(direction) {
    if (!items.length || !windowStart) return;
    let nextStart = shiftDate(windowStart, direction * WINDOW_SHIFT);
    if (nextStart < yearStart) nextStart = yearStart;
    const lastStart = lastWindowStart();
    if (nextStart > lastStart) nextStart = lastStart;
    if (nextStart.getTime() === windowStart.getTime()) return;

    const selected = dateAt(clamp(Math.round(sel.scrollLeft / SLOT)));
    windowStart = nextStart;
    render(homeData, timetableData, selected, true);
    document.getElementById("status").textContent = "";
  }

  function goToToday() {
    if (!homeData) return;
    const today = localToday();
    ensureWindowForDay(dayOffset(yearStart, today));
    const index = clamp(dayOffset(windowStart, today));
    goTo(index);
  }

  function goToDate(value) {
    if (!homeData || !yearStart || !yearEnd || typeof value !== "string") return;
    const date = isoDate(value);
    if (Number.isNaN(date.getTime()) || key(date) !== value) return;
    const boundedDay = Math.max(0, Math.min(dayOffset(yearStart, yearEnd), dayOffset(yearStart, date)));
    ensureWindowForDay(boundedDay);
    goTo(clamp(dayOffset(windowStart, shiftDate(yearStart, boundedDay))));
  }

  async function openEventById(id) {
    if (!eventsById.has(id)) await load();
    const event = eventsById.get(id);
    if (!event) return false;
    EventSheet.showEvent(event);
    return true;
  }

  async function load() {
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
    const status = document.getElementById("status");
    if (!items.length) status.replaceChildren(createSpinner("", "span"));   // agli aggiornamenti successivi niente lampeggio
    loading = true;
    pendingEvents = null; pendingTimetable = null; hasPendingTimetable = false;
    const selected = items.length ? dateAt(clamp(Math.round(sel.scrollLeft / SLOT))) : null;
    try {
      const [res, ttRes] = await Promise.all([
        api("/api/events"), api("/api/timetable"),
      ]);
      if (!res.ok) throw new Error(res.status);
      // orario non disponibile (404 o errore): la home mostra comunque gli eventi
      timetableData = hasPendingTimetable ? pendingTimetable : ttRes.ok ? await ttRes.json() : null;
      const data = pendingEvents || await res.json();
      loading = false;
      render(data, timetableData, selected);
      status.textContent = "";
    } catch (e) {
      loading = false;
      if (e instanceof LoginRequired) showLogin(e.message);
      else status.textContent = "Impossibile caricare gli eventi. Riprova tra poco.";
    }
    })();
    try {
      await loadPromise;
    } finally {
      loadPromise = null;
    }
  }

  window.addEventListener("bv-api-cache-update", ({ detail }) => {
    if (detail.path === "/api/events") {
      if (loading) { pendingEvents = detail.data; return; }
      const selected = items.length ? dateAt(clamp(Math.round(sel.scrollLeft / SLOT))) : null;
      render(detail.data, timetableData, selected);
      document.getElementById("status").textContent = "";
    } else if (detail.path === "/api/timetable") {
      if (loading) { pendingTimetable = detail.data; hasPendingTimetable = true; return; }
      timetableData = detail.data;
      if (homeData) {
        const selected = items.length ? dateAt(clamp(Math.round(sel.scrollLeft / SLOT))) : null;
        render(homeData, timetableData, selected);
      }
      document.getElementById("status").textContent = "";
    }
  });

  window.addEventListener("bv-api-cache-error", ({ detail }) => {
    if (detail.path === "/api/events" || detail.path === "/api/timetable") {
      document.getElementById("status").textContent = "Dati salvati mostrati; impossibile aggiornarli dal server.";
    }
  });

  function init() {
    sel = document.getElementById("days");
    panels = document.getElementById("panels");
    list = document.getElementById("evlist");
    toggle = document.getElementById("mode-toggle");
    todayButton = document.getElementById("today-button");
    nowBox = document.getElementById("home-now");

    for (const [el, src] of [[sel, "sel"], [panels, "view"], [list, "view"]]) {
      el.addEventListener("scroll", () => { if (src === "sel" || el === view().el()) onScroll(src); }, { passive: true });
      el.addEventListener("touchstart", () => { touching = true; take(src); }, { passive: true });
      el.addEventListener("wheel", () => { take(src); arm(); }, { passive: true });
    }
    // con lo scroll nativo i pointer event vengono cancellati: per la fine del gesto servono i touch event
    const lift = (e) => { if (e.touches.length === 0) { touching = false; arm(); } };
    window.addEventListener("touchend", lift, { passive: true });
    window.addEventListener("touchcancel", lift, { passive: true });
    toggle.querySelectorAll(".mode-option").forEach((option) => {
      option.addEventListener("click", () => applyMode(option.dataset.option));
    });
    todayButton.addEventListener("click", () => {
      Analytics.feature("today_button");
      goToToday();
      Calendar.goToToday();
    });
    window.addEventListener("resize", () => { if (items.length) view().snap(Math.round(sel.scrollLeft / SLOT)); });

    let saved = null;
    try { saved = localStorage.getItem(MODE_KEY); } catch { /* storage non disponibile */ }
    applyMode(saved === "eventi" ? "eventi" : "orario", false);
  }

  document.addEventListener("DOMContentLoaded", init);
  // Dati già caricati (eventi + orario) per la sezione Compiti; null finché la home non li ha
  const snapshot = () => homeData ? { events: homeData.events, tt: timetableData } : null;

  return { load, isHomework, toggleDone, goToToday, goToDate, openEventById, snapshot, paintSubject: colorSubject };
})();
