import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { motion } from "motion/react";
import { entrata, NumeroAnimato } from "@/components/ui/animazioni";
import { cn } from "@/lib/utils";
import { coloreMateria, type ColoriMaterie } from "./colori-materie";
import {
  inviaConsensoBacheca,
  scaricaAllegatoBacheca,
  segnaLettaBacheca,
  segnaLettaNota,
  storicoLezioni,
  type AllegatoBacheca,
  type RispostaRegistro,
  type StatoConsenso,
} from "./orario-collegato";
import { completaStorico, type OrarioSettimanale } from "./orario-ricorrente";

type Voto = RispostaRegistro["voti"][number];

const nome = (m: string) => m.charAt(0).toUpperCase() + m.slice(1).toLowerCase();

/** "ROSSI MARIO" → "Rossi Mario"; gestisce apostrofi e trattini (D'ANGELO → D'Angelo) */
const nomeDocente = (d: string) =>
  d
    .trim()
    .toLowerCase()
    .replace(/(^|[\s'’-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());

/** "Rossi Mario" → ["Rossi", "Mario"]; l'ultima parola è il nome, il resto il cognome (anche composto) */
const cognomeENome = (d: string): [string, string] => {
  const parti = nomeDocente(d).split(/\s+/);
  return parti.length < 2 ? [parti[0], ""] : [parti.slice(0, -1).join(" "), parti[parti.length - 1]];
};

function formatData(k: string): string {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric" });
}

function formatDataBreve(k: string): string {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("it-IT", { day: "numeric", month: "short" });
}

const recenti = <T extends { data: string }>(elenco: T[]) =>
  [...elenco].sort((a, b) => b.data.localeCompare(a.data));

function media(voti: Voto[]): number | undefined {
  const numeri = voti.flatMap((v) => (v.numero === undefined ? [] : [v.numero]));
  return numeri.length ? numeri.reduce((s, n) => s + n, 0) / numeri.length : undefined;
}

const formatMedia = (n: number | undefined) =>
  n === undefined ? "—" : n.toLocaleString("it-IT", { maximumFractionDigits: 2 });

function raggruppaPerMateria<T extends { materia: string }>(elenco: T[]): Array<[string, T[]]> {
  const gruppi = new Map<string, T[]>();
  for (const e of elenco) {
    const k = e.materia.trim().toUpperCase();
    gruppi.set(k, [...(gruppi.get(k) ?? []), e]);
  }
  return [...gruppi].sort(([a], [b]) => a.localeCompare(b, "it"));
}

/** Raggruppa i voti per periodo (primo/secondo/eventuale terzo), in ordine cronologico */
function raggruppaPerPeriodo(voti: Voto[]): Array<[string, Voto[]]> {
  const gruppi = new Map<string, Voto[]>();
  for (const v of voti) {
    if (!v.periodo) continue;
    gruppi.set(v.periodo, [...(gruppi.get(v.periodo) ?? []), v]);
  }
  const primaData = (vs: Voto[]) => vs.reduce((min, v) => (v.data < min ? v.data : min), vs[0].data);
  return [...gruppi].sort(([, a], [, b]) => primaData(a).localeCompare(primaData(b)));
}

const ORDINALI = ["Primo", "Secondo", "Terzo", "Quarto", "Quinto"];

type PeriodoScuola = { chiave: string | null; titolo: string; voti: Voto[] };

/**
 * Tutti i periodi della scuola, anche quelli non ancora iniziati.
 * I periodi che hanno voti si prendono dai dati (in ordine cronologico) e si chiamano
 * Primo, Secondo, ... a prescindere da come li chiama il registro; quelli che mancano
 * fino a `numeroPeriodi` restano senza voti (chiave null).
 */
function periodiCompleti(voti: Voto[], numeroPeriodi = 2, tipo = "periodo"): PeriodoScuola[] {
  const dati = raggruppaPerPeriodo(voti);
  const totale = Math.max(numeroPeriodi, dati.length);
  return Array.from({ length: totale }, (_, i) => ({
    chiave: dati[i]?.[0] ?? null,
    titolo: `${ORDINALI[i] ?? `${i + 1}°`} ${tipo}`,
    voti: dati[i]?.[1] ?? [],
  }));
}

function Pagina({
  titolo,
  riepilogo,
  mancante,
  vuota,
  indietro,
  contenutoRef,
  children,
}: {
  titolo: string;
  /** Testo semplice, oppure contenuto interattivo (es. filtri cliccabili) */
  riepilogo?: ReactNode;
  /** ClasseViva non ha restituito questi dati */
  mancante?: boolean;
  vuota: boolean;
  /** Se presente, mostra la freccia in alto a sinistra per tornare alla pagina precedente */
  indietro?: () => void;
  /** Contenitore scorrevole (per ripristinare la posizione) */
  contenutoRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={titolo}
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-[28px] border border-[var(--bv-line)] bg-[var(--bv-bg)] text-left"
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--bv-line)] px-4 py-3 md:px-5">
        {indietro && (
          <button
            type="button"
            onClick={indietro}
            aria-label="Indietro"
            title="Indietro"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-[12px] border border-[var(--bv-line)] bg-[var(--bv-s2)] transition-colors hover:bg-[var(--bv-s3)] active:scale-95"
          >
            <HugeiconsIcon icon={ArrowLeft01Icon} className="h-[18px] w-[18px]" />
          </button>
        )}
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-[1.15rem] leading-tight font-bold">{titolo}</h1>
          {riepilogo && <div className="text-[0.9rem] leading-tight text-[var(--bv-mu)]">{riepilogo}</div>}
        </div>
      </div>
      <motion.div
        ref={contenutoRef}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.18 }}
        className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-4 md:px-5"
      >
        {vuota ? (
          <p className="rounded-[16px] border border-dashed border-[var(--bv-line)] px-6 py-8 text-center text-[0.9rem] text-[var(--bv-mu)]">
            {mancante ? "ClasseViva non ha restituito questi dati. Prova ad aggiornare." : "Non c'è ancora niente da mostrare."}
          </p>
        ) : (
          children
        )}
      </motion.div>
    </section>
  );
}



const PICCOLO = "text-[0.82rem] text-[var(--bv-mu)]";

/** Dal rosso (4 o meno) al verde (8 o più); il blu è per i voti che non fanno media */
const BLU = "#3b82f6";
function coloreVoto(n: number | undefined): string {
  if (n === undefined) return BLU;
  const t = Math.min(1, Math.max(0, (n - 4) / 4));
  return `hsl(${Math.round(t * 140)} 72% 45%)`;
}

/** Pastiglia con il voto o la media: numero colorato su fondo sfumato dello stesso colore */
function Pastiglia({ valore, testo, piccola }: { valore: number | undefined; testo: string; piccola?: boolean }) {
  const colore = coloreVoto(valore);
  return (
    <div
      className={cn(
        "grid shrink-0 place-items-center rounded-[11px] px-2 font-bold md:rounded-[14px]",
        piccola ? "h-8 min-w-9 text-[0.88rem] md:h-10 md:min-w-10 md:text-[0.95rem]" : "h-10 min-w-11 text-[1.05rem] md:h-12 md:min-w-12 md:text-[1.15rem]",
      )}
      style={{
        backgroundColor: `color-mix(in srgb, ${colore} 16%, transparent)`,
        color: colore,
        fontFamily: "var(--font-display)",
      }}
    >
      {testo}
    </div>
  );
}

/** Cerchio che si riempie in proporzione alla media (scala 0-10), con la media al centro */
function Cerchio({
  valore,
  testo,
  dimensione = 48,
  dimensioneMd,
}: {
  valore: number | undefined;
  testo: string;
  dimensione?: number;
  /** Dimensione da `md` in su (se diversa) */
  dimensioneMd?: number;
}) {
  const colore = coloreVoto(valore);
  const r = 16;
  const lunghezza = 2 * Math.PI * r;
  const riempimento = valore === undefined ? 0 : Math.min(1, Math.max(0, valore / 10));
  return (
    <div
      className="relative h-[var(--d)] w-[var(--d)] shrink-0 md:h-[var(--dm)] md:w-[var(--dm)]"
      style={{ "--d": `${dimensione}px`, "--dm": `${dimensioneMd ?? dimensione}px` } as CSSProperties}
      role="img"
      aria-label={valore === undefined ? "Nessuna media" : `Media ${testo} su 10`}
    >
      <svg viewBox="0 0 40 40" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="20" cy="20" r={r} fill="none" stroke="var(--bv-line)" strokeWidth="4" />
        {riempimento > 0 && (
          <circle
            cx="20"
            cy="20"
            r={r}
            fill="none"
            stroke={colore}
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray={lunghezza}
            strokeDashoffset={lunghezza * (1 - riempimento)}
          />
        )}
      </svg>
      <span
        className="absolute inset-0 grid place-items-center text-[0.78rem] leading-none font-bold"
        style={{ fontFamily: "var(--font-display)", color: valore === undefined ? "var(--bv-mu)" : colore }}
      >
        {testo}
      </span>
    </div>
  );
}

/** Media della materia in ogni periodo (primo, secondo ed eventuale terzo) */
function MediePerPeriodo({ voti, numeroPeriodi, tipoPeriodo }: { voti: Voto[]; numeroPeriodi?: number; tipoPeriodo?: string }) {
  const sezioni = periodiCompleti(voti, numeroPeriodi, tipoPeriodo);
  return (
    <div className="grid shrink-0 grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2 md:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] md:gap-2.5">
      {sezioni.map(({ titolo, voti: vs }) => (
        <div
          key={titolo}
          className="flex items-center gap-2.5 rounded-[14px] border border-[var(--bv-line)] bg-[var(--bv-s1)] px-2.5 py-2 md:gap-3 md:rounded-[16px] md:p-3"
        >
          <Cerchio valore={media(vs)} testo={formatMedia(media(vs))} dimensione={40} dimensioneMd={48} />
          <div className="min-w-0">
            <p className="truncate text-[0.88rem] font-semibold">{titolo}</p>
            <p className={PICCOLO}>{vs.length === 0 ? "Nessun voto" : conta(vs.length)}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Filtro dei voti: tutti, oppure un solo periodo. Pulsanti rettangolari, mai pillole */
function FiltroPeriodo({
  periodi,
  scelto,
  onScegli,
}: {
  periodi: Array<{ chiave: string; etichetta: string }>;
  scelto: string | null;
  onScegli: (periodo: string | null) => void;
}) {
  if (periodi.length === 0) return null;
  const voci: Array<{ chiave: string | null; etichetta: string }> = [
    { chiave: null, etichetta: "Tutti i voti" },
    ...periodi,
  ];
  return (
    <div role="group" aria-label="Filtra per periodo" className="flex shrink-0 flex-wrap gap-2">
      {voci.map((v) => {
        const attivo = scelto === v.chiave;
        return (
          <button
            key={v.chiave ?? "tutti"}
            type="button"
            aria-pressed={attivo}
            onClick={() => onScegli(v.chiave)}
            className={cn(
              "rounded-[12px] border px-3.5 py-2 text-[0.85rem] font-semibold transition-colors active:scale-[0.97]",
              attivo
                ? "border-transparent bg-[var(--bv-tx)] text-[var(--bv-bg)]"
                : "border-[var(--bv-line)] bg-[var(--bv-s2)] text-[var(--bv-mu)] hover:bg-[var(--bv-s3)] hover:text-[var(--bv-tx)]",
            )}
          >
            {v.etichetta}
          </button>
        );
      })}
    </div>
  );
}

/** Andamento dei voti nel tempo: linea con area sfumata, un punto per voto e la riga della sufficienza (6) */
function Andamento({ voti, colore, altezza = 44 }: { voti: Voto[]; colore: string; altezza?: number }) {
  const gid = `and-${useId().replace(/:/g, "")}`;
  const punti = voti
    .flatMap((v) => (v.numero === undefined ? [] : [{ n: v.numero, data: v.data }]))
    .sort((a, b) => a.data.localeCompare(b.data));
  if (punti.length === 0) return null;

  // scala fissa da 2 a 10, così le materie sono confrontabili tra loro
  const x = (i: number) => (punti.length === 1 ? 50 : (i / (punti.length - 1)) * 100);
  const y = (n: number) => (1 - Math.min(1, Math.max(0, (n - 2) / 8))) * 100;
  const linea = punti.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)} ${y(p.n)}`).join(" ");

  return (
    <div
      className="px-1.5"
      role="img"
      aria-label={`Andamento dei voti: ${punti.map((p) => p.n.toLocaleString("it-IT")).join(", ")}`}
    >
      <div className="relative" style={{ height: altezza }}>
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full overflow-visible"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={colore} stopOpacity="0.32" />
              <stop offset="100%" stopColor={colore} stopOpacity="0" />
            </linearGradient>
          </defs>
          <line
            x1="0"
            y1="50"
            x2="100"
            y2="50"
            stroke="var(--bv-mu)"
            strokeOpacity="0.4"
            strokeWidth="1"
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
          {punti.length > 1 && (
            <>
              <path d={`${linea} L100 100 L0 100 Z`} fill={`url(#${gid})`} />
              <path
                d={linea}
                fill="none"
                stroke={colore}
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </>
          )}
        </svg>
        {punti.map((p, i) => (
          <span
            key={`${p.data}-${i}`}
            className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--bv-s1)]"
            style={{ left: `${x(i)}%`, top: `${y(p.n)}%`, backgroundColor: coloreVoto(p.n) }}
          />
        ))}
      </div>
    </div>
  );
}

/** Tessera grande della media (desktop) */
function TesseraMediaGrande({ titolo, voti, onApri }: { titolo: string; voti: Voto[]; onApri?: () => void }) {
  const m = media(voti);
  const colore = coloreVoto(m);
  const classi = "flex flex-col rounded-[20px] border border-[var(--bv-line)] p-4 text-left";
  const stile = { backgroundColor: `color-mix(in srgb, ${colore} 9%, var(--bv-s1))` };
  const corpo = (
    <>
      <p className="text-[0.82rem] leading-tight font-semibold text-[var(--bv-mu)]">{titolo}</p>
      {m === undefined ? (
        <p className="mt-2 flex min-h-[2.4rem] items-center text-[0.95rem] leading-tight font-semibold text-[var(--bv-mu)]">
          {voti.length === 0 ? "Non sono presenti voti" : "Nessun voto fa media"}
        </p>
      ) : (
        <>
          <p
            className="mt-2 text-[2.4rem] leading-none font-bold"
            style={{ fontFamily: "var(--font-display)", color: colore }}
          >
            <NumeroAnimato valore={m} formatta={formatMedia} />
          </p>
          <p className={cn(PICCOLO, "mt-1")}>{conta(voti.length)}</p>
          <div className="mt-auto pt-3">
            <Andamento voti={voti} colore={colore} />
          </div>
        </>
      )}
    </>
  );
  if (!onApri) {
    return (
      <div style={stile} className={classi}>
        {corpo}
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onApri}
      aria-label={`${titolo}. Apri il dettaglio`}
      style={stile}
      className={cn(classi, "transition-transform hover:border-white/15 active:scale-[0.98]")}
    >
      {corpo}
    </button>
  );
}
/** Telefono: media generale su una riga intera, con cerchio, titolo e numero di voti */
function RigaMediaGenerale({ voti, onApri }: { voti: Voto[]; onApri?: () => void }) {
  const m = media(voti);
  const classi =
    "flex w-full items-center gap-3 rounded-[14px] border border-[var(--bv-line)] bg-[var(--bv-s1)] px-3 py-2 text-left";
  const corpo = (
    <>
      <Cerchio valore={m} testo={formatMedia(m)} dimensione={46} />
      <span className="min-w-0 flex-1">
        <span className="block text-[0.9rem] leading-tight font-semibold">Media generale</span>
        <span className="block text-[0.75rem] leading-tight text-[var(--bv-mu)]">
          {voti.length === 0 ? "Nessun voto" : m === undefined ? "Non fa media" : conta(voti.length)}
        </span>
      </span>
      {onApri && <HugeiconsIcon icon={ArrowRight01Icon} className="h-4 w-4 shrink-0 text-[var(--bv-mu)]" />}
    </>
  );
  if (!onApri) return <div className={classi}>{corpo}</div>;
  return (
    <button
      type="button"
      onClick={onApri}
      aria-label="Media generale. Apri il dettaglio"
      className={cn(classi, "transition-colors hover:bg-[var(--bv-s2)] active:scale-[0.99]")}
    >
      {corpo}
    </button>
  );
}

/** Telefono: tessera di un periodo, come quelle delle materie (cerchio con il nome sotto) */
function TesseraPeriodo({ titolo, voti, onApri }: { titolo: string; voti: Voto[]; onApri?: () => void }) {
  const m = media(voti);
  const classi =
    "flex min-w-0 flex-col items-center gap-1.5 rounded-[14px] border border-[var(--bv-line)] bg-[var(--bv-s1)] px-1.5 py-2.5 text-center";
  const corpo = (
    <>
      <Cerchio valore={m} testo={formatMedia(m)} dimensione={46} />
      <span className="line-clamp-2 w-full text-[0.72rem] leading-tight font-semibold break-words">{titolo}</span>
    </>
  );
  if (!onApri) return <div className={classi}>{corpo}</div>;
  return (
    <button
      type="button"
      onClick={onApri}
      aria-label={`${titolo}, media ${formatMedia(m)}, ${conta(voti.length)}. Apri il dettaglio`}
      className={cn(classi, "transition-colors hover:bg-[var(--bv-s2)] active:scale-[0.97]")}
    >
      {corpo}
    </button>
  );
}
/** Media generale e media di ogni periodo, in una sola fascia compatta. Ogni tessera con voti si apre */
function RiepilogoMedie({
  voti,
  numeroPeriodi,
  tipoPeriodo,
  onApri,
}: {
  voti: Voto[];
  numeroPeriodi?: number;
  tipoPeriodo?: string;
  /** `periodo` è la chiave del periodo scelto, oppure null per la media generale */
  onApri?: (periodo: string | null) => void;
}) {
  const sezioni: Array<{ titolo: string; voti: Voto[]; chiave: string | null }> = [
    { titolo: "Generale", voti, chiave: null },
    ...periodiCompleti(voti, numeroPeriodi, tipoPeriodo).map((p) => ({
      titolo: p.titolo,
      voti: p.voti,
      chiave: p.chiave,
    })),
  ];
  const apri = (s: { voti: Voto[]; chiave: string | null }) => (onApri && s.voti.length > 0 ? () => onApri(s.chiave) : undefined);
  return (
    <>
      <div role="group" aria-label="Medie" className="flex shrink-0 flex-col gap-2 md:hidden">
        <RigaMediaGenerale voti={voti} onApri={apri(sezioni[0])} />
        {sezioni.length > 1 && (
          <div className="grid grid-cols-2 gap-2">
            {sezioni.slice(1).map((s) => (
              <TesseraPeriodo key={s.titolo} titolo={s.titolo} voti={s.voti} onApri={apri(s)} />
            ))}
          </div>
        )}
      </div>      <div className="hidden shrink-0 grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-2.5 md:grid">
        {sezioni.map((s) => (
          <TesseraMediaGrande
            key={s.titolo}
            titolo={s.titolo === "Generale" ? "Media generale" : `Media ${s.titolo.toLowerCase()}`}
            voti={s.voti}
            onApri={apri(s)}
          />
        ))}
      </div>
    </>
  );
}
const GENERALE = "__generale__";
const PERIODO_VUOTO = "__periodo-vuoto-";

export function PaginaVoti({
  dati,
  colori,
  numeroPeriodi = 2,
  tipoPeriodo = "periodo",
  materiaIniziale,
  alChiudere,
}: {
  dati: RispostaRegistro;
  colori?: ColoriMaterie;
  /** Quanti periodi ha l'anno scolastico (2 = quadrimestri, 3 = trimestri) */
  numeroPeriodi?: number;
  /** Come chiama la scuola i periodi: "periodo", "quadrimestre", "trimestre" */
  tipoPeriodo?: string;
  /** Se presente, la pagina si apre già sul dettaglio di questa materia (nome in maiuscolo, come nel registro) */
  materiaIniziale?: string;
  /** Se presente, la freccia indietro e Esc del dettaglio chiamano questa funzione invece di tornare all'elenco */
  alChiudere?: () => void;
}) {
  const [aperta, setAperta] = useState<string | null>(materiaIniziale ?? null);
  const [periodoScelto, setPeriodoScelto] = useState<string | null>(null);
  const contenuto = useRef<HTMLDivElement>(null);
  const posizione = useRef(0);

  const materie = raggruppaPerMateria(dati.voti);
  const generale = aperta === GENERALE;
  const votiAperta = aperta === null ? [] : generale ? dati.voti : (materie.find(([m]) => m === aperta)?.[1] ?? []);
  const inDettaglio = aperta !== null && votiAperta.length > 0;
  const periodiAperta = periodiCompleti(votiAperta, numeroPeriodi, tipoPeriodo).map((p, i) => ({
    // un periodo senza voti non ha una chiave vera: il filtro lo mostra comunque, e risulta vuoto
    chiave: p.chiave ?? `${PERIODO_VUOTO}${i}`,
    etichetta: nome(p.titolo),
  }));
  const votiMostrati = periodoScelto === null ? votiAperta : votiAperta.filter((v) => v.periodo?.trim().toUpperCase() === periodoScelto.trim().toUpperCase());

  function apri(materia: string, periodo: string | null = null) {
    posizione.current = contenuto.current?.scrollTop ?? 0;
    setPeriodoScelto(periodo);
    setAperta(materia);
  }

  // Dettaglio: parte dall'alto. Ritorno all'elenco: torna dove eri
  useLayoutEffect(() => {
    const el = contenuto.current;
    if (el) el.scrollTop = inDettaglio ? 0 : posizione.current;
  }, [inDettaglio]);

  const chiudiDettaglio = () => (alChiudere ? alChiudere() : setAperta(null));

  useEffect(() => {
    if (!inDettaglio) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") chiudiDettaglio();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inDettaglio, alChiudere]);

  if (inDettaglio && aperta !== null) {
    return (
      <Pagina
        titolo={generale ? "Media generale" : nome(aperta)}
        riepilogo={
          votiMostrati.length === votiAperta.length
            ? conta(votiAperta.length)
            : `${votiMostrati.length} di ${conta(votiAperta.length)}`
        }
        indietro={chiudiDettaglio}
        contenutoRef={contenuto}
        vuota={false}
      >
        <MediePerPeriodo voti={votiAperta} numeroPeriodi={numeroPeriodi} tipoPeriodo={tipoPeriodo} />
        <FiltroPeriodo periodi={periodiAperta} scelto={periodoScelto} onScegli={setPeriodoScelto} />
        {votiMostrati.length === 0 && (
          <p className="rounded-[14px] border border-[var(--bv-line)] bg-[var(--bv-s1)] px-3 py-4 text-center text-[0.9rem] font-semibold text-[var(--bv-mu)]">
            Non sono presenti voti in questo periodo
          </p>
        )}
        <ul className="space-y-1.5 md:space-y-2">
          {recenti(votiMostrati).map((v) => (
            <li
              key={v.id}
              className="flex items-center gap-2.5 rounded-[12px] border border-[var(--bv-line)] bg-[var(--bv-s1)] px-2.5 py-1.5 md:items-start md:gap-3 md:rounded-[14px] md:px-3 md:py-2.5"
            >
              <Pastiglia valore={v.numero} testo={v.valore} piccola />
              <div className="min-w-0 flex-1">
                {generale && <p className="text-[0.9rem] font-semibold">{nome(v.materia)}</p>}
                <p className={generale ? PICCOLO : "text-[0.9rem] font-semibold"}>{formatData(v.data)}</p>
                <p className={PICCOLO}>
                  {[v.tipo, v.numero === undefined ? "Non fa media" : undefined].filter(Boolean).join(" · ")}
                </p>
                {v.commento && <p className={cn(PICCOLO, "break-words")}>{v.commento}</p>}
              </div>
            </li>
          ))}
        </ul>
      </Pagina>
    );
  }

  return (
    <Pagina
      titolo="Voti"
      riepilogo={conta(dati.voti.length)}
      mancante={dati.mancanti.includes("voti")}
      vuota={dati.voti.length === 0}
      contenutoRef={contenuto}
    >
      <RiepilogoMedie
        voti={dati.voti}
        numeroPeriodi={numeroPeriodi}
        tipoPeriodo={tipoPeriodo}
        onApri={(periodo) => apri(GENERALE, periodo)}
      />
      <p className="text-[0.8rem] font-semibold text-[var(--bv-mu)] md:mt-1 md:text-[0.85rem]">Materie</p>

      {/* un cerchio con la media per materia: un tocco apre la sua pagina */}
      <div className="grid grid-cols-2 gap-2 md:hidden">
        {materie.map(([materia, voti], i) => {
          const m = media(voti);
          return (
            <motion.button
              {...entrata(i)}
              key={materia}
              type="button"
              onClick={() => apri(materia)}
              aria-label={`${nome(materia)}, media ${formatMedia(m)}, ${conta(voti.length)}. Apri il dettaglio`}
              className="flex min-w-0 flex-col items-center gap-1.5 rounded-[14px] border border-[var(--bv-line)] bg-[var(--bv-s1)] px-1.5 py-2.5 text-center transition-colors duration-200 hover:bg-[var(--bv-s2)] active:scale-[0.97]"
            >
              <Cerchio valore={m} testo={formatMedia(m)} dimensione={46} />
              <span className="line-clamp-2 w-full text-[0.72rem] leading-tight font-semibold break-words">{nome(materia)}</span>
            </motion.button>
          );
        })}
      </div>
      {/* desktop: una card per materia con l'andamento */}
      <div className="hidden items-start gap-2.5 md:grid md:grid-cols-2 xl:grid-cols-3">
        {materie.map(([materia, voti]) => {
          const m = media(voti);
          const colore = coloreMateria(materia, colori);
          return (
            <button
              key={materia}
              type="button"
              onClick={() => apri(materia)}
              aria-label={`${nome(materia)}, media ${formatMedia(m)}, ${conta(voti.length)}. Apri il dettaglio`}
              className="group relative flex flex-col gap-3 overflow-hidden rounded-[16px] border border-[var(--bv-line)] bg-[var(--bv-s1)] px-4 py-3 text-left transition-colors duration-200 hover:border-white/15 active:scale-[0.99]"
            >
              <span className="flex items-center gap-3">
                <Cerchio valore={m} testo={formatMedia(m)} dimensione={52} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{nome(materia)}</span>
                  <span className={cn(PICCOLO, "block")}>{conta(voti.length)}</span>
                </span>
                <HugeiconsIcon
                  icon={ArrowRight01Icon}
                  className="h-[18px] w-[18px] shrink-0 text-[var(--bv-mu)] transition-transform duration-200 group-hover:translate-x-0.5"
                />
              </span>
              <Andamento voti={voti} colore={colore} altezza={36} />
            </button>
          );
        })}
      </div>    </Pagina>
  );
}

const conta = (n: number) => `${n} ${n === 1 ? "voto" : "voti"}`;

type Lezione = ReturnType<typeof storicoLezioni>[number];

/** Compito o evento da mostrare nella materia (es. dall'agenda di ClasseViva). `data` è AAAA-MM-GG */
export type EventoMateria = { materia: string; data: string; titolo: string; tipo?: string };

const contaOre = (n: number) => `${n} ${n === 1 ? "ora" : "ore"}`;

function oggiChiave(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Lezioni dalla più recente, con le ore consecutive dello stesso argomento unite in una sola riga */
function lezioniUniche(lezioni: Lezione[]): Array<{ lezione: Lezione; ore: number }> {
  const gruppi = new Map<string, { lezione: Lezione; ore: number }>();
  for (const l of recenti(lezioni)) {
    const k = `${l.data}|${l.argomento ?? ""}|${l.docente ?? ""}`;
    const g = gruppi.get(k);
    if (g) g.ore += 1;
    else gruppi.set(k, { lezione: l, ore: 1 });
  }
  return [...gruppi.values()];
}

function prossimoEvento(materia: string, eventi: EventoMateria[] | undefined): EventoMateria | undefined {
  const oggi = oggiChiave();
  return (eventi ?? [])
    .filter((e) => e.materia.trim().toUpperCase() === materia && e.data >= oggi)
    .sort((a, b) => a.data.localeCompare(b.data))[0];
}

function InfoTessera({
  titolo,
  children,
  className,
  onApri,
  etichettaApri,
}: {
  titolo: string;
  children: ReactNode;
  className?: string;
  /** Se presente, tutta la tessera è un pulsante */
  onApri?: () => void;
  etichettaApri?: string;
}) {
  const base = "flex min-w-0 flex-col gap-0.5 rounded-[14px] border border-[var(--bv-line)] bg-[var(--bv-s1)] p-2.5 text-left md:gap-1 md:rounded-[16px] md:p-3";
  const intestazione = (
    <div className="flex items-center justify-between gap-2">
      <p className="text-[0.78rem] font-semibold text-[var(--bv-mu)]">{titolo}</p>
      {onApri && <HugeiconsIcon icon={ArrowRight01Icon} className="h-4 w-4 shrink-0 text-[var(--bv-mu)]" />}
    </div>
  );
  if (onApri) {
    return (
      <button
        type="button"
        onClick={onApri}
        aria-label={etichettaApri ?? titolo}
        className={cn(base, "transition-colors hover:bg-[var(--bv-s2)] active:scale-[0.99]", className)}
      >
        {intestazione}
        {children}
      </button>
    );
  }
  return (
    <div className={cn(base, className)}>
      {intestazione}
      {children}
    </div>
  );
}

/**
 * Voce di un elenco dentro una materia. Su telefono il testo sta su 2 righe e, se è più lungo
 * (o c'è altro da vedere), compare "Mostra tutto" come nella home; da `md` in su mostra sempre tutto.
 */
function VoceEspandibile({
  titolo,
  anteprima,
  attenuata,
  dettaglio,
}: {
  titolo: string;
  anteprima: string;
  /** Testo grigio (es. "Argomento non indicato") */
  attenuata?: boolean;
  /** Il resto: docente, ore, altre lezioni */
  dettaglio?: ReactNode;
}) {
  const [aperta, setAperta] = useState(false);
  const [troncato, setTroncato] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || aperta) return;
    const misura = () => setTroncato(el.scrollHeight > el.clientHeight + 1);
    misura();
    const osserva = new ResizeObserver(misura);
    osserva.observe(el);
    return () => osserva.disconnect();
  }, [anteprima, aperta]);

  const espandibile = troncato || aperta || Boolean(dettaglio);
  return (
    <li className="rounded-[12px] border border-[var(--bv-line)] bg-[var(--bv-s1)] md:rounded-[14px]">
      <button
        type="button"
        disabled={!espandibile}
        aria-expanded={espandibile ? aperta : undefined}
        onClick={() => setAperta((v) => !v)}
        className="block w-full min-w-0 px-2.5 py-2 text-left md:pointer-events-none md:px-3 md:py-2.5"
      >
        <span className="block text-[0.85rem] leading-tight font-semibold md:text-[0.9rem]">{titolo}</span>
        <p
          ref={ref}
          className={cn(
            "mt-0.5 text-[0.8rem] leading-snug break-words text-[var(--bv-mu)] md:text-[0.9rem]",
            !attenuata && "md:text-[var(--bv-tx)]",
            !aperta && "line-clamp-2 md:line-clamp-none",
          )}
        >
          {anteprima}
        </p>
        {dettaglio && <span className={cn("block", !aperta && "hidden md:block")}>{dettaglio}</span>}
        {espandibile && (
          <span className="mt-0.5 block text-[0.72rem] font-semibold text-[var(--bv-tx)] md:hidden">
            {aperta ? "Mostra meno" : "Mostra tutto"}
          </span>
        )}
      </button>
    </li>
  );
}
export function PaginaMaterie({
  dati,
  colori,
  eventi,
  numeroPeriodi = 2,
  tipoPeriodo = "periodo",
  orario,
}: {
  dati: RispostaRegistro;
  colori?: ColoriMaterie;
  /** Compiti ed eventi, per mostrare il prossimo di ogni materia. Senza, la voce risulta "non disponibile" */
  eventi?: EventoMateria[];
  /** Orario ripetuto: se presente, le ore che il docente non ha registrato nei giorni passati si prendono da qui */
  orario?: OrarioSettimanale;
  /** Come in PaginaVoti: servono quando dalla card Media si apre il dettaglio dei voti */
  numeroPeriodi?: number;
  tipoPeriodo?: string;
}) {
  const [aperta, setAperta] = useState<string | null>(null);
  const [sezione, setSezione] = useState<"lezioni" | "verifiche">("lezioni");
  const [inVoti, setInVoti] = useState(false);
  const contenuto = useRef<HTMLDivElement>(null);
  const posizione = useRef(0);

  const storico = storicoLezioni(dati);
  const materie = raggruppaPerMateria(orario ? completaStorico(storico, orario, new Set(dati.giorniChiusura)) : storico);
  const corrente = aperta === null ? undefined : materie.find(([m]) => m === aperta);
  const inDettaglio = corrente !== undefined;

  function apri(materia: string) {
    posizione.current = contenuto.current?.scrollTop ?? 0;
    setSezione("lezioni");
    setInVoti(false);
    setAperta(materia);
  }

  // Dettaglio: parte dall'alto. Ritorno all'elenco: torna dove eri
  useLayoutEffect(() => {
    const el = contenuto.current;
    if (el) el.scrollTop = inDettaglio ? 0 : posizione.current;
  }, [inDettaglio]);

  useEffect(() => {
    // con i voti aperti Esc lo gestisce PaginaVoti
    if (!inDettaglio || inVoti) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAperta(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inDettaglio, inVoti]);

  const infoMateria = (materia: string, lezioni: Lezione[]) => {
    const docenti = [...new Set(lezioni.flatMap((l) => (l.docente ? [l.docente] : [])))];
    const voti = dati.voti.filter((v) => v.materia.trim().toUpperCase() === materia);
    return { docenti, voti, m: media(voti), prossimo: prossimoEvento(materia, eventi) };
  };

  if (corrente && inVoti) {
    return (
      <PaginaVoti
        dati={dati}
        colori={colori}
        numeroPeriodi={numeroPeriodi}
        tipoPeriodo={tipoPeriodo}
        materiaIniziale={corrente[0]}
        alChiudere={() => setInVoti(false)}
      />
    );
  }

  if (corrente) {
    const [materia, lezioni] = corrente;
    const { docenti, voti, m, prossimo } = infoMateria(materia, lezioni);
    const elenco = lezioniUniche(lezioni);
    const colore = coloreMateria(materia, colori);
    const oggi = oggiChiave();
    const verificheProgramma = (eventi ?? [])
      .filter(
        (e) =>
          e.materia.trim().toUpperCase() === materia &&
          e.data >= oggi &&
          /verific|interrogaz/i.test(`${e.tipo ?? ""} ${e.titolo}`),
      )
      .sort((a, b) => a.data.localeCompare(b.data));
    // un giorno di verifica = un giorno in cui c'è almeno un voto; mostro la lezione di quel giorno
    const giorniVerifica = [...new Set(voti.map((v) => v.data))].sort((a, b) => b.localeCompare(a));
    return (
      <Pagina
        titolo={nome(materia)}
        riepilogo={
          sezione === "lezioni"
            ? `${elenco.length} ${elenco.length === 1 ? "lezione" : "lezioni"}`
            : `${giorniVerifica.length} ${giorniVerifica.length === 1 ? "verifica" : "verifiche"}`
        }
        indietro={() => setAperta(null)}
        contenutoRef={contenuto}
        vuota={false}
      >
        <div className="grid shrink-0 grid-cols-2 gap-2 md:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] md:gap-2.5">
          <InfoTessera
            titolo="Media"
            onApri={voti.length > 0 ? () => setInVoti(true) : undefined}
            etichettaApri={`Media ${formatMedia(m)}. Apri i voti di ${nome(materia)}`}
          >
            <div className="flex items-center gap-3">
              <Cerchio valore={m} testo={formatMedia(m)} dimensione={40} dimensioneMd={52} />
              <p className={PICCOLO}>{voti.length === 0 ? "Nessun voto" : conta(voti.length)}</p>
            </div>
          </InfoTessera>
          <InfoTessera titolo="Ore svolte">
            <p className="text-[1.3rem] leading-none font-bold md:text-[1.6rem]" style={{ fontFamily: "var(--font-display)", color: colore }}>
              {lezioni.length}
            </p>
            <p className={PICCOLO}>
              {elenco[0] ? `Ultima: ${formatData(elenco[0].lezione.data)}` : "Nessuna lezione"}
            </p>
          </InfoTessera>
          <InfoTessera titolo="Prossimo compito o evento" className="col-span-2 md:col-span-1">
            {eventi === undefined ? (
              <p className={PICCOLO}>Non disponibile</p>
            ) : prossimo ? (
              <>
                <p className="text-[0.9rem] font-semibold break-words">{prossimo.titolo}</p>
                <p className={PICCOLO}>{[formatData(prossimo.data), prossimo.tipo].filter(Boolean).join(" · ")}</p>
              </>
            ) : (
              <p className={PICCOLO}>Niente in programma</p>
            )}
          </InfoTessera>
        </div>

        <div className="flex shrink-0 flex-wrap items-baseline gap-x-4 gap-y-1 rounded-[14px] border border-[var(--bv-line)] bg-[var(--bv-s1)] px-3 py-2 md:rounded-[16px] md:px-4 md:py-2.5">
          <p className="text-[0.78rem] font-semibold text-[var(--bv-mu)]">{docenti.length === 1 ? "Docente" : "Docenti"}</p>
          <p className={cn("min-w-0 flex-1 text-[0.9rem] break-words", docenti.length === 0 && "text-[var(--bv-mu)]")}>
            {docenti.length === 0
              ? "Non indicato"
              : docenti.map((d, i) => {
                  const [cognome, nomeProprio] = cognomeENome(d);
                  return (
                    <span key={d}>
                      {cognome}
                      {nomeProprio && ` ${nomeProprio}`}
                      {i < docenti.length - 1 && ", "}
                    </span>
                  );
                })}
          </p>
        </div>

        <div role="group" aria-label="Mostra lezioni o verifiche" className="flex shrink-0 flex-wrap gap-2">
          {([
            ["lezioni", "Lezioni"],
            ["verifiche", "Verifiche"],
          ] as const).map(([chiave, etichetta]) => {
            const attivo = sezione === chiave;
            return (
              <button
                key={chiave}
                type="button"
                aria-pressed={attivo}
                onClick={() => setSezione(chiave)}
                className={cn(
                  "rounded-[10px] border px-3 py-1.5 text-[0.8rem] font-semibold transition-colors active:scale-[0.97] md:rounded-[12px] md:px-3.5 md:py-2 md:text-[0.85rem]",
                  attivo
                    ? "border-transparent bg-[var(--bv-tx)] text-[var(--bv-bg)]"
                    : "border-[var(--bv-line)] bg-[var(--bv-s2)] text-[var(--bv-mu)] hover:bg-[var(--bv-s3)] hover:text-[var(--bv-tx)]",
                )}
              >
                {etichetta}
              </button>
            );
          })}
        </div>

        {sezione === "lezioni" ? (
          <ul className="space-y-1.5 md:space-y-2">
            {elenco.map(({ lezione: l, ore }) => {
              const info = [l.docente ? nomeDocente(l.docente) : undefined, ore > 1 ? contaOre(ore) : undefined].filter(Boolean).join(" · ");
              return (
                <VoceEspandibile
                  key={`${l.data}|${l.argomento ?? ""}|${l.docente ?? ""}`}
                  titolo={formatData(l.data)}
                  anteprima={l.argomento || "Argomento non indicato"}
                  attenuata={!l.argomento}
                  dettaglio={info ? <span className={cn(PICCOLO, "block")}>{info}</span> : undefined}
                />
              );
            })}
          </ul>        ) : (
          <>
            {verificheProgramma.length > 0 && (
              <>
                <p className="mt-1 text-[0.85rem] font-semibold text-[var(--bv-mu)]">In programma</p>
                <ul className="space-y-1.5 md:space-y-2">
                  {verificheProgramma.map((e) => (
                    <VoceEspandibile
                      key={`${e.data}|${e.titolo}`}
                      titolo={formatData(e.data)}
                      anteprima={e.titolo}
                      dettaglio={e.tipo ? <span className={cn(PICCOLO, "block")}>{e.tipo}</span> : undefined}
                    />
                  ))}
                </ul>              </>
            )}
            {giorniVerifica.length === 0 && verificheProgramma.length === 0 ? (
              <p className="rounded-[16px] border border-dashed border-[var(--bv-line)] px-6 py-8 text-center text-[0.9rem] text-[var(--bv-mu)]">
                Non ci sono verifiche per questa materia
              </p>
            ) : (
              giorniVerifica.length > 0 && (
                <>
                  <p className="mt-1 text-[0.85rem] font-semibold text-[var(--bv-mu)]">Svolte</p>
                  <ul className="space-y-1.5 md:space-y-2">
                    {giorniVerifica.map((giorno) => {
                      const delGiorno = elenco.filter((e) => e.lezione.data === giorno);
                      const conArgomento = delGiorno.filter((e) => e.lezione.argomento?.trim());
                      // se il docente non ha scritto la lezione: descrizione del voto, altrimenti solo il tipo di prova
                      const daiVoti = [
                        ...new Set(
                          voti
                            .filter((v) => v.data === giorno)
                            .map((v) => v.commento?.trim() || v.tipo?.trim() || "Verifica"),
                        ),
                      ];
                      const docenteGiorno = delGiorno.find((e) => e.lezione.docente)?.lezione.docente;
                      const riga = (docente?: string, ore = 1) =>
                        [docente ? nomeDocente(docente) : undefined, ore > 1 ? contaOre(ore) : undefined].filter(Boolean).join(" · ");

                      if (conArgomento.length > 0) {
                        const [primo, ...altri] = conArgomento;
                        const infoPrimo = riga(primo.lezione.docente, primo.ore);
                        return (
                          <VoceEspandibile
                            key={giorno}
                            titolo={formatData(giorno)}
                            anteprima={primo.lezione.argomento ?? ""}
                            dettaglio={
                              <>
                                {infoPrimo && <span className={cn(PICCOLO, "block")}>{infoPrimo}</span>}
                                {altri.map(({ lezione: l, ore }) => (
                                  <span key={`${l.argomento}|${l.docente ?? ""}`} className="mt-1 block">
                                    <span className="block text-[0.8rem] break-words text-[var(--bv-mu)] md:text-[0.9rem] md:text-[var(--bv-tx)]">{l.argomento}</span>
                                    <span className={cn(PICCOLO, "block")}>{riga(l.docente, ore)}</span>
                                  </span>
                                ))}
                              </>
                            }
                          />
                        );
                      }
                      return (
                        <VoceEspandibile
                          key={giorno}
                          titolo={formatData(giorno)}
                          anteprima={daiVoti[0] ?? "Verifica"}
                          dettaglio={
                            <>
                              {daiVoti.slice(1).map((testo) => (
                                <span key={testo} className="block text-[0.8rem] break-words text-[var(--bv-mu)] md:text-[0.9rem] md:text-[var(--bv-tx)]">
                                  {testo}
                                </span>
                              ))}
                              {docenteGiorno && <span className={cn(PICCOLO, "block")}>{nomeDocente(docenteGiorno)}</span>}
                            </>
                          }
                        />
                      );
                    })}
                  </ul>
                </>
              )
            )}
          </>
        )}
      </Pagina>
    );
  }

  return (
    <Pagina titolo="Materie" riepilogo={`${materie.length} materie`} vuota={materie.length === 0} contenutoRef={contenuto}>
      <div className="grid auto-rows-fr grid-cols-2 items-stretch gap-2 md:auto-rows-auto md:items-start md:gap-2.5 xl:grid-cols-3">
        {materie.map(([materia, lezioni], i) => {
          const { docenti, prossimo } = infoMateria(materia, lezioni);
          const colore = coloreMateria(materia, colori);
          return (
            <motion.button
              {...entrata(i)}
              key={materia}
              type="button"
              onClick={() => apri(materia)}
              aria-label={`${nome(materia)}, ${contaOre(lezioni.length)} svolte. Apri il dettaglio`}
              style={{ "--c": colore } as CSSProperties}
              className="group flex items-center gap-3 rounded-[14px] border border-[var(--bv-line)] bg-[var(--bv-s1)] px-3 py-2.5 text-left transition-colors duration-200 hover:border-[color-mix(in_srgb,var(--c)_45%,var(--bv-line))] active:scale-[0.99] md:rounded-[16px] md:px-4 md:py-3"
            >
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--c)]" />
                  <span className="min-w-0 truncate text-[0.88rem] font-semibold md:text-[1rem]">{nome(materia)}</span>
                </span>
                {docenti.length > 0 && <span className={cn(PICCOLO, "block truncate")}>{docenti.map(nomeDocente).join(", ")}</span>}
                <span className={cn(PICCOLO, "block")}>{contaOre(lezioni.length)} svolte</span>
                {prossimo && (
                  <span className={cn(PICCOLO, "block truncate")}>
                    Prossimo: {prossimo.titolo} · {formatData(prossimo.data)}
                  </span>
                )}
              </span>
              <HugeiconsIcon
                icon={ArrowRight01Icon}
                className="hidden h-[18px] w-[18px] shrink-0 text-[var(--bv-mu)] transition-transform duration-200 group-hover:translate-x-0.5 md:block"
              />
            </motion.button>
          );
        })}
      </div>
    </Pagina>
  );
}

/* ───────── Assenze, Bacheca, Note: elenco → dettaglio ───────── */

function formatDataEstesa(k: string): string {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

/** Apertura di un elemento: ricorda lo scroll dell'elenco, riparte dall'alto nel dettaglio, Esc per tornare */
function useDettaglio() {
  const [aperto, setAperto] = useState<string | null>(null);
  const contenuto = useRef<HTMLDivElement>(null);
  const posizione = useRef(0);
  const inDettaglio = aperto !== null;

  function apri(chiave: string | number) {
    posizione.current = contenuto.current?.scrollTop ?? 0;
    setAperto(String(chiave));
  }

  useLayoutEffect(() => {
    const el = contenuto.current;
    if (el) el.scrollTop = inDettaglio ? 0 : posizione.current;
  }, [inDettaglio]);

  useEffect(() => {
    if (!inDettaglio) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAperto(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inDettaglio]);

  return { aperto, apri, chiudi: () => setAperto(null), contenuto };
}

/** Quadratino con giorno e mese, nel colore della categoria */
function BloccoData({ data, colore, grande }: { data: string; colore: string; grande?: boolean }) {
  const [y, m, d] = data.split("-").map(Number);
  const mese = new Date(y, m - 1, d).toLocaleDateString("it-IT", { month: "short" }).replace(".", "");
  return (
    <div
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-content-center rounded-[14px] text-center leading-none",
        grande ? "h-16 w-16" : "h-12 w-12",
      )}
      style={{ backgroundColor: `color-mix(in srgb, ${colore} 16%, transparent)`, color: colore }}
    >
      <span className={cn("font-bold", grande ? "text-[1.6rem]" : "text-[1.15rem]")} style={{ fontFamily: "var(--font-display)" }}>
        {d}
      </span>
      <span className={cn("mt-0.5 font-semibold uppercase", grande ? "text-[0.72rem]" : "text-[0.62rem]")}>{mese}</span>
    </div>
  );
}

/** Riga dell'elenco: tutta cliccabile, con barra colorata a sinistra */
function RigaApribile({
  colore,
  evidenzia,
  onApri,
  etichetta,
  anteprima,
  children,
}: {
  colore: string;
  evidenzia?: boolean;
  onApri: () => void;
  etichetta: string;
  anteprima?: ReactNode;
  children: ReactNode;
}) {
  return (
    <motion.button
      {...entrata()}
      type="button"
      onClick={onApri}
      aria-label={`${etichetta}. Apri il dettaglio`}
      style={{ "--c": colore } as CSSProperties}
      className={cn(
        "group flex w-full shrink-0 items-center gap-3 rounded-[16px] border border-[var(--bv-line)] bg-[var(--bv-s1)] px-4 py-3 text-left transition-colors duration-200 hover:border-[color-mix(in_srgb,var(--c)_45%,var(--bv-line))] active:scale-[0.99]",
        evidenzia && "border-[color-mix(in_srgb,var(--bv-red)_50%,var(--bv-line))]",
      )}
    >
      {anteprima}
      <span className="min-w-0 flex-1">{children}</span>
      <HugeiconsIcon
        icon={ArrowRight01Icon}
        className="h-[18px] w-[18px] shrink-0 text-[var(--bv-mu)] transition-transform duration-200 group-hover:translate-x-0.5"
      />
    </motion.button>
  );
}

/** Intestazione grande del dettaglio: data a sinistra, titolo e sottotitolo a destra */
function TestataDettaglio({
  data,
  colore,
  titolo,
  sotto,
  coloraTitolo,
}: {
  data: string;
  colore: string;
  titolo: string;
  sotto?: ReactNode;
  /** Se true il titolo stesso prende `colore` (es. rosso quando è da leggere), non solo lo sfondo */
  coloraTitolo?: boolean;
}) {
  return (
    <div
      className="flex shrink-0 items-center gap-4 rounded-[20px] border border-[var(--bv-line)] p-4"
      style={{ backgroundColor: `color-mix(in srgb, ${colore} 9%, var(--bv-s1))` }}
    >
      <BloccoData data={data} colore={colore} grande />
      <div className="min-w-0 flex-1">
        <p
          className="text-[1.15rem] leading-tight font-bold break-words"
          style={coloraTitolo ? { color: colore } : undefined}
        >
          {titolo}
        </p>
        {sotto && <p className={cn(PICCOLO, "mt-1 first-letter:uppercase")}>{sotto}</p>}
      </div>
    </div>
  );
}

/** Filtro a pulsanti rettangolari (mai pillole) */
function FiltroBottoni<T extends string>({
  voci,
  scelto,
  onScegli,
  etichetta,
}: {
  voci: Array<{ chiave: T; titolo: string }>;
  scelto: T;
  onScegli: (chiave: T) => void;
  etichetta: string;
}) {
  return (
    <div
      role="group"
      aria-label={etichetta}
      className="flex shrink-0 gap-1.5 overflow-x-auto [scrollbar-width:none] md:flex-wrap md:gap-2 md:overflow-visible [&::-webkit-scrollbar]:hidden"
    >
      {voci.map((v) => {
        const attivo = scelto === v.chiave;
        return (
          <button
            key={v.chiave}
            type="button"
            aria-pressed={attivo}
            onClick={() => onScegli(v.chiave)}
            className={cn(
              "shrink-0 grow rounded-[10px] border px-2.5 py-1.5 text-[0.78rem] font-semibold whitespace-nowrap transition-colors active:scale-[0.97] md:grow-0 md:rounded-[12px] md:px-3.5 md:py-2 md:text-[0.85rem]",
              attivo
                ? "border-transparent bg-[var(--bv-tx)] text-[var(--bv-bg)]"
                : "border-[var(--bv-line)] bg-[var(--bv-s2)] text-[var(--bv-mu)] hover:bg-[var(--bv-s3)] hover:text-[var(--bv-tx)]",
            )}
          >
            {v.titolo}
          </button>
        );
      })}
    </div>
  );
}

/* ───────── Assenze ───────── */

const COLORE_ASSENZA = "#ef4444";
const COLORE_RITARDO = "#f59e0b";
const COLORE_USCITA = "#3b82f6";

type FiltroAssenze = "tutte" | "Assenza" | "Ritardo" | "Uscita anticipata" | "daGiustificare";

function coloreAssenza(tipo: string): string {
  if (tipo === "Assenza") return COLORE_ASSENZA;
  if (tipo === "Ritardo") return COLORE_RITARDO;
  if (tipo === "Uscita anticipata") return COLORE_USCITA;
  return "#8b5cf6";
}

/**
 * Colonne per mese su tutto l'anno scolastico (da settembre a giugno), anche i mesi senza assenze (0).
 * Se i dati escono da quell'intervallo, il grafico si allarga per includerli.
 */
function AssenzePerMese({ assenze, colore }: { assenze: Array<{ data: string }>; colore: string }) {
  const conteggio = new Map<string, number>();
  for (const a of assenze) conteggio.set(a.data.slice(0, 7), (conteggio.get(a.data.slice(0, 7)) ?? 0) + 1);

  const indice = (k: string) => {
    const [y, m] = k.split("-").map(Number);
    return y * 12 + (m - 1);
  };
  const chiave = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;

  // anno scolastico di riferimento: quello della data più vecchia, o quello in corso se non ci sono dati
  const chiavi = [...conteggio.keys()].sort();
  const oggi = new Date();
  const riferimento = chiavi[0] ?? `${oggi.getFullYear()}-${String(oggi.getMonth() + 1).padStart(2, "0")}`;
  const [ry, rm] = riferimento.split("-").map(Number);
  const annoInizio = rm >= 9 ? ry : ry - 1;

  const inizio = Math.min(annoInizio * 12 + 8, chiavi[0] ? indice(chiavi[0]) : Infinity);
  const fine = Math.max((annoInizio + 1) * 12 + 5, chiavi.length ? indice(chiavi[chiavi.length - 1]) : 0);

  const voci: Array<[string, number]> = [];
  for (let i = inizio; i <= fine; i++) voci.push([chiave(i), conteggio.get(chiave(i)) ?? 0]);
  const max = Math.max(1, ...voci.map(([, n]) => n));
  return (
    <div className="shrink-0 rounded-[18px] border border-[var(--bv-line)] bg-[var(--bv-s1)] p-4">
      <p className="text-[0.82rem] font-semibold text-[var(--bv-mu)]">Mese per mese</p>
      <div className="mt-3 flex items-end gap-2" role="img" aria-label={`Assenze per mese: ${voci.map(([k, n]) => `${k} ${n}`).join(", ")}`}>
        {voci.map(([k, n]) => {
          const [y, m] = k.split("-").map(Number);
          const mese = new Date(y, m - 1, 1).toLocaleDateString("it-IT", { month: "short" }).replace(".", "");
          return (
            <div key={k} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
              <span
                className="text-[0.78rem] font-bold"
                style={{ fontFamily: "var(--font-display)", color: n === 0 ? "var(--bv-mu)" : undefined }}
              >
                {n}
              </span>
              <div
                className="w-full max-w-10 rounded-t-[8px] rounded-b-[3px]"
                style={{
                  height: n === 0 ? "4px" : `${Math.max(10, (n / max) * 64)}px`,
                  backgroundColor:
                    n === 0
                      ? "var(--bv-line)"
                      : `color-mix(in srgb, ${colore} ${35 + (n / max) * 55}%, transparent)`,
                }}
              />
              <span className="text-[0.7rem] font-semibold text-[var(--bv-mu)] uppercase">{mese}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function PaginaAssenze({ dati }: { dati: RispostaRegistro }) {
  const assenze = dati.assenze ?? [];
  const { aperto, apri, chiudi, contenuto } = useDettaglio();
  const [filtro, setFiltro] = useState<FiltroAssenze>("tutte");

  const corrente = aperto === null ? undefined : assenze.find((a) => String(a.id) === aperto);
  const quante = (tipo: string) => assenze.filter((a) => a.tipo === tipo).length;
  const daGiustificare = assenze.filter((a) => !a.giustificata).length;
  // numeri accanto al titolo, come "28 voti" nei Voti: sempre tutti e tre i tipi, anche a zero
  const conteggio = (tipo: string, singolare: string, plurale: string) =>
    `${quante(tipo)} ${quante(tipo) === 1 ? singolare : plurale}`;
  const riepilogoAssenze = [
    conteggio("Assenza", "assenza", "assenze"),
    conteggio("Ritardo", "ritardo", "ritardi"),
    conteggio("Uscita anticipata", "uscita anticipata", "uscite anticipate"),
    daGiustificare > 0 ? `${daGiustificare} da giustificare` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  if (corrente) {
    const colore = coloreAssenza(corrente.tipo);
    return (
      <Pagina titolo={corrente.tipo} riepilogo={formatDataBreve(corrente.data)} indietro={chiudi} contenutoRef={contenuto} vuota={false}>
        <TestataDettaglio data={corrente.data} colore={colore} titolo={corrente.tipo} sotto={formatDataEstesa(corrente.data)} />
        <div className="grid shrink-0 grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-2.5">
          <InfoTessera titolo="Stato">
            <p
              className="text-[1.05rem] leading-tight font-bold"
              style={{ color: corrente.giustificata ? "var(--bv-tx)" : "var(--bv-red-tx)" }}
            >
              {corrente.giustificata ? "Giustificata" : "Da giustificare"}
            </p>
            <p className={PICCOLO}>
              {corrente.giustificata ? "Non devi fare altro." : "Va giustificata dal genitore o da te, se maggiorenne."}
            </p>
          </InfoTessera>
          {corrente.ora && (
            <InfoTessera titolo="Ora di lezione">
              <p className="text-[1.6rem] leading-none font-bold" style={{ fontFamily: "var(--font-display)", color: colore }}>
                {corrente.ora}ª
              </p>
              <p className={PICCOLO}>{corrente.tipo === "Uscita anticipata" ? "Uscito durante" : "Segnata alla"} {corrente.ora}ª ora</p>
            </InfoTessera>
          )}
          <InfoTessera titolo="Motivo">
            <p className={cn("text-[0.9rem] break-words", corrente.motivo ? "font-semibold" : "text-[var(--bv-mu)]")}>
              {corrente.motivo || "Non indicato"}
            </p>
          </InfoTessera>
        </div>
        <p className={PICCOLO}>Per giustificare apri ClasseViva.</p>
      </Pagina>
    );
  }

  const mostrate = recenti(assenze).filter((a) =>
    filtro === "tutte" ? true : filtro === "daGiustificare" ? !a.giustificata : a.tipo === filtro,
  );
  // il grafico segue il filtro e prende il colore del tipo scelto
  const coloreGrafico = filtro === "Assenza" || filtro === "Ritardo" || filtro === "Uscita anticipata" ? coloreAssenza(filtro) : COLORE_ASSENZA;

  return (
    <Pagina
      titolo="Assenze"
      riepilogo={riepilogoAssenze || undefined}
      mancante={dati.mancanti.includes("assenze")}
      vuota={assenze.length === 0}
      contenutoRef={contenuto}
    >
      <FiltroBottoni
        etichetta="Filtra le assenze"
        scelto={filtro}
        onScegli={setFiltro}
        voci={[
          { chiave: "tutte", titolo: "Tutte" },
          { chiave: "Assenza", titolo: "Assenze" },
          { chiave: "Ritardo", titolo: "Ritardi" },
          { chiave: "Uscita anticipata", titolo: "Uscite anticipate" },
          ...(daGiustificare > 0 ? [{ chiave: "daGiustificare" as const, titolo: "Da giustificare" }] : []),
        ]}
      />
      <AssenzePerMese assenze={mostrate} colore={coloreGrafico} />
      {mostrate.length === 0 && (
        <p className="rounded-[14px] border border-[var(--bv-line)] bg-[var(--bv-s1)] px-3 py-4 text-center text-[0.9rem] font-semibold text-[var(--bv-mu)]">
          Niente da mostrare per questo filtro
        </p>
      )}
      {(
        [
          ["Assenza", "Assenze"],
          ["Ritardo", "Ritardi"],
          ["Uscita anticipata", "Uscite anticipate"],
        ] as const
      ).map(([tipo, plurale]) => {
        const elenco = mostrate.filter((a) => a.tipo === tipo);
        if (elenco.length === 0) return null;
        return (
          <section key={tipo} aria-label={plurale} className="flex shrink-0 flex-col gap-2">
            <p className="mt-1 text-[0.85rem] font-semibold text-[var(--bv-mu)]">
              {plurale} · {elenco.length}
            </p>
            {elenco.map((a) => {
        const colore = coloreAssenza(a.tipo);
        return (
          <RigaApribile
            key={a.id}
            colore={colore}
            evidenzia={!a.giustificata}
            onApri={() => apri(a.id)}
            etichetta={`${a.tipo} del ${formatData(a.data)}, ${a.giustificata ? "giustificata" : "da giustificare"}`}
            anteprima={<BloccoData data={a.data} colore={colore} />}
          >
            <span className="block font-semibold">{a.tipo}</span>
            <span className={cn(PICCOLO, "block truncate")}>
              {[a.ora ? `${a.ora}ª ora` : undefined, a.motivo].filter(Boolean).join(" · ") || formatData(a.data)}
            </span>
            <span
              className={cn("block text-[0.82rem] font-bold", a.giustificata ? "text-[var(--bv-mu)]" : "text-[var(--bv-red-tx)]")}
            >
              {a.giustificata ? "Giustificata" : "Da giustificare"}
            </span>
          </RigaApribile>
        );
            })}
          </section>
        );
      })}
    </Pagina>
  );
}

/* ───────── Bacheca ───────── */

const COLORE_DA_LEGGERE = "var(--bv-red)";
const COLORE_LETTA = "var(--bv-mu)";

export type Comunicazione = NonNullable<RispostaRegistro["bacheca"]>[number];

export function PaginaBacheca({
  dati,
  onScarica = (c, a) => scaricaAllegatoBacheca(c.id, a),
  onConsenso = (c, scelta) => inviaConsensoBacheca(c.id, scelta),
  onSegnaLetta = (c) => segnaLettaBacheca(c.id),
}: {
  dati: RispostaRegistro;
  /** Scarica un allegato (di default chiama `/api/bacheca/:id/allegati/:allegato`). Se lancia un errore, viene mostrato nel dettaglio */
  onScarica?: (comunicazione: Comunicazione, allegato: AllegatoBacheca) => void | Promise<void>;
  /** Registra la scelta di consenso (di default `POST /api/bacheca/:id/consenso`). Se lancia un errore, la scelta non viene salvata e l'errore viene mostrato */
  onConsenso?: (comunicazione: Comunicazione, scelta: StatoConsenso) => void | Promise<void>;
  /** Segna come letta una comunicazione (di default `POST /api/bacheca/:id/letta`). Se lancia un errore, resta da leggere */
  onSegnaLetta?: (comunicazione: Comunicazione) => void | Promise<void>;
}) {
  const bacheca = dati.bacheca ?? [];
  const { aperto, apri, chiudi, contenuto } = useDettaglio();
  const [filtro, setFiltro] = useState<"tutte" | "nuove" | "allegati" | "consenso">("tutte");
  const [lette, setLette] = useState<ReadonlySet<string>>(new Set());
  const [risposte, setRisposte] = useState<Record<string, StatoConsenso>>({});
  const [occupato, setOccupato] = useState<string | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const [daConfermare, setDaConfermare] = useState<StatoConsenso | null>(null);
  const [testi, setTesti] = useState<Record<string, string>>({});
  const [testoInCaricamento, setTestoInCaricamento] = useState<string | null>(null);
  const [erroriTesto, setErroriTesto] = useState<Record<string, string>>({});

  const giaLetta = (c: Comunicazione) => c.letta || lette.has(String(c.id));
  const statoConsenso = (c: Comunicazione): StatoConsenso | null => risposte[String(c.id)] ?? c.consenso?.stato ?? null;
  const consensoInAttesa = (c: Comunicazione) => c.consenso?.richiesto === true && statoConsenso(c) === null;

  const corrente = aperto === null ? undefined : bacheca.find((c) => String(c.id) === aperto);
  const nuove = bacheca.filter((c) => !giaLetta(c)).length;
  const conAllegati = bacheca.filter((c) => c.allegati > 0).length;
  const inAttesa = bacheca.filter(consensoInAttesa).length;
  const allegatiTesto = (n: number) => (n === 0 ? "Nessun allegato" : `${n} ${n === 1 ? "allegato" : "allegati"}`);

  function apriComunicazione(id: string | number) {
    setErrore(null);
    setDaConfermare(null);
    setErroriTesto((prima) => {
      const { [String(id)]: _scartato, ...resto } = prima;
      return resto;
    });
    apri(id);
  }

  /** Il testo non è nell'elenco: lo chiedo al server appena apri la comunicazione */
  async function caricaTesto(c: Comunicazione) {
    const id = String(c.id);
    const res = await fetch(`/api/bacheca/testo?id=${encodeURIComponent(id)}`, { method: "POST" });
    const corpo = (await res.json().catch(() => ({}))) as { testo?: string; error?: string };
    if (!res.ok) throw new Error(corpo.error ?? "Impossibile aprire la comunicazione.");
    setTesti((prima) => ({ ...prima, [id]: corpo.testo ?? "" }));
  }

  async function esegui(chiave: string, azione: () => void | Promise<void>, alSuccesso?: () => void) {
    setOccupato(chiave);
    setErrore(null);
    try {
      await azione();
      alSuccesso?.();
    } catch (e) {
      setErrore(e instanceof Error && e.message ? e.message : "Operazione non riuscita. Riprova.");
    } finally {
      setOccupato(null);
    }
  }

  const bottone =
    "rounded-[12px] border px-3.5 py-2 text-[0.85rem] font-semibold transition-colors active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50";
  const neutro = "border-[var(--bv-line)] bg-[var(--bv-s2)] hover:bg-[var(--bv-s3)]";

  const idAperto = corrente ? String(corrente.id) : null;
  useEffect(() => {
    if (!corrente || idAperto === null) return;
    if (corrente.testo || idAperto in testi || idAperto in erroriTesto) return;
    let annullato = false;
    setTestoInCaricamento(idAperto);
    caricaTesto(corrente)
      .catch((e) => {
        if (!annullato) {
          setErroriTesto((prima) => ({
            ...prima,
            [idAperto]: e instanceof Error && e.message ? e.message : "Impossibile caricare il testo.",
          }));
        }
      })
      .finally(() => setTestoInCaricamento((c) => (c === idAperto ? null : c)));
    return () => {
      annullato = true;
    };
    // si rilancia solo quando cambia la comunicazione aperta
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idAperto]);

  if (corrente) {
    const colore = giaLetta(corrente) ? COLORE_LETTA : COLORE_DA_LEGGERE;
    const stato = statoConsenso(corrente);
    const chiede = corrente.consenso?.richiesto === true;
    // se il server non manda l'elenco, un pulsante per ogni allegato: il server lo riconosce dal numero (1, 2, ...)
    const elenco: AllegatoBacheca[] = corrente.elencoAllegati?.length
      ? corrente.elencoAllegati
      : Array.from({ length: corrente.allegati }, (_, i) => ({ id: String(i + 1), nome: `Allegato ${i + 1}` }));
    const chiaveConsenso = `consenso-${corrente.id}`;
    const chiaveLetta = `letta-${corrente.id}`;

    const idCorrente = String(corrente.id);
    const testoCaricato = idCorrente in testi;
    const testo = corrente.testo || testi[idCorrente];

    return (
      <Pagina titolo="Comunicazione" riepilogo={formatDataBreve(corrente.data)} indietro={chiudi} contenutoRef={contenuto} vuota={false}>
        <TestataDettaglio
          data={corrente.data}
          colore={colore}
          titolo={corrente.titolo}
          coloraTitolo={!giaLetta(corrente)}
          sotto={
            giaLetta(corrente) ? (
              formatDataEstesa(corrente.data)
            ) : (
              <>
                <span className="font-bold" style={{ color: colore }}>
                  Da leggere
                </span>{" "}
                · {formatDataEstesa(corrente.data)}
              </>
            )
          }
        />

        <p className={PICCOLO}>
          {[corrente.categoria, corrente.allegati > 0 ? allegatiTesto(corrente.allegati) : undefined].filter(Boolean).join(" · ") ||
            "Nessuna categoria indicata"}
        </p>

        {testo ? (
          <p className="shrink-0 text-[0.95rem] leading-relaxed break-words whitespace-pre-wrap">{testo}</p>
        ) : (
          testoInCaricamento === idCorrente ? (
            <p className="shrink-0 rounded-[16px] border border-dashed border-[var(--bv-line)] px-4 py-4 text-[0.88rem] text-[var(--bv-mu)]">
              Carico il testo…
            </p>
          ) : erroriTesto[idCorrente] ? (
            <p
              role="alert"
              className="shrink-0 rounded-[16px] border border-dashed border-[var(--bv-line)] px-4 py-4 text-[0.88rem] font-semibold text-[var(--bv-red-tx)]"
            >
              {erroriTesto[idCorrente]}
            </p>
          ) : testoCaricato ? (
            <p className="shrink-0 rounded-[16px] border border-dashed border-[var(--bv-line)] px-4 py-4 text-[0.88rem] text-[var(--bv-mu)]">
              Questa comunicazione non ha un testo.
            </p>
          ) : null
        )}

        {errore && (
          <p
            role="alert"
            className="shrink-0 rounded-[14px] border border-[color-mix(in_srgb,var(--bv-red)_50%,var(--bv-line))] bg-[var(--bv-s1)] px-4 py-3 text-[0.88rem] font-semibold text-[var(--bv-red-tx)]"
          >
            {errore}
          </p>
        )}

        {!giaLetta(corrente) && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-[18px] border border-[color-mix(in_srgb,var(--bv-red)_50%,var(--bv-line))] bg-[var(--bv-s1)] p-4">
            <div className="min-w-0">
              <p className="text-[0.92rem] font-semibold">Comunicazione da leggere</p>
              <p className={PICCOLO}>Quando l&apos;hai letta, segnalalo a ClasseViva.</p>
            </div>
            <button
              type="button"
              disabled={occupato === chiaveLetta}
              onClick={() =>
                esegui(
                  chiaveLetta,
                  () => onSegnaLetta(corrente),
                  () => setLette((prec) => new Set(prec).add(String(corrente.id))),
                )
              }
              className={cn(bottone, "border-transparent bg-[var(--bv-tx)] text-[var(--bv-bg)]")}
            >
              {occupato === chiaveLetta ? "Invio…" : "Segna come letta"}
            </button>
          </div>
        )}

        {chiede && (
          <div
            className={cn(
              "shrink-0 rounded-[18px] border bg-[var(--bv-s1)] p-4",
              stato === null ? "border-[color-mix(in_srgb,var(--bv-red)_50%,var(--bv-line))]" : "border-[var(--bv-line)]",
            )}
          >
            <p className="text-[0.78rem] font-semibold text-[var(--bv-mu)]">Consenso</p>
            {stato !== null ? (
              <>
                <p className="mt-1 text-[1.05rem] leading-tight font-bold">
                  {stato === "accettato" ? "Hai dato il consenso" : "Hai negato il consenso"}
                </p>
                <p className={cn(PICCOLO, "mt-1")}>La tua scelta è registrata su ClasseViva.</p>
              </>
            ) : daConfermare === null ? (
              <>
                <p className="mt-1 text-[0.92rem] font-semibold">Questa comunicazione richiede una risposta.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={!onConsenso}
                    onClick={() => setDaConfermare("accettato")}
                    className={cn(bottone, "border-transparent bg-[var(--bv-tx)] text-[var(--bv-bg)]")}
                  >
                    Acconsento
                  </button>
                  <button type="button" disabled={!onConsenso} onClick={() => setDaConfermare("rifiutato")} className={cn(bottone, neutro)}>
                    Nego il consenso
                  </button>
                </div>
                {!onConsenso && <p className={cn(PICCOLO, "mt-2")}>Da qui non si può rispondere: apri ClasseViva.</p>}
              </>
            ) : (
              <>
                <p className="mt-1 text-[0.92rem] font-semibold">
                  {daConfermare === "accettato" ? "Confermi di dare il consenso?" : "Confermi di negare il consenso?"}
                </p>
                <p className={cn(PICCOLO, "mt-1")}>La risposta viene inviata a ClasseViva.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={occupato === chiaveConsenso}
                    onClick={() =>
                      esegui(
                        chiaveConsenso,
                        () => onConsenso?.(corrente, daConfermare),
                        () => {
                          setRisposte((r) => ({ ...r, [String(corrente.id)]: daConfermare }));
                          setDaConfermare(null);
                        },
                      )
                    }
                    className={cn(bottone, "border-transparent bg-[var(--bv-tx)] text-[var(--bv-bg)]")}
                  >
                    {occupato === chiaveConsenso ? "Invio…" : "Conferma"}
                  </button>
                  <button
                    type="button"
                    disabled={occupato === chiaveConsenso}
                    onClick={() => setDaConfermare(null)}
                    className={cn(bottone, neutro)}
                  >
                    Annulla
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {corrente.allegati > 0 && (
          <div className="shrink-0">
            <p className="mb-2 text-[0.85rem] font-semibold text-[var(--bv-mu)]">Allegati</p>
            <ul className="space-y-2">
                {elenco.map((a) => {
                  const chiave = `allegato-${corrente.id}-${a.id}`;
                  return (
                    <li
                      key={a.id}
                      className="flex items-center gap-3 rounded-[14px] border border-[var(--bv-line)] bg-[var(--bv-s1)] px-3 py-2.5"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-[0.9rem] font-semibold break-words">{a.nome}</span>
                        {a.dimensione && <span className={cn(PICCOLO, "block")}>{a.dimensione}</span>}
                      </span>
                      <button
                        type="button"
                        disabled={!onScarica || occupato === chiave}
                        onClick={() => esegui(chiave, () => onScarica?.(corrente, a))}
                        aria-label={`Scarica ${a.nome}`}
                        className={cn(bottone, neutro, "shrink-0")}
                      >
                        {occupato === chiave ? "Scarico…" : "Scarica"}
                      </button>
                    </li>
                  );
                })}
            </ul>
          </div>
        )}
      </Pagina>
    );
  }

  const mostrate = recenti(bacheca).filter((c) =>
    filtro === "nuove" ? !giaLetta(c) : filtro === "allegati" ? c.allegati > 0 : filtro === "consenso" ? consensoInAttesa(c) : true,
  );

  return (
    <Pagina
      titolo="Bacheca"
      riepilogo={
        bacheca.length > 0 ? (
          <>
            {/* telefono: una riga corta */}
            <span className="whitespace-nowrap text-[0.8rem] md:hidden">
              {[`${nuove} da leggere`, `${conAllegati} allegati`, inAttesa > 0 ? `${inAttesa} consenso` : ""]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <span className="hidden md:inline">
              {[
                `${bacheca.length} ${bacheca.length === 1 ? "comunicazione" : "comunicazioni"}`,
                `${nuove} da leggere`,
                `${conAllegati} con ${conAllegati === 1 ? "allegato" : "allegati"}`,
                inAttesa > 0 ? `${inAttesa} da dare il consenso` : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </>
        ) : undefined
      }
      mancante={dati.mancanti.includes("bacheca")}
      vuota={bacheca.length === 0}
      contenutoRef={contenuto}
    >
      <FiltroBottoni
        etichetta="Filtra le comunicazioni"
        scelto={filtro}
        onScegli={setFiltro}
        voci={[
          { chiave: "tutte", titolo: "Tutte" },
          { chiave: "nuove", titolo: "Da leggere" },
          { chiave: "allegati", titolo: "Con allegati" },
          ...(inAttesa > 0 ? [{ chiave: "consenso" as const, titolo: "Consenso da dare" }] : []),
        ]}
      />
      {mostrate.length === 0 && (
        <p className="rounded-[14px] border border-[var(--bv-line)] bg-[var(--bv-s1)] px-3 py-4 text-center text-[0.9rem] font-semibold text-[var(--bv-mu)]">
          Niente da mostrare per questo filtro
        </p>
      )}
      {mostrate.map((c) => {
        const colore = giaLetta(c) ? COLORE_LETTA : COLORE_DA_LEGGERE;
        const attesa = consensoInAttesa(c);
        return (
          <RigaApribile
            key={c.id}
            colore={colore}
            evidenzia={!giaLetta(c)}
            onApri={() => apriComunicazione(c.id)}
            etichetta={`${c.titolo}, ${formatData(c.data)}${giaLetta(c) ? ", letta" : ", da leggere"}${attesa ? ", consenso da dare" : ""}`}
            anteprima={<BloccoData data={c.data} colore={colore} />}
          >
            <span className={cn("block break-words", giaLetta(c) ? "font-semibold text-[var(--bv-mu)]" : "font-bold")}>{c.titolo}</span>
            <span className={cn(PICCOLO, "block truncate")}>
              {[c.categoria, c.allegati > 0 ? allegatiTesto(c.allegati) : undefined].filter(Boolean).join(" · ") || formatData(c.data)}
            </span>
            {!giaLetta(c) && <span className="block text-[0.82rem] font-bold text-[var(--bv-red-tx)]">Da leggere</span>}
            {attesa && <span className="block text-[0.82rem] font-bold text-[var(--bv-red-tx)]">Consenso da dare</span>}
          </RigaApribile>
        );
      })}
    </Pagina>
  );
}

/* ───────── Note ───────── */

type TipoNota = "annotazione" | "richiamo" | "disciplinare";

const TIPI_NOTA: Record<TipoNota, { titolo: string; plurale: string; colore: string; descrizione: string }> = {
  annotazione: { titolo: "Annotazione", plurale: "Annotazioni", colore: "#3b82f6", descrizione: "Un'osservazione del docente, senza conseguenze disciplinari." },
  richiamo: { titolo: "Richiamo", plurale: "Richiami", colore: "#f59e0b", descrizione: "Un richiamo per un comportamento da correggere." },
  disciplinare: { titolo: "Nota disciplinare", plurale: "Note disciplinari", colore: "#ef4444", descrizione: "Una sanzione disciplinare registrata sul registro." },
};

/** Dalla più grave alla meno grave */
const ORDINE_NOTE: TipoNota[] = ["disciplinare", "richiamo", "annotazione"];

type FiltroNote = "tutte" | TipoNota;

function tipoNota(categoria: string | undefined): TipoNota {
  const c = (categoria ?? "").toLowerCase();
  if (/discipl|sanzion|sospension/.test(c)) return "disciplinare";
  if (/richiam|ammonim/.test(c)) return "richiamo";
  return "annotazione";
}

export type Nota = RispostaRegistro["note"][number];

export function PaginaNote({
  dati,
  onSegnaLetta = (n) => segnaLettaNota(n.id),
}: {
  dati: RispostaRegistro;
  /** Segna come letta una nota (di default `POST /api/note/letta?id=...`). Se lancia un errore, resta da leggere e l'errore viene mostrato nel dettaglio */
  onSegnaLetta?: (nota: Nota) => string | void | Promise<string | void>;
}) {
  const { aperto, apri, chiudi, contenuto } = useDettaglio();
  const [filtro, setFiltro] = useState<FiltroNote>("tutte");
  const [lette, setLette] = useState<ReadonlySet<string>>(new Set());
  const [occupato, setOccupato] = useState(false);
  const [errore, setErrore] = useState<string | null>(null);
  const [testi, setTesti] = useState<Record<string, string>>({});

  const note = dati.note;
  const corrente = aperto === null ? undefined : note.find((n) => String(n.id) === aperto);
  const giaLetta = (n: Nota) => n.letta === true || lette.has(String(n.id));
  async function segnaLetta(n: Nota) {
    setOccupato(true);
    setErrore(null);
    try {
      const testo = await onSegnaLetta(n);
      if (testo) setTesti((prima) => ({ ...prima, [String(n.id)]: testo }));
      setLette((prec) => new Set(prec).add(String(n.id)));
    } catch (e) {
      setErrore(e instanceof Error && e.message ? e.message : "Operazione non riuscita. Riprova.");
    } finally {
      setOccupato(false);
    }
  }
  const quante = (t: TipoNota) => note.filter((n) => tipoNota(n.categoria) === t).length;
  // numeri accanto al titolo, come nelle Assenze: sempre tutti e tre i tipi, anche a zero
  const riepilogoNote = ORDINE_NOTE.map((t) => {
    const n = quante(t);
    return `${n} ${(n === 1 ? TIPI_NOTA[t].titolo : TIPI_NOTA[t].plurale).toLowerCase()}`;
  }).join(" · ");

  if (corrente) {
    const tipo = tipoNota(corrente.categoria);
    const { titolo, colore } = TIPI_NOTA[tipo];
    return (
      <Pagina titolo={titolo} riepilogo={formatDataBreve(corrente.data)} indietro={chiudi} contenutoRef={contenuto} vuota={false}>
        <TestataDettaglio
          data={corrente.data}
          colore={colore}
          titolo={titolo}
          sotto={
            giaLetta(corrente) ? (
              formatDataEstesa(corrente.data)
            ) : (
              <>
                <span className="font-bold text-[var(--bv-red-tx)]">Da leggere</span> · {formatDataEstesa(corrente.data)}
              </>
            )
          }
        />

        <p className={PICCOLO}>
          {[corrente.autore ? `Segnalata da ${nomeDocente(corrente.autore)}` : undefined, corrente.categoria || "Nessuna categoria indicata"]
            .filter(Boolean)
            .join(" · ")}
        </p>

        {corrente.testo || testi[String(corrente.id)] ? (
          <p className="shrink-0 text-[0.95rem] leading-relaxed break-words whitespace-pre-wrap">
            {corrente.testo || testi[String(corrente.id)]}
          </p>
        ) : (
          <p className="shrink-0 rounded-[16px] border border-dashed border-[var(--bv-line)] px-4 py-4 text-[0.88rem] text-[var(--bv-mu)]">
            {giaLetta(corrente) ? "Questa nota non ha un testo." : "Il testo si vede dopo aver aperto la nota."}
          </p>
        )}

        {errore && (
          <p
            role="alert"
            className="shrink-0 rounded-[14px] border border-[color-mix(in_srgb,var(--bv-red)_50%,var(--bv-line))] bg-[var(--bv-s1)] px-4 py-3 text-[0.88rem] font-semibold text-[var(--bv-red-tx)]"
          >
            {errore}
          </p>
        )}

        {!giaLetta(corrente) && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-[18px] border border-[color-mix(in_srgb,var(--bv-red)_50%,var(--bv-line))] bg-[var(--bv-s1)] p-4">
            <div className="min-w-0">
              <p className="text-[0.92rem] font-semibold">Nota da leggere</p>
              <p className={PICCOLO}>Aprendola la segni come letta su ClasseViva e il docente lo vede.</p>
            </div>
            <button
              type="button"
              disabled={occupato}
              onClick={() => segnaLetta(corrente)}
              className="rounded-[12px] border border-transparent bg-[var(--bv-tx)] px-3.5 py-2 text-[0.85rem] font-semibold text-[var(--bv-bg)] transition-colors active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50"
            >
              {occupato ? "Apro…" : "Apri e segna come letta"}
            </button>
          </div>
        )}
      </Pagina>
    );
  }

  const sezioni = ORDINE_NOTE
    .filter((t) => filtro === "tutte" || filtro === t)
    .map((t) => ({ tipo: t, elenco: recenti(note.filter((n) => tipoNota(n.categoria) === t)) }))
    .filter((s) => s.elenco.length > 0);

  return (
    <Pagina
      titolo="Note"
      riepilogo={note.length > 0 ? riepilogoNote : undefined}
      mancante={dati.mancanti.includes("note")}
      vuota={note.length === 0}
      contenutoRef={contenuto}
    >
      <FiltroBottoni
        etichetta="Filtra per tipo di nota"
        scelto={filtro}
        onScegli={setFiltro}
        voci={[{ chiave: "tutte", titolo: "Tutte" }, ...ORDINE_NOTE.map((t) => ({ chiave: t, titolo: TIPI_NOTA[t].plurale }))]}
      />
      {sezioni.length === 0 && (
        <p className="rounded-[14px] border border-[var(--bv-line)] bg-[var(--bv-s1)] px-3 py-4 text-center text-[0.9rem] font-semibold text-[var(--bv-mu)]">
          Niente da mostrare per questo filtro
        </p>
      )}
      {sezioni.map(({ tipo, elenco }) => {
        const { plurale, colore } = TIPI_NOTA[tipo];
        return (
          <section key={tipo} aria-label={plurale} className="flex shrink-0 flex-col gap-2">
            <p className="mt-1 text-[0.85rem] font-semibold text-[var(--bv-mu)]">
              {plurale} · {elenco.length}
            </p>
            {elenco.map((n) => (
              <RigaApribile
                key={n.id}
                colore={colore}
                evidenzia={!giaLetta(n)}
                onApri={() => {
                  setErrore(null);
                  apri(n.id);
                }}
                etichetta={`${TIPI_NOTA[tipo].titolo} del ${formatData(n.data)}${giaLetta(n) ? "" : ", da leggere"}`}
                anteprima={<BloccoData data={n.data} colore={colore} />}
              >
                <span className="block truncate text-[0.9rem] font-semibold">{TIPI_NOTA[tipo].titolo}</span>
                {n.testo && <span className={cn(PICCOLO, "block truncate")}>{n.testo}</span>}
                <span className={cn(PICCOLO, "block truncate")}>
                  {[n.autore ? nomeDocente(n.autore) : undefined, formatData(n.data)].filter(Boolean).join(" · ")}
                </span>
                {!giaLetta(n) && <span className="block text-[0.82rem] font-bold text-[var(--bv-red-tx)]">Da leggere</span>}
              </RigaApribile>
            ))}
          </section>
        );
      })}
    </Pagina>
  );
}
