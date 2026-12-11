"use strict";

/* Bottom sheet generico (Sheet) e le due schede per verifiche e interrogazioni (EventSheet):
   - showDay: i giorni del calendario, con la lista delle prove, "Non è una verifica?"
     e il pulsante per aggiungere un evento manuale in quel giorno;
   - showEvent: un evento della home, per leggerlo per intero e segnarlo come prova (o toglierlo). */
const Sheet = (() => {
  let backdrop, sheet, body, hideTimer = null, historyEntry = false, closing = false, scrollY = 0;

  function build() {
    if (backdrop) return;
    backdrop = document.createElement("div");
    backdrop.className = "sheet-backdrop"; backdrop.hidden = true;
    sheet = document.createElement("div");
    sheet.className = "sheet"; sheet.setAttribute("role", "dialog"); sheet.setAttribute("aria-modal", "true"); sheet.tabIndex = -1;
    const handle = document.createElement("div"); handle.className = "sheet-handle";
    handle.append(document.createElement("span"));
    body = document.createElement("div"); body.className = "sheet-body";
    sheet.append(handle, body); backdrop.append(sheet); document.body.append(backdrop);

    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !backdrop.hidden) close(); });

    // trascinando verso il basso la scheda si chiude: col tocco vale tutta la scheda (se il contenuto
    // è già in cima), col mouse solo la maniglia, per non impedire di selezionare il testo
    let startY = null, startX = 0, mode = "idle";     // idle | pending | drag | scroll
    const begin = () => { sheet.style.transition = "none"; };
    const finish = (dy) => {
      sheet.style.transition = ""; sheet.style.transform = "";
      if (dy > 80) close();
    };
    const scrolled = (el) => {      // c'è un contenuto già scrollato tra il bersaglio e la scheda?
      for (; el && el !== sheet; el = el.parentElement) if (el.scrollTop > 0) return true;
      return false;
    };

    sheet.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1) { mode = "scroll"; return; }
      startY = e.touches[0].clientY; startX = e.touches[0].clientX;
      mode = scrolled(e.target) ? "scroll" : "pending";
    }, { passive: true });
    sheet.addEventListener("touchmove", (e) => {
      if (mode === "idle" || mode === "scroll") return;
      const t = e.touches[0], dy = t.clientY - startY, dx = t.clientX - startX;
      if (mode === "pending") {
        if (Math.abs(dy) < 4 && Math.abs(dx) < 4) return;
        if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) { mode = "scroll"; return; }
        mode = "drag"; startY = t.clientY; begin();      // riparte da qui: niente scatto iniziale
        return e.cancelable && e.preventDefault();
      }
      if (e.cancelable) e.preventDefault();
      sheet.style.transform = `translateY(${Math.max(0, t.clientY - startY)}px)`;
    }, { passive: false });
    const touchEnd = (e) => {
      const wasDrag = mode === "drag";
      mode = "idle";
      if (!wasDrag) return;
      const t = e.changedTouches[0];
      finish(t ? t.clientY - startY : 0);
    };
    sheet.addEventListener("touchend", touchEnd);
    sheet.addEventListener("touchcancel", touchEnd);

    handle.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "mouse") return;
      startY = e.clientY; mode = "mouse"; handle.setPointerCapture(e.pointerId); begin();
    });
    handle.addEventListener("pointermove", (e) => {
      if (mode === "mouse") sheet.style.transform = `translateY(${Math.max(0, e.clientY - startY)}px)`;
    });
    const mouseEnd = (e) => {
      if (mode !== "mouse") return;
      mode = "idle"; finish(e.clientY - startY);
    };
    handle.addEventListener("pointerup", mouseEnd);
    handle.addEventListener("pointercancel", mouseEnd);
  }

  function open(...nodes) {
    build();
    clearTimeout(hideTimer);
    if (backdrop.hidden) {
      history.pushState({ ...(history.state || {}), bvSheet: true }, "");
      historyEntry = true;
      closing = false;
    }
    body.replaceChildren(...nodes);
    backdrop.hidden = false;
    /*document.body.classList.add("sheet-open");*/
    requestAnimationFrame(() => { backdrop.classList.add("open"); sheet.focus({ preventScroll: true }); });
  }

  function update(...nodes) { body.replaceChildren(...nodes); }

  function confirm(titleText, messageText, confirmText = "Conferma") {
    const dialog = document.createElement("dialog");
    dialog.className = "app-confirm-dialog";
    const title = document.createElement("h2");
    title.textContent = titleText;
    title.id = "app-confirm-title";
    dialog.setAttribute("aria-labelledby", title.id);
    const message = document.createElement("p");
    message.textContent = messageText;
    const actions = document.createElement("div");
    actions.className = "app-confirm-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "app-confirm-cancel";
    cancel.textContent = "Annulla";
    cancel.addEventListener("click", () => dialog.close());
    const accept = document.createElement("button");
    accept.type = "button";
    accept.className = "app-confirm-accept";
    accept.textContent = confirmText;
    accept.addEventListener("click", () => dialog.close("confirm"));
    actions.append(cancel, accept);
    dialog.append(title, message, actions);

    return new Promise((resolve) => {
      dialog.addEventListener("close", () => {
        const confirmed = dialog.returnValue === "confirm";
        dialog.remove();
        resolve(confirmed);
      }, { once: true });
      document.body.append(dialog);
      dialog.showModal();
      cancel.focus();
    });
  }

  function close(fromHistory = false) {
    if (!backdrop || backdrop.hidden) return false;
    if (!fromHistory && historyEntry) {
      if (!closing) {
        closing = true;
        history.back();
      }
      return true;
    }
    historyEntry = false;
    closing = false;
    backdrop.classList.remove("open");
    /*document.body.classList.remove("sheet-open");*/
    hideTimer = setTimeout(() => { backdrop.hidden = true; }, 220);
    window.dispatchEvent(new Event("bv-sheet-close"));
    return true;
  }

  function handleBack() {
    if (!backdrop || backdrop.hidden || !historyEntry) return false;
    return close(true);
  }

  return { open, update, close, handleBack, confirm };
})();

const EventSheet = (() => {
  const NAME = { verifica: "Verifica", interrogazione: "Interrogazione" };
  const SVG = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const ICON_CAL = SVG('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>');
  const ICON_TRASH = SVG('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>');

  function h(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }
  function button(label, cls, onClick) {
    const b = h("button", `btn ${cls || ""}`.trim(), label);
    b.type = "button"; b.addEventListener("click", onClick);
    return b;
  }
  const badge = (kind) => h("span", "badge", NAME[kind] || kind);
  const fmtDate = (iso) => iso.split("-").reverse().join("/");     // 2026-10-12 -> 12/10/2026

  async function setKind(id, kind, event = null) {
    const res = await api(`/api/events/${id}/kind`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind }),
    });
    if (!res.ok) throw new Error(res.status);
    if (event) Analytics.correction(event, kind);   // errori di riconoscimento verificati dall'utente
    Home.load();     // aggiorna in background home e calendario dietro la scheda
  }

  /* ---- giorno del calendario ---- */
  function showDay(day, events) {
    Analytics.feature("day_sheet_open");
    let list = events.slice(), confirming = null, error = "";

    function entry(e) {
      if (confirming === e.id) {
        const box = h("div", "confirm");
        box.append(h("p", "confirm-q", e.kind === "interrogazione" ? "Non è un'interrogazione?" : "Non è una verifica?"));
        if (error) box.append(h("p", "confirm-err", error));
        const row = h("div", "btn-row");
        const remove = button("Rimuovi", "", async () => {
          remove.disabled = true;
          try {
            await setKind(e.id, null, e);
            list = list.filter((x) => x.id !== e.id); confirming = null; error = "";
          } catch { error = "Impossibile salvare. Riprova."; }
          draw();
        });
        row.append(remove, button("Annulla", "ghost", () => { confirming = null; error = ""; draw(); }));
        box.append(row);
        return box;
      }
      const item = h("div", "t-entry");
      const top = h("div", "t-top");
      const subjectName = h("span", "t-title");
      subjectName.append(e.subject_id != null && e.subject
        ? createSubjectLink(e.subject, e.subject_id) : (e.subject || "Evento"));
      top.append(subjectName, badge(e.kind));
      if (e.manual) {
        const edit = button("Modifica", "manual-event-action", () => {
          window.addEventListener("bv-sheet-close", () => ManualEvents.open({ event: e }), { once: true });
          Sheet.close();
        });
        const remove = button("Elimina", "manual-event-action", async () => {
          if (await ManualEvents.remove(e)) Sheet.close();
        });
        top.append(edit, remove);
      } else {
        const trash = h("button", "icon-btn"); trash.type = "button"; trash.innerHTML = ICON_TRASH;
        trash.setAttribute("aria-label", `Rimuovi: ${NAME[e.kind] || e.kind} di ${e.subject}`);
        trash.addEventListener("click", () => { confirming = e.id; error = ""; draw(); });
        top.append(trash);
      }
      item.append(top);
      if (e.teacher) item.append(h("p", "sheet-meta", e.teacher));
      if (e.text) item.append(h("p", "t-text", e.text));
      return item;
    }

    function nodes() {
      const head = h("div", "sheet-date"); head.innerHTML = ICON_CAL; head.append(h("span", "", fmtDate(day)));
      const out = [head];
      if (!list.length) out.push(h("p", "sheet-empty", "Nessuna verifica o interrogazione"));
      list.forEach((e) => out.push(entry(e)));
      // Da un giorno specifico si può aggiungere un evento manuale: prima l'unico
      // ingresso era il "+" in intestazione del calendario, con la data di oggi.
      const actions = h("div", "sheet-actions");
      actions.append(button("Aggiungi un evento", "", () => {
        window.addEventListener("bv-sheet-close", () => ManualEvents.open({ date: day, source: "calendar" }), { once: true });
        Sheet.close();
      }));
      out.push(actions);
      return out;
    }
    const draw = () => Sheet.update(...nodes());
    Sheet.open(...nodes());
  }

  /* ---- singolo evento ---- */
  function showEvent(ev) {
    Analytics.feature("event_sheet_open", ev.kind || "");
    const e = { ...ev };
    let marking = false, kind = "verifica", error = "", busy = false;

    function view() {
      const title = h("h2", "sheet-title");
      title.append(e.subject_id != null && e.subject
        ? createSubjectLink(e.subject, e.subject_id) : h("span", "", e.subject || "Evento"));
      if (e.kind) title.append(badge(e.kind));
      const nodes = [title];
      if (e.teacher) nodes.push(h("p", "sheet-meta", e.teacher));
      if (e.text) nodes.push(h("p", "sheet-text", e.text));
      else if (e.manual) nodes.push(h("p", "sheet-meta", ManualEvents.typeLabel(e.manual_type)));
      if (e.removed) nodes.push(h("p", "sheet-meta", "Questo evento non è più presente nell’agenda."));

      const actions = h("div", "sheet-actions");
      const save = async (value, after) => {
        busy = true; error = ""; redraw();
        try { await setKind(e.id, value, e); e.kind = value; after(); }
        catch { error = "Impossibile salvare. Riprova."; }
        busy = false; redraw();
      };

      if (!e.removed && (e.manual ? e.manual_type === "compito" : !e.kind)) {
        const doneBtn = button(e.done ? "Segna da fare" : "Segna come completato", e.done ? "ghost" : "", async () => {
          doneBtn.disabled = true; error = "";
          const state = await Home.toggleDone(e);
          if (state === null) error = "Impossibile salvare. Riprova.";
          else e.done = state;
          redraw();
        });
        doneBtn.disabled = busy;
        actions.append(doneBtn);
      }

      if (e.removed) {
        actions.append(h("p", "sheet-meta", "Elemento rimosso"));
      } else if (e.manual) {
        actions.append(
          button("Modifica", "", () => {
            window.addEventListener("bv-sheet-close", () => ManualEvents.open({ event: e }), { once: true });
            Sheet.close();
          }),
          button("Elimina", "ghost", async () => {
            if (await ManualEvents.remove(e)) Sheet.close();
          }),
        );
      } else if (marking) {
        const sel = h("select", "kind-select"); sel.setAttribute("aria-label", "Tipo di prova");
        Object.entries(NAME).forEach(([v, label]) => { const o = h("option", "", label); o.value = v; o.selected = v === kind; sel.append(o); });
        sel.addEventListener("change", () => { kind = sel.value; });
        const row = h("div", "btn-row");
        const ok = button("Conferma", "", () => save(kind, () => { marking = false; }));
        const no = button("Annulla", "ghost", () => { marking = false; error = ""; redraw(); });
        ok.disabled = no.disabled = busy;
        row.append(ok, no); actions.append(sel, row);
      } else if (e.kind) {
        const b = button(`Rimuovi ${e.kind}`, "", () => save(null, () => { e.kind = null; }));
        b.disabled = busy; actions.append(b);
      } else {
        actions.append(button("Segna come verifica/interrogazione", "", () => { marking = true; kind = "verifica"; error = ""; redraw(); }));
      }
      if (error) actions.append(h("p", "confirm-err", error));
      nodes.push(actions);
      return nodes;
    }
    const redraw = () => Sheet.update(...view());
    Sheet.open(...view());
  }

  return { showDay, showEvent };
})();
