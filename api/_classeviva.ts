export type MateriaKey = "mate" | "ita" | "ing" | "inf" | "sis" | "sto" | "mot";

export interface LezioneNormalizzata {
  materia: MateriaKey;
  descrizione?: string;
  verifica?: boolean;
}

export interface EventoNormalizzato {
  data: string;
  materia: MateriaKey;
  tipo: "Verifica" | "Interrogazione";
  argomento?: string;
}

const API_URL = "https://web.spaggiari.eu/rest/v1";
const BASE_HEADERS = {
  "content-type": "application/json",
  "Z-Dev-ApiKey": "zoo8Ahy>3thoghoh3To^jai8",
  "User-Agent": "cvvf/5.12.8/android",
};

export class WrongCredentialsError extends Error {
  constructor(message = "Username o password errati.") {
    super(message);
    this.name = "WrongCredentialsError";
  }
}

export class ProfileSelectionError extends Error {
  constructor(message = "Profilo studente non valido.") {
    super(message);
    this.name = "ProfileSelectionError";
  }
}

export function inferMateria(
  subjectDesc: string | null | undefined,
  extraText: string | null | undefined = "",
): MateriaKey {
  const subject = String(subjectDesc ?? "").toLowerCase();
  const extra = String(extraText ?? "").toLowerCase();
  const combined = `${subject} ${extra}`.trim();

  if (combined.includes("matem") || combined.includes("equazioni esponenziali") || combined.includes("numeri complessi")) {
    return "mate";
  }
  if (
    combined.includes("ital") ||
    /(^|[\s:])lett\s*:/.test(combined) ||
    combined.includes("letteratura")
  ) {
    return "ita";
  }
  if (
    combined.includes("ingles") ||
    combined.includes("cambridge") ||
    /\bunit\s+\d+\b/.test(combined)
  ) {
    return "ing";
  }
  if (
    combined.includes("sistem") ||
    combined.includes("reti") ||
    /\bser\b/.test(combined) ||
    combined.includes("tpsit")
  ) {
    return "sis";
  }
  if (combined.includes("stori") || /(^|[\s:])sto\s*:/.test(combined)) {
    return "sto";
  }
  if (combined.includes("motor") || combined.includes("educazione fisica")) {
    return "mot";
  }
  if (
    combined.includes("inform") ||
    combined.includes("numpy") ||
    combined.includes("telecomunicazioni") ||
    combined.includes("laboratorio")
  ) {
    return "inf";
  }

  return "inf";
}

export function mapMateriaKey(subjectDesc: string | null | undefined = ""): MateriaKey {
  return inferMateria(subjectDesc, "");
}

export interface SessioneClasseViva {
  token: string;
  studentId: string;
  firstName: string;
  lastName: string;
}

export async function loginClasseViva(
  username: string,
  password: string,
): Promise<SessioneClasseViva> {
  if (!username.trim() || !password) {
    throw new WrongCredentialsError("Username e password non possono essere vuoti.");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);

  try {
    const loginRes = await fetch(`${API_URL}/auth/login`, {
      method: "POST",
      headers: BASE_HEADERS,
      body: JSON.stringify({ ident: null, pass: password, uid: username }),
      signal: controller.signal,
    });

    // Un'indisponibilità di ClasseViva non è un errore di credenziali
    // (altrimenti la sessione dell'utente verrebbe invalidata a ogni disservizio)
    if (loginRes.status >= 500) {
      throw new Error(`ClasseViva non disponibile (${loginRes.status})`);
    }

    const rawText = await loginRes.text();
    if (!loginRes.ok || rawText.includes("WrongCredentials") || !rawText.includes("token")) {
      throw new WrongCredentialsError("Credenziali ClasseViva non valide.");
    }

    const loginJson = JSON.parse(rawText) as {
      token?: string;
      firstName?: string;
      lastName?: string;
    };

    if (!loginJson.token) {
      throw new WrongCredentialsError("Token mancante nella risposta di login.");
    }

    const authHeaders = {
      ...BASE_HEADERS,
      "Z-Auth-Token": loginJson.token,
    };

    const whoamiRes = await fetch(`${API_URL}/misc/whoami`, {
      headers: authHeaders,
      signal: controller.signal,
    });

    if (!whoamiRes.ok) {
      throw new ProfileSelectionError("Impossibile recuperare il profilo utente (/misc/whoami).");
    }

    const whoamiJson = (await whoamiRes.json()) as {
      id?: number | string;
      nome?: string;
      cognome?: string;
    };

    const rawId = whoamiJson.id;
    const isValidId =
      (typeof rawId === "number" && Number.isInteger(rawId) && rawId > 0) ||
      (typeof rawId === "string" && /^\d+$/.test(rawId));

    if (!isValidId) {
      throw new ProfileSelectionError("ID studente non valido in /misc/whoami.");
    }

    return {
      token: loginJson.token,
      studentId: String(rawId),
      firstName: loginJson.firstName || whoamiJson.nome || "",
      lastName: loginJson.lastName || whoamiJson.cognome || "",
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchDashboardData(
  session: SessioneClasseViva,
  dateIso: string,
): Promise<{
  lessons: LezioneNormalizzata[];
  events: EventoNormalizzato[];
}> {
  const toCompact = (d: Date) =>
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;

  const targetDate = new Date(`${dateIso}T00:00:00`);
  const dayCompact = toCompact(targetDate);

  const now = new Date();
  const end60 = new Date(now);
  end60.setDate(end60.getDate() + 60);

  const headers = {
    ...BASE_HEADERS,
    "Z-Auth-Token": session.token,
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);

  try {
    const [lessonsRes, agendaRes] = await Promise.all([
      fetch(`${API_URL}/students/${session.studentId}/lessons/${dayCompact}/${dayCompact}`, {
        headers,
        signal: controller.signal,
      }),
      fetch(
        `${API_URL}/students/${session.studentId}/agendav2/all/${toCompact(now)}/${toCompact(end60)}`,
        {
          headers,
          signal: controller.signal,
        },
      ),
    ]);

    if (!lessonsRes.ok) {
      const errBody = await lessonsRes.text();
      throw new Error(`Errore lezioni (${lessonsRes.status}): ${errBody}`);
    }

    if (!agendaRes.ok) {
      const errBody = await agendaRes.text();
      throw new Error(`Errore agenda (${agendaRes.status}): ${errBody}`);
    }

    const lessonsPayload = (await lessonsRes.json()) as {
      lessons?: Array<{
        evtHPos?: number;
        subjectDesc?: string | null;
        lessonArg?: string | null;
      }>;
    };

    const agendaPayload = (await agendaRes.json()) as {
      agenda?: Array<{
        evtDatetimeBegin?: string | null;
        subjectDesc?: string | null;
        notes?: string | null;
      }>;
    };

    const sortedLessons = [...(lessonsPayload.lessons ?? [])].sort(
      (a, b) => (a.evtHPos ?? 0) - (b.evtHPos ?? 0),
    );

    const lessons: LezioneNormalizzata[] = sortedLessons.map((item) => {
      const desc = item.lessonArg?.trim() || undefined;
      const isVerifica = Boolean(
        desc && /\b(verifica|interrogazion|compito in classe)\b/i.test(desc),
      );
      return {
        materia: inferMateria(item.subjectDesc, desc),
        descrizione: desc,
        verifica: isVerifica,
      };
    });

    const seenEvents = new Set<string>();
    const events: EventoNormalizzato[] = (agendaPayload.agenda ?? [])
      .filter((ev) => Boolean(ev.evtDatetimeBegin))
      .map((ev) => {
        const dateStr = ev.evtDatetimeBegin!.slice(0, 10);
        const notes = ev.notes?.trim() || undefined;
        const isInterrogazione = Boolean(notes && /\binterrogaz/i.test(notes));
        return {
          data: dateStr,
          materia: inferMateria(ev.subjectDesc, notes),
          tipo: isInterrogazione ? "Interrogazione" : "Verifica",
          argomento: notes,
        };
      })
      .filter((ev) => {
        const key = `${ev.data}|${ev.materia}|${ev.tipo}|${ev.argomento ?? ""}`;
        if (seenEvents.has(key)) return false;
        seenEvents.add(key);
        return true;
      });

    return { lessons, events };
  } finally {
    clearTimeout(timeout);
  }
}
/* ---------- registro completo dell'anno scolastico ---------- */

export type TipoAgenda = "Verifica" | "Interrogazione" | "Compito" | "Agenda";

export interface Registro {
  lezioni: Array<{
    evtDate: string;
    evtHPos: number;
    evtDuration?: number;
    subjectDesc: string;
    authorName?: string;
    lessonArg?: string;
  }>;
  eventi: Array<{
    id: string;
    data: string;
    materia?: string;
    docente?: string;
    tipo: TipoAgenda;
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
    /** Valore numerico, se il voto fa media */
    numero?: number;
    periodo?: string;
  }>;
  note: Array<{ id: string; data: string; testo: string; autore?: string; categoria: string }>;
  assenze: Array<{
    id: string;
    data: string;
    tipo: "Assenza" | "Ritardo" | "Uscita anticipata";
    ora?: number;
    giustificata: boolean;
    motivo?: string;
  }>;
  bacheca: Array<{ id: string; data: string; titolo: string; categoria?: string; letta: boolean; allegati: number }>;
  /** Giorni senza scuola secondo il calendario di ClasseViva */
  giorniChiusura: string[];
  /** Parti che ClasseViva non ha restituito */
  mancanti: string[];
}

function classificaAgenda(codice: string, testo: string): TipoAgenda {
  if (/\binterrogaz/i.test(testo)) return "Interrogazione";
  if (/\b(verifica|compito in classe|prova scritta|simulazione)\b/i.test(testo)) return "Verifica";
  if (codice === "AGHW" || /\b(compit[oi]|esercizi|studiare|per casa|consegna)\b/i.test(testo)) {
    return "Compito";
  }
  return "Agenda";
}

type Grezzo = Record<string, unknown>;

const stringa = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;

const elenco = (v: unknown): Grezzo[] => (Array.isArray(v) ? (v as Grezzo[]) : []);

export async function fetchRegistro(session: SessioneClasseViva): Promise<Registro> {
  // "Oggi" in Italia: il server di Vercel lavora in UTC
  const oggi = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Rome" });
  const [anno, mese] = oggi.split("-").map(Number);
  const annoInizio = mese >= 9 ? anno : anno - 1;
  const inizio = `${annoInizio}0901`;
  const fine = `${annoInizio + 1}0831`;
  const oggiCompatto = oggi.replace(/-/g, "");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  const mancanti: string[] = [];

  async function leggi(percorso: string): Promise<Grezzo> {
    const res = await fetch(`${API_URL}/students/${session.studentId}/${percorso}`, {
      headers: { ...BASE_HEADERS, "Z-Auth-Token": session.token },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Errore ${percorso} (${res.status}): ${await res.text()}`);
    return (await res.json()) as Grezzo;
  }

  /** Per le parti non indispensabili: un errore non blocca il resto */
  async function prova(nome: string, percorso: string): Promise<Grezzo> {
    try {
      return await leggi(percorso);
    } catch (err) {
      console.error(`[registro] ${nome}`, err);
      mancanti.push(nome);
      return {};
    }
  }

  try {
    const [datiLezioni, datiAgenda, datiVoti, datiNote, datiCalendario, datiAssenze, datiBacheca] =
      await Promise.all([
      leggi(`lessons/${inizio}/${oggiCompatto}`),
      prova("agenda", `agendav2/all/${inizio}/${fine}`),
      prova("voti", "grades"),
      prova("note", "notes/all"),
      prova("calendario", "calendar/all"),
      prova("assenze", "absences/details"),
      prova("bacheca", "noticeboard"),
    ]);

    const lezioni = elenco(datiLezioni.lessons).flatMap((l) => {
      const evtDate = stringa(l.evtDate);
      const subjectDesc = stringa(l.subjectDesc);
      if (!evtDate || !subjectDesc || typeof l.evtHPos !== "number") return [];
      return [{
        evtDate,
        evtHPos: l.evtHPos,
        evtDuration: typeof l.evtDuration === "number" ? l.evtDuration : undefined,
        subjectDesc,
        authorName: stringa(l.authorName),
        lessonArg: stringa(l.lessonArg),
      }];
    });

    const eventi = elenco(datiAgenda.agenda).flatMap((e, i) => {
      const inizioEvento = stringa(e.evtDatetimeBegin);
      if (!inizioEvento) return [];
      const testo = stringa(e.notes);
      return [{
        id: `agenda-${e.evtId ?? i}`,
        data: inizioEvento.slice(0, 10),
        materia: stringa(e.subjectDesc),
        docente: stringa(e.authorName),
        tipo: classificaAgenda(stringa(e.evtCode) ?? "", testo ?? ""),
        testo,
        ora: e.isFullDay === false ? inizioEvento.slice(11, 16) : undefined,
      }];
    });

    const voti = elenco(datiVoti.grades).flatMap((v, i) => {
      const data = stringa(v.evtDate);
      const materia = stringa(v.subjectDesc);
      const valore = stringa(v.displayValue);
      if (!data || !materia || !valore || v.canceled === true) return [];
      return [{
        id: `voto-${v.evtId ?? i}`,
        data: data.slice(0, 10),
        materia,
        valore,
        tipo: stringa(v.componentDesc),
        commento: stringa(v.notesForFamily),
        // i voti in blu su ClasseViva non fanno media
        numero: typeof v.decimalValue === "number" && v.color !== "blue" ? v.decimalValue : undefined,
        periodo: stringa(v.periodDesc),
      }];
    });

    // Le note arrivano divise per categoria (NTTE, NTCL, NTWN, NTST)
    const note = Object.entries(datiNote).flatMap(([categoria, valori]) =>
      elenco(valori).flatMap((n, i) => {
        const data = stringa(n.evtDate) ?? stringa(n.evtBegin);
        if (!data) return [];
        return [{
          id: `nota-${categoria}-${n.evtId ?? i}`,
          data: data.slice(0, 10),
          testo: stringa(n.evtText) ?? "Apri ClasseViva per leggere il testo",
          autore: stringa(n.authorName),
          categoria:
            { NTTE: "Annotazione", NTCL: "Nota disciplinare", NTWN: "Richiamo", NTST: "Sanzione" }[categoria] ??
            "Nota",
        }];
      }),
    );

    const giorniChiusura = elenco(datiCalendario.calendar).flatMap((g) => {
      const data = stringa(g.dayDate);
      return data && ["HD", "NW", "ND"].includes(stringa(g.dayStatus) ?? "")
        ? [data.slice(0, 10)]
        : [];
    });

    const assenze = elenco(datiAssenze.events).flatMap((a, i) => {
      const data = stringa(a.evtDate);
      if (!data) return [];
      const codice = stringa(a.evtCode) ?? "";
      const tipo: Registro["assenze"][number]["tipo"] = codice.startsWith("ABR")
        ? "Ritardo"
        : codice.startsWith("ABU")
          ? "Uscita anticipata"
          : "Assenza";
      return [{
        id: `assenza-${a.evtId ?? i}`,
        data: data.slice(0, 10),
        tipo,
        ora: typeof a.evtHPos === "number" ? a.evtHPos : undefined,
        giustificata: a.isJustified === true,
        motivo: stringa(a.justifReasonDesc),
      }];
    });

    const bacheca = elenco(datiBacheca.items).flatMap((c, i) => {
      const titolo = stringa(c.cntTitle);
      const data = stringa(c.pubDT) ?? stringa(c.cntValidFrom);
      if (!titolo || !data || c.cntStatus === "deleted") return [];
      return [{
        id: `bacheca-${c.pubId ?? i}`,
        data: data.slice(0, 10),
        titolo,
        categoria: stringa(c.cntCategory),
        letta: c.readStatus === true,
        allegati: elenco(c.attachments).length,
      }];
    });

    return { lezioni, eventi, voti, note, assenze, bacheca, giorniChiusura, mancanti };
  } finally {
    clearTimeout(timeout);
  }
}