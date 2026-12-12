import type { VercelRequest, VercelResponse } from "@vercel/node";
import { ComunicazioneError, scaricaAllegatoComunicazione } from "../../../_classeviva.js";
import { rispondiBacheca } from "../../../_bachecaApi.js";

/**
 * GET /api/bacheca/:id/allegati/:allegato: scarica il file.
 * Attenzione: le funzioni di Vercel hanno un limite di circa 4,5 MB per risposta.
 */
export default function handler(req: VercelRequest, res: VercelResponse) {
  return rispondiBacheca(req, res, "GET", async (session, id) => {
    const numero = typeof req.query.allegato === "string" ? req.query.allegato : "";
    if (!/^\d{1,3}$/.test(numero)) throw new ComunicazioneError("Allegato non valido.", 400);

    const { dati, tipo, nome } = await scaricaAllegatoComunicazione(session, id, numero);
    const ascii = nome.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
    res.setHeader("Content-Type", tipo);
    res.setHeader("Content-Disposition", `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nome)}`);
    res.status(200).send(dati);
  });
}
