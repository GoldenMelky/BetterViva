import { useState } from "react";
import { cn } from "@/lib/utils";

const PALETTE = [
  "#e5534b", "#ff8a3d", "#d98a00", "#7c8a1e", "#22a06b",
  "#0ea5b7", "#3b82f6", "#8b5cf6", "#db4b93", "#8a7f84",
];

/** Colori scelti dall'utente, con chiave il nome della materia in minuscolo */
export type ColoriMaterie = Record<string, string>;

export function coloreMateria(materia: string, scelti: ColoriMaterie = {}): string {
  const nome = materia.trim().toLowerCase();
  if (scelti[nome]) return scelti[nome];
  let h = 0;
  for (const c of nome) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

export function SceltaColori({
  materie,
  colori,
  onChange,
  compatto = false,
}: {
  materie: string[];
  colori: ColoriMaterie;
  onChange: (colori: ColoriMaterie) => void;
  /** Una riga per materia: la palette si apre solo per quella toccata */
  compatto?: boolean;
}) {
  const [aperta, setAperta] = useState<string | null>(null);
  return (
    <ul
      className={
        compatto
          ? "divide-y divide-[var(--bv-line)] overflow-hidden rounded-[14px] border border-[var(--bv-line)] bg-[var(--bv-s2)]"
          : "space-y-2"
      }
    >
      {materie.map((materia) => {
        const attuale = coloreMateria(materia, colori);
        const scegli = (c: string) => onChange({ ...colori, [materia.trim().toLowerCase()]: c });
        const nome = materia.charAt(0).toUpperCase() + materia.slice(1).toLowerCase();
        const mostraPalette = !compatto || aperta === materia;
        return (
          <li
            key={materia}
            className={compatto ? "text-left" : "rounded-[14px] border border-[var(--bv-line)] bg-[var(--bv-s1)] p-3 text-left"}
          >
            {compatto ? (
              <button
                type="button"
                aria-expanded={aperta === materia}
                onClick={() => setAperta(aperta === materia ? null : materia)}
                className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[0.9rem] font-semibold transition-colors hover:bg-[var(--bv-s3)]"
              >
                <span aria-hidden="true" className="h-4 w-4 shrink-0 rounded-full" style={{ backgroundColor: attuale }} />
                <span className="min-w-0 flex-1 truncate">{nome}</span>
                <span aria-hidden="true" className="text-[0.75rem] font-medium text-[var(--bv-mu)]">
                  {aperta === materia ? "Chiudi" : "Cambia"}
                </span>
              </button>
            ) : (
              <span className="flex items-center gap-2 text-[0.9rem] font-semibold">
                <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: attuale }} />
                {nome}
              </span>
            )}
            {mostraPalette && (
              <div className={cn("flex flex-wrap items-center gap-2", compatto ? "px-3 pt-1 pb-3" : "mt-2")}>
                {PALETTE.map((c, i) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`${materia}: colore ${i + 1}`}
                    aria-pressed={attuale === c}
                    onClick={() => scegli(c)}
                    style={{ backgroundColor: c }}
                    className={cn(
                      "h-7 w-7 rounded-full border-2 border-transparent transition-transform active:scale-90",
                      attuale === c && "border-[var(--bv-tx)]",
                    )}
                  />
                ))}
                <label className="flex items-center gap-1.5 text-[0.78rem] text-[var(--bv-mu)]">
                  <input
                    type="color"
                    aria-label={`${materia}: colore personalizzato`}
                    value={attuale}
                    onChange={(e) => scegli(e.target.value)}
                    className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent p-0"
                  />
                  Altro
                </label>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}