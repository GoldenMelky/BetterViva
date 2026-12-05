"use strict";

/* Tema dell'app: aspetto (scuro / chiaro / automatico) e colore principale.
   Caricato nell'<head> prima del CSS, così il tema giusto è applicato prima del primo paint.
   Il tema vive su <html> come data-theme (scuro|chiaro già risolto) e data-accent; i colori veri
   sono variabili CSS in style.css. Copia locale in localStorage (per l'avvio senza rete e per
   la schermata di accesso); quella autorevole è sul server (GET /api/me -> theme). */
const Theme = (() => {
  const KEY = "bv-theme";
  const MODES = [["dark", "Scuro"], ["light", "Chiaro"], ["auto", "Automatico"]];
  const ACCENTS = [
    ["red", "Rosso", "#e5382c"], ["orange", "Arancione", "#f0732a"], ["pink", "Rosa", "#e63e7d"],
    ["purple", "Viola", "#8a5cf0"], ["blue", "Blu", "#2f7bf0"], ["green", "Verde", "#1fa971"],
  ];
  const DEFAULT = { mode: "dark", accent: "red" };
  const META_FALLBACK = { dark: "#0b0b0c", light: "#f2f2f5" };
  const root = document.documentElement;
  const scheme = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;
  let current = { ...DEFAULT };
  let saving = 0;                      // salvataggi in corso: gli aggiornamenti dal server vengono ignorati

  const valid = (theme) => !!theme
    && MODES.some(([id]) => id === theme.mode)
    && ACCENTS.some(([id]) => id === theme.accent);

  function resolved(mode) {
    if (mode === "auto") return scheme && scheme.matches ? "light" : "dark";
    return mode;
  }

  function updateMeta() {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) return;
    let color = META_FALLBACK[root.dataset.theme] || META_FALLBACK.dark;
    if (document.body) {
      const computed = getComputedStyle(document.body).backgroundColor;
      if (computed && computed !== "rgba(0, 0, 0, 0)") color = computed;
    }
    meta.setAttribute("content", color);
  }

  function paint() {
    root.dataset.theme = resolved(current.mode);
    root.dataset.accent = current.accent;
    updateMeta();
  }

  /* Applica il tema (solo sul dispositivo) e lo copia in localStorage. */
  function apply(theme, persist = true) {
    current = valid(theme) ? { mode: theme.mode, accent: theme.accent } : { ...DEFAULT };
    paint();
    if (persist) {
      try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* archivio non disponibile */ }
    }
  }

  /* Allinea il tema al valore del server; se il server non ne ha uno vale quello locale. */
  function sync(serverTheme) {
    if (saving || !valid(serverTheme)) return;
    if (serverTheme.mode !== current.mode || serverTheme.accent !== current.accent) apply(serverTheme);
  }

  /* Salva sul server il tema attualmente applicato. */
  async function save() {
    const body = { mode: current.mode, accent: current.accent };
    saving++;
    try {
      const res = await api("/api/settings/theme", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const detail = await res.json().catch(() => ({}));
        throw new Error(typeof detail.detail === "string" ? detail.detail : "Impossibile salvare il tema. Riprova.");
      }
    } finally {
      saving--;
    }
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  const make = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const checkIcon = () => {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", "M5 12.5l4.5 4.5L19 7.5");
    svg.append(path);
    return svg;
  };

  /* Controlli condivisi da setup e impostazioni: scelta dell'aspetto e del colore principale.
     Ogni scelta viene applicata subito; onChange(tema) serve a chi vuole anche salvarla. */
  function controls(onChange = () => {}) {
    const wrap = make("div", "theme-controls");
    const modeHeading = make("div", "theme-section");
    const modeValue = make("span");
    modeHeading.append(make("h2", null, "Aspetto"), modeValue);
    const modes = make("div", "theme-modes");
    modes.setAttribute("role", "radiogroup");
    modes.setAttribute("aria-label", "Aspetto");
    const accentHeading = make("div", "theme-section theme-accent-heading");
    const accentValue = make("span");
    accentHeading.append(make("h2", null, "Colore principale"), accentValue);
    const colors = make("div", "theme-colors");
    colors.setAttribute("role", "radiogroup");
    colors.setAttribute("aria-label", "Colore principale");

    const modeButtons = MODES.map(([id, label]) => {
      const option = make("button", "theme-mode");
      option.type = "button";
      option.setAttribute("role", "radio");
      option.append(make("span", `theme-mini ${id}`), make("b", null, label));
      option.addEventListener("click", () => choose({ mode: id }));
      modes.append(option);
      return [id, label, option];
    });
    const accentButtons = ACCENTS.map(([id, label, color]) => {
      const swatch = make("button", "theme-color");
      swatch.type = "button";
      swatch.setAttribute("role", "radio");
      swatch.setAttribute("aria-label", label);
      swatch.style.setProperty("--theme-color", color);
      swatch.append(checkIcon());
      swatch.addEventListener("click", () => choose({ accent: id }));
      colors.append(swatch);
      return [id, label, swatch];
    });

    function refresh() {
      for (const [id, label, option] of modeButtons) {
        const on = id === current.mode;
        option.classList.toggle("is-selected", on);
        option.setAttribute("aria-checked", String(on));
        if (on) modeValue.textContent = label;
      }
      for (const [id, label, swatch] of accentButtons) {
        const on = id === current.accent;
        swatch.classList.toggle("is-selected", on);
        swatch.setAttribute("aria-checked", String(on));
        if (on) accentValue.textContent = label;
      }
    }
    function choose(change) {
      const next = { ...current, ...change };
      if (next.mode === current.mode && next.accent === current.accent) return;
      apply(next);
      refresh();
      onChange(get());
    }
    refresh();
    wrap.append(modeHeading, modes, accentHeading, colors);
    return wrap;
  }

  const get = () => ({ ...current });

  let stored = null;
  try { stored = JSON.parse(localStorage.getItem(KEY) || "null"); } catch { stored = null; }
  apply(stored, false);
  document.addEventListener("DOMContentLoaded", updateMeta);
  if (scheme) {
    const onSchemeChange = () => { if (current.mode === "auto") paint(); };
    if (scheme.addEventListener) scheme.addEventListener("change", onSchemeChange);
    else if (scheme.addListener) scheme.addListener(onSchemeChange);
  }
  window.addEventListener("bv-api-cache-update", ({ detail }) => {
    if (detail && detail.path === "/api/me" && detail.data) sync(detail.data.theme);
  });

  return { MODES, ACCENTS, get, apply, sync, save, controls };
})();
