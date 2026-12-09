import type { VercelRequest, VercelResponse } from "@vercel/node";
import {
  fetchRegistro,
  loginClasseViva,
  ProfileSelectionError,
  WrongCredentialsError,
} from "./_classeviva.js";
import { buildClearCookie, readSession } from "./_session.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const credentials = readSession(req);
  if (!credentials) {
    return res.status(401).json({ error: "Non autenticato." });
  }

  try {
    const session = await loginClasseViva(credentials.username, credentials.password);
    const registro = await fetchRegistro(session);
    return res.status(200).json({
      studente: {
        id: session.studentId,
        nome: session.firstName,
        cognome: session.lastName,
      },
      ...registro,
    });
  } catch (err) {
    if (err instanceof WrongCredentialsError) {
      res.setHeader("Set-Cookie", buildClearCookie());
      return res.status(401).json({ error: err.message });
    }
    if (err instanceof ProfileSelectionError) {
      return res.status(400).json({ error: err.message });
    }
    console.error("[/api/registro error]", err);
    return res.status(502).json({ error: "Impossibile recuperare i dati da ClasseViva." });
  }
}