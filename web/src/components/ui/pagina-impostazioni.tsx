import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { SceltaColori } from "./colori-materie";
import type { Impostazioni, Tema } from "./impostazioni";

const TEMI: Array<{ id: Tema; titolo: string; sfondo: string; testo: string; riga: string }> = [
  { id: "chiaro", titolo: "Chiaro", sfondo: "#f7f3f2", testo: "#1c1719", riga: "#ddd4d1" },
  { id: "scuro", titolo: "Scuro", sfondo: "#100d0f", testo: "#f6f2f3", riga: "#322a2e" },
];

/** Gruppo di impostazioni: titolo, spiegazione breve e contenuto, come le altre pagine */
function Sezione({ titolo, descrizione, children }: { titolo: string; descrizione?: string; children: ReactNode }) {
  return (
    <section aria-label={titolo} className="shrink-0 rounded-[18px] border border-[var(--bv-line)] bg-[var(--bv-s1)] p-4">
      <h2 className="text-[1rem] leading-tight font-semibold">{titolo}</h2>
      {descrizione && <p className="mt-1 text-[0.85rem] text-[var(--bv-mu)]">{descrizione}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

const BOTTONE =
  "rounded-[12px] border border-[var(--bv-line)] bg-[var(--bv-s2)] px-4 py-2.5 text-[0.88rem] font-semibold transition-colors hover:bg-[var(--bv-s3)] active:scale-[0.97]";

export function PaginaImpostazioni({
  impostazioni,
  materie,
  onSalva,
  onRifaiSetup,
}: {
  impostazioni: Impostazioni;
  materie: string[];
  onSalva: (impostazioni: Impostazioni) => void;
  onRifaiSetup: () => void;
}) {
  const colorePersonalizzato = Object.keys(impostazioni.colori ?? {}).length > 0;

  return (
    <section
      aria-label="Impostazioni"
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-[28px] border border-[var(--bv-line)] bg-[var(--bv-bg)] text-left"
    >
      <div className="shrink-0 border-b border-[var(--bv-line)] px-4 py-3 md:px-5">
        <h1 className="text-[1.15rem] leading-tight font-bold">Impostazioni</h1>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-4 md:px-5">
        <Sezione titolo="Tema" descrizione="Scegli l'aspetto del sito.">
          <div role="group" aria-label="Tema" className="grid max-w-[420px] grid-cols-2 gap-2.5">
            {TEMI.map((t) => {
              const attivo = impostazioni.tema === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={attivo}
                  onClick={() => onSalva({ ...impostazioni, tema: t.id })}
                  className={cn(
                    "flex flex-col gap-2 rounded-[14px] border-2 p-2.5 text-left transition-colors active:scale-[0.98]",
                    attivo ? "border-[var(--bv-red)]" : "border-[var(--bv-line)] hover:border-[var(--bv-mu)]",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="block rounded-[8px] border p-2"
                    style={{ backgroundColor: t.sfondo, borderColor: t.riga }}
                  >
                    <span className="block h-1.5 w-2/3 rounded-full" style={{ backgroundColor: t.testo }} />
                    <span className="mt-1.5 block h-1.5 w-1/2 rounded-full" style={{ backgroundColor: t.riga }} />
                    <span className="mt-1.5 block h-1.5 w-3/4 rounded-full" style={{ backgroundColor: t.riga }} />
                  </span>
                  <span className="flex items-center justify-between text-[0.9rem] font-semibold">
                    {t.titolo}
                    {attivo && <span className="text-[0.75rem] font-bold text-[var(--bv-red-tx)]">In uso</span>}
                  </span>
                </button>
              );
            })}
          </div>
        </Sezione>

        <Sezione titolo="Colori delle materie" descrizione="Il colore con cui ogni materia compare nell'orario e nelle liste.">
          <SceltaColori
            compatto
            materie={materie}
            colori={impostazioni.colori ?? {}}
            onChange={(colori) => onSalva({ ...impostazioni, colori })}
          />
          {colorePersonalizzato && (
            <button type="button" onClick={() => onSalva({ ...impostazioni, colori: {} })} className={cn(BOTTONE, "mt-3")}>
              Ripristina i colori predefiniti
            </button>
          )}
        </Sezione>

        <Sezione titolo="Orario settimanale" descrizione="Se l'orario non è giusto, rianalizzalo e correggilo.">
          <button type="button" onClick={onRifaiSetup} className={BOTTONE}>
            Rianalizza e correggi l&apos;orario
          </button>
        </Sezione>
      </div>
    </section>
  );
}
