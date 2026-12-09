import { cn } from "@/lib/utils";
import { SceltaColori } from "./colori-materie";
import type { Impostazioni } from "./impostazioni";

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
  return (
    <section
      aria-label="Impostazioni"
      className="h-full overflow-y-auto rounded-[28px] border border-[var(--bv-line)] bg-[var(--bv-bg)] p-4 text-left md:p-6"
    >
      <h1 className="text-[1.35rem] leading-tight font-bold">Impostazioni</h1>

      <h2 className="mt-6 mb-2 text-[1rem] font-semibold">Tema</h2>
      <div role="group" aria-label="Tema" className="grid max-w-[320px] grid-cols-2 gap-2">
        {(["chiaro", "scuro"] as const).map((tema) => (
          <button
            key={tema}
            type="button"
            aria-pressed={impostazioni.tema === tema}
            onClick={() => onSalva({ ...impostazioni, tema })}
            className={cn(
              "rounded-[12px] border border-[var(--bv-line)] bg-[var(--bv-s1)] py-2.5 text-[0.9rem] font-semibold capitalize",
              impostazioni.tema === tema && "border-transparent bg-[var(--bv-red)] text-white",
            )}
          >
            {tema}
          </button>
        ))}
      </div>

      <h2 className="mt-6 mb-2 text-[1rem] font-semibold">Colori delle materie</h2>
      <SceltaColori
        materie={materie}
        colori={impostazioni.colori ?? {}}
        onChange={(colori) => onSalva({ ...impostazioni, colori })}
      />
      {Object.keys(impostazioni.colori ?? {}).length > 0 && (
        <button
          type="button"
          onClick={() => onSalva({ ...impostazioni, colori: {} })}
          className="mt-3 text-[0.85rem] text-[var(--bv-mu)] underline"
        >
          Ripristina i colori predefiniti
        </button>
      )}

      <h2 className="mt-6 mb-2 text-[1rem] font-semibold">Orario settimanale</h2>
      <button
        type="button"
        onClick={onRifaiSetup}
        className="rounded-[12px] border border-[var(--bv-line)] bg-[var(--bv-s1)] px-4 py-2.5 text-[0.9rem] font-semibold"
      >
        Rianalizza e correggi l'orario
      </button>
    </section>
  );
}