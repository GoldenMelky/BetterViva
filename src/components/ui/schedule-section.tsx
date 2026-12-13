import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  AlertCircleIcon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  ListViewIcon,
} from "@hugeicons/core-free-icons";
import { motion } from "motion/react";
import { entrata } from "@/components/ui/animazioni";
import { cn } from "@/lib/utils";

export type VistaSezione = "orario" | "eventi";

export interface LezioneOrarioItem {
  id: string;
  /** Numero dell'ora di lezione (1, 2, 3...) */
  ora: number;
  materia: string;
  colore: string;
  aula?: string;
  /** Argomento svolto a lezione (mostrato per oggi e i giorni passati) */
  argomento?: string;
  /** Compito, oppure dettaglio della verifica se `verifica` è true */
  descrizione?: string;
  verifica?: boolean;
  fatto?: boolean;
}

export interface EventoItem {
  id: string;
  data: Date;
  /** Titolo dell'evento (nome della materia) */
  titolo: string;
  colore: string;
  tipo: string;
  ora?: string;
  /** Numero dell'ora di lezione a cui è legato l'evento, se noto */
  oraLezione?: number;
  dettaglio?: string;
  /** Per i compiti in agenda */
  fatto?: boolean;
}

export interface VotoItem {
  id: string;
  data: Date;
  materia: string;
  /** Voto già formattato, es. "7½" */
  valore: string;
  /** es. "Scritto", "Orale" */
  tipo?: string;
  commento?: string;
}

export interface NotaItem {
  id: string;
  data: Date;
  testo: string;
  materia?: string;
  /** Numero dell'ora di lezione, se noto */
  ora?: number;
  autore?: string;
}

interface ScheduleSectionProps {
  /** Vista controllata dal genitore. Se omessa, la sezione gestisce lo stato da sola. */
  vista?: VistaSezione;
  defaultVista?: VistaSezione;
  onVistaChange?: (vista: VistaSezione) => void;

  oggi: Date;
  selectedDate: Date;
  selectedKey: string;
  onSelectDate: (date: Date) => void;
  /**
   * Chiave "YYYY-MM-DD" → colore della materia, per i giorni che hanno almeno una verifica.
   * Accetta anche un `Set` (retrocompatibile con l'uso precedente): in quel caso il pallino
   * resta rosso fisso invece che del colore della materia.
   */
  giorniConProve: ReadonlySet<string> | ReadonlyMap<string, string>;
  /**
   * Quali giorni hanno almeno un'ora di lezione (per decidere quali "spegnere" nello strip).
   * Lo strip dei giorni scorre all'infinito, quindi un `Set` finito non basterebbe: può essere
   * una funzione `(date) => boolean` (consigliato, es. basata sull'orario settimanale) oppure,
   * per compatibilità, un `Set` di chiavi "YYYY-MM-DD". Se omesso, torna al vecchio criterio
   * (weekend) invece di rompersi.
   */
  giorniConLezioni?: ReadonlySet<string> | ((date: Date) => boolean);

  /** Lezioni del giorno selezionato */
  lezioni: LezioneOrarioItem[];
  eventi: EventoItem[];
  voti?: VotoItem[];
  note?: NotaItem[];
  onToggleFatto: (id: string) => void;
}

/* ---------- helper di formattazione ---------- */

function capitalize(str: string): string {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : str;
}

function diffDays(a: Date, b: Date): number {
  return Math.round((a.getTime() - b.getTime()) / 86_400_000);
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function keyOf(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatLongDate(date: Date): string {
  return date.toLocaleDateString("it-IT", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

function formatShortDate(date: Date): string {
  return capitalize(formatLongDate(date));
}

function formatRelDay(date: Date, oggi: Date): string {
  const n = diffDays(date, oggi);
  if (n === 0) return "Oggi";
  if (n === 1) return "Domani";
  if (n === -1) return "Ieri";
  return capitalize(date.toLocaleDateString("it-IT", { weekday: "long" }));
}

function formatRelEvent(date: Date, oggi: Date): string {
  const n = diffDays(date, oggi);
  if (n === 0) return "oggi";
  if (n === 1) return "domani";
  if (n > 1) return `tra ${n} giorni`;
  return Math.abs(n) === 1 ? "ieri" : `${Math.abs(n)} giorni fa`;
}

function conta(n: number, singolare: string, plurale: string): string {
  return `${n} ${n === 1 ? singolare : plurale}`;
}

/* ---------- helper sui dati ---------- */

const isProva = (tipo: string) => /verifica|interrogazione/i.test(tipo);
const isCompito = (tipo: string) => /compito/i.test(tipo);

function stessaMateria(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Lezione dopo aver unito eventuali firme multiple nella stessa ora (es. teoria + laboratorio) */
interface LezioneUnita extends LezioneOrarioItem {
  /** Materie originali del gruppo, usate per il match di voti/note quando l'ora non è nota */
  materie: string[];
}

/**
 * Quando più docenti firmano nella stessa ora (tipicamente teoria + laboratorio) i dati
 * arrivano come due lezioni distinte con lo stesso `ora`: le uniamo in una sola riga,
 * conservando entrambe le descrizioni/argomenti invece di mostrare due righe duplicate.
 */
function fondiLezioni(gruppo: LezioneOrarioItem[]): LezioneUnita {
  const materie = [...new Set(gruppo.map((l) => l.materia))];
  if (gruppo.length === 1) return { ...gruppo[0], materie };

  // La lezione "principale" è quella con un compito proprio (non una verifica): è il suo id
  // quello che deve restare collegato al toggle "fatto", per non rompere i dati esistenti.
  const principale = gruppo.find((l) => l.descrizione && !l.verifica) ?? gruppo[0];
  const unico = <T,>(valori: (T | undefined)[]) => [...new Set(valori.filter((v): v is T => Boolean(v)))];

  return {
    ...principale,
    materie,
    materia: materie.join(" + "),
    aula: unico(gruppo.map((l) => l.aula)).join(" / ") || undefined,
    argomento: unico(gruppo.map((l) => l.argomento)).join(" · ") || undefined,
    descrizione: unico(gruppo.map((l) => l.descrizione)).join(" · ") || undefined,
    verifica: gruppo.some((l) => l.verifica),
    fatto: gruppo.every((l) => l.fatto ?? false),
  };
}

/** Raggruppa le lezioni del giorno per ora, fondendo eventuali duplicati nella stessa ora */
function fondiLezioniPerOra(lezioni: LezioneOrarioItem[]): LezioneUnita[] {
  const perOra = new Map<number, LezioneOrarioItem[]>();
  for (const l of lezioni) perOra.set(l.ora, [...(perOra.get(l.ora) ?? []), l]);
  return [...perOra.values()].map(fondiLezioni).sort((a, b) => a.ora - b.ora);
}

/** Trova la lezione a cui collegare un elemento: prima per ora, poi per materia */
function trovaLezione(
  lezioni: LezioneUnita[],
  materia: string | undefined,
  ora: number | undefined,
): LezioneUnita | undefined {
  if (ora !== undefined) {
    const perOra = lezioni.find((l) => l.ora === ora);
    if (perOra) return perOra;
  }
  if (!materia) return undefined;
  const perMateria = lezioni.filter((l) => l.materie.some((m) => stessaMateria(m, materia)));
  return perMateria.find((l) => l.verifica) ?? perMateria[0];
}

/** Raggruppa gli elementi per lezione; quelli senza corrispondenza finiscono in `liberi` */
function raggruppa<T>(
  elementi: T[],
  trova: (elemento: T) => LezioneOrarioItem | undefined,
) {
  const perLezione = new Map<string, T[]>();
  const liberi: T[] = [];
  for (const elemento of elementi) {
    const lezione = trova(elemento);
    if (!lezione) liberi.push(elemento);
    else perLezione.set(lezione.id, [...(perLezione.get(lezione.id) ?? []), elemento]);
  }
  return { perLezione, liberi };
}

/* ---------- righe ---------- */

interface Etichetta {
  testo: string;
  rossa?: boolean;
}

interface RigaItem {
  id: string;
  ora?: number;
  titolo: string;
  colore: string;
  aula?: string;
  testi: string[];
  etichette: Etichetta[];
  /** Presente solo se la riga ha un compito spuntabile */
  compitoId?: string;
  fatto?: boolean;
  evidenzia?: boolean;
  /** Mostra le descrizioni per intero, senza troncarle */
  testiCompleti?: boolean;
}

function rigaDaEvento(ev: EventoItem): RigaItem {
  const testo = [ev.dettaglio, ev.ora].filter(Boolean).join(" · ");
  return {
    id: `evento-${ev.id}`,
    ora: ev.oraLezione,
    titolo: ev.titolo,
    colore: ev.colore,
    testi: testo ? [testo] : [],
    etichette: [{ testo: capitalize(ev.tipo), rossa: isProva(ev.tipo) }],
    compitoId: isCompito(ev.tipo) ? ev.id : undefined,
    fatto: isCompito(ev.tipo) && Boolean(ev.fatto),
    evidenzia: isProva(ev.tipo),
  };
}

/** Riga di una lezione con verifiche, compiti ed eventi in agenda */
function rigaAgenda(les: LezioneOrarioItem, collegati: EventoItem[]): RigaItem {
  const haCompito = Boolean(les.descrizione) && !les.verifica;
  // evita di ripetere un compito presente sia nella lezione sia in agenda
  const extra = collegati.filter(
    (ev) => !(haCompito && isCompito(ev.tipo) && (!ev.dettaglio || ev.dettaglio === les.descrizione)),
  );
  const haVerifica = Boolean(les.verifica) || extra.some((ev) => /verifica/i.test(ev.tipo));

  const compitoAgenda = haCompito ? undefined : extra.find((ev) => isCompito(ev.tipo));
  const compitoId = haCompito ? les.id : compitoAgenda?.id;
  const fatto = haCompito ? Boolean(les.fatto) : Boolean(compitoAgenda?.fatto);

  const testi = [
    les.descrizione,
    ...extra.map((ev) => [ev.dettaglio, ev.ora].filter(Boolean).join(" · ")),
  ].filter((t): t is string => Boolean(t));

  const tipi = new Set<string>();
  if (haVerifica) tipi.add("Verifica");
  if (haCompito) tipi.add("Compito");
  extra.forEach((ev) => tipi.add(capitalize(ev.tipo)));

  return {
    id: les.id,
    ora: les.ora,
    titolo: les.materia,
    colore: les.colore,
    aula: les.aula,
    testi: [...new Set(testi)],
    etichette: [...tipi].map((t) => ({ testo: t, rossa: isProva(t) })),
    compitoId,
    fatto,
    evidenzia: haVerifica || extra.some((ev) => isProva(ev.tipo)),
  };
}

const testoVoto = (v: VotoItem) =>
  [`Voto ${v.valore}`, v.tipo, v.commento].filter(Boolean).join(" · ");

const testoNota = (n: NotaItem) =>
  [`Nota: ${n.testo}`, n.autore].filter(Boolean).join(" · ");

/** Riga di una lezione svolta: argomento, voti e note */
function rigaRegistro(
  les: LezioneOrarioItem,
  voti: VotoItem[],
  note: NotaItem[],
): RigaItem {
  return {
    id: les.id,
    ora: les.ora,
    titolo: les.materia,
    colore: les.colore,
    aula: les.aula,
    testiCompleti: true,
    testi: [
      les.argomento ?? "Nessuna descrizione inserita",
      ...voti.map(testoVoto),
      ...note.map(testoNota),
    ],
    etichette: [
      ...voti.map((v) => ({ testo: v.valore })),
      ...(note.length > 0 ? [{ testo: "Nota", rossa: true }] : []),
    ],
  };
}

/** Descrizione di una riga: su telefono 2 righe e, se è più lunga, si apre toccandola; su desktop 3 righe (o per intero se `completo`) */
function TestoRiga({ testi, completo, barrato }: { testi: string[]; completo?: boolean; barrato: boolean }) {
  const [aperto, setAperto] = useState(false);
  const [troncato, setTroncato] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  const testo = testi.join("\n");

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || aperto) return;
    const misura = () => setTroncato(el.scrollHeight > el.clientHeight + 1);
    misura();
    const osserva = new ResizeObserver(misura);
    osserva.observe(el);
    return () => osserva.disconnect();
  }, [testo, aperto]);

  if (!testo) return <div className="hidden md:block" />;
  const espandibile = troncato || aperto;

  return (
    <button
      type="button"
      disabled={!espandibile}
      aria-expanded={espandibile ? aperto : undefined}
      onClick={() => setAperto((v) => !v)}
      className={cn(
        "mt-0.5 block w-full min-w-0 text-left text-[0.8rem] leading-[1.35] text-[var(--bv-mu)] md:pointer-events-none md:mt-0 md:space-y-1 md:rounded-[10px] md:bg-[color-mix(in_srgb,var(--bv-tx)_7%,transparent)] md:px-2.5 md:py-1.5 md:text-[0.84rem] md:text-[color-mix(in_srgb,var(--bv-tx)_50%,var(--bv-s1))]",
        espandibile && "cursor-pointer",
        barrato && "line-through decoration-[1.5px]",
      )}
    >
      <p ref={ref} className={cn("break-words whitespace-pre-line", !aperto && "line-clamp-2", completo ? "md:line-clamp-none" : "md:line-clamp-3")}>
        {testo}
      </p>
      {espandibile && (
        <span className="mt-0.5 block text-[0.72rem] font-semibold text-[var(--bv-tx)] no-underline md:hidden">
          {aperto ? "Mostra meno" : "Mostra tutto"}
        </span>
      )}
    </button>
  );
}
function Riga({
  riga,
  indice = 0,
  onToggleFatto,
}: {
  riga: RigaItem;
  /** Posizione nell'elenco: scagliona l'entrata */
  indice?: number;
  onToggleFatto: (id: string) => void;
}) {
  const { compitoId, fatto } = riga;

  return (
    <motion.article
      {...entrata(indice)}
      style={{ "--c": riga.colore } as CSSProperties}
      className={cn(
        "relative grid shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] md:grid-cols-[auto_minmax(0,17rem)_minmax(0,1fr)_auto] md:gap-x-6 items-center gap-2.5 rounded-[14px] border border-[var(--bv-line)] bg-[var(--bv-s1)] px-2.5 py-2 transition-colors md:gap-3 md:rounded-[16px] md:px-3 md:py-2.5 duration-200 hover:border-[color-mix(in_srgb,var(--c)_45%,var(--bv-line))]",
        riga.evidenzia && "border-[color-mix(in_srgb,var(--bv-red)_50%,var(--bv-line))]",
        fatto && "opacity-55",
      )}
    >
      <div
        aria-label={riga.ora !== undefined ? `${riga.ora}ª ora` : undefined}
        style={{
          backgroundColor: `color-mix(in srgb, ${riga.colore} 18%, transparent)`,
          // mescolato al colore del testo: resta leggibile in entrambi i temi
          color: `color-mix(in srgb, ${riga.colore} 70%, var(--bv-tx))`,
          fontFamily: "var(--font-display)",
        }}
        className="grid h-8 w-8 place-items-center rounded-[10px] text-[0.85rem] leading-none font-bold md:h-9 md:w-9 md:rounded-[11px] md:text-[0.95rem]"
      >
        {riga.ora !== undefined ? (
          `${riga.ora}°`
        ) : (
          <HugeiconsIcon icon={AlertCircleIcon} className="h-4 w-4" />
        )}
      </div>

      {/* md+: materia a sinistra, descrizione a destra; mobile: una sotto l'altra */}
      <div className="min-w-0 md:contents">
        <div className="min-w-0 text-left">
          <h3
            className={cn(
              "text-[0.95rem] leading-tight font-semibold text-[var(--bv-tx)] md:text-[1rem] md:leading-[1.25] md:tracking-[-0.01em]",
              fatto && "line-through decoration-[1.5px]",
            )}
          >
            {riga.titolo}
            {riga.aula && <span className="ml-1.5 text-[0.78rem] font-normal text-[var(--bv-mu)] md:ml-0 md:block md:text-[0.875rem]">Aula {riga.aula}</span>}
          </h3>
        </div>
        <TestoRiga testi={riga.testi} completo={riga.testiCompleti} barrato={Boolean(fatto)} />
      </div>
      <div className="flex items-center gap-3">
        {riga.etichette.length > 0 && (
          <div className="flex flex-col items-end gap-0.5">
            {riga.etichette.map((e, i) => (
              <span
                key={i}
                className={cn(
                  "text-[0.85rem] font-bold",
                  e.rossa ? "text-[var(--bv-red-tx)]" : "text-[var(--bv-mu)]",
                )}
              >
                {e.testo}
              </span>
            ))}
          </div>
        )}
        {compitoId && (
          <button
            type="button"
            aria-pressed={Boolean(fatto)}
            aria-label={`Segna come fatto: ${riga.titolo}`}
            onClick={() => onToggleFatto(compitoId)}
            style={
              fatto
                ? { backgroundColor: riga.colore, borderColor: riga.colore, color: "var(--bv-bg)" }
                : undefined
            }
            className="grid h-[26px] w-[26px] place-items-center rounded-full border-2 border-[var(--bv-mu)] bg-transparent text-transparent transition-all hover:border-[var(--bv-tx)] active:scale-90"
          >
            <HugeiconsIcon icon={CheckmarkCircle02Icon} className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </motion.article>
  );
}

const TITLE_CLASS =
  "text-[1.15rem] leading-tight font-bold tracking-[-0.02em]";
const SUBTITLE_CLASS = "text-[0.9rem] text-[var(--bv-mu)]";

/** Pannello a sé stante per Orario / Eventi */
const PANEL_CLASS =
  "flex min-h-0 flex-1 flex-col overflow-hidden rounded-[28px] border border-[var(--bv-line)] bg-[var(--bv-bg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]";
const PANEL_HEADER_CLASS =
  "flex shrink-0 items-center justify-between gap-3 border-b border-[var(--bv-line)] px-3 py-2.5 md:px-5 md:py-3";

/* ---------- selettore giorni infinito ---------- */

/** Spazio tra un giorno e l'altro (gap-1.5 = 6px); la larghezza del giorno dipende dallo schermo */
const GAP_GIORNI = 6;
/** Quanti giorni aggiungere ogni volta che si arriva vicino a un bordo */
const CHUNK = 30;

interface DayStripProps {
  oggi: Date;
  selectedKey: string;
  onSelectDate: (date: Date) => void;
  giorniConProve: ReadonlySet<string> | ReadonlyMap<string, string>;
  giorniConLezioni?: ReadonlySet<string> | ((date: Date) => boolean);
  /** Contenuto fissato a destra dei giorni (es. selettore Orario/Eventi) */
  trailing?: ReactNode;
}

/** Colore del pallino per un giorno con verifica; `undefined` se il giorno non ne ha */
function coloreVerificaGiorno(
  giorniConProve: ReadonlySet<string> | ReadonlyMap<string, string>,
  k: string,
): string | undefined {
  if (giorniConProve instanceof Map) return giorniConProve.get(k);
  return giorniConProve.has(k) ? "var(--bv-red)" : undefined;
}

/** true se il giorno non ha nessuna lezione (va mostrato "spento" nello strip) */
function giornoSenzaLezioni(
  giorniConLezioni: ReadonlySet<string> | ((date: Date) => boolean) | undefined,
  d: Date,
  k: string,
): boolean {
  if (!giorniConLezioni) {
    const wd = d.getDay();
    return wd === 0 || wd === 6; // nessuna informazione: vecchio criterio (weekend)
  }
  if (typeof giorniConLezioni === "function") return !giorniConLezioni(d);
  return !giorniConLezioni.has(k);
}

function parseKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function DayStrip({
  oggi,
  selectedKey,
  onSelectDate,
  giorniConProve,
  giorniConLezioni,
  trailing,
}: DayStripProps) {
  const [range, setRange] = useState({ from: -45, to: 75 });
  const ref = useRef<HTMLDivElement>(null);
  const prevFrom = useRef(range.from);
  const todayKey = keyOf(oggi);
  /** Larghezza di un giorno + spazio (cambia tra telefono e desktop) */
  const larghezzaGiorno = () => (ref.current?.firstElementChild as HTMLElement | null)?.offsetWidth ?? 40;

  const giorni = useMemo(
    () =>
      Array.from({ length: range.to - range.from + 1 }, (_, i) =>
        addDays(oggi, range.from + i),
      ),
    [range, oggi],
  );

  // Quando si aggiungono giorni a sinistra, compensa lo scroll per non far saltare la vista
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || prevFrom.current === range.from) return;
    el.scrollLeft += (prevFrom.current - range.from) * (larghezzaGiorno() + GAP_GIORNI);
    prevFrom.current = range.from;
  }, [range.from]);

  function centraGiorno(key: string, behavior: ScrollBehavior): boolean {
    const el = ref.current;
    const node = el?.querySelector<HTMLElement>(`[data-key="${key}"]`);
    if (!el || !node) return false;
    el.scrollTo({
      left: node.offsetLeft - (el.clientWidth - node.offsetWidth) / 2,
      behavior,
    });
    return true;
  }

  // Se il giorno selezionato esce dall'intervallo renderizzato, estendilo
  useLayoutEffect(() => {
    const n = diffDays(parseKey(selectedKey), oggi);
    setRange((r) => {
      if (n < r.from + 10) return { ...r, from: n - CHUNK };
      if (n > r.to - 10) return { ...r, to: n + CHUNK };
      return r;
    });
  }, [selectedKey, oggi]);

  // Ogni volta che cambia il giorno selezionato (click, frecce, Oggi) lo centra
  const primoCentraggio = useRef(true);
  const centraggioInSospeso = useRef(false);
  useLayoutEffect(() => {
    const behavior: ScrollBehavior = primoCentraggio.current ? "auto" : "smooth";
    primoCentraggio.current = false;
    centraggioInSospeso.current = !centraGiorno(selectedKey, behavior);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey]);

  // Se il giorno non era ancora nel DOM, centra appena l'intervallo è esteso
  useLayoutEffect(() => {
    if (centraggioInSospeso.current && centraGiorno(selectedKey, "smooth")) {
      centraggioInSospeso.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.from, range.to]);

  function handleScroll(e: React.UIEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    const passo = larghezzaGiorno() + GAP_GIORNI;
    if (el.scrollLeft < passo * 10) {
      setRange((r) => ({ ...r, from: r.from - CHUNK }));
    } else if (el.scrollWidth - el.scrollLeft - el.clientWidth < passo * 10) {
      setRange((r) => ({ ...r, to: r.to + CHUNK }));
    }
  }

  function cambiaGiorno(direzione: -1 | 1) {
    onSelectDate(addDays(parseKey(selectedKey), direzione));
  }

  function vaiAOggi() {
    if (selectedKey === todayKey) centraGiorno(todayKey, "smooth");
    else onSelectDate(oggi);
  }

  const isOggiSelezionato = selectedKey === todayKey;

  return (
    <div className="mb-1 flex shrink-0 items-center gap-1.5 pt-0.5 pb-2 md:gap-2 md:pt-1 md:pb-3">
      <button
        type="button"
        onClick={vaiAOggi}
        aria-label="Torna a oggi"
        title="Torna a oggi"
        className={cn(
          "shrink-0 rounded-[10px] border px-2.5 py-1.5 text-[0.78rem] font-semibold transition-colors duration-200 active:scale-95 md:rounded-[14px] md:px-4 md:py-2.5 md:text-[0.9rem]",
          isOggiSelezionato
            ? "border-transparent bg-[var(--bv-s2)] text-[var(--bv-mu)]"
            : "border-transparent bg-[var(--bv-red)] text-white hover:brightness-110",
        )}
      >
        Oggi
      </button>

      <button
        type="button"
        onClick={() => cambiaGiorno(-1)}
        aria-label="Giorno precedente"
        className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] border border-[var(--bv-line)] bg-[var(--bv-s2)] transition-colors hover:bg-[var(--bv-s3)] active:scale-95 md:h-10 md:w-10 md:rounded-[12px]"
      >
        <HugeiconsIcon icon={ArrowLeft01Icon} className="h-4 w-4 md:h-[18px] md:w-[18px]" />
      </button>

      <div
        ref={ref}
        onScroll={handleScroll}
        onWheel={(e) => {
          // la rotella verticale scorre i giorni in orizzontale
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            e.currentTarget.scrollLeft += e.deltaY;
          }
        }}
        className="relative flex min-w-0 flex-1 gap-1.5 overflow-x-auto [overflow-anchor:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {giorni.map((d) => {
          const k = keyOf(d);
          const isToday = k === todayKey;
          const isSel = k === selectedKey;
          const senzaLezioni = giornoSenzaLezioni(giorniConLezioni, d, k);
          const coloreProva = coloreVerificaGiorno(giorniConProve, k);
          const haProve = coloreProva !== undefined;
          const labelGiorno = isToday
            ? "Oggi"
            : capitalize(
                d.toLocaleDateString("it-IT", { weekday: "short" }).replace(".", ""),
              );

          return (
            <button
              key={k}
              type="button"
              data-key={k}
              aria-pressed={isSel}
              aria-label={`${formatLongDate(d)}${haProve ? ", con una verifica" : ""}`}
              onClick={() => onSelectDate(d)}
              className={cn(
                "w-10 shrink-0 rounded-[12px] border border-transparent pt-1.5 pb-1 text-center transition-colors duration-200 active:scale-[0.96] md:w-16 md:rounded-[18px] md:pt-2.5 md:pb-2",
                senzaLezioni && !isSel && "opacity-55",
                !isSel &&
                  "text-[var(--bv-mu)] hover:border-[var(--bv-line)] hover:bg-[var(--bv-s1)] hover:text-[var(--bv-tx)]",
                isSel &&
                  "bg-[var(--bv-tx)] text-[var(--bv-bg)] opacity-100",
              )}
            >
              <small
                className={cn(
                  "block text-[0.68rem] font-medium md:text-[0.78rem]",
                  isToday && !isSel && "font-bold text-[var(--bv-red-tx)]",
                  isSel && "text-[var(--bv-bg)]",
                )}
              >
                {labelGiorno}
              </small>
              <b
                className="block text-[1.05rem] leading-[1.2] font-bold md:my-0.5 md:text-[1.45rem] md:leading-[1.1] md:tracking-[-0.02em]"
                style={{ fontFamily: "var(--font-display)" }}
              >
                {d.getDate()}
              </b>
              <small
                className={cn(
                  "block h-2.5 text-[0.55rem] leading-[10px] font-semibold uppercase md:h-3 md:text-[0.62rem] md:leading-3",
                  isSel ? "text-[var(--bv-bg)]" : "text-[var(--bv-mu)]",
                )}
              >
                {d.getDate() === 1
                  ? d.toLocaleDateString("it-IT", { month: "short" }).replace(".", "")
                  : ""}
              </small>
              <i
                aria-hidden="true"
                style={haProve ? { backgroundColor: coloreProva } : undefined}
                className="mx-auto mt-0.5 block h-1 w-1 rounded-full md:h-1.5 md:w-1.5"
              />
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => cambiaGiorno(1)}
        aria-label="Giorno successivo"
        className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] border border-[var(--bv-line)] bg-[var(--bv-s2)] transition-colors hover:bg-[var(--bv-s3)] active:scale-95 md:h-10 md:w-10 md:rounded-[12px]"
      >
        <HugeiconsIcon icon={ArrowRight01Icon} className="h-4 w-4 md:h-[18px] md:w-[18px]" />
      </button>

      {trailing}
    </div>
  );
}

/* ---------- componente ---------- */

export function ScheduleSection({
  vista: vistaControllata,
  defaultVista = "orario",
  onVistaChange,
  oggi,
  selectedDate,
  selectedKey,
  onSelectDate,
  giorniConProve,
  giorniConLezioni,
  lezioni,
  eventi,
  voti = [],
  note = [],
  onToggleFatto,
}: ScheduleSectionProps) {
  const [vistaInterna, setVistaInterna] = useState<VistaSezione>(defaultVista);
  const vista = vistaControllata ?? vistaInterna;

  function cambiaVista(next: VistaSezione) {
    if (vistaControllata === undefined) setVistaInterna(next);
    onVistaChange?.(next);
  }

  // Oggi e giorni precedenti: registro. Giorni a venire: orario con agenda.
  const isFuturo = selectedKey > keyOf(oggi);
  // Unisce in una sola riga le ore firmate da più docenti (es. teoria + laboratorio)
  const lezioniOrdinate = fondiLezioniPerOra(lezioni);
  const eventiGiorno = eventi.filter((ev) => keyOf(ev.data) === selectedKey);
  const votiGiorno = voti.filter((v) => keyOf(v.data) === selectedKey);
  const noteGiorno = note.filter((n) => keyOf(n.data) === selectedKey);

  const agenda = raggruppa(eventiGiorno, (ev) =>
    trovaLezione(lezioniOrdinate, ev.titolo, ev.oraLezione),
  );
  const votiRaggruppati = raggruppa(votiGiorno, (v) =>
    trovaLezione(lezioniOrdinate, v.materia, undefined),
  );
  const noteRaggruppate = raggruppa(noteGiorno, (n) =>
    trovaLezione(lezioniOrdinate, n.materia, n.ora),
  );

  /* --- vista Orario --- */
  const righeOrario: RigaItem[] = lezioniOrdinate.map((l) =>
    isFuturo
      ? rigaAgenda(l, agenda.perLezione.get(l.id) ?? [])
      : rigaRegistro(
          l,
          votiRaggruppati.perLezione.get(l.id) ?? [],
          noteRaggruppate.perLezione.get(l.id) ?? [],
        ),
  );

  // Elementi che non corrispondono a nessuna ora: mostrati in fondo, così non si perdono
  const righeExtra: RigaItem[] = isFuturo
    ? agenda.liberi.map(rigaDaEvento)
    : [
        ...votiRaggruppati.liberi.map((v) => ({
          id: `voto-${v.id}`,
          titolo: v.materia,
          colore: "var(--bv-mu)",
          testi: [testoVoto(v)],
          etichette: [{ testo: v.valore }],
        })),
        ...noteRaggruppate.liberi.map((n) => ({
          id: `nota-${n.id}`,
          titolo: n.materia ?? "Nota",
          colore: "var(--bv-red)",
          testi: [testoNota(n)],
          etichette: [{ testo: "Nota", rossa: true }],
        })),
      ];

  /* --- vista Eventi: solo le ore con compiti o verifiche --- */
  const compitiEVerifiche = (ev: EventoItem) => isProva(ev.tipo) || isCompito(ev.tipo);
  const righeEventi: RigaItem[] = !isFuturo
    ? // giorni passati: niente agenda, solo le lezioni svolte con il loro argomento
      lezioniOrdinate.filter((l) => Boolean(l.argomento)).map((l) => rigaRegistro(l, [], []))
    : [
    ...lezioniOrdinate.flatMap((l) => {
      const collegati = (agenda.perLezione.get(l.id) ?? []).filter(compitiEVerifiche);
      const rilevante = Boolean(l.verifica) || Boolean(l.descrizione) || collegati.length > 0;
      return rilevante ? [rigaAgenda(l, collegati)] : [];
    }),
    ...agenda.liberi.filter(compitiEVerifiche).map(rigaDaEvento),
  ];

  const prossimaProva = eventi
    .filter((ev) => isProva(ev.tipo) && keyOf(ev.data) > selectedKey)
    .sort((a, b) => a.data.getTime() - b.data.getTime())[0];

  /* --- riepilogo nell'intestazione --- */
  const contaEtichette = (righe: RigaItem[], tipo: string) =>
    righe.filter((r) => r.etichette.some((e) => e.testo === tipo)).length;
  const righeRiepilogo = vista === "eventi" ? righeEventi : righeOrario;
  const mostraAgenda = isFuturo;
  const nVerifiche = contaEtichette([...righeRiepilogo, ...(vista === "orario" ? righeExtra : [])], "Verifica");
  const nCompiti = righeRiepilogo.filter((r) => r.compitoId && !r.fatto).length;

  const riepilogo: Etichetta[] = [];
  if (vista === "orario" && lezioniOrdinate.length > 0) {
    riepilogo.push({ testo: conta(lezioniOrdinate.length, "ora di lezione", "ore di lezione") });
  }
  if (vista === "eventi" && righeEventi.length > 0) {
    riepilogo.push(
      isFuturo
        ? { testo: conta(righeEventi.length, "evento", "eventi") }
        : { testo: conta(righeEventi.length, "lezione", "lezioni") },
    );
  }
  if (mostraAgenda) {
    if (nVerifiche > 0) riepilogo.push({ testo: conta(nVerifiche, "verifica", "verifiche"), rossa: true });
    if (nCompiti > 0) riepilogo.push({ testo: `${conta(nCompiti, "compito", "compiti")} da fare` });
  } else {
    if (votiGiorno.length > 0) riepilogo.push({ testo: conta(votiGiorno.length, "voto", "voti") });
    if (noteGiorno.length > 0) riepilogo.push({ testo: conta(noteGiorno.length, "nota", "note"), rossa: true });
  }

  // Selettore Orario/Eventi: sta a destra dell'intestazione del pannello
  const toggleVista = (
    <div
      role="group"
      aria-label="Vista"
      className="relative grid shrink-0 grid-cols-2 rounded-[15px] border border-[var(--bv-line)] bg-[var(--bv-s1)] p-1"
    >
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-8px)/2)] rounded-[11px] bg-[var(--bv-tx)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
          vista === "eventi" && "translate-x-full",
        )}
      />
      {(
        [
          { id: "orario", label: "Orario", icon: Clock01Icon },
          { id: "eventi", label: "Eventi", icon: ListViewIcon },
        ] as const
      ).map((tab) => (
        <button
          key={tab.id}
          type="button"
          aria-pressed={vista === tab.id}
          aria-label={tab.label}
          title={tab.label}
          onClick={() => cambiaVista(tab.id)}
          className={cn(
            "relative z-10 flex items-center justify-center gap-2 rounded-[11px] px-2.5 py-1 text-[0.82rem] font-semibold transition-colors duration-200 md:px-3",
            vista === tab.id
              ? "text-[var(--bv-bg)]"
              : "text-[var(--bv-mu)] hover:text-[var(--bv-tx)]",
          )}
        >
          <HugeiconsIcon icon={tab.icon} className="h-[18px] w-[18px]" />
          <span className="hidden sm:inline">{tab.label}</span>
        </button>
      ))}
    </div>
  );

  const righe = vista === "eventi" ? righeEventi : righeOrario;
  const extra = vista === "eventi" ? [] : righeExtra;
  const vuoto = righe.length === 0 && extra.length === 0;

  return (
    <section
      aria-label={vista === "orario" ? "Orario" : "Eventi"}
      className="flex h-full min-h-0 min-w-0 flex-col"
    >
      <DayStrip
        oggi={oggi}
        selectedKey={selectedKey}
        onSelectDate={onSelectDate}
        giorniConProve={giorniConProve}
        giorniConLezioni={giorniConLezioni}
      />

      <div className={PANEL_CLASS}>
        <div className={PANEL_HEADER_CLASS}>
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <h1 className={TITLE_CLASS} style={{ fontFamily: "var(--font-display)" }}>
              {formatRelDay(selectedDate, oggi)}
            </h1>
            <p className={SUBTITLE_CLASS}>{formatShortDate(selectedDate)}</p>

            {riepilogo.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 border-l border-[var(--bv-line)] pl-3 text-[0.82rem] text-[var(--bv-mu)]">
                {riepilogo.map((voce) => (
                  <span
                    key={voce.testo}
                    className={cn(voce.rossa && "font-semibold text-[var(--bv-red-tx)]")}
                  >
                    {voce.testo}
                  </span>
                ))}
              </div>
            )}
          </div>
          {toggleVista}
        </div>
        <div className="h-2 shrink-0 md:h-3" aria-hidden="true" />

        {vuoto ? (
          <div className="mx-4 mb-4 rounded-[16px] border border-dashed border-[var(--bv-line)] px-6 py-8 text-center text-[0.9rem] text-[var(--bv-mu)] md:mx-5">
            <b
              className="mb-1 block text-[1.05rem] leading-[1.2] font-bold text-[var(--bv-tx)]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {vista === "eventi" && isFuturo ? "Nessun evento" : "Nessuna lezione"}
            </b>
            {vista === "eventi"
              ? isFuturo
        ? "Nessuna verifica o compito per questo giorno."
        : "Nessuna lezione con un argomento per questo giorno."
              : "Giornata libera: niente orario da mostrare."}
            {vista === "eventi" && isFuturo && prossimaProva && (
              <span className="mt-2 block text-[0.92rem]">
                Prossima prova: {prossimaProva.titolo} (
                {formatRelEvent(prossimaProva.data, oggi)})
              </span>
            )}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pb-3 md:gap-2.5 md:px-5 md:pb-4">
            {righe.map((riga, i) => (
              <Riga key={riga.id} riga={riga} indice={i} onToggleFatto={onToggleFatto} />
            ))}
            {extra.length > 0 && (
              <>
                <h2 className="mt-1 shrink-0 text-[0.82rem] font-semibold text-[var(--bv-mu)]">
                  {isFuturo ? "Altro in agenda" : "Altri voti e note"}
                </h2>
                {extra.map((riga, i) => (
                  <Riga key={riga.id} riga={riga} indice={righe.length + i} onToggleFatto={onToggleFatto} />
                ))}
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export default ScheduleSection;