/**
 * Elenco degli aggiornamenti mostrati nel pannello delle notifiche.
 * A ogni nuovo aggiornamento del sito: aggiungi una voce IN CIMA con un `id` nuovo.
 * Ogni voce è una notifica a sé: l'utente può rimuoverla con la X. Il pallino sulla campanella compare finché ci sono voci non viste.
 */
export interface Novita {
  /** Identificatore univoco dell'aggiornamento (es. la data) */
  id: string;
  /** Data nel formato AAAA-MM-GG */
  data: string;
  titolo: string;
  /** Breve descrizione (una o due frasi) */
  descrizione: string;
}

export const NOVITA: Novita[] = [
  {
    id: "2026-12-12-feedback",
    data: "2026-12-12",
    titolo: "Feedback e novità",
    descrizione: "Puoi mandare un feedback al creatore e vedere qui gli aggiornamenti del sito.",
  },
  {
    id: "2026-12-12-note",
    data: "2026-12-12",
    titolo: "Note e assenze",
    descrizione: "Le note da leggere si aprono con un pulsante. Note e assenze sono divise per tipo.",
  },
];
const CHIAVE_VISTE = "bv-novita-viste";
const CHIAVE_RIMOSSE = "bv-novita-rimosse";

function leggi(chiave: string): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(chiave) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function scrivi(chiave: string, ids: string[]): void {
  try {
    localStorage.setItem(chiave, JSON.stringify(ids));
  } catch {
    // storage non disponibile: la scelta vale solo fino alla chiusura della pagina
  }
}

export const novitaViste = () => leggi(CHIAVE_VISTE);
export const novitaRimosse = () => leggi(CHIAVE_RIMOSSE);

/** Segna come viste tutte le novità attuali */
export function segnaNovitaViste(): string[] {
  const ids = NOVITA.map((n) => n.id);
  scrivi(CHIAVE_VISTE, ids);
  return ids;
}

/** Rimuove una novità dall'elenco (resta rimossa anche dopo un nuovo accesso) */
export function rimuoviNovita(id: string): string[] {
  const ids = [...new Set([...novitaRimosse(), id])];
  scrivi(CHIAVE_RIMOSSE, ids);
  return ids;
}