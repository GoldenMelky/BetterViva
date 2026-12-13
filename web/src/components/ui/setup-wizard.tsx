import { useState } from "react";
import { cn } from "@/lib/utils";
import { SceltaColori, type ColoriMaterie } from "./colori-materie";
import { applicaTema, type Impostazioni, type Tema } from "./impostazioni";
import { creaOrario, type LezioneStorica, type OrarioSettimanale } from "./orario-ricorrente";

interface SetupWizardProps {
  /** Scarica tutte le lezioni dall'inizio dell'anno scolastico a oggi */
  caricaLezioni: () => Promise<LezioneStorica[]>;
  onComplete: (impostazioni: Impostazioni) => void;
  /** Quando si rifà il setup: conserva tema e colori già scelti */
  iniziali?: Impostazioni;
}

type Passo = "tema" | "analisi" | "orario";

const GIORNI = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab"];

const BOTTONE =
  "h-12 w-full rounded-[14px] bg-[var(--bv-red)] text-[0.98rem] font-semibold text-white transition-all hover:brightness-110 active:scale-[0.98] disabled:opacity-50";

export function SetupWizard({ caricaLezioni, onComplete, iniziali }: SetupWizardProps) {
  const [passo, setPasso] = useState<Passo>("tema");
  const [tema, setTema] = useState<Tema>(iniziali?.tema ?? "scuro");
  const [colori, setColori] = useState<ColoriMaterie>(iniziali?.colori ?? {});
  const [orario, setOrario] = useState<OrarioSettimanale | null>(null);
  const [materie, setMaterie] = useState<string[]>([]);
  const [errore, setErrore] = useState<string | null>(null);
  /** Telefono: il giorno mostrato nell'elenco delle ore (1 = lunedì) */
  const [giornoMobile, setGiornoMobile] = useState(1);

  function scegliTema(t: Tema) {
    setTema(t);
    applicaTema(t); // anteprima immediata
  }

  async function analizza() {
    setPasso("analisi");
    setErrore(null);
    try {
      const lezioni = await caricaLezioni();
      const nuovo = creaOrario(lezioni);
      if (nuovo.slot.length === 0) {
        setErrore("Non ci sono ancora abbastanza lezioni per ricostruire l'orario.");
        return;
      }
      setMaterie([...new Set(lezioni.map((l) => l.materia))].sort((a, b) => a.localeCompare(b, "it")));
      setOrario(nuovo);
      setPasso("orario");
    } catch (err) {
      console.error("[setup]", err);
      setErrore("Non riesco a leggere i dati da ClasseViva. Riprova.");
    }
  }

  function cambiaSlot(giorno: number, ora: number, materia: string) {
    setOrario((o) => {
      if (!o) return o;
      const precedente = o.slot.find((s) => s.giorno === giorno && s.ora === ora);
      const altri = o.slot.filter((s) => s !== precedente);
      if (!materia) return { ...o, slot: altri };
      const docente = o.slot.find((s) => s.materia === materia)?.docente;
      const nuovo = { giorno, ora, materia, docente, aula: precedente?.aula, affidabilita: 1 };
      return { ...o, slot: [...altri, nuovo].sort((a, b) => a.giorno - b.giorno || a.ora - b.ora) };
    });
  }

  const nGiorni = orario?.slot.some((s) => s.giorno === 6) ? 6 : 5;
  const nOre = Math.max(1, ...(orario?.slot.map((s) => s.ora) ?? []));

  return (
    <div className="grid min-h-dvh grid-cols-[minmax(0,1fr)] place-items-center overflow-x-hidden bg-[var(--bv-bg)] px-3 py-5 text-[var(--bv-tx)] md:px-4 md:py-10">
      <div
        className={cn(
          "w-full min-w-0 rounded-[22px] border border-[var(--bv-line)] bg-[var(--bv-s1)] p-4 md:rounded-[26px] md:p-8",
          passo === "orario" ? "max-w-[900px]" : "max-w-[460px]",
        )}
      >
        <p className="text-[0.82rem] text-[var(--bv-mu)]">
          Passo {passo === "tema" ? 1 : passo === "analisi" ? 2 : 3} di 3
        </p>

        {passo === "tema" && (
          <>
            <h1 className="mt-1 text-[1.35rem] font-bold">Scegli il tema</h1>
            <div className="mt-5 mb-6 grid grid-cols-2 gap-3">
              {(["chiaro", "scuro"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={tema === t}
                  onClick={() => scegliTema(t)}
                  className={cn(
                    "rounded-[18px] border-2 p-3",
                    tema === t ? "border-[var(--bv-red)]" : "border-[var(--bv-line)]",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "block h-20 rounded-[12px] border border-black/10",
                      t === "chiaro" ? "bg-[#f7f3f2]" : "bg-[#141012]",
                    )}
                  />
                  <span className="mt-2 block text-[0.95rem] font-semibold capitalize">{t}</span>
                </button>
              ))}
            </div>
            <button type="button" onClick={() => void analizza()} className={BOTTONE}>
              Continua
            </button>
          </>
        )}

        {passo === "analisi" && (
          <div aria-live="polite">
            <h1 className="mt-1 text-[1.35rem] font-bold">
              {errore ? "Analisi non riuscita" : "Analizzo i tuoi dati…"}
            </h1>
            <p className="mt-2 mb-6 text-[0.9rem] text-[var(--bv-mu)]">
              {errore ?? "Leggo le lezioni registrate su ClasseViva per ricostruire il tuo orario."}
            </p>
            {errore && (
              <div className="space-y-2">
                <button type="button" onClick={() => void analizza()} className={BOTTONE}>
                  Riprova
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onComplete({
                      tema,
                      colori,
                      orario: { slot: [], creatoIl: new Date().toISOString(), lezioniAnalizzate: 0 },
                    })
                  }
                  className="h-11 w-full text-[0.9rem] text-[var(--bv-mu)] underline"
                >
                  Continua senza orario
                </button>
              </div>
            )}
          </div>
        )}

        {passo === "orario" && orario && (
          <>
            <h1 className="mt-1 text-[1.35rem] font-bold">Controlla il tuo orario</h1>
            <p className="mt-1.5 text-[0.9rem] text-[var(--bv-mu)]">
              Ricavato da {orario.lezioniAnalizzate} ore di lezione. Si ripete ogni settimana: correggi
              le caselle sbagliate. Quelle tratteggiate sono meno sicure.
            </p>
            {/* telefono: un giorno alla volta, con le ore in elenco */}
            <div className="my-4 md:hidden">
              <div role="tablist" aria-label="Giorno" className="grid gap-1" style={{ gridTemplateColumns: `repeat(${nGiorni}, minmax(0, 1fr))` }}>
                {GIORNI.slice(0, nGiorni).map((g, i) => {
                  const attivo = giornoMobile === i + 1;
                  const dubbi = orario.slot.some((x) => x.giorno === i + 1 && x.affidabilita < 0.6);
                  return (
                    <button
                      key={g}
                      type="button"
                      role="tab"
                      aria-selected={attivo}
                      onClick={() => setGiornoMobile(i + 1)}
                      className={cn(
                        "relative h-10 rounded-[10px] border text-[0.82rem] font-semibold transition-colors",
                        attivo
                          ? "border-transparent bg-[var(--bv-tx)] text-[var(--bv-bg)]"
                          : "border-[var(--bv-line)] bg-[var(--bv-s2)] text-[var(--bv-mu)]",
                      )}
                    >
                      {g}
                      {dubbi && !attivo && (
                        <span aria-hidden="true" className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-[var(--bv-red)]" />
                      )}
                    </button>
                  );
                })}
              </div>
              <ul className="mt-3 space-y-2">
                {Array.from({ length: nOre }, (_, i) => i + 1).map((ora) => {
                  const s = orario.slot.find((x) => x.giorno === giornoMobile && x.ora === ora);
                  return (
                    <li key={ora} className="flex items-center gap-2.5">
                      <span className="w-7 shrink-0 text-center text-[0.82rem] font-semibold text-[var(--bv-mu)]">{ora}°</span>
                      <select
                        aria-label={`${GIORNI[giornoMobile - 1]}, ${ora}ª ora`}
                        value={s?.materia ?? ""}
                        onChange={(e) => cambiaSlot(giornoMobile, ora, e.target.value)}
                        className={cn(
                          "h-11 w-0 min-w-0 flex-1 truncate rounded-[12px] border border-[var(--bv-line)] bg-[var(--bv-bg)] px-3",
                          s && s.affidabilita < 0.6 && "border-dashed border-[var(--bv-red)]",
                        )}
                      >
                        <option value="">Nessuna lezione</option>
                        {materie.map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* desktop: tabella settimanale */}
            <div className="my-5 hidden overflow-x-auto md:block">              <table className="w-full min-w-[620px] table-fixed border-separate border-spacing-1">
                <thead>
                  <tr>
                    <th className="w-9" />
                    {GIORNI.slice(0, nGiorni).map((g) => (
                      <th key={g} className="text-[0.82rem] font-semibold">{g}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: nOre }, (_, i) => i + 1).map((ora) => (
                    <tr key={ora}>
                      <th className="text-[0.82rem] text-[var(--bv-mu)]">{ora}°</th>
                      {GIORNI.slice(0, nGiorni).map((nome, i) => {
                        const s = orario.slot.find((x) => x.giorno === i + 1 && x.ora === ora);
                        return (
                          <td key={nome}>
                            <select
                              aria-label={`${nome}, ${ora}ª ora`}
                              value={s?.materia ?? ""}
                              onChange={(e) => cambiaSlot(i + 1, ora, e.target.value)}
                              className={cn(
                                "h-10 w-full truncate rounded-[10px] border border-[var(--bv-line)] bg-[var(--bv-bg)] px-1.5 text-[0.75rem]",
                                s && s.affidabilita < 0.6 && "border-dashed border-[var(--bv-red)]",
                              )}
                            >
                              <option value="">—</option>
                              {materie.map((m) => (
                                <option key={m} value={m}>{m}</option>
                              ))}
                            </select>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <h2 className="mb-2 text-[1rem] font-semibold">Colori delle materie</h2>
            <p className="mb-2 text-[0.82rem] text-[var(--bv-mu)] md:hidden">Tocca una materia per cambiarne il colore.</p>
            <div className="mb-5 md:hidden">
              <SceltaColori compatto materie={materie} colori={colori} onChange={setColori} />
            </div>
            <div className="mb-5 hidden max-h-[320px] overflow-y-auto md:block">
              <SceltaColori materie={materie} colori={colori} onChange={setColori} />
            </div>
            <div className="sticky bottom-0 -mx-4 -mb-4 bg-[var(--bv-s1)] px-4 pt-2 pb-[calc(1rem+env(safe-area-inset-bottom))] md:static md:m-0 md:bg-transparent md:p-0">
              <button type="button" onClick={() => onComplete({ tema, orario, colori })} className={BOTTONE}>
                Salva e inizia
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default SetupWizard;