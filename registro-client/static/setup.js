"use strict";

/* Setup iniziale obbligatorio (utente senza orario salvato per l'anno in corso).
   Passi: 1 materie -> 2 orario -> 3 tema (Theme.controls, salvato alla fine).
   Tutto è precompilato con la proposta del backend (GET /api/setup/timetable);
   il server rivalida ogni cosa. Testi sempre con textContent, mai innerHTML. */
const Setup = (() => {
  const DAYS = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"];
  const NONE = "";                       // valore di "Nessuna lezione"
  const COLORS = [
    ["red", "Rosso", "#A8342B"], ["green", "Verde", "#399456"],
    ["blue", "Blu", "#3478B9"], ["yellow", "Giallo", "#B69A31"],
    ["brown", "Marrone", "#93653D"], ["purple", "Viola", "#8854AA"],
    ["orange", "Arancione", "#C16C2C"], ["teal", "Turchese", "#2D898B"],
    ["pink", "Rosa", "#A44D70"],
  ];
  const HEX_RE = /^#[0-9a-fA-F]{6}$/;   // colore personalizzato: salvato direttamente come hex
  const SVG = "http://www.w3.org/2000/svg";
  const ICONS = {
    left: "M19 12H5M11 6l-6 6 6 6",
    right: "M5 12h14M13 6l6 6-6 6",
    down: "M6 9l6 6 6-6",
    check: "M5 12.5l4.5 4.5L19 7.5",
    info: "M12 8h.01M11 12h1v4h1M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
  };

  let data = null;                       // proposta del backend
  let savedConfiguration = null;
  let subjects = [];                     // [{id, name, short, lab, teachers}]
  let config = {};                       // id -> {name, lab, color}
  let picks = {};                        // "wd-h" -> "" | "<id>" | "<id>:lab"
  let flagged = new Set();               // celle incerte (status != ok): mostrate con "?"
  let roomsEnabled = false;              // la classe cambia aula a ogni ora
  let rooms = {};                        // "wd-h" -> aula ("108", "Lab info 4")
  const ROOM_MAX = 40, ROOM_SUGGESTIONS = 8;
  let step = 1;
  let selectedDay = 1;
  let dayCounts = {};
  let onDone = () => {};
  let mode = "initial";                 // initial, subjects, timetable
  let dirty = false;
  const editedNames = new Set();         // materie rinominate a mano in questa sessione (per l'analitica)
  let trackedStep = null;
  let proposalUpdate = null, proposalRevision = 0;
  let timetableUpdate = null, timetableRevision = 0;

  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const icon = (name) => {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");

    // FISSA LE DIMENSIONI DI BASE DELL'ICONA
    svg.setAttribute("width", "24");
    svg.setAttribute("height", "24");

    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    const p = document.createElementNS(SVG, "path");
    p.setAttribute("d", ICONS[name]);
    svg.append(p);
    return svg;
};

  const button = (cls, label, onClick, ...children) => {
    const b = el("button", cls); b.type = "button";
    if (label) b.setAttribute("aria-label", label);
    children.forEach((c) => b.append(c));
    b.addEventListener("click", onClick);
    return b;
  };
  const errorBox = () => { const p = el("p", "error"); p.id = "setup-error"; p.hidden = true; p.setAttribute("role", "alert"); return p; };
  const cellKey = (wd, h) => `${wd}-${h}`;
  const nameOf = (s) => (config[s.id].name || "").trim() || s.short || s.name;
  const labName = (s) => `Lab ${nameOf(s).toLowerCase()}`;
  const cleanRoom = (value) => (value || "").replace(/\s+/g, " ").trim();
  const subjectColor = (value) => {
    if (!value) return "#6ea8ff";
    if (HEX_RE.test(value)) return value;
    const found = COLORS.find(([key]) => key === value);
    return found?.[2] || "#6ea8ff";
  };

  /* ---------- Avvio ---------- */
  function start(_name, done) {
    onDone = done;
    mode = "initial";
    step = -1;
    data = null;
    savedConfiguration = null;
    dirty = false;
    render();
    loadProposal().then(() => {
      if (mode !== "initial") return;
      initializeDayCounts();
      selectedDay = data.days[0] ?? 1;
      step = 1;
      render();
    }).catch((error) => {
      if (error instanceof LoginRequired) return showLogin(error.message);
      step = 0;
      render();
    });
  }

  function initializeDayCounts() {
    dayCounts = {};
    data.days.forEach((wd) => {
      const last = data.cells
        .filter((cell) => cell.weekday === wd)
        .reduce((max, cell) => cell.subject_id != null || cell.status !== "empty" ? Math.max(max, cell.hpos) : max, 0);
      dayCounts[wd] = last;
    });
  }

  async function loadSavedConfiguration(done) {
    onDone = done;
    step = -1;
    dirty = false;
    render();
    try {
      await loadProposal();
      const savedRevision = timetableRevision;
      const res = await api("/api/timetable");
      if (!res.ok) throw new Error("Impossibile leggere l'orario salvato.");
      savedConfiguration = savedRevision === timetableRevision ? await res.json() : timetableUpdate;
      applySavedConfiguration(savedConfiguration);
      initializeDayCounts();
      return true;
    } catch (error) {
      if (error instanceof LoginRequired) return showLogin(error.message);
      const root = $("setup-body");
      const content = el("div", "ob-body");
      content.append(el("p", "error", error.message || "Impossibile caricare l'orario."));
      renderShell(root, content, navBar(done, "Torna alle impostazioni", done));
      return false;
    }
  }

  function applySavedConfiguration(saved) {
    roomsEnabled = !!saved.rooms_enabled;
    const savedSubjects = saved.subjects || {};
    subjects.forEach((s) => {
      const current = savedSubjects[String(s.id)] || {};
      config[s.id] = {
        name: current.name || saved.names?.[String(s.id)] || s.short || s.name,
        lab: !!current.lab,
        color: current.color || "",
      };
    });

    const savedCells = new Map((saved.cells || []).map((c) => [cellKey(c.weekday, c.hpos), c]));
    const days = [...new Set([...data.days, ...(saved.cells || []).map((c) => c.weekday)])].sort((a, b) => a - b);
    const slots = Math.max(data.slots, ...(saved.cells || []).map((c) => c.hpos), 1);
    const proposed = new Map(data.cells.map((c) => [cellKey(c.weekday, c.hpos), c]));
    data.days = days;
    data.slots = slots;
    data.cells = days.flatMap((wd) => Array.from({ length: slots }, (_, i) => {
      const h = i + 1, k = cellKey(wd, h);
      const cell = proposed.get(k) || { weekday: wd, hpos: h, candidates: [], status: "empty" };
      const current = savedCells.get(k);
      return { ...cell, subject_id: current?.subject_id ?? null, subject: current?.subject ?? null, lab: !!current?.lab,
        room: current?.room || "" };
    }));
    picks = {};
    rooms = {};
    data.cells.forEach((c) => {
      const k = cellKey(c.weekday, c.hpos);
      picks[k] = c.subject_id == null ? NONE : `${c.subject_id}${c.lab ? ":lab" : ""}`;
      if (c.room) rooms[k] = c.room;
    });
    flagged = new Set();
  }

  async function editSubjects(done) {
    mode = "subjects";
    if (await loadSavedConfiguration(done)) {
      step = 1;
      render();
    }
  }

  async function editTimetable(done) {
    mode = "timetable";
    if (await loadSavedConfiguration(done)) {
      step = 2;
      selectedDay = data.days[0] ?? 1;
      render();
    }
  }

  async function loadProposal() {
    const revision = proposalRevision;
    const res = await api("/api/setup/timetable");
    if (!res.ok) throw new Error(res.status);
    data = revision === proposalRevision ? await res.json() : proposalUpdate;
    subjects = data.subjects;
    config = {};
    subjects.forEach((s, index) => {
      config[s.id] = { name: s.short || s.name, lab: !!s.lab, color: COLORS[index % COLORS.length][0] };
    });
    picks = {};
    rooms = {};
    roomsEnabled = false;
    flagged = new Set();
    data.cells.forEach((c) => {
      const k = cellKey(c.weekday, c.hpos);
      picks[k] = c.subject_id == null ? NONE : String(c.subject_id) + (c.lab ? ":lab" : "");
      if (c.status !== "ok") flagged.add(k);
    });
    initializeDayCounts();
  }

  /* ---------- Rendering ---------- */
  function render() {
    const root = $("setup-body");
    root.replaceChildren();
    if (step >= 0 && `${mode}_${step}` !== trackedStep) {
      trackedStep = `${mode}_${step}`;
      Analytics.screen(`setup_${trackedStep}`);
    }
    window.scrollTo(0, 0);
    if (step === -1) {
      renderShell(root, el("p", "setup-status", "Carico la configurazione…"));
      return;
    }
    if (step === 0) {
      const content = el("div", "ob-body");
      const err = errorBox();
      err.textContent = "Non riesco a leggere le materie e le lezioni da ClasseViva. Riprova tra poco.";
      err.hidden = false;
      const retry = button("setup-retry", null, () => {
        step = -1;
        render();
        loadProposal().then(() => {
          initializeDayCounts();
          selectedDay = data.days[0] ?? 1;
          step = 1;
          render();
        }).catch((error) => {
          if (error instanceof LoginRequired) return showLogin(error.message);
          step = 0;
          render();
        });
      }, el("span", null, "Riprova"));
      content.append(err, retry);
      renderShell(root, content);
      return;
    }

    const content = el("div", "ob-body");
    const footer = navBar(
      () => {
        if (mode === "initial" && step === 1) return logout();
        if (mode !== "initial" && step === 1) return onDone();
        if (mode === "timetable" && step === 2) return onDone();
        step--;
        render();
      },
      mode === "subjects" ? "Salva" : mode === "timetable" ? "Salva" : step === 3 ? "Termina" : "Continua",
      mode === "subjects" ? saveSubjects
        : mode === "timetable" ? save
          : step === 3 ? save
            : () => { step++; render(); },
    );
    if (step === 1) renderSubjects(content);
    else if (step === 2) renderDay(content);
    else renderTheme(content);
    renderShell(root, content, footer);
  }

  function renderShell(root, content, footer = null) {
    const shell = el("div", "setup-screen");
    const header = el("header", "ob-head");
    const top = el("div", "ob-top");
    const logo = el("span", "setup-logo");
    const mark = document.createElementNS(SVG, "svg");
    mark.setAttribute("viewBox", "0 0 24 24");
    mark.setAttribute("aria-hidden", "true");
    const shape = document.createElementNS(SVG, "path");
    shape.setAttribute("d", "M6 4h7a4 4 0 0 1 1.6 7.67A4.5 4.5 0 0 1 13.5 20H6z");
    shape.setAttribute("fill", "#c4251c");
    const tick = document.createElementNS(SVG, "path");
    tick.setAttribute("d", "m9 12.5 2 2 4-4.5");
    tick.setAttribute("fill", "none");
    tick.setAttribute("stroke", "#fff");
    tick.setAttribute("stroke-width", "2.2");
    tick.setAttribute("stroke-linecap", "round");
    tick.setAttribute("stroke-linejoin", "round");
    mark.append(shape, tick);
    logo.append(mark);
    top.append(logo, el("b", null, "Configurazione"));
    if (step >= 1 && step <= 3) top.append(el("span", "ob-count", `${step} di 3`));
    header.append(top);
    if (step >= 1 && step <= 3) {
      const titles = [
        ["Le tue materie", "Rinominale, segna quelle con il laboratorio e scegli un colore."],
        ["Il tuo orario", "Controlla le materie di ogni ora. Ogni giorno può avere un numero di ore diverso."],
        ["Scegli il tema", "Personalizza l'aspetto di RegistroPlus."],
      ];
      const [title, subtitle] = titles[step - 1];
      header.append(el("h1", null, title), el("p", null, subtitle));
      const progress = el("div", "ob-steps");
      progress.setAttribute("aria-hidden", "true");
      for (let i = 0; i < 3; i++) {
        const segment = el("i");
        segment.classList.toggle("on", i < step);
        progress.append(segment);
      }
      header.append(progress);
    } else {
      header.append(el("h1", null, mode === "initial" ? "Prepariamo RegistroPlus" : "Modifica l'orario"));
    }
    shell.append(header, content);
    if (footer) shell.append(footer);
    root.append(shell);
  }

  function renderSubjects(root) {
    const note = el("div", "setup-note");
    note.append(icon("info"));
    const noteText = el("p");
    noteText.append("Abbiamo trovato ", el("b", null, `${subjects.length} materie`),
      " nel registro. Usa nomi brevi che riconosci al volo; tocca il colore per cambiarlo.");
    note.append(noteText);
    root.append(note);

    if (!subjects.length) {
      root.append(el("p", "setup-empty", "Non sono state trovate materie nel registro."));
      return;
    }

    subjects.forEach((s, index) => {
      const card = el("article", "subject-card");
      card.style.setProperty("--subject-color", subjectColor(config[s.id].color));
      card.classList.toggle("is-open", index === 0);

      const row = el("div", "subject-card-row");
      const colorButton = button("subject-initials", `Scegli il colore per ${nameOf(s)}`, () => {
        const opening = !card.classList.contains("is-open");
        root.querySelectorAll(".subject-card.is-open").forEach((other) => {
          other.classList.remove("is-open");
          other.querySelector(".subject-initials").setAttribute("aria-expanded", "false");
        });
        card.classList.toggle("is-open", opening);
        colorButton.setAttribute("aria-expanded", String(opening));
      }, el("span", null, (nameOf(s).trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("") || "?").toUpperCase()));
      colorButton.setAttribute("aria-expanded", String(index === 0));

      const field = el("div", "subject-name-field");
      const name = el("input", "subject-name");
      name.type = "text";
      name.maxLength = 1000;
      name.value = config[s.id].name;
      name.autocomplete = "off";
      name.spellcheck = false;
      name.setAttribute("aria-label", `Nome per ${s.name}`);
      name.title = s.name;
      const registryHint = el("small", null, `Dal registro: ${s.name}`);
      // Un nome svuotato non viene salvato (al server torna il nome del registro):
      // avviso subito l'utente, altrimenti la modifica sembra ignorata in silenzio.
      const updateNameHint = () => {
        const empty = !name.value.trim();
        registryHint.textContent = empty
          ? "Campo vuoto: verrà usato il nome del registro."
          : `Dal registro: ${s.name}`;
        registryHint.classList.toggle("is-empty", empty);
      };
      name.addEventListener("input", () => {
        editedNames.add(s.id);
        config[s.id].name = name.value;
        colorButton.firstChild.textContent = (nameOf(s).trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("") || "?").toUpperCase();
        colorButton.setAttribute("aria-label", `Scegli il colore per ${nameOf(s)}`);
        lab.setAttribute("aria-label", `Laboratorio per ${nameOf(s)}`);
        palette.setAttribute("aria-label", `Colore di ${nameOf(s)}`);
        updateNameHint();
        dirty = true;
      });
      field.append(name, registryHint);
      updateNameHint();

      const lab = button("lab-switch", `Laboratorio per ${nameOf(s)}`, () => {
        config[s.id].lab = !config[s.id].lab;
        Analytics.feature("subject_lab_toggle", config[s.id].lab ? "on" : "off");
        lab.setAttribute("aria-checked", String(config[s.id].lab));
        dirty = true;
      });
      lab.setAttribute("role", "switch");
      lab.setAttribute("aria-checked", String(config[s.id].lab));
      lab.append(el("span", "lab-track"), el("span", null, "Lab"));
      row.append(colorButton, field, lab);
      card.append(row);

      const palette = el("div", "subject-palette");
      palette.setAttribute("role", "radiogroup");
      palette.setAttribute("aria-label", `Colore di ${nameOf(s)}`);
      COLORS.forEach(([value, label, sample]) => {
        const swatch = button("subject-swatch", label, () => {
          Analytics.feature("subject_color_changed", String(value));
          config[s.id].color = value;
          card.style.setProperty("--subject-color", sample);
          palette.querySelectorAll('[role="radio"]').forEach((option) => {
            option.setAttribute("aria-checked", String(option === swatch));
          });
          dirty = true;
        }, icon("check"));
        swatch.setAttribute("role", "radio");
        swatch.setAttribute("aria-checked", String(config[s.id].color === value));
        swatch.style.setProperty("--swatch-color", sample);
        palette.append(swatch);
      });
      // Bottone colore personalizzato: tondo, sfondo arcobaleno sfumato, icona goccia
      const customBtn = button("subject-swatch subject-swatch-custom", "Scegli un colore personalizzato", () => {
        openColorPicker(s.id, card, palette, customBtn);
      });
      customBtn.setAttribute("role", "radio");
      const hasCustom = HEX_RE.test(config[s.id].color || "");
      customBtn.setAttribute("aria-checked", String(hasCustom));
      if (hasCustom) customBtn.style.setProperty("--swatch-color", config[s.id].color);
      palette.append(customBtn);
      card.append(palette);
      root.append(card);
    });
  }

  /* ---------- Color picker custom ---------- */
  let cpState = { active: false, subjectId: null, card: null, palette: null, px: 140, py: 70, trigger: null, onKey: null };

  function openColorPicker(subjectId, card, palette, trigger) {
    if (cpState.active) closeColorPicker();
    cpState = { active: true, subjectId, card, palette, px: 140, py: 70, trigger: trigger || null, onKey: null };
    const backdrop = document.createElement("div");
    backdrop.className = "color-picker-backdrop";
    backdrop.id = "color-picker-backdrop";
    const container = document.createElement("div");
    container.className = "color-picker-container";
    // Dialog vero: ruolo ARIA con etichetta dal titolo; si chiude anche con Esc
    // o click sul backdrop, come il selettore materia.
    container.setAttribute("role", "dialog");
    container.setAttribute("aria-modal", "true");
    const title = document.createElement("h2");
    title.id = "color-picker-title";
    title.textContent = `Colore per ${nameOf(subjects.find((s) => s.id === subjectId))}`;
    container.setAttribute("aria-labelledby", title.id);
    container.append(title);
    const canvasWrap = document.createElement("div");
    canvasWrap.className = "color-picker-canvas-wrap";
    const canvas = document.createElement("canvas");
    canvas.className = "color-picker-canvas";
    canvas.width = 280;
    canvas.height = 280;
    // Il canvas non è focusabile di serie: senza tabindex il focus iniziale non
    // atterrava da nessuna parte e da tastiera non c'era modo di scegliere un colore.
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-label", "Area di scelta del colore: frecce per muovere il punto, Invio per applicare, Esc per annullare");
    canvasWrap.append(canvas);
    container.append(canvasWrap);
    const indicator = document.createElement("div");
    indicator.className = "color-picker-indicator";
    container.append(indicator);
    const hexDisplay = document.createElement("div");
    hexDisplay.className = "color-picker-hex";
    container.append(hexDisplay);
    const actions = document.createElement("div");
    actions.className = "color-picker-actions";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "color-picker-btn-cancel";
    cancelBtn.textContent = "Annulla";
    cancelBtn.addEventListener("click", () => closeColorPicker());
    const applyBtn = document.createElement("button");
    applyBtn.type = "button";
    applyBtn.className = "color-picker-btn-apply";
    applyBtn.textContent = "Applica";
    applyBtn.disabled = true;
    applyBtn.addEventListener("click", () => {
      const color = cpState.currentHex;
      if (!color) return;
      Analytics.feature("subject_color_changed", "custom");   // mai l'esadecimale: sarebbe un'impronta
      config[subjectId].color = color;   // hex diretto: il backend lo accetta come colore valido
      card.style.setProperty("--subject-color", color);
      const customSwatch = cpState.palette.querySelector(".subject-swatch-custom");
      if (customSwatch) {
        customSwatch.setAttribute("aria-checked", "true");
        customSwatch.style.setProperty("--swatch-color", color);
      }
      cpState.palette.querySelectorAll('[role="radio"]').forEach((opt) => {
        if (opt !== customSwatch) opt.setAttribute("aria-checked", "false");
      });
      dirty = true;
      closeColorPicker();
    });
    actions.append(cancelBtn, applyBtn);
    container.append(actions);
    backdrop.append(container);
    document.body.append(backdrop);
    // Chiusura da tastiera (Esc) e click sul backdrop (fuori dal contenitore)
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); closeColorPicker(); } };
    cpState.onKey = onKey;
    document.addEventListener("keydown", onKey, true);
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeColorPicker(); });
    let painting = false;
    let rafPending = false;
    drawGradient(canvas);
    renderFrame();

    function getCanvasColor(e) {
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      let clientX, clientY;
      if (e.touches) { clientX = e.touches[0].clientX; clientY = e.touches[0].clientY; }
      else { clientX = e.clientX; clientY = e.clientY; }
      const x = Math.max(0, Math.min(canvas.width - 1, Math.round((clientX - rect.left) * scaleX)));
      const y = Math.max(0, Math.min(canvas.height - 1, Math.round((clientY - rect.top) * scaleY)));
      return { x, y };
    }

    function renderFrame() {
      rafPending = false;
      drawGradient(canvas);
      const ctx = canvas.getContext("2d");
      const px = Math.max(0, Math.min(canvas.width - 1, cpState.px));
      const py = Math.max(0, Math.min(canvas.height - 1, cpState.py));
      const pixel = ctx.getImageData(px, py, 1, 1).data;
      const hex = rgbToHex(pixel[0], pixel[1], pixel[2]);
      cpState.currentHex = hex;
      indicator.style.backgroundColor = hex;
      hexDisplay.textContent = hex.toUpperCase();
      applyBtn.disabled = false;
      drawDot(canvas, px, py);
    }

    function pick(e) {
      e.preventDefault();
      const { x, y } = getCanvasColor(e);
      cpState.px = x;
      cpState.py = y;
      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(renderFrame);
      }
    }
    // Listener click sul canvas
    let usePointer = true;
    function onPointerDown(e) {
      e.preventDefault();
      painting = true;
      usePointer = e.pointerType !== 'touch';
      pick(e);
    }
    function onTouchStart(e) {
      painting = true;
      usePointer = false;
      pick(e);
    }
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("touchstart", onTouchStart, { passive: false });
    document.addEventListener("pointermove", (e) => { if (painting && usePointer) pick(e); });
    document.addEventListener("pointerup", () => { painting = false; });
    document.addEventListener("pointercancel", () => { painting = false; });
    canvas.addEventListener("touchmove", (e) => { if (painting && !usePointer) pick(e); }, { passive: false });
    canvas.addEventListener("touchend", () => { painting = false; });
    // Da tastiera: le frecce muovono il punto di scelta (Shift = passi grandi),
    // Invio/Spazio applicano il colore corrente.
    canvas.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); applyBtn.click(); return; }
      const step = e.shiftKey ? 28 : 6;
      let { px, py } = cpState;
      if (e.key === "ArrowLeft") px -= step;
      else if (e.key === "ArrowRight") px += step;
      else if (e.key === "ArrowUp") py -= step;
      else if (e.key === "ArrowDown") py += step;
      else return;
      e.preventDefault();
      cpState.px = Math.max(0, Math.min(canvas.width - 1, px));
      cpState.py = Math.max(0, Math.min(canvas.height - 1, py));
      renderFrame();
    });
    requestAnimationFrame(() => canvas.focus({ preventScroll: true }));
  }

  function closeColorPicker() {
    const backdrop = document.getElementById("color-picker-backdrop");
    if (backdrop) backdrop.remove();
    if (cpState.onKey) document.removeEventListener("keydown", cpState.onKey, true);
    // Il focus torna al pulsante che ha aperto il picker (se ancora nel DOM)
    if (cpState.trigger && document.contains(cpState.trigger)) cpState.trigger.focus({ preventScroll: true });
    cpState = { active: false, subjectId: null, card: null, palette: null };
  }

  function drawDot(canvas, x, y) {
    const ctx = canvas.getContext("2d");
    ctx.save();
    // cerchietto: alone bianco + bordo scuro interno
    ctx.shadowColor = "rgba(0,0,0,.45)";
    ctx.shadowBlur = 4;
    ctx.beginPath();
    ctx.arc(x, y, 10, 0, Math.PI * 2);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(0,0,0,.55)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  function drawGradient(canvas) {
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    const gradient = ctx.createLinearGradient(0, 0, w, 0);
    gradient.addColorStop(0.00, "#ff0000");
    gradient.addColorStop(0.17, "#ff8800");
    gradient.addColorStop(0.33, "#ffff00");
    gradient.addColorStop(0.50, "#00ff00");
    gradient.addColorStop(0.67, "#0088ff");
    gradient.addColorStop(0.83, "#8800ff");
    gradient.addColorStop(1.00, "#ff0000");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    const whiteGrad = ctx.createLinearGradient(0, 0, 0, h * 0.5);
    whiteGrad.addColorStop(0, "rgba(255,255,255,1)");
    whiteGrad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = whiteGrad;
    ctx.fillRect(0, 0, w, h * 0.5);
    const blackGrad = ctx.createLinearGradient(0, h * 0.5, 0, h);
    blackGrad.addColorStop(0, "rgba(0,0,0,0)");
    blackGrad.addColorStop(1, "rgba(0,0,0,1)");
    ctx.fillStyle = blackGrad;
    ctx.fillRect(0, h * 0.5, w, h * 0.5);
  }

  function rgbToHex(r, g, b) {
    return "#" + [r, g, b].map((c) => {
      const hex = Math.max(0, Math.min(255, Math.round(c))).toString(16);
      return hex.length === 1 ? "0" + hex : hex;
    }).join("");
  }

  // Scelte possibili per un'ora: {probable, rest} con elementi {value, text, color}
  function choicesFor(wd, h) {
    const cell = data.cells.find((c) => c.weekday === wd && c.hpos === h);
    const cand = cell ? cell.candidates : [];
    const entries = (s) => [{ value: String(s.id), text: nameOf(s), color: config[s.id].color }]
      .concat(config[s.id].lab ? [{ value: `${s.id}:lab`, text: labName(s), color: config[s.id].color }] : []);
    const probable = subjects.filter((s) => cand.includes(s.id));
    // l'ordine delle probabili è quello dei candidati del server (dalla più alla meno probabile)
    probable.sort((a, b) => cand.indexOf(a.id) - cand.indexOf(b.id));
    const rest = subjects.filter((s) => !cand.includes(s.id));
    return { probable: probable.flatMap(entries), rest: rest.flatMap(entries) };
  }

  function labelFor(value) {
    if (value === NONE) return "Nessuna lezione";
    const lab = value.endsWith(":lab");
    const subject = subjects.find((s) => s.id === Number(lab ? value.slice(0, -4) : value));
    return subject ? (lab ? labName(subject) : nameOf(subject)) : "Nessuna lezione";
  }

  // Selettore custom (al posto della <select> di sistema): le materie più probabili sono in evidenza.
  // Scegliere una voce, anche quella già selezionata, conferma l'ora e toglie "Da verificare".
  function openPicker(wd, h, current, onPick, onCancel) {
    const { probable, rest } = choicesFor(wd, h);
    const key = cellKey(wd, h);
    const backdrop = el("div", "setup-picker-backdrop");
    const panel = el("div", "setup-picker");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-label", `${DAYS[wd]}, ${h}ª ora`);
    const head = el("div", "setup-picker-head");
    head.append(el("b", null, `${DAYS[wd]} · ${h}ª ora`));
    if (flagged.has(key)) head.append(el("span", "setup-hour-warning", "Da verificare"));
    const list = el("div", "setup-picker-list");
    let closed = false;

    const close = (cancelled) => {
      if (closed) return;
      closed = true;
      document.removeEventListener("keydown", onKey, true);
      backdrop.remove();
      if (cancelled) onCancel();
    };
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(true); } };
    document.addEventListener("keydown", onKey, true);

    const option = (value, text, color, isProbable) => {
      const chosen = value === current;
      const b = button("setup-pick-option", null, () => { close(false); onPick(value); },
        el("span", "setup-pick-dot"), el("span", "setup-pick-name", text));
      b.style.setProperty("--subject-color", subjectColor(color));
      b.classList.toggle("is-probable", isProbable);
      b.classList.toggle("is-current", chosen);
      b.setAttribute("role", "option");
      b.setAttribute("aria-selected", String(chosen));
      if (isProbable) b.append(el("span", "setup-pick-badge", "Probabile"));
      if (chosen) b.append(icon("check"));
      return b;
    };
    const section = (title) => list.append(el("p", "setup-picker-title", title));

    const none = option(NONE, "Nessuna lezione", "", false);
    none.classList.add("is-none");
    list.append(none);
    if (probable.length) {
      section("Più probabili");
      probable.forEach((c) => list.append(option(c.value, c.text, c.color, true)));
    }
    if (rest.length) {
      if (probable.length) section("Tutte le materie");
      rest.forEach((c) => list.append(option(c.value, c.text, c.color, false)));
    }
    list.setAttribute("role", "listbox");

    // Pattern ARIA listbox: le frecce muovono l'opzione attiva. Le voci sono <button>
    // (quindi navigabili col solo Tab), ma da tastiera "tradizionale" le frecce
    // sembravano rotte: ArrowUp/ArrowDown/Home/End spostano il focus tra le opzioni,
    // saltando i titoli di sezione (che non sono role=option).
    const onListKey = (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
      const opts = [...list.querySelectorAll('[role="option"]')];
      const idx = opts.indexOf(document.activeElement);
      if (idx === -1) return;                       // il focus non è su una voce: non interferire
      e.preventDefault();                           // niente scroll della pagina con le frecce
      const next = e.key === "Home" ? 0
        : e.key === "End" ? opts.length - 1
        : e.key === "ArrowDown" ? Math.min(opts.length - 1, idx + 1)
        : Math.max(0, idx - 1);
      const target = opts[next];
      if (target && target !== document.activeElement) {
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "nearest" });
      }
    };
    list.addEventListener("keydown", onListKey);

    panel.append(head, list);
    backdrop.append(panel);
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(true); });
    $("view-setup").append(backdrop);
    // focus sulla voce selezionata (o sulla prima probabile) e la porta in vista se la lista è lunga
    const focusTarget = list.querySelector(".is-current") || list.querySelector(".is-probable") || none;
    focusTarget.focus({ preventScroll: true });
    focusTarget.scrollIntoView({ block: "nearest" });
  }

  // Una scelta non più valida (es. tolto il laboratorio al passo 1) torna alla materia semplice
  function sanitize(value) {
    if (value.endsWith(":lab")) {
      const id = Number(value.slice(0, -4));
      return config[id]?.lab ? value : String(id);
    }
    return value;
  }

  // Aule già inserite (senza duplicati, ignorando maiuscole), dalla più usata; `skipKey` esclude l'ora che si sta scrivendo
  function knownRooms(skipKey) {
    const seen = new Map();
    Object.entries(rooms).forEach(([key, value]) => {
      const text = cleanRoom(value);
      if (key === skipKey || !text) return;
      const entry = seen.get(text.toLowerCase()) || { text, count: 0 };
      entry.count++;
      seen.set(text.toLowerCase(), entry);
    });
    return [...seen.values()]
      .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text, "it", { numeric: true }))
      .map((entry) => entry.text);
  }

  // Campo aula di un'ora: mentre è a fuoco mostra come suggerimenti le aule già inserite (filtrate per quello che scrivi)
  function roomField(key, label) {
    const box = el("div", "setup-room");
    const input = el("input", "setup-room-input");
    input.type = "text";
    input.maxLength = ROOM_MAX;
    input.value = rooms[key] || "";
    input.placeholder = "Aula";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.enterKeyHint = "done";
    input.setAttribute("aria-label", `Aula: ${label}`);
    const chips = el("div", "setup-room-chips");
    chips.hidden = true;
    chips.setAttribute("aria-label", "Aule già inserite");

    const refresh = () => {
      const typed = cleanRoom(input.value).toLowerCase();
      const matches = knownRooms(key)
        .filter((text) => text.toLowerCase() !== typed && text.toLowerCase().includes(typed))
        .slice(0, ROOM_SUGGESTIONS);
      chips.replaceChildren(...matches.map((text) => {
        const chip = button("setup-room-chip", `Usa l'aula ${text}`, () => {
          input.value = text;
          rooms[key] = text;
          dirty = true;
          input.blur();
        }, el("span", null, text));
        chip.addEventListener("mousedown", (e) => e.preventDefault());   // tiene la tastiera aperta finché non si tocca
        return chip;
      }));
      chips.hidden = !matches.length || document.activeElement !== input;
    };
    input.addEventListener("focus", () => {
      refresh();
      requestAnimationFrame(() => box.scrollIntoView({ block: "center", behavior: "smooth" }));
    });
    input.addEventListener("input", () => { rooms[key] = input.value; dirty = true; refresh(); });
    input.addEventListener("blur", () => { chips.hidden = true; });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); input.blur(); } });
    box.append(input, chips);
    return box;
  }

  function roomsToggle() {
    const card = el("div", "setup-rooms-card");
    const copy = el("div", "setup-rooms-copy");
    copy.append(el("b", null, "Cambi aula a ogni ora?"),
      el("p", null, "Se la tua classe si sposta, potrai indicare l'aula di ogni ora e la vedrai nell'orario."));
    const toggle = button("lab-switch", "Cambio aula a ogni ora", () => {
      Analytics.feature("setup_rooms_toggle", roomsEnabled ? "off" : "on");
      roomsEnabled = !roomsEnabled;
      dirty = true;
      const y = window.scrollY;
      render();
      window.scrollTo(0, y);
    }, el("span", "lab-track"));
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-checked", String(roomsEnabled));
    card.append(copy, toggle);
    return card;
  }

  function renderDay(root) {
    const wd = selectedDay;
    const count = dayCounts[wd] || 0;
    root.append(roomsToggle());
    const uncertain = [...flagged].filter((key) => {
      const [day, hour] = key.split("-").map(Number);
      return hour <= (dayCounts[day] || 0);
    });
    if (uncertain.length) {
      const note = el("div", "setup-note setup-note-warn");
      note.append(icon("info"));
      const copy = el("p");
      copy.append("Abbiamo ricostruito l'orario dalle lezioni dell'ultimo mese, ma non siamo sicuri di ",
        el("b", null, `${uncertain.length} ${uncertain.length === 1 ? "ora" : "ore"}`), " (in giallo).");
      note.append(copy);
      root.append(note);
    }

    const days = el("div", "setup-days");
    days.setAttribute("role", "tablist");
    days.setAttribute("aria-label", "Giorni della settimana");
    data.days.forEach((day) => {
      const dayUncertain = [...flagged].some((key) => Number(key.split("-")[0]) === day);
      const tab = button("setup-day", null, () => {
        Analytics.feature("setup_day_select");
        selectedDay = day;
        render();
      }, el("span", "setup-day-label", (DAYS[day] || "").slice(0, 3)),
      el("b", null, String(dayCounts[day] || 0)));
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(day === wd));
      tab.setAttribute("aria-label", `${DAYS[day]}, ${dayCounts[day] || 0} ${dayCounts[day] === 1 ? "ora" : "ore"}${dayUncertain ? ", da verificare" : ""}`);
      days.append(tab);
    });
    root.append(days);

    const dayHead = el("div", "setup-day-head");
    const heading = el("div");
    heading.append(el("h2", null, DAYS[wd] || ""), el("p", null, `${count} ${count === 1 ? "lezione" : "lezioni"}`));
    const countControl = el("div", "hour-count");
    const decrease = button("hour-count-button", "Meno ore", () => {
      if (!dayCounts[wd]) return;
      Analytics.feature("setup_hours_change", "down");
      const key = cellKey(wd, dayCounts[wd]);
      picks[key] = NONE;
      delete rooms[key];
      flagged.delete(key);
      dayCounts[wd]--;
      dirty = true;
      render();
    }, el("span", null, "−"));
    decrease.disabled = count === 0;
    const output = el("output", null, `${count} ${count === 1 ? "ora" : "ore"}`);
    const increase = button("hour-count-button", "Più ore", () => {
      if (dayCounts[wd] >= 10) return;
      Analytics.feature("setup_hours_change", "up");
      dayCounts[wd]++;
      data.slots = Math.max(data.slots, dayCounts[wd]);
      dirty = true;
      render();
    }, el("span", null, "+"));
    increase.disabled = count >= 10;
    countControl.append(decrease, output, increase);
    dayHead.append(heading, countControl);
    root.append(dayHead);

    const list = el("div", "setup-hours");
    for (let h = 1; h <= count; h++) {
      const key = cellKey(wd, h);
      const row = el("div", "setup-hour");
      const value = sanitize(picks[key] ?? NONE);
      picks[key] = value;
      const id = value.endsWith(":lab") ? Number(value.slice(0, -4)) : Number(value);
      const subject = subjects.find((item) => item.id === id);
      row.style.setProperty("--subject-color", subjectColor(subject ? config[subject.id].color : ""));
      row.classList.toggle("is-uncertain", flagged.has(key));
      row.append(el("span", "setup-hour-number", `${h}°`));

      const wrap = el("div", "setup-hour-select");
      const trigger = button("setup-pick", `${DAYS[wd]}, ${h}ª ora: ${labelFor(value)}`, () => {
        openPicker(wd, h, value, (picked) => {
          picks[key] = picked;
          if (picked === NONE) delete rooms[key];
          flagged.delete(key);
          dirty = true;
          const y = window.scrollY;
          render();
          window.scrollTo(0, y);
        }, () => trigger.focus({ preventScroll: true }));
      }, el("span", "setup-pick-label", labelFor(value)), icon("down"));
      trigger.setAttribute("aria-haspopup", "dialog");
      wrap.append(trigger);
      row.append(wrap);
      if (flagged.has(key)) row.append(el("span", "setup-hour-warning", "Da verificare"));
      if (roomsEnabled && subject) {
        row.classList.add("has-room");
        row.append(roomField(key, `${DAYS[wd]}, ${h}ª ora`));
      }
      list.append(row);
    }
    if (!count) list.append(el("p", "setup-empty", "Nessuna lezione. Aggiungi le ore con il pulsante +."));
    root.append(list);


  }

  function renderTheme(root) {
    const preview = el("div", "theme-preview");
    const previewHead = el("div", "theme-preview-head");
    const logo = el("span", "setup-logo");
    const mark = document.createElementNS(SVG, "svg");
    mark.setAttribute("viewBox", "0 0 24 24");
    mark.setAttribute("aria-hidden", "true");
    const shape = document.createElementNS(SVG, "path");
    shape.setAttribute("d", "M6 4h7a4 4 0 0 1 1.6 7.67A4.5 4.5 0 0 1 13.5 20H6z");
    shape.setAttribute("fill", "#c4251c");
    const tick = document.createElementNS(SVG, "path");
    tick.setAttribute("d", "m9 12.5 2 2 4-4.5");
    tick.setAttribute("fill", "none");
    tick.setAttribute("stroke", "#fff");
    tick.setAttribute("stroke-width", "2.2");
    tick.setAttribute("stroke-linecap", "round");
    tick.setAttribute("stroke-linejoin", "round");
    mark.append(shape, tick);
    logo.append(mark);
    previewHead.append(logo, el("b", null, "RegistroPlus"), el("span", "theme-preview-avatar"));
    preview.append(previewHead);
    const lessonList = el("div", "theme-preview-body");
    // L'anteprima mostra le prime due lezioni reali scelte al passo 2 (ordinate
    // per giorno e ora): il campionario fisso non corrispondeva mai ai dati
    // dell'utente e faceva sembrare l'app "sbagliata" fin dall'inizio.
    const realLessons = Object.keys(picks)
      .filter((key) => picks[key])
      .sort((a, b) => {
        const [aw, ah] = a.split("-").map(Number);
        const [bw, bh] = b.split("-").map(Number);
        return aw === bw ? ah - bh : aw - bw;
      })
      .slice(0, 2);
    if (realLessons.length) {
      realLessons.forEach((key) => {
        const [wd, hour] = key.split("-").map(Number);
        const [id, lab] = picks[key].split(":");
        const subject = subjects.find((s) => String(s.id) === id);
        const lesson = el("div", "theme-preview-lesson");
        if (subject) lesson.style.setProperty("--subject-color", subjectColor(config[subject.id].color));
        lesson.append(el("span", "setup-hour-number", `${hour}ª`),
          el("b", null, subject ? `${(DAYS[wd] || "").slice(0, 3)} · ${nameOf(subject)}` : "Lezione"),
          lab ? el("span", "theme-lab-tag", "LAB") : el("span"));
        lessonList.append(lesson);
      });
    } else {
      lessonList.append(el("p", "theme-preview-free", "Nessuna lezione impostata: potrai aggiungerla in un secondo momento dalle impostazioni."));
    }
    preview.append(lessonList);
    root.append(preview);

    // le scelte si applicano subito (quindi anche a questa schermata); vengono salvate con "Termina"
    root.append(Theme.controls(), el("p", "theme-placeholder", "Potrai cambiare tema in qualsiasi momento dal menu."));
  }

  function navBar(onBack, label, onNext) {
    const bar = el("div", "ob-foot");
    const back = button("btn ghost", null, onBack, el("span", null, "Indietro"));
    const next = button("btn", null, onNext, el("span", null, label), icon("right"));
    bar.append(back, next);
    return bar;
  }

  /* ---------- Salvataggio ---------- */
  // Analitica: salvataggio riuscito e dati extra delle materie rinominate a mano
  function reportSaved(kind) {
    Analytics.feature(kind, mode);
    const pairs = subjects
      .filter((s) => editedNames.has(s.id))
      .map((s) => ({ original: s.name, renamed: (config[s.id]?.name || "").trim() }))
      .filter((pair) => pair.renamed && pair.renamed !== pair.original);
    if (pairs.length) {
      Analytics.feature("subject_renamed", String(pairs.length));
      Analytics.renames(pairs);
    }
    editedNames.clear();
  }

  async function save(ev) {
    const btn = ev.currentTarget;
    let err = $("setup-error");
    if (!err) { err = errorBox(); $("setup-body").querySelector(".ob-body").append(err); }
    btn.disabled = true; btn.firstChild.textContent = "Salvo…"; err.hidden = true;

    if (mode === "initial") {
      // il tema scelto al passo 3: se il salvataggio fallisce resta comunque quello locale
      try { await Theme.save(); } catch (e) {
        if (e instanceof LoginRequired) return showLogin(e.message);
        console.error("Impossibile salvare il tema.", e);
      }
    }

    const body = { subjects: {}, cells: [], rooms_enabled: roomsEnabled };
    subjects.forEach((s) => {
      const name = (config[s.id].name || "").trim();
      body.subjects[s.id] = {
        name: name === s.name ? null : name || null,
        lab: !!config[s.id].lab,
        color: config[s.id].color || null,
      };
    });
    for (const wd of data.days) {
      for (let h = 1; h <= data.slots; h++) {
        const v = sanitize(picks[cellKey(wd, h)] ?? NONE);
        const lab = v.endsWith(":lab");
        const id = v === NONE ? null : Number(lab ? v.slice(0, -4) : v);
        // le aule inserite restano salvate anche se l'opzione è spenta (si possono riattivare dopo)
        body.cells.push({ weekday: wd, hpos: h, subject_id: id, lab, room: id == null ? null : cleanRoom(rooms[cellKey(wd, h)]) || null });
      }
    }
    try {
      const res = await api("/api/setup", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(typeof j.detail === "string" ? j.detail : "Impossibile salvare l'orario.");
      }
      reportSaved("timetable_saved");
      onDone();
    } catch (e) {
      if (e instanceof LoginRequired) return showLogin(e.message);
      err.textContent = e.message || "Impossibile salvare l'orario. Riprova.";
      err.hidden = false;
      btn.disabled = false; btn.firstChild.textContent = "Salva";
    }
  }

  async function saveSubjects(ev) {
    const btn = ev.currentTarget;
    let err = $("setup-error");
    if (!err) { err = errorBox(); $("setup-body").querySelector(".ob-body").append(err); }
    btn.disabled = true; btn.firstChild.textContent = "Salvo…"; err.hidden = true;

    const body = { subjects: {} };
    subjects.forEach((s) => {
      const name = (config[s.id].name || "").trim();
      body.subjects[s.id] = {
        name: name === s.name ? null : name || null,
        lab: !!config[s.id].lab,
        color: config[s.id].color || null,
      };
    });
    try {
      const res = await api("/api/subjects", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!res.ok) {
        const result = await res.json().catch(() => ({}));
        throw new Error(typeof result.detail === "string" ? result.detail : "Impossibile salvare le materie.");
      }
      reportSaved("subjects_saved");
      onDone();
    } catch (error) {
      if (error instanceof LoginRequired) return showLogin(error.message);
      err.textContent = error.message || "Impossibile salvare le materie. Riprova.";
      err.hidden = false;
      btn.disabled = false; btn.firstChild.textContent = "Salva";
    }
  }

  window.addEventListener("bv-api-cache-update", ({ detail }) => {
    if (dirty) return;
    if (detail.path === "/api/setup/timetable") {
      proposalUpdate = detail.data;
      proposalRevision++;
      data = detail.data;
      subjects = data.subjects;
      if (savedConfiguration) applySavedConfiguration(savedConfiguration);
      else {
        config = {};
        subjects.forEach((s, index) => {
          config[s.id] = { name: s.short || s.name, lab: !!s.lab, color: COLORS[index % COLORS.length][0] };
        });
      }
    } else if (detail.path === "/api/timetable") {
      timetableUpdate = detail.data;
      timetableRevision++;
      if (!savedConfiguration || !data) return;
      savedConfiguration = detail.data;
      applySavedConfiguration(savedConfiguration);
    } else {
      return;
    }
    if (step >= 0) render();
  });

  function back() {
    if (mode === "initial") {
      if (step > 1) { step--; render(); }
      else if (step === 1) logout();
      return true;
    }
    return false;
  }

  return { start, editSubjects, editTimetable, back };
})();
