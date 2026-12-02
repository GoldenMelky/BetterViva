"use strict";

/* Pagina admin delle statistiche. Vanilla JS, grafici in SVG/DOM (nessuna libreria).
   Tutti i testi dal server passano da textContent. */
(() => {
  const SVG = "http://www.w3.org/2000/svg";
  const COLORS = ["#ff5a4d", "#f5a623", "#4cc38a", "#5aa9ff", "#c77dff", "#e8e8e8"];
  const DAYS = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"];
  const TABS = [
    ["overview", "Panoramica"], ["traffic", "Traffico"], ["screens", "Schermate"], ["features", "Funzioni"],
    ["texts", "Contenuti"], ["schools", "Scuole"], ["subjects", "Materie"], ["system", "Sistema"],
  ];
  let tab = "overview";
  let days = 30;
  const content = document.getElementById("content");

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const svg = (tag, attrs = {}, text) => {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const num = (value) => (value == null ? "—" : Number(value).toLocaleString("it-IT"));
  const shortDay = (iso) => iso.slice(8) + "/" + iso.slice(5, 7);
  const isoDay = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

  function rangeQuery() {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - (days - 1));
    return `from=${isoDay(start)}&to=${isoDay(end)}`;
  }

  async function get(path) {
    const response = await fetch(`/admin/api/${path}`, { credentials: "same-origin" });
    if (!response.ok) throw new Error(`Errore ${response.status}`);
    return response.json();
  }
  const ranged = (section) => get(`${section}?${rangeQuery()}`);

  /* ---------- Componenti grafici ---------- */
  function card(label, value) {
    const box = el("div", "card");
    box.append(el("div", "n", value), el("div", "l", label));
    return box;
  }
  function panel(title, ...children) {
    const box = el("section", "panel");
    if (title) box.append(el("h2", "", title));
    box.append(...children);
    return box;
  }

  // Grafico a linee: `series` = [{name, values}], `labels` = etichette dell'asse x
  function lineChart(labels, series) {
    const W = 720, H = 220, L = 38, B = 22, T = 10, R = 8;
    const max = Math.max(1, ...series.flatMap((s) => s.values.map((v) => v || 0)));
    const x = (i) => L + (labels.length < 2 ? 0 : (i * (W - L - R)) / (labels.length - 1));
    const y = (v) => T + (H - T - B) * (1 - (v || 0) / max);
    const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img" });
    for (let i = 0; i <= 4; i++) {
      const value = (max * i) / 4;
      root.append(svg("line", { x1: L, x2: W - R, y1: y(value), y2: y(value), stroke: "#3a1f23", "stroke-width": 1 }),
        svg("text", { x: L - 6, y: y(value) + 4, "text-anchor": "end" }, num(Math.round(value))));
    }
    const step = Math.max(1, Math.ceil(labels.length / 8));
    labels.forEach((label, i) => {
      if (i % step === 0) root.append(svg("text", { x: x(i), y: H - 5, "text-anchor": "middle" }, label));
    });
    series.forEach((item, index) => {
      const points = item.values.map((v, i) => `${x(i)},${y(v)}`).join(" ");
      root.append(svg("polyline", { points, fill: "none", stroke: COLORS[index % COLORS.length], "stroke-width": 2, "stroke-linejoin": "round" }));
      if (labels.length <= 40) item.values.forEach((v, i) => {
        const dot = svg("circle", { cx: x(i), cy: y(v), r: 2.5, fill: COLORS[index % COLORS.length] });
        dot.append(svg("title", {}, `${item.name ? item.name + " · " : ""}${labels[i]}: ${num(v)}`));
        root.append(dot);
      });
    });
    const wrap = el("div");
    if (series.length > 1 || series[0]?.name) {
      const legend = el("div", "legend");
      series.forEach((item, index) => {
        const entry = el("span", "", item.name);
        const swatch = el("i");
        swatch.style.background = COLORS[index % COLORS.length];
        entry.prepend(swatch);
        legend.append(entry);
      });
      wrap.append(legend);
    }
    wrap.append(root);
    return wrap;
  }

  // Barre verticali (es. per ora); `overlay` = linea di confronto opzionale
  function barChart(labels, values, overlay = null) {
    const W = 720, H = 200, L = 38, B = 22, T = 10, R = 8;
    const max = Math.max(1, ...values, ...(overlay || []));
    const slot = (W - L - R) / labels.length;
    const y = (v) => T + (H - T - B) * (1 - v / max);
    const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img" });
    for (let i = 0; i <= 4; i++) {
      const value = (max * i) / 4;
      root.append(svg("line", { x1: L, x2: W - R, y1: y(value), y2: y(value), stroke: "#3a1f23", "stroke-width": 1 }),
        svg("text", { x: L - 6, y: y(value) + 4, "text-anchor": "end" }, num(Math.round(value * 10) / 10)));
    }
    values.forEach((v, i) => {
      const bar = svg("rect", { x: L + i * slot + 2, y: y(v), width: Math.max(1, slot - 4), height: H - B - y(v), rx: 2, fill: "#c4251c" });
      bar.append(svg("title", {}, `${labels[i]}: ${num(v)}`));
      root.append(bar);
      if (i % 2 === 0) root.append(svg("text", { x: L + i * slot + slot / 2, y: H - 5, "text-anchor": "middle" }, labels[i]));
    });
    if (overlay) root.append(svg("polyline", {
      points: overlay.map((v, i) => `${L + i * slot + slot / 2},${y(v)}`).join(" "),
      fill: "none", stroke: "#f5a623", "stroke-width": 2,
    }));
    return root;
  }

  function ranking(rows, { nameKey = "name", onClick = null, limit = 30 } = {}) {
    const box = el("div");
    if (!rows.length) return el("p", "empty", "Nessun dato nell’intervallo.");
    const max = Math.max(...rows.map((r) => r.count));
    for (const row of rows.slice(0, limit)) {
      const line = el("div", onClick ? "rank click" : "rank");
      const fill = el("div", "fill");
      fill.style.width = `${Math.max(2, (row.count / max) * 100)}%`;
      const track = el("div", "track");
      track.append(fill);
      line.append(el("div", "name", row[nameKey]), track, el("div", "", num(row.count)));
      line.title = row[nameKey];
      if (onClick) line.addEventListener("click", () => onClick(row));
      box.append(line);
    }
    return box;
  }

  function table(headers, rows, numeric = []) {
    const t = el("table");
    const head = el("tr");
    headers.forEach((h, i) => head.append(el("th", numeric.includes(i) ? "num" : "", h)));
    t.append(head);
    for (const row of rows) {
      const tr = el("tr");
      row.forEach((cell, i) => {
        const td = el("td", numeric.includes(i) ? "num" : "");
        if (cell instanceof Node) td.append(cell); else td.textContent = cell == null ? "" : String(cell);
        tr.append(td);
      });
      t.append(tr);
    }
    return t;
  }
  const tag = (value) => el("span", `tag ${value || ""}`, value || "—");
  const SOURCE_NAMES = { agenda: "agenda", homework: "compiti", "agenda+homework": "agenda + compiti" };

  function heatmap(matrix) {
    const max = Math.max(1, ...matrix.flat());
    const grid = el("div", "heat");
    grid.append(el("span"));
    for (let h = 0; h < 24; h++) grid.append(el("span", "lab", h % 3 === 0 ? String(h) : ""));
    matrix.forEach((row, d) => {
      grid.append(el("span", "lab", DAYS[d]));
      row.forEach((value, h) => {
        const cell = el("span", "cell");
        if (value) cell.style.background = `rgba(255, 90, 77, ${0.15 + 0.85 * (value / max)})`;
        cell.title = `${DAYS[d]} ${h}:00 — ${num(value)}`;
        grid.append(cell);
      });
    });
    return grid;
  }

  const errorBox = (message) => el("p", "empty", `Impossibile caricare i dati: ${message}`);

  /* ---------- Sezioni ---------- */
  const views = {
    async overview() {
      const data = await ranged("overview");
      const c = data.cards;
      const cards = el("div", "grid");
      cards.append(
        card("Utenti oggi (DAU)", num(c.dau_last)), card("Ultimi 7 giorni (WAU)", num(c.wau)),
        card("Ultimi 30 giorni (MAU)", num(c.mau)), card("Aperture oggi", num(c.opens_last)),
        card("Ora di punta", c.peak_hour == null ? "—" : `${c.peak_hour}:00`), card("Aperture per utente/giorno", num(c.opens_per_user)),
      );
      const labels = data.days.map(shortDay);
      return [cards,
        panel("Utenti giornalieri", lineChart(labels, [{ name: "Utenti", values: data.dau }, { name: "Aperture", values: data.opens }]),
          el("p", "note", "Un utente = un ping al giorno dal dispositivo. WAU e MAU sono ping a finestra mobile di 7 e 30 giorni; senza ID non esistono retention né coorti.")),
      ];
    },

    async traffic() {
      const data = await ranged("traffic");
      const hours = [...Array(24).keys()].map((h) => String(h));
      return [
        panel("Aperture per ora", barChart(hours, data.hours_today, data.hours_avg),
          el("p", "note", "Barre: oggi. Linea arancione: media giornaliera dell’intervallo scelto.")),
        panel("Giorno della settimana × ora", heatmap(data.heatmap)),
        panel("Aperture per utente al giorno", lineChart(data.days.map(shortDay), [{ name: "Aperture / DAU", values: data.ratio.map((v) => v || 0) }])),
      ];
    },

    async screens() {
      const data = await ranged("screens");
      const series = Object.entries(data.trend || {}).map(([name, values]) => ({ name, values }));
      return [
        panel("Schermate più aperte", ranking(data.ranking)),
        panel("Andamento delle prime schermate", series.length ? lineChart(data.days.map(shortDay), series) : el("p", "empty", "Nessun dato.")),
      ];
    },

    async features() {
      const data = await ranged("features");
      const detail = el("div");
      const showValues = (name) => {
        const rows = (data.values[name] || []).map((v) => ({ name: v.value, count: v.count }));
        detail.replaceChildren(el("h3", "", `Valori di «${name}»`), rows.length ? ranking(rows) : el("p", "empty", "Questa funzione non ha valori."));
      };
      const series = Object.entries(data.trend || {}).map(([name, values]) => ({ name, values }));
      detail.append(el("p", "empty", "Tocca una funzione per vederne i valori (tema, colore, modalità…)."));
      return [
        el("div", "cols", ...[
          panel("Funzioni usate", ranking(data.ranking, { onClick: (row) => showValues(row.name) })),
          panel("Dettaglio", detail),
        ]),
        panel("Andamento delle prime funzioni", series.length ? lineChart(data.days.map(shortDay), series) : el("p", "empty", "Nessun dato.")),
      ];
    },

    async texts() {
      const toolbar = el("div", "toolbar");
      const filter = el("select");
      for (const [value, label] of [["all", "Tutti"], ["detected", "Rilevati dall’app"], ["corrected", "Corretti dall’utente"],
        ["fp", "Falsi positivi"], ["fn", "Falsi negativi"], ["swap", "Tipo cambiato"]]) {
        const option = el("option", "", label); option.value = value; filter.append(option);
      }
      const source = el("select");
      for (const [value, label] of [["all", "Tutte le fonti"], ["agenda", "Solo agenda"], ["homework", "Solo compiti"],
        ["agenda+homework", "Agenda e compiti"], ["unknown", "Fonte sconosciuta"]]) {
        const option = el("option", "", label); option.value = value; source.append(option);
      }
      const search = el("input"); search.type = "search"; search.placeholder = "Cerca nel testo"; search.maxLength = 60;
      const csv = el("a", "btn", "Esporta CSV");
      const results = el("div");
      const summary = el("div", "grid");
      const matrixBox = el("div");
      async function load() {
        const query = `filter=${filter.value}&source=${source.value}&q=${encodeURIComponent(search.value)}`;
        csv.href = `/admin/api/texts?${query}&format=csv`;
        const data = await get(`texts?${query}`);
        const s = data.summary;
        summary.replaceChildren(
          card("Rilevati (visti)", num(s.detected_seen)), card("Falsi positivi", num(s.false_positives)),
          card("Falsi negativi", num(s.false_negatives)), card("Tipo cambiato", num(s.swaps)),
          card("Precisione stimata", s.precision == null ? "—" : `${(s.precision * 100).toFixed(1)}%`));
        const kinds = ["verifica", "interrogazione", "none"];
        matrixBox.replaceChildren(table(["Rilevato ↓ / corretto →", ...kinds],
          kinds.map((d) => [d === "none" ? "non rilevato" : d, ...kinds.map((k) => num(data.matrix[d]?.[k] || 0))]), [1, 2, 3]),
          el("p", "note", "La precisione è una stima ottimistica: gli utenti correggono solo una parte degli errori."));
        results.replaceChildren(data.rows.length
          ? table(["Testo (ripulito)", "Rilevato", "Corretto", "Fonte", "Volte", "Mese"], data.rows.map((r) =>
            [r.text, tag(r.detected), tag(r.corrected), SOURCE_NAMES[r.source] || "—", r.count, r.last_month]), [4])
          : el("p", "empty", "Nessun testo."));
      }
      let timer = 0;
      filter.addEventListener("change", load);
      source.addEventListener("change", load);
      search.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(load, 300); });
      toolbar.append(filter, source, search, csv);
      await load();
      return [summary, panel("Matrice di confusione (solo correzioni)", matrixBox), panel("Testi", toolbar, results)];
    },

    async schools() {
      const data = await ranged("schools");
      return [
        el("div", "grid", card("Scuole distinte (sempre)", num(data.total_schools))),
        panel("Scuole più usate", ranking(data.top.map((r) => ({ name: r.school, count: r.count })), { limit: 50 }),
          el("p", "note", "Conteggio = utenti-giorno, non utenti distinti.")),
        panel("Nuove scuole per giorno", barChart(data.days.map(shortDay), data.new_by_day)),
      ];
    },

    async subjects() {
      const search = el("input"); search.type = "search"; search.placeholder = "Cerca una materia"; search.maxLength = 60;
      const names = el("div"), renames = el("div");
      async function load() {
        const data = await get(`subjects?q=${encodeURIComponent(search.value)}`);
        names.replaceChildren(ranking(data.names, { limit: 60 }));
        renames.replaceChildren(data.renames.length
          ? table(["Materia originale", "Rinominata in", "Volte"], data.renames.map((r) => [r.original, r.renamed, r.count]), [2])
          : el("p", "empty", "Nessuna rinominazione."));
      }
      let timer = 0;
      search.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(load, 300); });
      await load();
      return [el("div", "toolbar", search), el("div", "cols", panel("Nomi delle materie", names), panel("Rinominazioni", renames))];
    },

    async system() {
      const data = await ranged("system");
      const envPanels = Object.entries(data.env).map(([name, rows]) =>
        panel(`Ambiente · ${name}`, ranking(rows.map((r) => ({ name: r.value || "—", count: r.count })))));
      const purge = el("button", "btn danger", "Cancella testi scaduti ora");
      const purgeNote = el("p", "note", `I testi, le rinominazioni e le materie non visti da oltre ${data.retention_days} giorni vengono cancellati in automatico; i contatori restano.`);
      purge.addEventListener("click", async () => {
        if (!confirm("Cancellare adesso testi e rinominazioni scaduti?")) return;
        const response = await fetch("/admin/api/purge", { method: "POST", headers: { "X-Requested-With": "bv-admin" } });
        purgeNote.textContent = response.ok ? `Righe cancellate: ${(await response.json()).removed}.` : "Operazione non riuscita.";
      });
      return [
        el("div", "cols", ...envPanels),
        panel("Errori", data.errors.length
          ? table(["Tipo", "Dettaglio", "Volte"], data.errors.map((e) => [e.name, e.value, e.count]), [2])
          : el("p", "empty", "Nessun errore registrato.")),
        panel("Database", table(["Tabella", "Righe"], Object.entries(data.tables), [1]),
          el("p", "note", `Dimensione file: ${(data.db_bytes / 1024).toFixed(1)} KB`), purgeNote, purge),
      ];
    },
  };

  async function render() {
    content.replaceChildren(el("p", "empty", "Caricamento…"));
    const current = tab;
    try {
      const nodes = await views[current]();
      if (current === tab) content.replaceChildren(...nodes);
    } catch (error) {
      if (current === tab) content.replaceChildren(errorBox(error.message));
    }
  }

  const tabs = document.getElementById("tabs");
  for (const [id, label] of TABS) {
    const button = el("button", id === tab ? "on" : "", label);
    button.type = "button"; button.dataset.tab = id; button.setAttribute("role", "tab");
    button.addEventListener("click", () => {
      tab = id;
      tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === button));
      render();
    });
    tabs.append(button);
  }
  document.querySelectorAll("#range button").forEach((button) => button.addEventListener("click", () => {
    days = Number(button.dataset.days);
    document.querySelectorAll("#range button").forEach((b) => b.classList.toggle("on", b === button));
    render();
  }));
  render();
})();
