"use strict";

const Subjects = (() => {
  const $ = (id) => document.getElementById(id);
  const root = () => $("subjects-body");
  const paths = ["/api/subjects", "/api/grades", "/api/events", "/api/lessons"];
  let subjects = [];
  let gradeData = null;
  let grades = [];
  let events = [];
  let lessons = [];
  let selectedId = null;
  let filter = "all";
  let query = "";
  let loading = false;
  let loadPromise = null;

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (label, cls, onClick) => {
    const node = el("button", cls, label);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  };
  const sameId = (left, right) => left != null && right != null && String(left) === String(right);
  const dateLabel = (value, options = { day: "numeric", month: "short", year: "numeric" }) => {
    if (typeof value !== "string") return "";
    const date = new Date(`${value}T12:00:00`);
    return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("it-IT", options).format(date);
  };
  const today = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  // Nomi dei docenti in "normal caps" (MARIO DE LUCA -> Mario De Luca)
  const properName = (value) => String(value || "").toLocaleLowerCase("it-IT")
    .replace(/(^|[\s'’-])(\p{L})/gu, (_, separator, letter) => separator + letter.toLocaleUpperCase("it-IT"));
  const teachersLabel = (names) => (names || []).map(properName).join(", ") || "Docente non indicato";
  const shortName = (name) => String(name || "Materia").trim().split(/\s+/).slice(0, 2)
    .map((part) => part[0] || "").join("").toLocaleUpperCase("it-IT");

  function itemsFor(subject) {
    const items = [];
    for (const grade of grades) {
      if (!sameId(grade.subjectId, subject.id)) continue;
      items.push({
        type: "grade",
        filter: "verification",
        date: grade.evtDate,
        title: grade.notesForFamily || grade.componentDesc || "Valutazione",
        description: [grade.componentDesc, properName(grade.teacherName)].filter(Boolean).join(" · "),
        value: grade.displayValue || "—",
        order: Number(grade.displaPos || 0),
      });
    }
    for (const event of events) {
      if (!sameId(event.subject_id, subject.id)) continue;
      const isManualHomework = event.manual && event.manual_type === "compito";
      const isHomework = event.manual ? isManualHomework : event.source?.includes("homework") && !event.kind;
      const isVerification = event.manual
        ? event.manual_type === "verifica" || event.manual_type === "interrogazione"
        : !!event.kind;
      const manualLabel = event.manual ? ManualEvents.typeLabel(event.manual_type) : "";
      items.push({
        type: isVerification ? "verification" : isHomework ? "homework" : "event",
        filter: isVerification ? "verification" : isHomework ? "homework" : "all",
        date: event.date,
        title: event.text || (event.manual ? manualLabel : isHomework ? "Compito assegnato" : "Attività"),
        description: event.manual ? manualLabel
          : event.kind ? event.kind === "interrogazione" ? "Interrogazione" : "Verifica"
            : isHomework ? "Compito" : "Attività",
        manualEvent: event.manual ? event : null,
        order: 0,
      });
    }
    for (const lesson of lessons) {
      if (!sameId(lesson.subjectId, subject.id)) continue;
      items.push({
        type: "lesson",
        filter: "lesson",
        date: lesson.evtDate,
        title: lesson.lessonArg || lesson.lessonType || "Lezione",
        description: [lesson.lessonType, lesson.evtHPos ? `${lesson.evtHPos}ª ora` : ""]
          .filter(Boolean).join(" · "),
        order: Number(lesson.evtHPos || 0),
      });
    }
    return items.sort((left, right) =>
      String(right.date || "").localeCompare(String(left.date || "")) || right.order - left.order);
  }

  function renderSubjectCards(list) {
    const filtered = subjects.filter((subject) =>
      `${subject.name} ${subject.original_name} ${(subject.teachers || []).join(" ")}`
        .toLocaleLowerCase("it-IT").includes(query.toLocaleLowerCase("it-IT")));
    list.replaceChildren();
    if (!filtered.length) {
      list.append(el("p", "subject-empty", subjects.length ? "Nessuna materia trovata." : "Non risultano materie."));
      return;
    }
    for (const subject of filtered) {
      const row = button("", "subject-list-card", () => {
        Analytics.screen("subjects_detail");
        history.pushState({ ...(history.state || {}), bvApp: true, view: "subjects", subjectId: subject.id }, "");
        selectedId = subject.id;
        filter = "all";
        renderDetail();
      });
      const color = subject.color || "blue";
      row.dataset.color = color;
      if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(color)) {
        row.style.setProperty("--subject-accent", color);
      }
      const icon = el("span", "subject-list-icon", shortName(subject.name));
      icon.setAttribute("aria-hidden", "true");
      const text = el("span", "subject-list-copy");
      text.append(el("strong", "subject-list-name", subject.name || "Materia"));
      text.append(el("span", "subject-list-teacher", teachersLabel(subject.teachers)));
      const arrow = el("span", "subject-list-arrow", "›");
      arrow.setAttribute("aria-hidden", "true");
      row.append(icon, text, arrow);
      list.append(row);
    }
  }

  function renderList() {
    setViewTitle("subjects", VIEW_TITLES.subjects);
    syncBackButton();
    const heading = el("div", "page-heading");
    const search = document.createElement("input");
    search.className = "subjects-search";
    search.type = "search";
    search.placeholder = "Cerca materia o docente…";
    search.setAttribute("aria-label", "Cerca materia o docente");
    search.value = query;
    const list = el("div", "subjects-list");
    search.addEventListener("input", () => {
      Analytics.feature("subjects_search");
      query = search.value;
      renderSubjectCards(list);
    });
    root().replaceChildren(heading, search, list);
    renderSubjectCards(list);
  }

  function filteredItems(items) {
    if (filter === "all") return items;
    return items.filter((item) => item.filter === filter);
  }

  function renderTimeline(items) {
    const timeline = el("div", "subject-timeline");
    if (!items.length) {
      timeline.append(el("p", "subject-empty", "Nessun elemento per questo filtro."));
      return timeline;
    }
    for (const item of items) {
      const row = el("article", `subject-timeline-item ${item.type}`);
      const marker = el("span", "subject-timeline-marker");
      marker.setAttribute("aria-hidden", "true");
      const card = el("div", "subject-timeline-card");
      const meta = el("div", "subject-timeline-meta");
      meta.append(el("span", "subject-timeline-date", dateLabel(item.date, {
        weekday: "short", day: "numeric", month: "short", year: "numeric",
      })));
      meta.append(el("span", "subject-timeline-type",
        item.type === "grade" ? "Voto"
          : item.type === "verification" ? item.description
            : item.type === "homework" ? "Compito"
              : item.type === "lesson" ? "Lezione" : "Attività"));
      card.append(meta);
      if (item.value) card.append(el("strong", "subject-timeline-grade", item.value));
      card.append(el("h3", "", item.title));
      // Con testo vuoto il titolo è già l'etichetta del tipo (es. "Commento"):
      // la descrizione la ripeterebbe identica, quindi la ometto.
      if (item.description && item.description !== item.title && item.type !== "verification") {
        card.append(el("p", "subject-timeline-description", item.description));
      }
      if (item.manualEvent) {
        const actions = el("div", "manual-event-card-actions");
        actions.append(
          button("Modifica", "manual-event-action", () => ManualEvents.open({ event: item.manualEvent })),
          button("Elimina", "manual-event-action", () => ManualEvents.remove(item.manualEvent)),
        );
        card.append(actions);
      }
      row.append(marker, card);
      timeline.append(row);
    }
    return timeline;
  }

  function renderDetail() {
    const subject = subjects.find((item) => sameId(item.id, selectedId));
    if (!subject) {
      selectedId = null;
      return renderList();
    }
    setViewTitle("subjects", subject.name || "Materia");
    const items = itemsFor(subject);
    const stats = gradeData?.overall?.subjects?.find((item) => sameId(item.subjectId, subject.id));
    const average = stats?.average == null ? "—" : Number(stats.average).toFixed(1);
    const next = items.filter((item) => typeof item.date === "string" && item.date >= today())
      .sort((left, right) => String(left.date).localeCompare(String(right.date)))[0];

    const hero = el("section", "subject-detail-hero");
    const color = subject.color || "blue";
    hero.dataset.color = color;
    if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(color)) {
      hero.style.setProperty("--subject-accent", color);
    }
    hero.append(el("p", "subject-detail-teacher", teachersLabel(subject.teachers)));
    hero.append(el("h1", "", subject.name || "Materia"));
    const summary = el("div", "subject-detail-summary");
    // la media apre la schermata dei voti di questa materia
    const averageCard = stats
      ? button("", "subject-summary-card subject-average-card", () => {
        Analytics.feature("subject_average_open");
        navigateTo("grades");
        history.pushState({ ...(history.state || {}), betterviva: true, view: "grades", gradeSubject: true }, "");
        Grades.openSubject(subject.id);
      })
      : el("div", "subject-summary-card");
    averageCard.append(el("span", "subject-summary-label", "Media attuale"));
    averageCard.append(el("strong", "subject-summary-value", average));
    averageCard.append(el("span", "subject-summary-caption", stats ? `${stats.gradeCount || 0} voti · vedi tutti ›` : "0 voti"));
    const nextCard = el("div", "subject-summary-card subject-next-card");
    nextCard.append(el("span", "subject-summary-label", next ? "Prossimo evento" : "Registro"));
    nextCard.append(el("strong", "subject-next-title", next?.title || "Nessuna scadenza"));
    nextCard.append(el("span", "subject-summary-caption", next ? dateLabel(next.date) : `${items.length} elementi`));
    summary.append(averageCard, nextCard);
    hero.append(summary);

    const counts = {
      all: items.length,
      verification: items.filter((item) => item.filter === "verification").length,
      homework: items.filter((item) => item.filter === "homework").length,
      lesson: items.filter((item) => item.filter === "lesson").length,
    };
    const filters = [
      ["all", "Tutto"],
      ["verification", "Verifiche"],
      ["homework", "Compiti"],
      ["lesson", "Lezioni"],
    ];
    const pills = el("div", "subject-filters");
    pills.setAttribute("role", "group");
    pills.setAttribute("aria-label", "Filtra il registro");
    for (const [value, label] of filters) {
      const pill = button(`${label} ${counts[value]}`, `subject-filter${filter === value ? " active" : ""}`, () => {
        Analytics.feature("subjects_filter", value);
        filter = value;
        renderDetail();
      });
      pill.setAttribute("aria-pressed", String(filter === value));
      pills.append(pill);
    }

    const title = el("div", "subject-timeline-heading");
    title.append(el("h2", "", "Registro"));
    const actions = el("div", "subject-timeline-tools");
    actions.append(
      el("span", "", `${items.length} elementi`),
      button("＋ Evento", "manual-event-add", () => ManualEvents.open({ subjectId: subject.id })),
    );
    title.append(actions);
    root().replaceChildren(hero, pills, title, renderTimeline(filteredItems(items)));
  }

  async function load() {
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      loading = true;
      const timer = setTimeout(() => {
        if (loading) root().replaceChildren(createSpinner("subject-loading"));
      }, 250);
      try {
        const responses = await Promise.all(paths.map((path) => api(path)));
        const payloads = await Promise.all(responses.map(async (response, index) => {
          if (!response.ok) {
            const body = await response.json().catch(() => ({}));
            throw new Error(body.detail || `Impossibile caricare ${paths[index]}.`);
          }
          return response.json();
        }));
        subjects = payloads[0].subjects || [];
        gradeData = payloads[1];
        grades = gradeData.grades || [];
        events = payloads[2].events || [];
        lessons = payloads[3].lessons || [];
        selectedId == null ? renderList() : renderDetail();
      } catch (error) {
        if (error instanceof LoginRequired) {
          showLogin(error.message);
          return;
        }
        const retry = button("Riprova", "subject-retry", load);
        root().replaceChildren(
          el("p", "subject-error", error.message || "Impossibile caricare le materie."),
          retry,
        );
      } finally {
        clearTimeout(timer);
        loading = false;
      }
    })();
    try {
      await loadPromise;
    } finally {
      loadPromise = null;
    }
  }

  function open(subjectId = null) {
    show("subjects");
    selectedId = subjectId;
    if (subjectId != null) filter = "all";
    syncBackButton();
    history.replaceState(
      subjectId == null ? { bvApp: true, view: "subjects" }
        : { bvApp: true, view: "subjects", subjectId },
      "",
    );
    if (subjectId == null) query = "";
    root().replaceChildren();
    return load();
  }

  const isDetail = () => selectedId != null;

  function handleBack() {
    if (selectedId == null) return false;
    selectedId = null;
    filter = "all";
    renderList();
    return true;
  }

  window.addEventListener("bv-api-cache-update", ({ detail }) => {
    if (!paths.includes(detail.path) || $("view-subjects").hidden) return;
    if (detail.path === "/api/subjects") subjects = detail.data.subjects || [];
    else if (detail.path === "/api/grades") {
      gradeData = detail.data;
      grades = gradeData.grades || [];
    }
    else if (detail.path === "/api/events") events = detail.data.events || [];
    else if (detail.path === "/api/lessons") lessons = detail.data.lessons || [];
    if (loading) return;
    selectedId == null ? renderList() : renderDetail();
  });

  return { open, handleBack, isDetail };
})();
