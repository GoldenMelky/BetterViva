import { useCallback, useEffect, useState } from "react";
import type { ColoriMaterie } from "./colori-materie";
import type { OrarioSettimanale } from "./orario-ricorrente";

export type Tema = "chiaro" | "scuro";

export interface Impostazioni {
  tema: Tema;
  orario: OrarioSettimanale;
  colori?: ColoriMaterie;
}

const chiave = (utente: string) => `bv-setup:${utente.trim().toLowerCase()}`;

function leggi(utente: string): Impostazioni | null {
  try {
    const testo = localStorage.getItem(chiave(utente));
    const dati = testo ? (JSON.parse(testo) as Impostazioni) : null;
    return dati && Array.isArray(dati.orario?.slot) ? dati : null;
  } catch {
    return null;
  }
}

export function applicaTema(tema: Tema) {
  document.documentElement.dataset.tema = tema;
  document.documentElement.style.colorScheme = tema === "chiaro" ? "light" : "dark";
}

/** `impostazioni === null` significa primo accesso: va mostrato il setup */
export function useImpostazioni(utente = "default") {
  const [stato, setStato] = useState(() => ({ utente, valore: leggi(utente) }));
  if (stato.utente !== utente) setStato({ utente, valore: leggi(utente) });
  const impostazioni = stato.valore;

  useEffect(() => {
    if (impostazioni) applicaTema(impostazioni.tema);
  }, [impostazioni]);

  const salva = useCallback(
    (valore: Impostazioni) => {
      try {
        localStorage.setItem(chiave(utente), JSON.stringify(valore));
      } catch {
        // archiviazione non disponibile: le impostazioni valgono solo per questa sessione
      }
      setStato({ utente, valore });
    },
    [utente],
  );

  const azzera = useCallback(() => {
    try {
      localStorage.removeItem(chiave(utente));
    } catch {
      // niente da rimuovere
    }
    setStato({ utente, valore: null });
  }, [utente]);

  return { impostazioni, salva, azzera };
}