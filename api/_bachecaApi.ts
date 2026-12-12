import type { VercelRequest, VercelResponse } from "@vercel/node";
import {
  ComunicazioneError,
  loginClasseViva,
  ProfileSelectionError,
  WrongCredentialsError,
  type SessioneClasseViva,
} from "./_classeviva.js";
import { buildClearCookie, readSession } from "./_session.js";

/**
 * Parti comuni delle route /api/bacheca/...: metodo, sessione, login a ClasseViva e gestione degli errori.
 * `azione` riceve la sessione e l'id della comunicazione (query `id`).
 */
export async function rispondiBacheca(
  req: VercelRequest,
  res: VercelResponse,
  metodo: "GET" | "POST",
  azione: (session: SessioneClasseViva, id: string) => Promise<void>,
): Promise<void> {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== metodo) {
    res.setHeader("Allow", metodo);
    res.status(405).json({ error: "Metodo non consentito." });
    return;
  }

  const credentials = readSession(req);
  if (!credentials) {
    res.status(401).json({ error: "Non autenticato." });
    return;
  }

  const id = typeof req.query.id === "string" ? req.query.id : "";

  try {
    const session = await loginClasseViva(credentials.username, credentials.password);
    await azione(session, id);
  } catch (err) {
    if (err instanceof WrongCredentialsError) {
      res.setHeader("Set-Cookie", buildClearCookie());
      res.status(401).json({ error: err.message });
      return;
    }
    if (err instanceof ProfileSelectionError) {
      res.status(400).json({ error: err.message });
      return;
    }
    if (err instanceof ComunicazioneError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    console.error("[/api/bacheca error]", err);
    res.status(502).json({ error: "Impossibile completare l'operazione con ClasseViva." });
  }
}
