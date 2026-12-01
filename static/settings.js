"use strict";

const Settings = (() => {
  const $ = (id) => document.getElementById(id);
  let latestProfile = null;
  let profileRevision = 0;
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const actionButton = (label, onClick, cls = "primary") => {
    const button = el("button", cls, label);
    button.type = "button";
    button.addEventListener("click", onClick);
    return button;
  };

  // Riga con interruttore (stesso aspetto di «Cambio aula a ogni ora»)
  function switchRow(id, label, hintText, checked, onChange) {
    const row = el("div", "settings-switch-row");
    const copy = el("div", "settings-switch-copy");
    const hint = el("p", "settings-average-hint", hintText);
    hint.id = `${id}-hint`;
    copy.append(el("p", "settings-switch-label", label), hint);
    const toggle = el("button", "settings-switch");
    toggle.type = "button";
    toggle.id = id;
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-checked", String(checked));
    toggle.setAttribute("aria-label", label);
    toggle.setAttribute("aria-describedby", hint.id);
    toggle.append(el("span", "settings-switch-track"));
    toggle.addEventListener("click", () => {
      const next = toggle.getAttribute("aria-checked") !== "true";
      toggle.setAttribute("aria-checked", String(next));
      onChange(next);
    });
    row.append(copy, toggle);
    return row;
  }

  // Analitica anonima: base (attiva di default) e opzionale (testi e rinominazioni)
  function analyticsSection() {
    const prefs = Analytics.getPrefs();
    const extraRow = switchRow("analytics-extra", "Condividi testi e nomi materia",
      "Opzionale. Invia in modo anonimo i testi di verifiche e interrogazioni (ripuliti da nomi e dati personali) e i nomi delle materie rinominate.",
      prefs.extra && prefs.base, (next) => {
        Analytics.setExtra(next);
        Analytics.feature("analytics_extra", next ? "on" : "off");
      });
    const extraSwitch = extraRow.querySelector(".settings-switch");
    extraSwitch.disabled = !prefs.base;
    const baseRow = switchRow("analytics-base", "Statistiche d’uso anonime",
      "Quante persone usano l’app, a che ora, quali schermate e funzioni, scuola e nomi delle materie. Nessun dato è collegato al tuo account.",
      prefs.base, (next) => {
        if (!next) { Analytics.feature("analytics_base_off"); Analytics.flush(); }
        Analytics.setBase(next);
        if (next) Analytics.feature("analytics_base_on");
        extraSwitch.disabled = !next;
        if (!next) {
          Analytics.setExtra(false);
          extraSwitch.setAttribute("aria-checked", "false");
        }
      });
    const section = el("div", "settings-analytics");
    section.append(el("p", "settings-average-label", "Privacy"), baseRow, extraRow);
    return section;
  }

  function applyProfile(profile) {
    const averageMode = $("grade-average-mode");
    if (!averageMode) return;
    averageMode.value = profile.grade_average_mode === "average_of_averages"
      ? "average_of_averages"
      : "all_grades";
    averageMode.dataset.saved = averageMode.value;
    averageMode.disabled = false;
    const roomsSwitch = $("rooms-switch");
    if (roomsSwitch) {
      roomsSwitch.setAttribute("aria-checked", String(!!profile.rooms_enabled));
      roomsSwitch.disabled = false;
    }
  }

  function open(onBack) {
    const requestRevision = profileRevision;
    const root = $("settings-body");
    const returnToSettings = () => {
      if (history.state?.bvApp && history.state.view === "setup") history.back();
      else open(onBack);
    };
    const title = el("p", "settings-title");
    let titleClicks = 0;
    title.addEventListener("click", () => {
      titleClicks++;
      if (titleClicks === 5) window.dispatchEvent(new Event("bv-enable-debug-mode"));
    });
    const lead = el("p", "lead", "Personalizza BetterViva.");
    const subjects = el("button", "primary settings-edit", "Configura le materie");
    subjects.type = "button";
    subjects.addEventListener("click", () => {
      Analytics.feature("settings_subjects_open");
      navigateTo("setup");
      show("setup");
      Setup.editSubjects(returnToSettings);
    });
    const timetable = el("button", "primary settings-edit", "Configura l’orario");
    timetable.type = "button";
    timetable.addEventListener("click", () => {
      Analytics.feature("settings_timetable_open");
      navigateTo("setup");
      show("setup");
      Setup.editTimetable(returnToSettings);
    });
    const roomsRow = el("div", "settings-switch-row");
    const roomsCopy = el("div", "settings-switch-copy");
    const roomsHint = el("p", "settings-average-hint", "Mostra nell’orario l’aula di ogni ora. Le aule si inseriscono da «Configura l’orario».");
    roomsHint.id = "rooms-hint";
    roomsCopy.append(el("p", "settings-switch-label", "Cambio aula a ogni ora"), roomsHint);
    const roomsSwitch = el("button", "settings-switch");
    roomsSwitch.type = "button";
    roomsSwitch.id = "rooms-switch";
    roomsSwitch.disabled = true;
    roomsSwitch.setAttribute("role", "switch");
    roomsSwitch.setAttribute("aria-checked", "false");
    roomsSwitch.setAttribute("aria-label", "Cambio aula a ogni ora");
    roomsSwitch.setAttribute("aria-describedby", "rooms-hint");
    roomsSwitch.append(el("span", "settings-switch-track"));
    roomsSwitch.addEventListener("click", async () => {
      const next = roomsSwitch.getAttribute("aria-checked") !== "true";
      roomsSwitch.disabled = true;
      try {
        const res = await api("/api/settings/rooms", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: next }),
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(typeof body.detail === "string" ? body.detail : "Impossibile salvare l’impostazione. Riprova.");
        }
        roomsSwitch.setAttribute("aria-checked", String(next));
        if (latestProfile) latestProfile = { ...latestProfile, rooms_enabled: next };
        roomsHint.textContent = next
          ? "Attivo. Inserisci le aule da «Configura l’orario»."
          : "Disattivato. Le aule già inserite restano salvate.";
      } catch (error) {
        roomsHint.textContent = error instanceof LoginRequired
          ? "Sessione scaduta. Accedi di nuovo."
          : error.message || "Impossibile salvare l’impostazione. Riprova.";
      } finally {
        roomsSwitch.disabled = false;
      }
    });
    roomsRow.append(roomsCopy, roomsSwitch);
    const averageLabel = el("label", "settings-average-label", "Media generale");
    averageLabel.htmlFor = "grade-average-mode";
    const averageMode = document.createElement("select");
    averageMode.id = "grade-average-mode";
    averageMode.className = "settings-average-mode";
    averageMode.setAttribute("aria-describedby", "grade-average-hint");
    for (const [value, label] of [
      ["all_grades", "Media di tutti i voti"],
      ["average_of_averages", "Media delle medie per materia"],
    ]) {
      const option = el("option", null, label);
      option.value = value;
      averageMode.append(option);
    }
    averageMode.value = "all_grades";
    averageMode.disabled = true;
    const averageHint = el("p", "settings-average-hint", "Scegli come calcolare la media generale dei voti.");
    averageHint.id = "grade-average-hint";
    averageMode.addEventListener("change", async () => {
      const previousMode = averageMode.dataset.saved || "all_grades";
      averageMode.disabled = true;
      try {
        const res = await api("/api/settings/grade-average-mode", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode: averageMode.value }),
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.detail || "Impossibile salvare l’impostazione. Riprova.");
        }
        averageMode.dataset.saved = averageMode.value;
        if (latestProfile) {
          latestProfile = { ...latestProfile, grade_average_mode: averageMode.value };
        }
        averageHint.textContent = "Impostazione salvata.";
      } catch (error) {
        averageMode.value = previousMode;
        averageHint.textContent = error instanceof LoginRequired
          ? "Sessione scaduta. Accedi di nuovo."
          : error.message || "Impossibile salvare l’impostazione. Riprova.";
      } finally {
        averageMode.disabled = false;
      }
    });
    averageMode.dataset.saved = averageMode.value;
    api("/api/me").then(async (res) => {
      if (!res.ok) throw new Error("Impossibile caricare la preferenza della media.");
      const profile = await res.json();
      if (requestRevision === profileRevision) {
        latestProfile = profile;
        applyProfile(profile);
      }
    }).catch((error) => {
      averageHint.textContent = error instanceof LoginRequired
        ? "Sessione scaduta. Accedi di nuovo."
        : error.message || "Impossibile caricare la preferenza della media.";
      averageMode.disabled = false;
      roomsSwitch.disabled = false;
    });
    const themeSection = el("div", "settings-theme");
    const themeHint = el("p", "settings-average-hint", "Aspetto e colore si applicano subito.");
    themeHint.setAttribute("role", "status");
    let themeSaves = 0;
    themeSection.append(
      el("p", "settings-average-label", "Tema"),
      Theme.controls(async () => {
        const saveId = ++themeSaves;
        try {
          await Theme.save();
          if (saveId === themeSaves) themeHint.textContent = "Tema salvato.";
        } catch (error) {
          if (saveId !== themeSaves) return;
          themeHint.textContent = error instanceof LoginRequired
            ? "Sessione scaduta. Accedi di nuovo."
            : "Tema applicato su questo dispositivo, ma non salvato sull’account. Riprova.";
        }
      }),
      themeHint,
    );
    const back = el("button", "secondary", "Torna alla home");
    back.type = "button";
    back.addEventListener("click", onBack);
    const footer = el("div", "settings-footer");
    footer.append(back);
    root.replaceChildren(title, lead, subjects, timetable, roomsRow, themeSection, averageLabel, averageMode, averageHint, analyticsSection(), footer);
    replaceView("settings");
    if (latestProfile) applyProfile(latestProfile);
  }

  window.addEventListener("bv-api-cache-update", ({ detail }) => {
    if (detail.path !== "/api/me") return;
    latestProfile = detail.data;
    profileRevision++;
    if (!$("view-settings").hidden) applyProfile(detail.data);
  });

  function promptColorSetup(onComplete) {
    const backdrop = el("div", "color-prompt-backdrop");
    const dialog = el("section", "color-prompt");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "color-prompt-title");
    dialog.setAttribute("aria-describedby", "color-prompt-description");

    const title = el("h2", null, "Scegli i colori delle materie");
    title.id = "color-prompt-title";
    const description = el("p", null, "Puoi assegnare un colore a ogni materia per riconoscere più facilmente gli eventi. Se preferisci, potrai farlo più tardi dalle impostazioni.");
    description.id = "color-prompt-description";
    const error = el("p", "error color-prompt-error");
    error.hidden = true;
    error.setAttribute("role", "alert");
    const actions = el("div", "color-prompt-actions");
    const later = actionButton("Più tardi", dismiss, "secondary");
    const configure = actionButton("Configura ora", () => {
      backdrop.remove();
      navigateTo("setup");
      show("setup");
      Setup.editSubjects(onComplete);
    });
    actions.append(later, configure);
    dialog.append(title, description, error, actions);
    backdrop.append(dialog);
    document.body.append(backdrop);
    configure.focus();

    dialog.addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      const buttons = [later, configure].filter((button) => !button.disabled);
      if (event.shiftKey && document.activeElement === buttons[0]) {
        event.preventDefault();
        buttons.at(-1).focus();
      } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
        event.preventDefault();
        buttons[0].focus();
      }
    });

    async function dismiss() {
      later.disabled = configure.disabled = true;
      error.hidden = true;
      try {
        const res = await api("/api/settings/color-prompt-dismissed", { method: "PUT" });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.detail || "Impossibile salvare la scelta. Riprova.");
        }
        backdrop.remove();
        onComplete();
      } catch (err) {
        if (err instanceof LoginRequired) {
          backdrop.remove();
          showLogin(err.message);
          return;
        }
        error.textContent = err.message || "Impossibile salvare la scelta. Riprova.";
        error.hidden = false;
        later.disabled = configure.disabled = false;
      }
    }
  }

  return { open, promptColorSetup };
})();
