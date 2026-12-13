import { useEffect, useMemo, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  BookOpen01Icon,
  File01Icon,
  Home01Icon,
  Logout01Icon,
  Megaphone01Icon,
  Notebook01Icon,
  RefreshIcon,
  Settings01Icon,
  SlidersHorizontalIcon,
  UserCheck01Icon,
} from "@hugeicons/core-free-icons";
import { LoginScreen } from "@/components/login-screen";
import {
  GlassSidebar,
  GlassSidebarGroup,
  GlassSidebarHeader,
  GlassSidebarItem,
  GlassSidebarToggle,
} from "@/components/ui/glass-sidebar";
import { applicaTema, useImpostazioni } from "@/components/ui/impostazioni";
import {
  OrarioCollegato,
  storicoLezioni,
  useRegistro,
} from "@/components/ui/orario-collegato";
import type { VistaSezione } from "@/components/ui/schedule-section";
import { SetupWizard } from "@/components/ui/setup-wizard";
import { PulsanteFeedback, PulsanteNovita } from "@/components/ui/pannelli-header";
import { PaginaImpostazioni } from "@/components/ui/pagina-impostazioni";
import {
  PaginaAssenze,
  PaginaBacheca,
  PaginaMaterie,
  PaginaNote,
  PaginaVoti,
} from "@/components/ui/pagine";
import { AnimatePresence, motion } from "motion/react";
import { comparsa } from "@/components/ui/animazioni";
import { cn } from "@/lib/utils";

type VoceMenu =
  | "home"
  | "voti"
  | "materie"
  | "assenze"
  | "bacheca"
  | "note"
  | "impostazioni";

function formatTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** "ROSSI MARIO" -> "Rossi Mario" (anche con apostrofi e trattini) */
function nomeProprio(testo: string): string {
  return testo.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());
}

function getInitials(firstName?: string, lastName?: string): string {
  const f = (firstName ?? "").trim().charAt(0);
  const l = (lastName ?? "").trim().charAt(0);
  return `${f}${l}`.toUpperCase() || "SG";
}

export function App() {
  const oggi = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);

  const [voceAttiva, setVoceAttiva] = useState<VoceMenu>("home");
  const [collapsed, setCollapsed] = useState(false);
  const [vista, setVista] = useState<VistaSezione>("orario");
  const [selectedDate, setSelectedDate] = useState<Date>(() => new Date(oggi));

  const { accesso, dati, errore, caricando, aggiornatoAlle, carica, esci } = useRegistro();
  const { impostazioni, salva } = useImpostazioni(dati?.studente.id);
  const storico = useMemo(() => storicoLezioni(dati), [dati]);

  const [rifacendoSetup, setRifacendoSetup] = useState(false);
  const materie = useMemo(
    () => [...new Set(storico.map((l) => l.materia))].sort((a, b) => a.localeCompare(b, "it")),
    [storico],
  );

  const studentName =
    nomeProprio(`${dati?.studente.nome ?? ""} ${dati?.studente.cognome ?? ""}`.trim()) || "Profilo studente";
  const studentInitials = getInitials(dati?.studente.nome, dati?.studente.cognome);

  // La schermata di login è disegnata solo per il tema scuro
  useEffect(() => {
    if (accesso === "loggedOut") applicaTema("scuro");
  }, [accesso]);

  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [menuProfiloAperto, setMenuProfiloAperto] = useState(false);
  const menuProfiloRef = useRef<HTMLDivElement | null>(null);

  // Chiude il menu profilo con click fuori o Esc
  useEffect(() => {
    if (!menuProfiloAperto) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!menuProfiloRef.current?.contains(e.target as Node)) {
        setMenuProfiloAperto(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuProfiloAperto(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuProfiloAperto]);

  function handleAggiorna() {
    void carica();
  }

  async function handleLogin(
    username: string,
    password: string,
    remember: boolean,
  ) {
    setLoginLoading(true);
    setLoginError(null);
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ username, password, remember }),
      });

      if (!res.ok) {
        let message = `Errore server (${res.status})`;
        try {
          const errBody = (await res.json()) as { error?: string };
          if (errBody.error) message = errBody.error;
        } catch {
          // ignora errore di parsing
        }
        setLoginError(message);
        return;
      }

      await carica();
    } catch {
      setLoginError("Impossibile contattare il server. Riprova.");
    } finally {
      setLoginLoading(false);
    }
  }

  async function handleLogout() {
    setMenuProfiloAperto(false);
    try {
      await fetch("/api/logout", { method: "POST" });
    } catch {
      // anche offline: svuoto comunque lo stato locale
    }
    esci();
    setRifacendoSetup(false);
    setVoceAttiva("home");
    setLoginError(null);
  }

  function rifaiSetup() {
    setMenuProfiloAperto(false);
    setRifacendoSetup(true);
  }

  const menuItems: Array<{
    id: VoceMenu;
    label: string;
    icon: typeof Home01Icon;
  }> = [
    { id: "home", label: "Home", icon: Home01Icon },
    { id: "voti", label: "Voti", icon: BookOpen01Icon },
    { id: "materie", label: "Materie", icon: Notebook01Icon },
    { id: "assenze", label: "Assenze", icon: UserCheck01Icon },
    { id: "bacheca", label: "Bacheca", icon: Megaphone01Icon },
    { id: "note", label: "Note", icon: File01Icon },
    { id: "impostazioni", label: "Impostazioni", icon: SlidersHorizontalIcon },
  ];

  if (accesso === "checking") {
    return (
      <div
        role="status"
        aria-label="Caricamento"
        className="grid h-dvh place-items-center bg-[var(--bv-bg)]"
      >
        <HugeiconsIcon
          icon={RefreshIcon}
          className="h-6 w-6 animate-spin text-[var(--bv-mu)]"
        />
      </div>
    );
  }

  if (accesso === "loggedOut") {
    return (
      <LoginScreen
        onSubmit={handleLogin}
        loading={loginLoading}
        error={loginError}
      />
    );
  }

  // Primo accesso: tema e orario settimanale
  if (dati && (!impostazioni || rifacendoSetup)) {
    return (
      <SetupWizard
        caricaLezioni={async () => storico}
        iniziali={impostazioni ?? undefined}
        onComplete={(nuove) => {
          salva(nuove);
          setRifacendoSetup(false);
        }}
      />
    );
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[var(--bv-bg)] text-[var(--bv-tx)]">
      {/* Barra superiore */}
      <header className="relative z-30 flex h-[calc(72px+env(safe-area-inset-top))] w-full shrink-0 items-center justify-between gap-3 border-b border-white/15 bg-[radial-gradient(115%_160%_at_0%_0%,#ff5547_0%,#cf2920_48%,#86130d_100%)] px-4 backdrop-blur-xl backdrop-saturate-150 pt-[env(safe-area-inset-top)] md:gap-4 md:rounded-b-[26px] md:px-7">
        {/* Sinistra: Logo cliccabile per aggiornare + rotellina */}
        <div className="flex items-center gap-3.5 md:gap-4">
          <button
            type="button"
            onClick={handleAggiorna}
            aria-label="Aggiorna i dati"
            title="Clicca per aggiornare i dati"
            className="group flex items-center gap-2.5 rounded-[14px] py-1 pr-1.5 text-left transition-transform duration-200 active:scale-[0.97]"
          >
            <div className="grid h-8 w-8 place-items-center rounded-[10px] bg-white/15 backdrop-blur-md transition-colors duration-200 group-hover:bg-white/25">
              <span
                className="text-[1.05rem] leading-none font-extrabold tracking-[-0.05em] text-white"
                style={{ fontFamily: "var(--font-display)" }}
              >
                BV
              </span>
            </div>
            <span
              className="hidden text-[1.45rem] leading-none font-bold tracking-[-0.035em] text-white transition-opacity duration-200 group-hover:opacity-95 min-[440px]:inline md:text-[1.55rem]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              BetterViva
            </span>
          </button>

          <div className="hidden h-4 w-px bg-white/20 md:block" aria-hidden="true" />

          <button
            type="button"
            onClick={handleAggiorna}
            aria-label="Aggiorna i dati"
            title={
              errore
                ? `${errore} — clicca per riprovare`
                : "Sincronizza con ClasseViva"
            }
            className="group flex items-center gap-2 rounded-lg py-1 text-[0.82rem] font-medium text-white/75 transition-colors duration-200 hover:text-white active:scale-[0.97]"
          >
            <HugeiconsIcon
              icon={RefreshIcon}
              className={cn(
                "h-4 w-4 text-white/80 transition-transform duration-700 ease-out group-hover:text-white",
                caricando && "animate-spin",
              )}
            />
            <span className="hidden lg:inline">
              {errore
                ? "Non aggiornato"
                : aggiornatoAlle
                  ? `Aggiornato alle ${formatTime(aggiornatoAlle)}`
                  : "Sincronizzo…"}
            </span>
          </button>
        </div>

        {/* Destra: Vista + Feedback + Novità + Profilo */}
        <div className="flex items-center gap-2 md:gap-2.5">
          <PulsanteFeedback />
          <PulsanteNovita />

          <div ref={menuProfiloRef} className="relative ml-0.5">
            <button
              type="button"
              aria-label={`Profilo di ${studentName}`}
              aria-haspopup="menu"
              aria-expanded={menuProfiloAperto}
              title={studentName}
              onClick={() => setMenuProfiloAperto((v) => !v)}
              className="grid h-10 w-10 place-items-center rounded-full bg-white text-[0.92rem] font-bold tracking-tight text-[#141012] transition-all duration-200 hover:scale-[1.04] active:scale-[0.95] md:h-11 md:w-11"
            >
              {studentInitials}
            </button>

            <AnimatePresence>
            {menuProfiloAperto && (
              <motion.div
                {...comparsa}
                role="menu"
                className="absolute top-full right-0 z-50 mt-2 w-[min(17rem,calc(100vw-1.5rem))] overflow-hidden rounded-[18px] border border-[var(--bv-line)] bg-[var(--bv-s1)] text-left text-[var(--bv-tx)] shadow-xl backdrop-blur-xl"
              >
                <div className="flex items-center gap-3 border-b border-[var(--bv-line)] px-4 py-3.5">
                  <span
                    aria-hidden="true"
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--bv-red)] text-[0.95rem] font-bold text-white"
                  >
                    {studentInitials}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[0.95rem] leading-tight font-semibold">{studentName}</p>
                    <p className="text-[0.78rem] text-[var(--bv-mu)]">Studente</p>
                  </div>
                </div>
                <div className="p-1.5">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuProfiloAperto(false);
                      setVoceAttiva("impostazioni");
                    }}
                    className="flex w-full items-center gap-3 rounded-[12px] px-3 py-3 text-left text-[0.9rem] font-medium transition-colors hover:bg-[var(--bv-s2)] focus-visible:bg-[var(--bv-s2)] focus-visible:outline-none"
                  >
                    <HugeiconsIcon icon={Settings01Icon} className="h-[18px] w-[18px] text-[var(--bv-mu)]" />
                    Impostazioni
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleLogout()}
                    className="flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-left text-[0.9rem] font-medium text-[var(--bv-red-tx)] transition-colors hover:bg-[var(--bv-s2)] focus-visible:bg-[var(--bv-s2)] focus-visible:outline-none"
                  >
                    <HugeiconsIcon icon={Logout01Icon} className="h-[18px] w-[18px]" />
                    Esci
                  </button>
                </div>
              </motion.div>
            )}
            </AnimatePresence>          </div>
        </div>
      </header>

      {/* Shell principale con GlassSidebar */}
      <div className="flex min-h-0 w-full max-w-none flex-1 gap-6 overflow-hidden p-3 pb-[calc(5.25rem+env(safe-area-inset-bottom))] sm:p-4 sm:pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:p-6 md:pb-6">
        {/* Sidebar desktop: occupa solo lo spazio necessario in altezza */}
        <div className="hidden md:block md:shrink-0 md:self-start">
          <GlassSidebar
            collapsed={collapsed}
            onCollapsedChange={setCollapsed}
            className="border border-[var(--bv-line)]"
          >
            <GlassSidebarHeader>
              {/* Il toggle mostra già l'etichetta "Registro" */}
              <GlassSidebarToggle />
            </GlassSidebarHeader>

            <GlassSidebarGroup>
              {menuItems.map((item) => (
                <GlassSidebarItem
                  key={item.id}
                  icon={<HugeiconsIcon icon={item.icon} className="h-[20px] w-[20px]" />}
                  active={voceAttiva === item.id}
                  onClick={() => setVoceAttiva(item.id)}
                  className={cn(
                    voceAttiva === item.id &&
                      "bg-[var(--bv-red)] text-white hover:bg-[var(--bv-red)]",
                  )}
                >
                  {item.label}
                </GlassSidebarItem>
              ))}
            </GlassSidebarGroup>
          </GlassSidebar>
        </div>

        {/* Barra inferiore mobile con GlassSidebar compatta */}
        <div className="fixed right-2.5 bottom-[calc(0.625rem+env(safe-area-inset-bottom))] left-2.5 z-30 md:hidden">
          <GlassSidebar
            collapsed
            className="h-14 w-full flex-row items-center overflow-hidden rounded-[22px] border border-[var(--bv-line)] px-1.5 py-1"
          >
            <div className="flex w-full flex-row items-center justify-between gap-1">
              {menuItems.map((item) => (
                <GlassSidebarItem
                  key={item.id}
                  icon={<HugeiconsIcon icon={item.icon} className="h-[20px] w-[20px]" />}
                  active={voceAttiva === item.id}
                  onClick={() => setVoceAttiva(item.id)}
                  className={cn(
                    "h-[46px] flex-1 rounded-[14px] pl-0 [&>span:first-child]:left-1/2 [&>span:first-child]:-translate-x-1/2",
                    voceAttiva === item.id &&
                      "bg-[var(--bv-red)] text-white hover:bg-[var(--bv-red)]",
                  )}
                >
                  {item.label}
                </GlassSidebarItem>
              ))}
            </div>
          </GlassSidebar>
        </div>

        {/* Contenuto principale: solo Orario oppure Eventi (niente calendario mensile) */}
        <main className="min-h-0 min-w-0 flex-1">
          <div className="h-full w-full">
            {dati && impostazioni && voceAttiva === "voti" ? (
              <PaginaVoti dati={dati} colori={impostazioni.colori} numeroPeriodi={2} tipoPeriodo="periodo" />
            ) : dati && impostazioni && voceAttiva === "materie" ? (
              <PaginaMaterie dati={dati} colori={impostazioni.colori} />
            ) : dati && impostazioni && voceAttiva === "assenze" ? (
              <PaginaAssenze dati={dati} />
            ) : dati && impostazioni && voceAttiva === "bacheca" ? (
              <PaginaBacheca dati={dati} />
            ) : dati && impostazioni && voceAttiva === "note" ? (
              <PaginaNote dati={dati} />
            ) : dati && impostazioni && voceAttiva === "impostazioni" ? (
              <PaginaImpostazioni
                impostazioni={impostazioni}
                materie={materie}
                onSalva={salva}
                onRifaiSetup={rifaiSetup}
              />
            ) : dati && impostazioni ? (
              <OrarioCollegato
                key={dati.studente.id}
                dati={dati}
                impostazioni={impostazioni}
                oggi={oggi}
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
                vista={vista}
                onVistaChange={setVista}
              />
            ) : (
              <div role="status" className="grid h-full place-items-center text-center text-[var(--bv-mu)]">
                {errore && !caricando ? (
                  <div>
                    <p>{errore}</p>
                    <button type="button" onClick={handleAggiorna} className="mt-3 underline">
                      Riprova
                    </button>
                  </div>
                ) : (
                  "Carico il registro…"
                )}
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

export default App;
