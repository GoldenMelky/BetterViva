/**
 * Ricava un orario settimanale ripetuto dallo storico delle lezioni di ClasseViva.
 * Logica pura: nessuna dipendenza da React o dal server.
 */

export interface LezioneStorica {
  /** "YYYY-MM-DD" */
  data: string;
  /** Numero dell'ora di lezione (1, 2, 3...) */
  ora: number;
  materia: string;
  docente?: string;
  aula?: string;
  /** Descrizione della lezione svolta */
  argomento?: string;
}

export interface SlotOrario {
  /** 1 = lunedì ... 6 = sabato */
  giorno: number;
  ora: number;
  materia: string;
  docente?: string;
  aula?: string;
  /** Da 0 a 1: quanto lo storico conferma questo slot */
  affidabilita: number;
}

export interface OrarioSettimanale {
  slot: SlotOrario[];
  creatoIl: string;
  lezioniAnalizzate: number;
}

/** Formato di una lezione nella risposta di ClasseViva */
export interface LezioneClasseViva {
  evtDate: string;
  evtHPos: number;
  evtDuration?: number;
  subjectDesc?: string;
  authorName?: string;
  lessonArg?: string;
}

/** Converte le lezioni grezze di ClasseViva; una lezione di più ore diventa più righe */
export function daClasseViva(grezze: LezioneClasseViva[]): LezioneStorica[] {
  return grezze.flatMap((l) => {
    const materia = l.subjectDesc?.trim();
    if (!materia || !l.evtDate || !l.evtHPos) return [];
    const durata = Math.max(1, Math.round(l.evtDuration ?? 1));
    return Array.from({ length: durata }, (_, i) => ({
      data: l.evtDate.slice(0, 10),
      ora: l.evtHPos + i,
      materia,
      docente: l.authorName?.trim() || undefined,
      argomento: l.lessonArg?.trim() || undefined,
    }));
  });
}

export function chiaveData(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function daChiave(k: string): Date {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Materie in compresenza che non devono occupare uno slot dell'orario */
const MATERIE_IGNORATE = /sostegno/i;
/** Quota minima (pesata) di settimane in cui la materia deve comparire nello slot */
const SOGLIA = 0.35;
/** Ogni settimana più vecchia pesa un po' meno: l'orario può cambiare durante l'anno */
const DECADIMENTO = 0.85;

export function creaOrario(lezioni: LezioneStorica[], oggi = new Date()): OrarioSettimanale {
  const valide = lezioni.filter(
    (l) => !MATERIE_IGNORATE.test(l.materia) && l.data <= chiaveData(oggi) && l.ora >= 1 && l.ora <= 12,
  );
  const peso = (data: string) => {
    const settimane = Math.max(0, Math.floor((oggi.getTime() - daChiave(data).getTime()) / 604_800_000));
    return DECADIMENTO ** settimane;
  };

  // Date osservate per ogni giorno della settimana
  const datePerGiorno = new Map<number, Set<string>>();
  // "giorno-ora" -> materia -> (data -> lezione)
  const slot = new Map<string, Map<string, Map<string, LezioneStorica>>>();

  for (const l of valide) {
    const giorno = daChiave(l.data).getDay();
    if (giorno === 0) continue;
    if (!datePerGiorno.has(giorno)) datePerGiorno.set(giorno, new Set());
    datePerGiorno.get(giorno)!.add(l.data);
    const chiave = `${giorno}-${l.ora}`;
    if (!slot.has(chiave)) slot.set(chiave, new Map());
    const materie = slot.get(chiave)!;
    if (!materie.has(l.materia)) materie.set(l.materia, new Map());
    materie.get(l.materia)!.set(l.data, l);
  }

  const risultato: SlotOrario[] = [];
  for (const [chiave, materie] of slot) {
    const [giorno, ora] = chiave.split("-").map(Number);
    const totale = [...datePerGiorno.get(giorno)!].reduce((s, d) => s + peso(d), 0);
    const classifica = [...materie]
      .map(([materia, date]) => ({
        materia,
        date,
        punti: [...date.keys()].reduce((s, d) => s + peso(d), 0),
      }))
      .sort((a, b) => b.punti - a.punti);
    const migliore = classifica[0];
    const affidabilita = migliore.punti / totale;
    if (affidabilita < SOGLIA) continue;
    const ultima = [...migliore.date.values()].sort((a, b) => b.data.localeCompare(a.data))[0];
    risultato.push({
      giorno,
      ora,
      materia: migliore.materia,
      docente: ultima.docente,
      aula: ultima.aula,
      affidabilita,
    });
  }

  risultato.sort((a, b) => a.giorno - b.giorno || a.ora - b.ora);
  return { slot: risultato, creatoIl: new Date().toISOString(), lezioniAnalizzate: valide.length };
}

/** Domenica di Pasqua (algoritmo gregoriano) */
function pasqua(anno: number): Date {
  const a = anno % 19;
  const b = Math.floor(anno / 100);
  const c = anno % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return new Date(anno, Math.floor(n / 31) - 1, (n % 31) + 1);
}

const FESTE_FISSE = new Set([
  "01-01", "01-06", "04-25", "05-01", "06-02", "08-15", "11-01", "12-08", "12-25", "12-26",
]);

export function isFestivo(d: Date): boolean {
  const lunedi = pasqua(d.getFullYear());
  lunedi.setDate(lunedi.getDate() + 1);
  return d.getDay() === 0 || FESTE_FISSE.has(chiaveData(d).slice(5)) || chiaveData(d) === chiaveData(lunedi);
}

export interface LezioneDelGiorno {
  id: string;
  ora: number;
  materia: string;
  docente?: string;
  aula?: string;
  argomento?: string;
}

/**
 * Lezioni da mostrare per una data.
 * Passato: solo le lezioni registrate, con la loro descrizione.
 * Oggi: orario ripetuto, sostituito dalle lezioni registrate dove presenti.
 * Futuro: orario ripetuto, esclusi festivi e giorni di chiusura.
 */
export function lezioniPerData(
  data: Date,
  oggi: Date,
  orario: OrarioSettimanale,
  storico: LezioneStorica[],
  giorniChiusura: ReadonlySet<string> = new Set(),
): LezioneDelGiorno[] {
  const k = chiaveData(data);
  const kOggi = chiaveData(oggi);

  const reali = new Map<string, LezioneDelGiorno>();
  for (const l of storico) {
    if (l.data !== k) continue;
    const id = `${k}-${l.ora}-${l.materia}`;
    const gia = reali.get(id);
    const argomenti = new Set([gia?.argomento, l.argomento].filter(Boolean));
    reali.set(id, {
      id,
      ora: l.ora,
      materia: l.materia,
      docente: gia?.docente ?? l.docente,
      aula: gia?.aula ?? l.aula,
      argomento: [...argomenti].join(" · ") || undefined,
    });
  }
  const registrate = [...reali.values()];

  const previste: LezioneDelGiorno[] =
    k < kOggi || isFestivo(data) || giorniChiusura.has(k)
      ? []
      : orario.slot
          .filter((s) => s.giorno === data.getDay() && !registrate.some((r) => r.ora === s.ora))
          .map((s) => ({
            id: `${k}-${s.ora}-${s.materia}`,
            ora: s.ora,
            materia: s.materia,
            docente: s.docente,
            aula: s.aula,
          }));

  return [...registrate, ...previste].sort((a, b) => a.ora - b.ora);
}