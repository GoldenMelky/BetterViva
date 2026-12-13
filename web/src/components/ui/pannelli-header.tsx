import { useEffect, useRef, useState, type ReactNode } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Cancel01Icon, Message01Icon, Notification01Icon } from "@hugeicons/core-free-icons";
import { NOVITA, novitaRimosse, novitaViste, rimuoviNovita, segnaNovitaViste } from "@/components/ui/novita";
import { AnimatePresence, motion } from "motion/react";
import { comparsa } from "@/components/ui/animazioni";
import { cn } from "@/lib/utils";

const BOTTONE =
  "relative grid h-10 w-10 place-items-center rounded-[14px] border border-white/20 bg-black/20 text-white/90 backdrop-blur-md transition-all duration-200 hover:border-white/35 hover:bg-black/30 hover:text-white active:scale-[0.94] md:h-11 md:w-11";

/** Pulsante con pannello a comparsa: si chiude con click fuori o Esc */
function ConPannello({
  etichetta,
  icona,
  aperto,
  setAperto,
  pallino,
  children,
}: {
  etichetta: string;
  icona: typeof Message01Icon;
  aperto: boolean;
  setAperto: (v: boolean) => void;
  pallino?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!aperto) return;
    const fuori = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setAperto(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAperto(false);
    };
    document.addEventListener("pointerdown", fuori);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", fuori);
      document.removeEventListener("keydown", esc);
    };
  }, [aperto, setAperto]);

  return (
    <div ref={ref} className="sm:relative">
      <button
        type="button"
        aria-label={etichetta}
        aria-haspopup="dialog"
        aria-expanded={aperto}
        title={etichetta}
        onClick={() => setAperto(!aperto)}
        className={BOTTONE}
      >
        <HugeiconsIcon icon={icona} className="h-5 w-5" />
        {pallino && <span className="absolute top-2.5 right-2.5 h-2 w-2 rounded-full bg-white shadow-[0_0_0_2px_#9e1912]" />}
      </button>
      <AnimatePresence>
      {aperto && (
        <motion.div
          {...comparsa}
          role="dialog"
          aria-label={etichetta}
          className="absolute inset-x-3 top-full z-50 mt-2 rounded-[16px] text-left sm:inset-x-auto sm:right-0 sm:w-[22rem] border border-[var(--bv-line)] bg-[var(--bv-s1)] p-4 text-[var(--bv-tx)] shadow-xl backdrop-blur-xl"
        >
          {children}
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
}

const MAX_CARATTERI = 1500;

/** Invia un feedback al creatore del sito */
export function PulsanteFeedback() {
  const [aperto, setAperto] = useState(false);
  const [messaggio, setMessaggio] = useState("");
  const [stato, setStato] = useState<"scrivi" | "invio" | "inviato">("scrivi");
  const [errore, setErrore] = useState<string | null>(null);

  function cambia(v: boolean) {
    setAperto(v);
    if (v && stato === "inviato") setStato("scrivi");
    setErrore(null);
  }

  async function invia() {
    setStato("invio");
    setErrore(null);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messaggio }),
      });
      const corpo = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 401) throw new Error("Sessione scaduta: accedi di nuovo.");
      if (!res.ok) throw new Error(corpo.error ?? "Invio non riuscito. Riprova.");
      setMessaggio("");
      setStato("inviato");
    } catch (e) {
      setErrore(e instanceof Error && e.message ? e.message : "Invio non riuscito. Riprova.");
      setStato("scrivi");
    }
  }

  return (
    <ConPannello etichetta="Invia un feedback" icona={Message01Icon} aperto={aperto} setAperto={cambia}>
      {stato === "inviato" ? (
        <>
          <p className="text-[0.95rem] font-semibold">Grazie!</p>
          <p className="mt-1 text-[0.85rem] text-[var(--bv-mu)]">Il tuo feedback è arrivato al creatore del sito.</p>
          <button
            type="button"
            onClick={() => setAperto(false)}
            className="mt-3 rounded-[12px] border border-[var(--bv-line)] bg-[var(--bv-s2)] px-3.5 py-2 text-[0.85rem] font-semibold transition-colors hover:bg-[var(--bv-s3)]"
          >
            Chiudi
          </button>
        </>
      ) : (
        <>
          <p className="text-[0.95rem] font-semibold">Invia un feedback</p>
          <p className="mt-1 text-[0.82rem] text-[var(--bv-mu)]">
            Un'idea, un problema o un'opinione sul sito. Il messaggio arriva al creatore senza il tuo nome.
          </p>
          <textarea
            value={messaggio}
            onChange={(e) => setMessaggio(e.target.value)}
            maxLength={MAX_CARATTERI}
            rows={5}
            placeholder="Scrivi qui…"
            aria-label="Messaggio di feedback"
            className="mt-3 w-full resize-none rounded-[12px] border border-[var(--bv-line)] bg-[var(--bv-s2)] px-3 py-2 text-[0.9rem] outline-none focus-visible:border-[var(--bv-mu)]"
          />
          {errore && (
            <p role="alert" className="mt-2 text-[0.82rem] font-semibold text-[var(--bv-red-tx)]">
              {errore}
            </p>
          )}
          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="text-[0.75rem] text-[var(--bv-mu)]">
              {messaggio.length}/{MAX_CARATTERI}
            </span>
            <button
              type="button"
              disabled={stato === "invio" || messaggio.trim().length === 0}
              onClick={() => void invia()}
              className={cn(
                "rounded-[12px] border border-transparent bg-[var(--bv-tx)] px-3.5 py-2 text-[0.85rem] font-semibold text-[var(--bv-bg)] transition-colors active:scale-[0.97]",
                "disabled:pointer-events-none disabled:opacity-50",
              )}
            >
              {stato === "invio" ? "Invio…" : "Invia"}
            </button>
          </div>
        </>
      )}
    </ConPannello>
  );
}

function dataEstesa(k: string): string {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric" });
}

/** Novità del sito: ogni aggiornamento è una notifica che si può rimuovere con la X */
export function PulsanteNovita() {
  const [aperto, setAperto] = useState(false);
  const [viste, setViste] = useState<string[]>(() => novitaViste());
  const [rimosse, setRimosse] = useState<string[]>(() => novitaRimosse());

  const elenco = NOVITA.filter((n) => !rimosse.includes(n.id));
  const nuove = elenco.filter((n) => !viste.includes(n.id));

  function cambia(v: boolean) {
    setAperto(v);
    // il pallino sparisce alla chiusura, così mentre leggi vedi ancora quali sono nuove
    if (!v) setViste(segnaNovitaViste());
  }

  return (
    <ConPannello
      etichetta={nuove.length > 0 ? `Novità, ${nuove.length} da leggere` : "Novità"}
      icona={Notification01Icon}
      aperto={aperto}
      setAperto={cambia}
      pallino={nuove.length > 0}
    >
      <p className="text-[0.95rem] font-semibold">Novità</p>
      {elenco.length === 0 ? (
        <p className="mt-2 text-[0.85rem] text-[var(--bv-mu)]">Nessuna novità per ora.</p>
      ) : (
        <ul className="mt-3 max-h-[60vh] space-y-2.5 overflow-y-auto">
          <AnimatePresence initial={false} mode="popLayout">
          {elenco.map((n) => (
            <motion.li
              layout
              exit={{ opacity: 0, x: 12 }}
              transition={{ duration: 0.2, ease: [0.2, 0.7, 0.2, 1] }}
              key={n.id}
              className="flex items-start justify-between gap-2 rounded-[14px] border border-[var(--bv-line)] bg-[var(--bv-s2)] p-3 text-left"
            >
              <div className="min-w-0 flex-1 text-left">
                <p className="text-[0.9rem] leading-tight font-semibold break-words">{n.titolo}</p>
                <p className="mt-0.5 text-[0.75rem] text-[var(--bv-mu)]">
                  {!viste.includes(n.id) && <span className="font-bold text-[var(--bv-red-tx)]">Nuovo · </span>}
                  {dataEstesa(n.data)}
                </p>
                <p className="mt-1.5 text-[0.85rem] leading-snug break-words text-[var(--bv-mu)]">{n.descrizione}</p>
              </div>
              <button
                type="button"
                aria-label={`Rimuovi la novità «${n.titolo}»`}
                title="Rimuovi"
                onClick={() => setRimosse(rimuoviNovita(n.id))}
                className="-mt-1 -mr-1 grid h-7 w-7 shrink-0 place-items-center rounded-full text-[var(--bv-mu)] transition-colors hover:bg-[var(--bv-s3)] hover:text-[var(--bv-tx)]"
              >
                <HugeiconsIcon icon={Cancel01Icon} className="h-4 w-4" />
              </button>
            </motion.li>
          ))}
          </AnimatePresence>
        </ul>
      )}
    </ConPannello>
  );
}