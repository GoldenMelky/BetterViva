import type { VercelRequest, VercelResponse } from "@vercel/node";
import { segnaLettaComunicazione } from "../../_classeviva.js";
import { rispondiBacheca } from "../../_bachecaApi.js";

/** POST /api/bacheca/:id/letta: segna la comunicazione come letta su ClasseViva */
export default function handler(req: VercelRequest, res: VercelResponse) {
  return rispondiBacheca(req, res, "POST", async (session, id) => {
    await segnaLettaComunicazione(session, id);
    res.status(200).json({ ok: true });
  });
}
