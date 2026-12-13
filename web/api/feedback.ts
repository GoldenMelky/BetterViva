import type { VercelRequest, VercelResponse } from "@vercel/node";
import { readSession } from "./_session.js";

const MAX_CARATTERI = 1500;
const FINESTRA_MS = 10 * 60 * 1000;
const MAX_PER_FINESTRA = 5;
// best effort, in memoria (si azzera a ogni cold start)
const invii = new Map<string, number[]>();

/**
 * POST /api/feedback { messaggio } — inoltra il feedback al creatore.
 * Richiede la variabile d'ambiente FEEDBACK_WEBHOOK_URL (webhook di Discord o Slack).
 * Il messaggio viene inviato senza nome utente né altri dati dell'account.
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Metodo non consentito." });
    return;
  }

  const credentials = readSession(req);
  if (!credentials) {
    res.status(401).json({ error: "Non autenticato." });
    return;
  }

  const webhook = process.env.FEEDBACK_WEBHOOK_URL;
  if (!webhook) {
    res.status(503).json({ error: "L'invio dei feedback non è ancora configurato." });
    return;
  }

  const body = (typeof req.body === "object" && req.body !== null ? req.body : {}) as { messaggio?: unknown };
  const messaggio = typeof body.messaggio === "string" ? body.messaggio.trim() : "";
  if (!messaggio) {
    res.status(400).json({ error: "Scrivi un messaggio." });
    return;
  }
  if (messaggio.length > MAX_CARATTERI) {
    res.status(400).json({ error: `Massimo ${MAX_CARATTERI} caratteri.` });
    return;
  }

  // limite per utente (chiave interna, mai inviata fuori)
  const adesso = Date.now();
  const recenti = (invii.get(credentials.username) ?? []).filter((t) => adesso - t < FINESTRA_MS);
  if (recenti.length >= MAX_PER_FINESTRA) {
    res.status(429).json({ error: "Hai inviato troppi feedback: riprova tra qualche minuto." });
    return;
  }
  invii.set(credentials.username, [...recenti, adesso]);

  try {
    const testo = `Nuovo feedback da BetterViva:\n${messaggio}`;
    const risposta = await fetch(webhook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // `content` per Discord, `text` per Slack
      body: JSON.stringify({ content: testo, text: testo }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!risposta.ok) throw new Error(`webhook ${risposta.status}`);
    res.status(200).json({ ok: true });
  } catch (err) {
    console.error("[/api/feedback error]", err);
    res.status(502).json({ error: "Non sono riuscito a inviare il feedback. Riprova." });
  }
}
