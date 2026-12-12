import type { VercelRequest, VercelResponse } from "@vercel/node";
import { inviaConsensoComunicazione } from "../../_classeviva.js";
import { rispondiBacheca } from "../../_bachecaApi.js";

function leggiScelta(body: unknown): "accettato" | "rifiutato" | null {
  let dati: unknown = body;
  if (typeof body === "string") {
    try {
      dati = JSON.parse(body);
    } catch {
      return null;
    }
  }
  const scelta = (dati as { scelta?: unknown } | null)?.scelta;
  return scelta === "accettato" || scelta === "rifiutato" ? scelta : null;
}

/** POST /api/bacheca/:id/consenso con { scelta: "accettato" | "rifiutato" } */
export default function handler(req: VercelRequest, res: VercelResponse) {
  return rispondiBacheca(req, res, "POST", async (session, id) => {
    const scelta = leggiScelta(req.body);
    if (!scelta) {
      res.status(400).json({ error: "Scelta non valida." });
      return;
    }
    await inviaConsensoComunicazione(session, id, scelta);
    res.status(200).json({ ok: true });
  });
}
