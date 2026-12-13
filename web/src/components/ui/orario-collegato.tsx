import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { coloreMateria } from "./colori-materie";
import type { Impostazioni } from "./impostazioni";
import {
  chiaveData,
  daClasseViva,
  lezioniPerData,
  type LezioneClasseViva,
  type LezioneStorica,
  type OrarioSettimanale,
} from "./orario-ricorrente";
import { ScheduleSection, type EventoItem, type VistaSezione } from "./schedule-section";

export interface RispostaRegistro {
  studente: { id: string; nome?: string; cognome?: string };
  lezioni: LezioneClasseViva[];
  eventi: Array<{
    id: string;
    data: string;
    materia?: string;
    docente?: string;
    tipo: string;
    testo?: string;
    ora?: string;
  }>;
  voti: Array<{
    id: string;
    data: string;
    materia: string;
    valore: string;
    tipo?: string;
    commento?: string;
    numero?: number;
    periodo?: string;
  }>;
  note: Array<{ id: string; data: string; testo: string; autore?: string; categoria?: string; letta?: boolean }>;
  assenze?: Array<{ id: string; data: string; tipo: string; ora?: number; giustificata: boolean; motivo?: string }>;
  bacheca?: Array<{
    id: string;
    data: string;
    titolo: string;
    categoria?: string;
    /** Testo completo della comunicazione, se il server lo fornisce */
    testo?: string;
    letta: boolean;
    allegati: number;
    /** Elenco dei file allegati, se il server lo fornisce */
    elencoAllegati?: AllegatoBacheca[];
    /** `richiesto`: la comunicazione chiede una risposta; `stato`: risposta già data */
    consenso?: { richiesto: boolean; stato?: StatoConsenso | null };
  }>;
  giorniChiusura: string[];
  mancanti: string[];
}

export type AllegatoBacheca = { id: string; nome: string; dimensione?: string };
export type StatoConsenso = "accettato" | "rifiutato";

/** Messaggio d'errore leggibile dalla risposta del server */
async function erroreDa(res: Response, predefinito: string): Promise<Error> {
  const corpo = (await res.json().catch(() => ({}))) as { error?: string };
  return new Error(corpo.error ?? `${predefinito} (${res.status})`);
}

/** Nome del file indicato dal server (Content-Disposition), se c'è */
function nomeFileDa(res: Response): string | undefined {
  const intestazione = res.headers.get("Content-Disposition") ?? "";
  const esteso = /filename\*=UTF-8''([^;]+)/i.exec(intestazione)?.[1];
  if (esteso) {
    try {
      return decodeURIComponent(esteso);
    } catch {
      // nome non codificato correttamente: provo l'altra forma
    }
  }
  return /filename="?([^";]+)"?/i.exec(intestazione)?.[1];
}

/** Segna come letta una comunicazione della bacheca su ClasseViva */
export async function segnaLettaBacheca(comunicazioneId: string): Promise<void> {
  const res = await fetch(`/api/bacheca/${encodeURIComponent(comunicazioneId)}/letta`, { method: "POST" });
  if (res.status === 401) throw new Error("Sessione scaduta: accedi di nuovo.");
  if (!res.ok) throw await erroreDa(res, "Operazione non riuscita");
}

/** Segna come letta una nota su ClasseViva (`POST /api/note/letta?id=...`) */
export async function segnaLettaNota(notaId: string): Promise<string> {
  const res = await fetch(`/api/note/letta?id=${encodeURIComponent(notaId)}`, { method: "POST" });
  if (res.status === 401) throw new Error("Sessione scaduta: accedi di nuovo.");
  if (!res.ok) throw await erroreDa(res, "Operazione non riuscita");
  const corpo = (await res.json().catch(() => ({}))) as { testo?: string };
  return corpo.testo ?? "";
}

/** Scarica un allegato della bacheca e lo salva sul dispositivo */
export async function scaricaAllegatoBacheca(comunicazioneId: string, allegato: AllegatoBacheca): Promise<void> {
  const res = await fetch(
    `/api/bacheca/${encodeURIComponent(comunicazioneId)}/allegati/${encodeURIComponent(allegato.id)}`,
    { cache: "no-store" },
  );
  if (res.status === 401) throw new Error("Sessione scaduta: accedi di nuovo.");
  if (!res.ok) throw await erroreDa(res, "Download non riuscito");
  const url = URL.createObjectURL(await res.blob());
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = nomeFileDa(res) ?? allegato.nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    // lascio un attimo al browser per avviare il download prima di liberare il file
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}

/** Invia a ClasseViva la risposta di consenso a una comunicazione */
export async function inviaConsensoBacheca(comunicazioneId: string, scelta: StatoConsenso): Promise<void> {
  const res = await fetch(`/api/bacheca/${encodeURIComponent(comunicazioneId)}/consenso`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scelta }),
  });
  if (res.status === 401) throw new Error("Sessione scaduta: accedi di nuovo.");
  if (!res.ok) throw await erroreDa(res, "Invio non riuscito");
}

export type StatoAccesso = "checking" | "loggedOut" | "loggedIn";

/** ClasseViva scrive le materie in maiuscolo */
const nomeMateria = (m: string) => m.charAt(0).toUpperCase() + m.slice(1).toLowerCase();

function daChiave(k: string): Date {
  const [y, m, d] = k.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** L'agenda spesso non indica la materia: la ricavo dal docente */
function materiaDaDocente(
  docente: string | undefined,
  giorno: number,
  storico: LezioneStorica[],
  orario: OrarioSettimanale,
): string | undefined {
  if (!docente) return undefined;
  const uguale = (d?: string) => d?.toLowerCase() === docente.toLowerCase();
  const delGiorno = orario.slot.find((s) => s.giorno === giorno && uguale(s.docente));
  if (delGiorno) return delGiorno.materia;
  const materie = new Set(storico.filter((l) => uguale(l.docente)).map((l) => l.materia));
  return materie.size === 1 ? [...materie][0] : undefined;
}

function leggiFatti(utente: string): string[] {
  try {
    return JSON.parse(localStorage.getItem(`bv-fatti:${utente}`) ?? "[]") as string[];
  } catch {
    return [];
  }
}

/** Scarica il registro e tiene traccia dell'accesso */
export function useRegistro() {
  const [accesso, setAccesso] = useState<StatoAccesso>("checking");
  const [dati, setDati] = useState<RispostaRegistro | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const [caricando, setCaricando] = useState(false);
  const [aggiornatoAlle, setAggiornatoAlle] = useState<Date | null>(null);
  const richiesta = useRef<AbortController | null>(null);

  const carica = useCallback(async () => {
    richiesta.current?.abort();
    const controller = new AbortController();
    richiesta.current = controller;
    setCaricando(true);
    setErrore(null);
    try {
      const res = await fetch("/api/registro", { cache: "no-store", signal: controller.signal });
      if (res.status === 401) {
        setDati(null);
        setAccesso("loggedOut");
        return;
      }
      if (!res.ok) {
        const corpo = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(corpo.error ?? `Errore server (${res.status})`);
      }
      const nuovi = (await res.json()) as RispostaRegistro;
      if (controller.signal.aborted) return;
      setDati(nuovi);
      setAggiornatoAlle(new Date());
      setAccesso("loggedIn");
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error("[registro]", err);
      setErrore(err instanceof Error ? err.message : "Errore di sincronizzazione");
      setAccesso("loggedIn");
    } finally {
      if (richiesta.current === controller) setCaricando(false);
    }
  }, []);

  const esci = useCallback(() => {
    richiesta.current?.abort();
    setDati(null);
    setErrore(null);
    setCaricando(false);
    setAccesso("loggedOut");
  }, []);

  useEffect(() => {
    void carica();
    return () => richiesta.current?.abort();
  }, [carica]);

  return { accesso, dati, errore, caricando, aggiornatoAlle, carica, esci };
}

export function storicoLezioni(dati: RispostaRegistro | null): LezioneStorica[] {
  return dati ? daClasseViva(dati.lezioni) : [];
}

interface Props {
  dati: RispostaRegistro;
  impostazioni: Impostazioni;
  oggi: Date;
  selectedDate: Date;
  onSelectDate: (date: Date) => void;
  vista: VistaSezione;
  onVistaChange: (vista: VistaSezione) => void;
}

export function OrarioCollegato({
  dati,
  impostazioni,
  oggi,
  selectedDate: data,
  onSelectDate,
  vista,
  onVistaChange,
}: Props) {
  const utente = dati.studente.id;
  const storico = useMemo(() => storicoLezioni(dati), [dati]);
  const [fatti, setFatti] = useState(() => leggiFatti(utente));

  function toggleFatto(id: string) {
    const nuovi = fatti.includes(id) ? fatti.filter((x) => x !== id) : [...fatti, id];
    setFatti(nuovi);
    try {
      localStorage.setItem(`bv-fatti:${utente}`, JSON.stringify(nuovi));
    } catch {
      // archiviazione non disponibile
    }
  }

  const eventi: EventoItem[] = dati.eventi.map((e) => {
    const giorno = daChiave(e.data);
    const materia = e.materia ?? materiaDaDocente(e.docente, giorno.getDay(), storico, impostazioni.orario);
    return {
      id: e.id,
      data: giorno,
      titolo: materia ? nomeMateria(materia) : (e.docente ?? "Agenda"),
      colore: coloreMateria(materia ?? "agenda", impostazioni.colori),
      tipo: e.tipo,
      ora: e.ora,
      dettaglio: e.testo,
      fatto: fatti.includes(e.id),
    };
  });

  const lezioni = lezioniPerData(data, oggi, impostazioni.orario, storico, new Set(dati.giorniChiusura)).map(
    (l) => ({
      id: l.id,
      ora: l.ora,
      materia: nomeMateria(l.materia),
      colore: coloreMateria(l.materia, impostazioni.colori),
      aula: l.aula,
      argomento: l.argomento,
    }),
  );

  // Chiave giorno ("YYYY-MM-DD") → colore della materia, per i giorni con almeno una verifica.
  // Riusa gli `eventi` già calcolati sopra: hanno materia e colore già risolti (anche quando la
  // materia non è indicata esplicitamente ma si ricava dal docente).
  const giorniConProve = new Map<string, string>();
  for (const ev of eventi) {
    if (ev.tipo !== "Verifica" && ev.tipo !== "Interrogazione") continue;
    const k = chiaveData(ev.data);
    if (!giorniConProve.has(k)) giorniConProve.set(k, ev.colore);
  }

  // Un giorno ha lezione se la sua ricorrenza settimanale prevede almeno un'ora e non è un
  // giorno di chiusura della scuola. Deve essere una funzione (e non un elenco finito) perché
  // lo strip dei giorni scorre all'indietro e in avanti senza limiti.
  const chiusure = new Set(dati.giorniChiusura);
  const haLezioniGiorno = (date: Date) =>
    impostazioni.orario.slot.some((s) => s.giorno === date.getDay()) && !chiusure.has(chiaveData(date));

  return (
    <div className="flex h-full min-h-0 flex-col">
      {dati.mancanti.length > 0 && (
        <p role="alert" className="mb-2 text-[0.82rem] text-[var(--bv-red-tx)]">
          ClasseViva non ha restituito: {dati.mancanti.join(", ")}.
        </p>
      )}
      <div className="min-h-0 flex-1">
        <ScheduleSection
          vista={vista}
          onVistaChange={onVistaChange}
          oggi={oggi}
          selectedDate={data}
          selectedKey={chiaveData(data)}
          onSelectDate={onSelectDate}
          giorniConProve={giorniConProve}
          giorniConLezioni={haLezioniGiorno}
          lezioni={lezioni}
          eventi={eventi}
          voti={dati.voti.map((v) => ({ ...v, data: daChiave(v.data), materia: nomeMateria(v.materia) }))}
          note={dati.note.map((n) => ({ ...n, data: daChiave(n.data) }))}
          onToggleFatto={toggleFatto}
        />
      </div>
    </div>
  );
}

export default OrarioCollegato;