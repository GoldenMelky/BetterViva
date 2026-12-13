"use strict";

const Notifications = (() => {
  const RETENTION_MS = 1 * 60 * 60 * 1000;
  const NEWS_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;   // le novità di BetterViva restano più a lungo
  const MAX_ITEMS = 100;
  const $ = (id) => document.getElementById(id);
  const stateKey = (scope) => `notifications:${scope}`;
  const states = new Map();
  const queues = new Map();
  let generation = 0;

  const element = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const text = (value) => typeof value === "string" || typeof value === "number" ? String(value) : "";

  function cleanState(state) {
    const now = Date.now();
    state.items = (Array.isArray(state.items) ? state.items : [])
      .filter((item) => Number.isFinite(item.createdAt)
        && item.createdAt >= now - (item.type === "news" ? NEWS_RETENTION_MS : RETENTION_MS))
      .sort((left, right) => right.createdAt - left.createdAt)
      .slice(0, MAX_ITEMS);
    state.snapshots ||= {};
    return state;
  }

  async function getState(scope) {
    if (!states.has(scope)) {
      const state = dbGet(stateKey(scope)).then((value) => cleanState(value || {
        snapshots: {},
        items: [],
      })).catch((error) => {
        states.delete(scope);
        throw error;
      });
      states.set(scope, state);
    }
    return states.get(scope);
  }

  function eventSnapshot(data) {
    return (Array.isArray(data?.events) ? data.events : []).filter((event) => event && !event.manual).map((event) => ({
      id: text(event.id),
      date: text(event.date),
      subject: text(event.subject),
      teacher: text(event.teacher),
      text: text(event.text),
      code: text(event.code),
      kind: text(event.kind),
      source: Array.isArray(event.source) ? event.source.filter((item) => typeof item === "string") : [],
    })).filter((event) => event.id);
  }

  function gradeSnapshot(data) {
    const occurrences = new Map();
    return (Array.isArray(data?.grades) ? data.grades : []).map((grade) => {
      const base = text(grade.gradeId ?? grade.evtId ?? grade.evtCode)
        || JSON.stringify([
          grade.subjectId, grade.evtDate, grade.periodPos, grade.componentDesc,
          grade.displayValue, grade.decimalValue, grade.teacherName,
        ]);
      const occurrence = occurrences.get(base) || 0;
      occurrences.set(base, occurrence + 1);
      return {
        id: `${base}:${occurrence}`,
        identity: JSON.stringify({
          base,
          occurrence,
        }),
        date: text(grade.evtDate),
        subject: text(grade.subjectName || grade.subjectDesc),
        value: text(grade.displayValue ?? grade.decimalValue),
        subjectId: grade.subjectId,
        periodPos: grade.periodPos,
        componentDesc: text(grade.componentDesc),
      };
    });
  }

  function noticeSnapshot(data) {
    const occurrences = new Map();
    return (Array.isArray(data?.items) ? data.items : []).map((item) => {
      const title = text(item.cntTitle || item.title || item.subject || item.comTitle || item.name)
        || "Comunicazione senza titolo";
      const base = item.evtCode != null && item.pubId != null
        ? `${item.evtCode}:${item.pubId}`
        : `${title}:${item.pubDT || item.date || item.comDate || ""}`;
      const occurrence = occurrences.get(base) || 0;
      occurrences.set(base, occurrence + 1);
      return {
        id: `${base}:${occurrence}`,
        title,
        date: text(item.pubDT || item.date || item.comDate || item.msgDate),
        evtCode: item.evtCode,
        pubId: item.pubId,
      };
    });
  }

  const NOTE_LABELS = {
    NTTE: "Nuova annotazione del docente",
    NTWN: "Nuovo richiamo",
    NTCL: "Nuova nota disciplinare",
    NTST: "Nuova sanzione disciplinare",
  };

  function noteSnapshot(data) {
    return Object.keys(NOTE_LABELS).flatMap((code) => (
      (Array.isArray(data?.[code]) ? data[code] : [])
        .filter((item) => item && typeof item === "object" && item.evtId != null)
        .map((item) => ({
          id: `${code}:${item.evtId}`,
          evtCode: code,
          evtId: item.evtId,
          date: text(item.evtDate),
          author: text(item.authorName),
          warningType: text(item.warningType),
        }))
    ));
  }

  function snapshotFor(path, data) {
    if (path === "/api/events") return eventSnapshot(data);
    if (path === "/api/grades") return gradeSnapshot(data);
    if (path === "/api/noticeboard") return noticeSnapshot(data);
    if (path === "/api/notes") return noteSnapshot(data);
    return null;
  }

  function displayDate(value) {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? value
      : new Intl.DateTimeFormat("it-IT", { day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
  }

  // change: "new" | "modified" | "removed" (serve al banner di riepilogo)
  function createItem(type, title, description, target, change = "new") {
    return {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
      type,
      title,
      description,
      eventDate: target.eventDate || "",
      target,
      change,
      createdAt: Date.now(),
      readAt: null,
    };
  }

  function eventTitle(event, change) {
    const category = event.kind === "verifica" ? "verifica"
      : event.kind === "interrogazione" ? "interrogazione"
        : event.source.includes("homework") ? "compito" : "evento";
    const verb = change === "new" ? (category === "verifica" || category === "interrogazione" ? "Nuova" : "Nuovo")
      : change === "modified" ? (category === "verifica" || category === "interrogazione"
        ? `${category[0].toUpperCase()}${category.slice(1)} modificata`
        : `${category[0].toUpperCase()}${category.slice(1)} modificato`)
        : (category === "verifica" || category === "interrogazione"
          ? `${category[0].toUpperCase()}${category.slice(1)} rimossa`
          : `${category[0].toUpperCase()}${category.slice(1)} rimosso`);
    return `${verb} ${category} - ${event.subject || "Evento"}`;
  }

  function diffEvents(previous, current) {
    const oldById = new Map(previous.map((event) => [event.id, event]));
    const matchedOld = new Set();
    const oldForCurrent = new Map();
    for (const event of current) {
      const old = oldById.get(event.id);
      if (!old) continue;
      matchedOld.add(old.id);
      oldForCurrent.set(event.id, old);
    }

    const matchUnique = (keyFor) => {
      const oldGroups = new Map();
      const newGroups = new Map();
      for (const event of previous) {
        if (matchedOld.has(event.id)) continue;
        const key = keyFor(event);
        if (key) oldGroups.set(key, [...(oldGroups.get(key) || []), event]);
      }
      for (const event of current) {
        if (oldForCurrent.has(event.id)) continue;
        const key = keyFor(event);
        if (key) newGroups.set(key, [...(newGroups.get(key) || []), event]);
      }
      for (const [key, oldEvents] of oldGroups) {
        const newEvents = newGroups.get(key);
        if (oldEvents.length !== 1 || newEvents?.length !== 1) continue;
        matchedOld.add(oldEvents[0].id);
        oldForCurrent.set(newEvents[0].id, oldEvents[0]);
      }
    };
    const sourceKey = (event) => event.source.slice().sort().join(",");
    matchUnique((event) => event.code ? `code:${event.code}` : "");
    matchUnique((event) => `day:${event.date}:${event.subject}:${sourceKey(event)}`);
    matchUnique((event) => `text:${event.subject}:${event.text}:${sourceKey(event)}`);

    const items = [];
    for (const event of current) {
      const old = oldForCurrent.get(event.id);
      if (!old) {
        items.push(createItem("event", eventTitle(event, "new"), event.text, {
          view: "home", date: event.date, eventDate: event.date, eventId: event.id, event,
        }, "new"));
      } else if (old.date !== event.date || old.subject !== event.subject
        || old.teacher !== event.teacher || old.text !== event.text || old.kind !== event.kind) {
        items.push(createItem("event", eventTitle(event, "modified"), event.text, {
          view: "home", date: event.date, eventDate: event.date, eventId: event.id, event,
        }, "modified"));
      }
    }
    for (const event of previous) {
      if (!matchedOld.has(event.id)) {
        items.push(createItem("event", eventTitle(event, "removed"), event.text, {
          view: "home", date: event.date, eventDate: event.date, eventId: event.id, event: { ...event, removed: true },
        }, "removed"));
      }
    }
    return items;
  }

  function diffGrades(previous, current) {
    const previousById = new Map(previous.map((grade) => [grade.id, grade]));
    return current.flatMap((grade) => {
      const old = previousById.get(grade.id);
      if (old && old.date === grade.date && old.subject === grade.subject && old.value === grade.value) return [];
      return [createItem("grade", `${old ? "Voto modificato" : "Nuovo voto"} - ${grade.subject || "Materia"}`,
        [grade.value, grade.componentDesc].filter(Boolean).join(" · "),
        {
          view: "grades",
          eventDate: grade.date,
          gradeIdentity: grade.identity,
          grade: {
            subjectName: grade.subject,
            subjectDesc: grade.subject,
            displayValue: grade.value,
            evtDate: grade.date,
            componentDesc: grade.componentDesc,
          },
        }, old ? "modified" : "new")];
    });
  }

  function diffNotices(previous, current) {
    const previousById = new Map(previous.map((notice) => [notice.id, notice]));
    return current.flatMap((notice) => {
      const old = previousById.get(notice.id);
      if (old && old.title === notice.title && old.date === notice.date) return [];
      return [createItem("notice",
        `${old ? "Comunicazione modificata" : "Nuova comunicazione"} - ${notice.title || "Comunicazione"}`,
        "", { view: "noticeboard", eventDate: notice.date, evtCode: notice.evtCode, pubId: notice.pubId },
        old ? "modified" : "new")];
    });
  }

  // Notifica solo le note nuove: aprire una nota ne cambia il testo ma non è una novità.
  // Il contenuto non compare mai nella notifica, perché leggerlo lo segnerebbe come letto.
  function diffNotes(previous, current) {
    const known = new Set(previous.map((note) => note.id));
    return current.filter((note) => !known.has(note.id)).map((note) => createItem("note",
      NOTE_LABELS[note.evtCode],
      [note.warningType, note.author && titleCase(note.author)].filter(Boolean).join(" · "),
      { view: "notes", eventDate: note.date, evtCode: note.evtCode, evtId: note.evtId }));
  }

  function updateBadge(state) {
    const button = $("notifications-button");
    const count = $("notifications-count");
    if (!button || !count) return;
    const unread = state?.items?.filter((item) => !item.readAt).length || 0;
    count.hidden = unread === 0;
    count.textContent = unread > 9 ? "9+" : String(unread);
    button.setAttribute("aria-label", unread
      ? `Novità, ${unread} non lette`
      : "Novità");
  }

  function groupLabel(type) {
    return ({ news: "Progetto originale", event: "Agenda", grade: "Voti", notice: "Bacheca", note: "Note" })[type] || "Novità";
  }

  function renderDialog(state, error = "") {
    const list = $("notifications-list");
    if (!list) return;
    list.replaceChildren();
    if (error) {
      list.append(element("p", "notifications-empty", "Impossibile caricare le novità salvate."));
      return;
    }
    if (!state.items.length) {
      list.append(element("p", "notifications-empty", "Nessuna novità nell'ultima ora."));
    } else {
      for (const type of ["news", "event", "grade", "notice", "note"]) {
        const items = state.items.filter((item) => item.type === type);
        if (!items.length) continue;
        const group = element("section", "notifications-group");
        group.append(element("h3", "", groupLabel(type)));
        for (const item of items) {
          const row = element("div", "notification-row");
          const button = element("button", `notification-item${item.readAt ? "" : " unread"}`);
          button.type = "button";
          const heading = element("span", "notification-heading");
          heading.append(element("span", "notification-title", item.title));
          if (item.eventDate) {
            const date = element("time", "notification-event-date", displayDate(item.eventDate));
            date.dateTime = item.eventDate;
            heading.append(date);
          }
          button.append(heading);
          if (item.description) button.append(element("span", "notification-description", item.description));
          button.addEventListener("click", async () => {
            Analytics.feature("notification_open", item.target?.view || "");
            await markItemRead(item.id);
            $("notifications-dialog").close();
            window.dispatchEvent(new CustomEvent("bv-notification-open", { detail: item.target }));
          });
          const dismiss = element("button", "notification-dismiss", "×");
          dismiss.type = "button";
          dismiss.setAttribute("aria-label", "Rimuovi questa notifica");
          dismiss.addEventListener("click", () => { Analytics.feature("notification_dismiss", "button"); dismissItem(item.id); });
          row.append(button, dismiss);
          enableSwipeDismiss(row, item.id);
          group.append(row);
        }
        list.append(group);
      }
    }
  }

  // Trascinando una notifica di lato (touch/penna) la si rimuove; col mouse c'è il tasto ×
  function enableSwipeDismiss(row, id) {
    const THRESHOLD = 90;
    let startX = 0, startY = 0, dx = 0, tracking = false, dragging = false, justDragged = false;
    const reset = () => {
      row.classList.remove("dragging");
      row.style.transform = "";
      row.style.opacity = "";
    };
    row.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" || event.target.closest(".notification-dismiss")) return;
      tracking = true; dragging = false; dx = 0;
      startX = event.clientX; startY = event.clientY;
    });
    row.addEventListener("pointermove", (event) => {
      if (!tracking) return;
      const moveX = event.clientX - startX;
      const moveY = event.clientY - startY;
      if (!dragging) {
        if (Math.abs(moveX) < 10 || Math.abs(moveX) < Math.abs(moveY)) return;
        dragging = true;
        row.setPointerCapture(event.pointerId);
        row.classList.add("dragging");
      }
      dx = moveX;
      row.style.transform = `translateX(${dx}px)`;
      row.style.opacity = String(Math.max(0.25, 1 - Math.abs(dx) / Math.max(1, row.offsetWidth)));
    });
    const finish = () => {
      if (!tracking) return;
      tracking = false;
      if (!dragging) return;
      dragging = false;
      justDragged = true;
      setTimeout(() => { justDragged = false; }, 50);
      if (Math.abs(dx) >= THRESHOLD) {
        row.classList.remove("dragging");
        row.style.transform = `translateX(${dx > 0 ? "110%" : "-110%"})`;
        row.style.opacity = "0";
        Analytics.feature("notification_dismiss", "swipe");
        setTimeout(() => dismissItem(id), 160);
      } else {
        reset();
      }
    };
    row.addEventListener("pointerup", finish);
    row.addEventListener("pointercancel", () => {
      if (tracking && dragging) reset();
      tracking = false; dragging = false;
    });
    // dopo il trascinamento il click sul pulsante non deve aprire la notifica
    row.addEventListener("click", (event) => {
      if (!justDragged) return;
      event.stopPropagation();
      event.preventDefault();
    }, true);
  }

  async function dismissItem(id) {
    const scope = cacheScope;
    if (!scope) return;
    try {
      const state = cleanState(await getState(scope));
      state.items = state.items.filter((item) => item.id !== id);
      await dbSet(stateKey(scope), state);
      if (scope !== cacheScope) return;
      updateBadge(state);
      if ($("notifications-dialog").open) renderDialog(state);
      if (!$("view-debug")?.hidden) await refreshDebugPanel();
    } catch (error) {
      console.error("Impossibile rimuovere la notifica.", error);
      $("notifications-list")?.append(element("p", "notifications-error", "Impossibile rimuovere la notifica. Riprova."));
    }
  }

  async function markItemRead(id) {
    const scope = cacheScope;
    if (!scope) return;
    try {
      const state = cleanState(await getState(scope));
      const item = state.items.find((entry) => entry.id === id);
      if (!item || item.readAt) return;
      item.readAt = Date.now();
      await dbSet(stateKey(scope), state);
      if (scope !== cacheScope) return;
      updateBadge(state);
      if ($("notifications-dialog").open) renderDialog(state);
    } catch (error) {
      console.error("Impossibile segnare la notifica come letta.", error);
      $("notifications-list")?.append(element("p", "notifications-error",
        "Impossibile aggiornare lo stato di lettura."));
    }
  }

  async function clearItems(state = null) {
    const scope = cacheScope;
    if (!scope) return;
    try {
      const current = state || cleanState(await getState(scope));
      current.items = [];
      await dbSet(stateKey(scope), current);
      if (scope !== cacheScope) return;
      updateBadge(current);
      if ($("notifications-dialog").open) renderDialog(current);
      if (!$("view-debug")?.hidden) await refreshDebugPanel();
    } catch (error) {
      console.error("Impossibile pulire le notifiche.", error);
      const list = $("notifications-list");
      list?.append(element("p", "notifications-error", "Impossibile pulire le notifiche. Riprova."));
    }
  }

  async function refreshBadge() {
    const scope = cacheScope;
    const currentGeneration = generation;
    if (!scope) return;
    try {
      await (queues.get(scope) || Promise.resolve());
      const state = cleanState(await getState(scope));
      if (currentGeneration === generation && scope === cacheScope) {
        updateBadge(state);
        await dbSet(stateKey(scope), state);
      }
    } catch (error) {
      console.error("Impossibile leggere le notifiche locali.", error);
    }
  }

  async function open() {
    Analytics.feature("notifications_open");
    const dialog = $("notifications-dialog");
    const scope = cacheScope;
    const currentGeneration = generation;
    if (!scope) return;
    dialog.showModal();
    try {
      const state = cleanState(await getState(scope));
      if (currentGeneration !== generation || scope !== cacheScope) {
        dialog.close();
        return;
      }
      renderDialog(state);   // la lista mostra ancora le novità come "non lette"...
      if (state.items.some((item) => !item.readAt)) {   // ...ma il bollino si azzera all'apertura
        const now = Date.now();
        for (const item of state.items) item.readAt ||= now;
        updateBadge(state);
      }
      await dbSet(stateKey(scope), state);
    } catch (error) {
      console.error("Impossibile aprire le notifiche locali.", error);
      renderDialog({ items: [] }, error);
    }
  }

  function debugStatus(message, error = false) {
    const status = $("debug-notifications-status");
    if (!status) return;
    status.textContent = message;
    status.classList.toggle("error", error);
  }

  async function loadDebugData(type) {
    const path = ({ task: "/api/events", grade: "/api/grades", notice: "/api/noticeboard" })[type];
    if (!path) throw new Error("Tipo di notifica non valido.");
    const scope = cacheScope;
    if (!scope) throw new Error("Accedi prima di usare la modalità debug.");
    let cached = await dbGet(cacheKey(scope, path));
    if (!cached) {
      const response = await api(path);
      if (!response.ok) throw new Error(`Caricamento non riuscito (${response.status}).`);
      cached = { data: await response.json() };
    }
    return cached.data;
  }

  function latestByDate(items, dateOf) {
    return [...items].sort((left, right) => (
      String(dateOf(right) || "").localeCompare(String(dateOf(left) || ""))
    ))[0];
  }

  async function addDebugNotification(type) {
    try {
      const data = await loadDebugData(type);
      let item;
      if (type === "task") {
        const event = latestByDate(
          (data.events || []).filter((entry) => entry.source?.includes("homework")),
          (entry) => entry.date,
        );
        if (!event) throw new Error("Non ci sono compiti in cache da usare.");
        const detail = [event.subject, displayDate(event.date), event.text].filter(Boolean).join(" · ");
        item = createItem("event", eventTitle(event, "new"), event.text || detail, {
          view: "home", date: event.date, eventDate: event.date, eventId: event.id, event,
        });
      } else if (type === "grade") {
        const grades = Array.isArray(data.grades) ? data.grades : [];
        const grade = latestByDate(grades, (entry) => entry.evtDate);
        if (!grade) throw new Error("Non ci sono voti in cache da usare.");
        const index = grades.indexOf(grade);
        const snapshot = gradeSnapshot(data)[index];
        item = createItem("grade", `Nuovo voto - ${grade.subjectName || grade.subjectDesc || "Materia"}`,
          [grade.displayValue ?? grade.decimalValue, grade.componentDesc].filter(Boolean).join(" · "),
          {
            view: "grades",
            eventDate: grade.evtDate,
            gradeIdentity: snapshot.identity,
            grade: {
              subjectName: grade.subjectName,
              subjectDesc: grade.subjectDesc,
              displayValue: grade.displayValue ?? grade.decimalValue,
              evtDate: grade.evtDate,
              componentDesc: grade.componentDesc,
            },
          });
      } else if (type === "notice") {
        const notice = latestByDate(data.items || [],
          (entry) => entry.pubDT || entry.date || entry.comDate || entry.msgDate);
        if (!notice) throw new Error("Non ci sono avvisi in cache da usare.");
        const noticeTitle = notice.cntTitle || notice.title || notice.comTitle || "Comunicazione senza titolo";
        const noticeDate = notice.pubDT || notice.date || notice.comDate || notice.msgDate;
        item = createItem("notice", `Nuovo avviso - ${noticeTitle}`, "",
          { view: "noticeboard", eventDate: noticeDate, evtCode: notice.evtCode, pubId: notice.pubId });
      } else {
        throw new Error("Tipo di notifica non valido.");
      }

      const scope = cacheScope;
      const state = cleanState(await getState(scope));
      state.items.unshift(item);
      cleanState(state);
      await dbSet(stateKey(scope), state);
      if (scope !== cacheScope) return;
      updateBadge(state);
      if ($("notifications-dialog").open) renderDialog(state);
      await refreshDebugPanel();
      debugStatus("Notifica aggiunta.");
    } catch (error) {
      console.error("Impossibile aggiungere la notifica di debug.", error);
      debugStatus(error.message || "Impossibile aggiungere la notifica.", true);
    }
  }

  async function refreshDebugPanel() {
    const scope = cacheScope;
    if (!scope) return;
    try {
      const state = cleanState(await getState(scope));
      const lines = [
        `Account cache: ${scope.slice(0, 12)}`,
        `Notifiche: ${state.items.length} (non lette: ${state.items.filter((item) => !item.readAt).length})`,
        ...["/api/events", "/api/grades", "/api/noticeboard", "/api/notes"].map((path) => {
          const count = state.snapshots[path]?.length ?? "non inizializzato";
          return `${path}: ${count} elementi nello snapshot`;
        }),
      ];
      $("debug-notifications-info").textContent = lines.join("\n");
    } catch (error) {
      console.error("Impossibile leggere lo stato debug delle notifiche.", error);
      debugStatus("Impossibile leggere lo stato locale.", true);
    }
  }

  async function pruneExpired() {
    const scope = cacheScope;
    if (!scope) return;
    try {
      const state = await getState(scope);
      const previousCount = state.items.length;
      cleanState(state);
      if (state.items.length === previousCount) return;
      await dbSet(stateKey(scope), state);
      if (scope !== cacheScope) return;
      updateBadge(state);
      if ($("notifications-dialog").open) renderDialog(state);
    } catch (error) {
      console.error("Impossibile rimuovere le notifiche scadute.", error);
    }
  }

  function clear() {
    generation++;
    states.clear();
    queues.clear();
    updateBadge(null);
  }

  // Avvisa i banner (banners.js) che sono arrivate notifiche nuove
  function announceAdded(items) {
    window.dispatchEvent(new CustomEvent("bv-notifications-added", { detail: { items } }));
  }

  // Aggiunge le novità di BetterViva (aggiornamenti/comunicazioni, vedi news.js) alla lista
  async function addNews(list) {
    const scope = cacheScope;
    const currentGeneration = generation;
    if (!scope || !Array.isArray(list) || !list.length) return [];
    const state = cleanState(await getState(scope));
    const added = [];
    for (const news of list) {
      if (state.items.some((item) => item.type === "news" && item.target?.news?.id === news.id)) continue;
      const item = createItem("news", news.title, news.subtitle, { view: "news", eventDate: news.date, news });
      state.items.push(item);
      added.push(item);
    }
    if (!added.length) return [];
    cleanState(state);
    if (currentGeneration !== generation || scope !== cacheScope) return [];
    await dbSet(stateKey(scope), state);
    updateBadge(state);
    if ($("notifications-dialog").open) renderDialog(state);
    announceAdded(added);
    return added;
  }

  async function processUpdate(scope, detail, currentGeneration) {
    const next = snapshotFor(detail.path, detail.data);
    if (!next) return;
    const state = cleanState(await getState(scope));
    const previous = state.snapshots[detail.path]
      || (detail.previous ? snapshotFor(detail.path, detail.previous) : null);
    let diff = [];
    if (previous) {
      diff = detail.path === "/api/events" ? diffEvents(previous, next)
        : detail.path === "/api/grades" ? diffGrades(previous, next)
          : detail.path === "/api/notes" ? diffNotes(previous, next)
            : diffNotices(previous, next);
      state.items.push(...diff);
    }
    state.snapshots[detail.path] = next;
    cleanState(state);
    if (currentGeneration !== generation || scope !== cacheScope) return;
    await dbSet(stateKey(scope), state);
    updateBadge(state);
    if ($("notifications-dialog").open) renderDialog(state);
    if (previous && diff.length) announceAdded(diff);
  }

  window.addEventListener("bv-api-cache-update", ({ detail }) => {
    if (!cacheScope) return;
    const scope = cacheScope;
    const currentGeneration = generation;
    const previous = queues.get(scope) || Promise.resolve();
    const pending = previous
      .then(() => processUpdate(scope, detail, currentGeneration))
      .catch((error) => console.error("Impossibile aggiornare le notifiche locali.", error));
    queues.set(scope, pending);
    pending.finally(() => {
      if (queues.get(scope) === pending) queues.delete(scope);
    });
  });

  $("notifications-button")?.addEventListener("click", open);
  $("notifications-close")?.addEventListener("click", () => $("notifications-dialog").close());
  $("notifications-clear")?.addEventListener("click", () => { Analytics.feature("notifications_clear"); clearItems(); });
  $("debug-clear-notifications")?.addEventListener("click", () => clearItems());
  $("debug-add-task")?.addEventListener("click", () => addDebugNotification("task"));
  $("debug-add-grade")?.addEventListener("click", () => addDebugNotification("grade"));
  $("debug-add-notice")?.addEventListener("click", () => addDebugNotification("notice"));
  setInterval(pruneExpired, 60_000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) pruneExpired();
  });

  return { open, refreshBadge, refreshDebugPanel, clearItems, clear, addNews, markRead: markItemRead };
})();
