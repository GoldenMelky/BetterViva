import type { VercelRequest, VercelResponse } from "@vercel/node";
import {
  fetchDashboardData,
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

  // Le credenziali arrivano solo dal cookie di sessione cifrato (vedi /api/login)
  const credentials = readSession(req);
  if (!credentials) {
    return res.status(401).json({ error: "Non autenticato." });
  }

  try {
    const queryDate = typeof req.query.date === "string" ? req.query.date : undefined;
    const dateIso =
      queryDate && /^\d{4}-\d{2}-\d{2}$/.test(queryDate)
        ? queryDate
        : new Date().toISOString().slice(0, 10);

    const session = await loginClasseViva(credentials.username, credentials.password);
    const { lessons, events } = await fetchDashboardData(session, dateIso);

    return res.status(200).json({
      date: dateIso,
      student: {
        firstName: session.firstName,
        lastName: session.lastName,
      },
      lessons,
      events,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    if (err instanceof WrongCredentialsError) {
      // Password cambiata su ClasseViva: la sessione non è più valida
      res.setHeader("Set-Cookie", buildClearCookie());
      return res.status(401).json({ error: err.message });
    }
    if (err instanceof ProfileSelectionError) {
      return res.status(400).json({ error: err.message });
    }
    console.error("[/api/dashboard error]", err);
    return res.status(502).json({
      error: "Impossibile recuperare i dati da ClasseViva.",
    });
  }
}