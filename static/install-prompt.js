"use strict";

/* ---------- Prompt di installazione PWA ---------- */
const InstallPrompt = (() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  let deferredPrompt = null;
  let backdrop = null;
  let dismissed = false;
  let installEligible = false;

  console.log("[InstallPrompt] modulo caricato");

  function isIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }

  function isStandalone() {
    const standalone = window.matchMedia("(display-mode: standalone)").matches;
    const fullscreen = window.matchMedia("(display-mode: fullscreen)").matches;
    console.log("[InstallPrompt] isStandalone standalone=" + standalone + " fullscreen=" + fullscreen);
    return standalone || fullscreen;
  }

  async function loadDismissed() {
    try {
      const val = await dbGet("install-prompt-dismissed");
      const result = val === true;
      console.log("[InstallPrompt] loadDismissed val=" + JSON.stringify(val) + " dismissed=" + result);
      return result;
    } catch (e) {
      console.log("[InstallPrompt] loadDismissed errore:", e.message);
      return false;
    }
  }

  async function saveDismissed() {
    dismissed = true;
    try {
      await dbSet("install-prompt-dismissed", true);
      console.log("[InstallPrompt] saveDismissed salvato in IndexedDB");
    } catch (e) {
      console.log("[InstallPrompt] saveDismissed errore:", e.message);
    }
  }

  function hide() {
    if (backdrop) {
      console.log("[InstallPrompt] hide rimuovo backdrop");
      backdrop.remove();
      backdrop = null;
    }
  }

  function show() {
    console.log("[InstallPrompt] show dismissed=" + dismissed + " deferred=" + !!deferredPrompt + " standalone=" + isStandalone());
    if (dismissed) {
      console.log("[InstallPrompt] show ESCI: utente gia rifiutato");
      return;
    }
    if (isStandalone()) {
      console.log("[InstallPrompt] show ESCI: gia installata");
      return;
    }
    if (!deferredPrompt) {
      console.log("[InstallPrompt] show attendo beforeinstallprompt");
      if (isIOS()) {
        console.log("[InstallPrompt] show iOS: mostro fallback immediato");
        showFallback();
        return;
      }
      window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt, { once: true });
      setTimeout(() => {
        console.log("[InstallPrompt] timeout 10s dismissed=" + dismissed + " deferred=" + !!deferredPrompt + " backdrop=" + !!backdrop + " eligible=" + installEligible);
        if (!dismissed && !deferredPrompt) {
          showFallback();
        }
      }, 10000);
      return;
    }
    console.log("[InstallPrompt] show mostro prompt immediato");
    buildBackdrop();
  }

  function onBeforeInstallPrompt(e) {
    console.log("[InstallPrompt] beforeinstallprompt ricevuto");
    e.preventDefault();
    deferredPrompt = e;
    installEligible = true;
    if (!dismissed && !backdrop) {
      console.log("[InstallPrompt] beforeinstallprompt mostro prompt");
      buildBackdrop();
    } else {
      console.log("[InstallPrompt] beforeinstallprompt salto dismissed=" + dismissed + " backdrop=" + !!backdrop);
    }
  }

  function showFallback() {
    console.log("[InstallPrompt] showFallback mostra prompt senza pulsante installa");
    if (backdrop) return;
    buildBackdrop(true);
    const desc = document.getElementById("install-prompt-description");
    if (desc && isIOS()) {
      desc.textContent = "Tocca il pulsante Condividi in basso, poi \"Aggiungi alla schermata Home\".";
    }
  }


  function buildBackdrop(showFallbackOnly) {
    if (backdrop) return;
    console.log("[InstallPrompt] buildBackdrop showFallbackOnly=" + showFallbackOnly);
    backdrop = el("div", "install-prompt-backdrop");
    const dialog = el("div", "install-prompt");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "install-prompt-title");
    dialog.setAttribute("aria-describedby", "install-prompt-description");

    const icon = el("div", "install-prompt-icon");
    // l'icona va creata nel namespace SVG: con createElement("svg") il browser non la disegna
    const SVG_NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    for (const [tag, attrs] of [
      ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }],
      ["polyline", { points: "7 10 12 15 17 10" }],
      ["line", { x1: "12", y1: "15", x2: "12", y2: "3" }],
    ]) {
      const part = document.createElementNS(SVG_NS, tag);
      for (const [name, value] of Object.entries(attrs)) part.setAttribute(name, value);
      svg.append(part);
    }
    icon.append(svg);

    const title = el("h2", null, "Installa BetterViva");
    title.id = "install-prompt-title";
    const description = el("p", null, "Aggiungi BetterViva alla schermata home per accedere piu velocemente.");
    description.id = "install-prompt-description";

    const error = el("p", "install-prompt-error");
    error.hidden = true;
    error.setAttribute("role", "alert");

    const actions = el("div", "install-prompt-actions");
    const later = el("button", "install-prompt-later", "Più tardi");
    later.type = "button";
    later.addEventListener("click", dismiss);
    const installBtn = el("button", "install-prompt-install", "Installa");
    installBtn.type = "button";
    installBtn.addEventListener("click", performInstall);
    const neverBtn = el("button", "install-prompt-never", "Non chiederlo più");
    neverBtn.type = "button";
    neverBtn.addEventListener("click", neverAsk);
    actions.append(later, installBtn, neverBtn);
    dialog.append(icon, title, description, error, actions);
    backdrop.append(dialog);
    document.body.append(backdrop);

    if (showFallbackOnly) {
      installBtn.hidden = true;
    }

    dialog.addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      const buttons = [later, installBtn, neverBtn].filter((b) => !b.disabled && b.hidden !== true);
      if (event.shiftKey && document.activeElement === buttons[0]) {
        event.preventDefault();
        buttons.at(-1).focus();
      } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
        event.preventDefault();
        buttons[0].focus();
      }
    });

    if (!showFallbackOnly) {
      installBtn.focus();
    } else {
      later.focus();
    }
  }

  async function performInstall() {
    console.log("[InstallPrompt] performInstall");
    if (!deferredPrompt) return;
    try {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      console.log("[InstallPrompt] performInstall outcome=" + outcome);
      Analytics.feature("install_prompt", outcome === "accepted" ? "installed" : "refused");
      if (outcome === "accepted") {
        hide();
      }
      deferredPrompt = null;
    } catch (err) {
      console.log("[InstallPrompt] performInstall errore:", err.message);
      const error = document.querySelector(".install-prompt-error");
      if (error) {
        error.textContent = "Impossibile installare l'app. Riprova.";
        error.hidden = false;
      }
    }
  }

  async function dismiss() {
    Analytics.feature("install_prompt", "later");
    console.log("[InstallPrompt] dismiss Più tardi");
    hide();
    await saveDismissed();
  }

  async function neverAsk() {
    Analytics.feature("install_prompt", "never");
    console.log("[InstallPrompt] neverAsk Non chiederlo più");
    hide();
    await saveDismissed();
  }

  function checkStandalone() {
    if (isStandalone()) {
      hide();
      dismissed = true;
    }
  }

  async function init() {
    console.log("[InstallPrompt] init avvio");
    dismissed = await loadDismissed();
    console.log("[InstallPrompt] init dismissed dopo load=" + dismissed);
    if (isStandalone()) {
      console.log("[InstallPrompt] init ESCI: gia installata");
      dismissed = true;
      return;
    }
    const hasManifest = document.querySelector('link[rel="manifest"]');
    const swRegistered = "serviceWorker" in navigator;
    console.log("[InstallPrompt] init hasManifest=" + !!hasManifest + " swRegistered=" + swRegistered);
    window.matchMedia("(display-mode: standalone)").addEventListener("change", checkStandalone);
    window.matchMedia("(display-mode: fullscreen)").addEventListener("change", checkStandalone);
    console.log("[InstallPrompt] init pronto in attesa");
  }

  return { show, init };
})();
