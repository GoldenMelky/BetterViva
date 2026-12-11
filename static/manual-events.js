"use strict";

const ManualEvents = (() => {
  const WEEKDAYS = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"];
  const WEEKDAY_VALUES = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const TYPES = [
    ["compito", "Compito"],
    ["commento", "Commento"],
    ["verifica", "Verifica"],
    ["interrogazione", "Interrogazione"],
  ];
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (label, cls, action) => {
    const node = el("button", cls, label);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  };
  const localDate = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  const form = el("form", "manual-event-form");
  // Validazione nativa disattivata sul form: senza, la validazione interattiva
  // del browser blocca il click su "Salva" prima che parta il submit e mostra
  // il bubble nella lingua del browser, rendendo inutilizzabile il messaggio
  // italiano nello status (issue 6 del report QA). Tutti i controlli sono
  // fatti a mano in submit(), senza form.reportValidity(): anche quello mostra
  // il bubble nativo e oscurava i messaggi italiani (date vuote, fine
  // ricorrenza precedente alla data iniziale).
  form.noValidate = true;
  const heading = el("h2", "", "Nuovo evento");
  heading.id = "manual-event-title";
  const date = document.createElement("input");
  date.type = "date";
  date.id = "manual-event-date";
  date.required = true;
  date.className = "manual-event-control";
  const subject = document.createElement("select");
  subject.id = "manual-event-subject";
  subject.required = true;
  subject.className = "manual-event-control";
  const typeField = el("fieldset", "manual-event-type-field");
  typeField.append(el("legend", "", "Tipo di evento"));
  const typeTabs = el("div", "manual-event-type-tabs");
  typeTabs.setAttribute("role", "group");
  typeTabs.setAttribute("aria-label", "Tipo di evento");
  const typeButtons = new Map();
  TYPES.forEach(([value, label]) => {
    const option = button(label, "manual-event-type-tab", () => selectType(value));
    option.setAttribute("aria-pressed", "false");
    typeTabs.append(option);
    typeButtons.set(value, option);
  });
  typeField.append(typeTabs);
  const text = document.createElement("textarea");
  text.id = "manual-event-text";
  text.className = "manual-event-control";
  text.maxLength = 500;
  text.rows = 3;
  text.placeholder = "Aggiungi un testo (facoltativo)";
  const repeat = document.createElement("input");
  repeat.type = "checkbox";
  repeat.id = "manual-event-repeat";
  const repeatLabel = el("label", "manual-event-check", "");
  repeatLabel.append(repeat, document.createTextNode(" Interrogazione periodica"));
  const repeatOptions = el("div", "manual-event-repeat-options");
  const daysField = el("fieldset", "manual-event-days");
  const daysLegend = el("legend", "", "Ripeti nei giorni");
  daysField.append(daysLegend);
  const weekdayInitials = ["L", "M", "M", "G", "V", "S", "D"];
  const dayChecks = WEEKDAYS.map((label, index) => {
    const toggle = button(weekdayInitials[index], "manual-event-day", () => {
      const selected = toggle.getAttribute("aria-checked") !== "true";
      toggle.setAttribute("aria-checked", String(selected));
      Analytics.feature("manual_event_repeat_day", WEEKDAY_VALUES[index]);
    });
    toggle.setAttribute("role", "checkbox");
    toggle.setAttribute("aria-label", label);
    toggle.setAttribute("aria-checked", "false");
    daysField.append(toggle);
    return toggle;
  });
  const shortcut = button("Usa giorni della materia", "manual-event-shortcut", selectSubjectDays);
  const repeatUntil = document.createElement("input");
  repeatUntil.type = "date";
  repeatUntil.id = "manual-event-until";
  repeatUntil.className = "manual-event-control";
  repeatUntil.required = true;
  repeatOptions.append(daysField, shortcut);
  repeatOptions.hidden = true;
  const dateRow = el("div", "manual-event-date-row");
  const dateField = field("Data", date);
  dateField.classList.add("manual-event-date-field");
  const repeatUntilField = field("Fine ricorrenza", repeatUntil);
  repeatUntilField.hidden = true;
  dateRow.append(dateField, repeatUntilField);
  const status = el("p", "manual-event-status", "");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const cancel = button("Annulla", "manual-event-cancel", () => Sheet.close());
  const removeButton = button("Elimina evento", "manual-event-delete", async () => {
    removeButton.disabled = true;
    try {
      if (await remove(editing)) Sheet.close();
    } finally {
      removeButton.disabled = false;
    }
  });
  const save = el("button", "manual-event-save", "Salva");
  save.type = "submit";
  const actions = el("div", "manual-event-actions");
  actions.append(cancel, save);
  removeButton.hidden = true;

  function field(label, control) {
    const wrapper = el("label", "manual-event-field", label);
    wrapper.append(control);
    return wrapper;
  }

  form.append(
    heading,
    field("Materia", subject),
    dateRow,
    typeField,
    repeatLabel,
    repeatOptions,
    field("Testo (facoltativo)", text),
    removeButton,
    status,
    actions,
  );

  let editing = null;
  let opening = false;
  let removing = false;
  let selectedType = "compito";

  function selectedDays() {
    return dayChecks.flatMap((toggle, index) =>
      toggle.getAttribute("aria-checked") === "true" ? [index] : []);
  }

  // Giorno della settimana (0 = lunedì, come le date di build_manual_events)
  // di una data ISO, calcolato in fuso locale.
  function weekdayOf(iso) {
    const [year, month, day] = String(iso).split("-").map(Number);
    if (!year || !month || !day) return null;
    return (new Date(year, month - 1, day).getDay() + 6) % 7;
  }

  // true se almeno un giorno scelto ricade tra due date ISO (estremità incluse):
  // senza, la ricorrenza non produrrebbe alcuna occorrenza visibile.
  function hasOccurrence(fromIso, toIso, weekdays) {
    const [fy, fm, fd] = fromIso.split("-").map(Number);
    const [ty, tm, td] = toIso.split("-").map(Number);
    const cursor = new Date(fy, fm - 1, fd);
    const last = new Date(ty, tm - 1, td);
    while (cursor <= last) {
      if (weekdays.includes((cursor.getDay() + 6) % 7)) return true;
      cursor.setDate(cursor.getDate() + 1);
    }
    return false;
  }

  function selectType(value) {
    selectedType = value;
    typeButtons.forEach((tab, key) => tab.setAttribute("aria-pressed", String(key === value)));
    updateRepeatVisibility();
    Analytics.feature("manual_event_type_select", value);
  }

  function updateRepeatVisibility() {
    const allowed = selectedType === "interrogazione";
    repeatLabel.hidden = !allowed;
    if (!allowed) repeat.checked = false;
    repeatOptions.hidden = !allowed || !repeat.checked;
    repeatUntil.min = date.value;
    repeatUntil.disabled = repeatOptions.hidden;
    repeatUntilField.hidden = repeatOptions.hidden;
    dateRow.classList.toggle("is-repeating", !repeatUntilField.hidden);
    dayChecks.forEach((toggle) => { toggle.disabled = repeatOptions.hidden; });
    shortcut.disabled = repeatOptions.hidden;
  }

  async function loadSubjects(selectedId) {
    const response = await api("/api/subjects");
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Impossibile caricare le materie.");
    if (!Array.isArray(data.subjects)) throw new Error("La risposta delle materie non è valida.");
    const placeholder = el("option", "", "Seleziona una materia");
    placeholder.value = "";
    placeholder.disabled = true;
    subject.replaceChildren(placeholder);
    data.subjects.forEach((item) => {
      if (item?.id == null || typeof item.name !== "string") return;
      const option = el("option", "", item.name);
      option.value = String(item.id);
      subject.append(option);
    });
    subject.value = selectedId == null ? "" : String(selectedId);
  }

  async function refreshEvents() {
    if (cacheScope) await refreshCachedApi("/api/events", cacheScope, {}, true);
  }

  // min/max del campo data dall'anno scolastico che il server usa per gli eventi
  // (start/end in /api/events): senza limiti si poteva scegliere una data fuori
  // anno, che poi non veniva mostrata in nessuna vista. Se la lettura fallisce il
  // campo resta libero: la validazione lato server rifiuta comunque con un errore.
  async function applySchoolYearBounds() {
    try {
      const response = await api("/api/events");
      const data = await response.json().catch(() => ({}));
      if (typeof data.start === "string" && typeof data.end === "string") {
        date.min = data.start;
        date.max = data.end;
      }
    } catch (error) {
      // confini non disponibili: niente min/max, la validazione resta lato server
    }
  }

  function showError(error) {
    if (error instanceof LoginRequired) {
      Sheet.close();
      showLogin(error.message);
      return;
    }
    status.textContent = error.message || "Impossibile salvare l’evento.";
  }

  async function open({ event = null, subjectId = null, date: presetDate = null, source = "" } = {}) {
    if (opening) return;
    opening = true;
    editing = event?.manual ? event : null;
    form.reset();
    heading.textContent = editing ? "Modifica evento" : "Nuovo evento";
    removeButton.hidden = !editing;
    // In modifica si riparte dalla data iniziale della ricorrenza (manual_start),
    // non dalla prima occorrenza; in creazione si può partire da una data
    // predefinita (es. il giorno aperto nel calendario), altrimenti da oggi.
    date.value = editing?.manual_start || editing?.date || presetDate || localDate();
    text.value = editing?.text || "";
    selectedType = editing?.manual_type || (editing?.kind === "interrogazione" ? "interrogazione"
      : editing?.kind === "verifica" ? "verifica" : "compito");
    typeButtons.forEach((tab, value) => tab.setAttribute("aria-pressed", String(value === selectedType)));
    repeat.checked = !!editing?.repeat_weekdays?.length;
    repeatUntil.value = editing?.repeat_until || date.value;
    dayChecks.forEach((toggle, index) => {
      toggle.setAttribute("aria-checked", String(editing?.repeat_weekdays?.includes(index) || false));
    });
    status.textContent = "Caricamento materie…";
    updateRepeatVisibility();
    Sheet.open(form);
    // `source` distingue l'ingresso (es. "calendar" dal giorno del calendario);
    // resta una scelta tra poche opzioni, mai testo libero (checklist H).
    Analytics.feature(editing ? "manual_event_edit_open" : "manual_event_open", source);
    try {
      await Promise.all([
        loadSubjects(subjectId ?? editing?.subject_id ?? null),
        applySchoolYearBounds(),
      ]);
      status.textContent = "";
      subject.focus();
    } catch (error) {
      showError(error);
    } finally {
      opening = false;
    }
  }

  async function submit(event) {
    event.preventDefault();
    // La materia è obbligatoria: mi appoggiavo solo a reportValidity() (bubble di
    // validazione nativo), poco affidabile dentro la bottom sheet — senza materia il
    // salvataggio falliva "in silenzio". Mostro un messaggio nello status, come per
    // gli altri campi, e ci foco il selettore.
    if (!subject.value) {
      status.textContent = "Seleziona una materia.";
      subject.focus();
      return;
    }
    // Data vuota: il controllo va prima di quello sull'anno scolastico, perché
    // una data vuota confrontata con min/max sembrerebbe "fuori anno".
    if (!date.value) {
      status.textContent = "Inserisci una data.";
      date.focus();
      return;
    }
    // Data fuori dall'anno scolastico: messaggio esplicito nello status invece
    // del bubble nativo (poco affidabile dentro la sheet); il confronto funziona
    // perché le date sono in formato ISO (YYYY-MM-DD).
    if ((date.min && date.value < date.min) || (date.max && date.value > date.max)) {
      status.textContent = "La data è fuori dall'anno scolastico corrente: scegli un giorno tra settembre e agosto.";
      date.focus();
      return;
    }
    const weekdays = repeat.checked ? selectedDays() : [];
    if (repeat.checked && !weekdays.length) {
      status.textContent = "Seleziona almeno un giorno della settimana.";
      return;
    }
    if (repeat.checked) {
      if (!repeatUntil.value) {
        status.textContent = "Indica la data finale della ricorrenza.";
        repeatUntil.focus();
        return;
      }
      // Il server accetta una fine uguale alla data iniziale: il messaggio
      // rispecchia quella regola (prima diceva "successiva", escludendo i casi
      // in cui le due date coincidono).
      if (repeatUntil.value < date.value) {
        status.textContent = "La fine della ricorrenza non può essere precedente alla data iniziale.";
        repeatUntil.focus();
        return;
      }
      // Oltre la fine dell'anno scolastico le occorrenze non vengono mostrate
      // in nessuna vista: meglio rifiutare subito che salvare un evento muto.
      if (date.max && repeatUntil.value > date.max) {
        status.textContent = "La fine della ricorrenza deve rientrare nell'anno scolastico corrente.";
        repeatUntil.focus();
        return;
      }
      // Ricorrenze "scomparite": se nessun giorno scelto cade tra la data
      // iniziale e la fine (es. dal venerdì, solo lunedì, fine domenica) il
      // server salvava lo stesso ma l'evento non appariva in nessuna vista.
      if (!hasOccurrence(date.value, repeatUntil.value, weekdays)) {
        status.textContent = "Nessun giorno scelto ricade tra la data iniziale e la fine: allunga il periodo o scegli giorni diversi.";
        return;
      }
    }
    const payload = {
      date: date.value,
      subject_id: Number(subject.value),
      type: selectedType,
      text: text.value.trim() || null,
      repeat_weekdays: weekdays,
      repeat_until: repeat.checked ? repeatUntil.value : null,
    };
    save.disabled = true;
    cancel.disabled = true;
    status.textContent = "Salvataggio…";
    try {
      const path = editing ? `/api/manual-events/${editing.manual_id}` : "/api/manual-events";
      const response = await api(path, {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.detail || "Impossibile salvare l’evento.");
      Sheet.close();
      await refreshEvents();
    } catch (error) {
      showError(error);
    } finally {
      save.disabled = false;
      cancel.disabled = false;
    }
  }

  async function selectSubjectDays() {
    Analytics.feature("manual_event_schedule_shortcut");
    shortcut.disabled = true;
    status.textContent = "Caricamento orario…";
    try {
      const response = await api("/api/timetable");
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "Impossibile caricare l’orario.");
      if (!Array.isArray(data.cells)) throw new Error("L’orario non è valido.");
      const days = new Set(data.cells
        .filter((cell) => cell && String(cell.subject_id) === subject.value && Number.isInteger(cell.weekday))
        .map((cell) => cell.weekday));
      dayChecks.forEach((toggle, index) => {
        toggle.setAttribute("aria-checked", String(days.has(index)));
      });
      status.textContent = days.size ? "" : "La materia non compare nell’orario configurato.";
    } catch (error) {
      showError(error);
    } finally {
      shortcut.disabled = false;
    }
  }

  async function remove(event) {
    if (!event?.manual || removing) return false;
    removing = true;
    try {
      const message = event.repeat_weekdays?.length
        ? "Eliminare tutte le occorrenze di questa interrogazione?"
        : "Eliminare questo evento manuale?";
      if (!await Sheet.confirm("Elimina evento", message, "Elimina")) return false;
      const response = await api(`/api/manual-events/${event.manual_id}`, { method: "DELETE" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.detail || "Impossibile eliminare l’evento.");
      await refreshEvents();
      return true;
    } catch (error) {
      if (error instanceof LoginRequired) {
        Sheet.close();
        showLogin(error.message);
      } else {
        const pageStatus = $("status");
        pageStatus.textContent = error.message || "Impossibile eliminare l'evento.";
        const sheetBody = document.querySelector(".sheet-backdrop:not([hidden]) .sheet-body");
        if (sheetBody) {
          // Al tentativo fallito seguiva un paragrafo d'errore nella scheda: se
          // l'utente riprova, si impilavano tutti. Tolgo i vecchi prima del nuovo.
          sheetBody.querySelectorAll(".confirm-err").forEach((node) => node.remove());
          sheetBody.append(el("p", "confirm-err", pageStatus.textContent));
        }
      }
      return false;
    } finally {
      removing = false;
    }
  }

  $("manual-event-home-add").addEventListener("click", () => open());
  date.addEventListener("change", updateRepeatVisibility);
  repeat.addEventListener("change", () => {
    // Accendendo la ricorrenza senza giorni scelti, preseleziono il giorno della
    // data iniziale: la prima occorrenza coincide con la data scelta e il form
    // parte "congruente" (il controllo in submit() blocca comunque i periodi
    // che non conterrebbero alcuna occorrenza).
    if (repeat.checked && !selectedDays().length && date.value) {
      const weekday = weekdayOf(date.value);
      if (weekday !== null) dayChecks[weekday].setAttribute("aria-checked", "true");
    }
    updateRepeatVisibility();
    Analytics.feature("manual_event_repeat_toggle", repeat.checked ? "on" : "off");
  });
  form.addEventListener("submit", submit);

  const typeLabel = (value) => TYPES.find(([type]) => type === value)?.[1] || "Evento";
  return { open, remove, typeLabel };
})();
