"use strict";

/* Note del registro: stessa impronta della bacheca (lista di card + scheda di dettaglio).
   Il testo delle note non ancora lette arriva come "...": va aperta la nota, e aprendola
   il docente vede che è stata letta, per questo c'è un passaggio di conferma.
   I dati passano da api(), quindi finiscono nella cache per account come gli altri
   endpoint; dopo la lettura il testo viene scritto anche nella cache locale. */
const Notes = (() => {
  const $ = (id) => document.getElementById(id);
  const root = () => $("notes-body");
  const element = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const TYPES = {
    NTTE: { label: "Annotazione del docente", group: "annotations" },
    NTWN: { label: "Richiamo", group: "annotations" },
    NTCL: { label: "Nota disciplinare", group: "disciplinary" },
    NTST: { label: "Sanzione disciplinare", group: "disciplinary" },
  };
  const FILTERS = [
    ["all", "Tutte le note"],
    ["annotations", "Annotazioni"],
    ["disciplinary", "Note disciplinari"],
  ];

  let data = null;
  let pendingData = null;
  let selected = null;
  let filter = "all";
  let loading = false;
  let loadingVisible = false;
  let loadPromise = null;
  let loadError = "";
  let operation = 0;

  const isLocked = (item) => item.readStatus === false || item.evtText === "...";
  const noteId = (item) => `${item.evtCode}:${item.evtId}`;

  const formattedDate = (value) => {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? String(value)
      : new Intl.DateTimeFormat("it-IT", { day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
  };
  const authorOf = (item) => (item.authorName ? titleCase(String(item.authorName)) : "");

  function entries() {
    const all = [];
    for (const code of Object.keys(TYPES)) {
      const items = Array.isArray(data?.[code]) ? data[code] : [];
      for (const item of items) {
        if (item && typeof item === "object") all.push({ ...item, evtCode: code });
      }
    }
    return all.sort((a, b) => (
      String(b.evtDate || "").localeCompare(String(a.evtDate || "")) || Number(b.evtId) - Number(a.evtId)
    ));
  }

  const inFilter = (item, value) => value === "all" || TYPES[item.evtCode].group === value;
  const visibleEntries = () => entries().filter((item) => inFilter(item, filter));

  // Se il server risponde ancora "..." per una nota già aperta qui, vale il testo locale.
  function mergeLocalReads(next) {
    if (!data || !next) return next;
    const merged = {};
    for (const code of Object.keys(TYPES)) {
      const known = new Map((Array.isArray(data[code]) ? data[code] : []).map((item) => [item.evtId, item]));
      merged[code] = (Array.isArray(next[code]) ? next[code] : []).map((item) => {
        const old = known.get(item.evtId);
        return old && !isLocked(old) && isLocked(item)
          ? { ...item, evtText: old.evtText, readStatus: true } : item;
      });
    }
    return merged;
  }

  async function cacheList(scope = cacheScope) {
    if (!scope || scope !== cacheScope || !data) return;
    try {
      await dbSet(cacheKey(scope, "/api/notes"), { data });
    } catch (error) {
      console.error("Impossibile salvare le note nella cache locale.", error);
    }
  }

  function button(label, cls, onClick) {
    const node = element("button", cls, label);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }

  function renderHeader() {
    const header = element("div", "noticeboard-heading");
    header.append(element("h1", "", "Note"));
    root().append(header);
  }

  function renderFilters() {
    const all = entries();
    const chips = element("div", "notes-chips");
    chips.setAttribute("role", "group");
    chips.setAttribute("aria-label", "Filtra per tipo di nota");
    for (const [value, label] of FILTERS) {
      const count = all.filter((item) => inFilter(item, value)).length;
      const chip = button("", `notes-chip group-${value}${filter === value ? " active" : ""}`, () => {
        filter = value;
        renderFilters();
        renderList();
      });
      chip.append(element("span", "", label), element("span", "notes-chip-count", String(count)));
      chip.setAttribute("aria-label", `${label}: ${count}`);
      chip.setAttribute("aria-pressed", String(filter === value));
      chips.append(chip);
    }
    root().querySelector(".notes-chips")?.remove();
    const heading = root().querySelector(".noticeboard-heading");
    heading.after(chips);
  }

  function renderList() {
    root().querySelector(".noticeboard-list")?.remove();
    const list = element("div", "noticeboard-list");
    const items = visibleEntries();
    if (!items.length) {
      list.append(element("p", "noticeboard-empty", "Non ci sono note."));
      root().append(list);
      return;
    }
    for (const item of items) {
      const locked = isLocked(item);
      const type = TYPES[item.evtCode];
      const card = button("", `noticeboard-card notes-card ${locked ? "unread" : "read"}`, () => openNote(item));
      card.setAttribute("aria-label", `${type.label}, ${locked ? "da leggere" : "letta"}`);
      card.append(element("span", "noticeboard-card-title", type.label));
      card.append(element("span", locked ? "notes-card-preview locked" : "notes-card-preview",
        locked ? "Tocca per leggere la nota" : String(item.evtText || "")));
      const meta = element("span", "noticeboard-card-meta");
      meta.append(element("span", locked ? "noticeboard-unread" : "noticeboard-read",
        locked ? "Da leggere" : "Letta"));
      const date = formattedDate(item.evtDate);
      if (date) meta.append(element("span", "noticeboard-date", date));
      if (item.warningType) meta.append(element("span", "noticeboard-action-tag", String(item.warningType)));
      const author = authorOf(item);
      if (author) meta.append(element("span", "noticeboard-category", author));
      card.append(meta);
      list.append(card);
    }
    root().append(list);
  }

  function renderDetailNodes() {
    const item = selected.item;
    const detail = element("article", "noticeboard-detail");
    detail.append(element("h2", "sheet-title", TYPES[item.evtCode].label));
    const meta = element("div", "noticeboard-detail-meta");
    for (const value of [formattedDate(item.evtDate), item.warningType, authorOf(item)]) {
      if (value) meta.append(element("span", "", String(value)));
    }
    detail.append(meta);
    if (isLocked(item)) {
      detail.append(element("p", "notes-warning",
        "Aprendo la nota il docente vedrà che l’hai letta."));
      if (selected.error) detail.append(element("p", "noticeboard-error", selected.error));
      const open = button(selected.loading ? "Apertura…" : "Apri e segna come letta", "noticeboard-submit", readSelected);
      open.disabled = selected.loading;
      detail.append(open);
    } else {
      detail.append(element("div", "noticeboard-detail-text", String(item.evtText || "")));
    }
    return [detail];
  }

  async function readSelected() {
    if (!selected || selected.loading) return;
    const currentOperation = operation;
    const scope = selected.scope;
    const { evtCode, evtId } = selected.item;
    selected.loading = true;
    selected.error = "";
    Sheet.update(...renderDetailNodes());
    try {
      const response = await api(`/api/notes/${encodeURIComponent(evtCode)}/${evtId}/read`, { method: "POST" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.detail || "Impossibile aprire la nota.");
      const text = body?.event?.evtText;
      if (typeof text !== "string") throw new Error("Impossibile aprire la nota.");
      if (scope !== cacheScope) { selected.loading = false; return; }
      const target = (Array.isArray(data?.[evtCode]) ? data[evtCode] : []).find((item) => item.evtId === evtId);
      if (target) {
        target.evtText = text;
        target.readStatus = true;
      }
      await cacheList(scope);
      if (currentOperation !== operation || !selected) {
        renderList();
        return;
      }
      selected.item = { ...(target || selected.item), evtCode, evtText: text, readStatus: true };
      selected.loading = false;
      renderFilters();
      renderList();
      Sheet.update(...renderDetailNodes());
    } catch (error) {
      if (currentOperation !== operation || !selected) return;
      selected.loading = false;
      selected.error = error.message || "Impossibile aprire la nota.";
      Sheet.update(...renderDetailNodes());
    }
  }

  function openNote(item) {
    const currentOperation = ++operation;
    selected = { item, scope: cacheScope, loading: false, error: "", operation: currentOperation };
    Sheet.open(...renderDetailNodes());
  }

  function render() {
    root().replaceChildren();
    renderHeader();
    if (loading && loadingVisible) {
      root().append(element("p", "noticeboard-loading", "Caricamento delle note…"));
    } else if (loadError) {
      root().append(element("p", "noticeboard-error", loadError));
      root().append(button("Riprova", "noticeboard-retry", load));
    } else if (data) {
      renderFilters();
      renderList();
    }
  }

  async function load() {
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      loading = true;
      loadingVisible = false;
      pendingData = null;
      loadError = "";
      render();
      const loadingTimer = setTimeout(() => {
        if (!loading) return;
        loadingVisible = true;
        render();
      }, 300);
      try {
        const response = await api("/api/notes");
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.detail || "Impossibile caricare le note.");
        data = mergeLocalReads(pendingData || body);
      } catch (error) {
        loadError = error.message || "Impossibile caricare le note.";
      } finally {
        clearTimeout(loadingTimer);
        loading = false;
        loadingVisible = false;
        pendingData = null;
        render();
      }
    })();
    try {
      await loadPromise;
    } finally {
      loadPromise = null;
    }
  }

  function open() {
    selected = null;
    filter = "all";
    return load();
  }

  // Apre la scheda di una nota (da una notifica); se non è letta resta il passaggio di conferma.
  async function openEntryByIdentity(evtCode, evtId) {
    if (evtCode == null || evtId == null) return false;
    if (!data) await load();
    const item = entries().find((entry) => noteId(entry) === `${evtCode}:${evtId}`);
    if (!item) return false;
    openNote(item);
    return true;
  }

  window.addEventListener("bv-api-cache-update", ({ detail }) => {
    if (detail.path !== "/api/notes") return;
    const next = mergeLocalReads(detail.data);
    if (loading) {
      pendingData = next;
      return;
    }
    data = next;
    if (selected) {
      const fresh = entries().find((item) => noteId(item) === noteId(selected.item));
      if (fresh && !selected.loading) {
        selected.item = fresh;
        Sheet.update(...renderDetailNodes());
      }
    }
    if (!$("view-notes").hidden) render();
  });

  window.addEventListener("bv-sheet-close", () => {
    if (!selected) return;
    selected = null;
    operation++;
  });

  return { open, openEntryByIdentity };
})();
