import type { VercelRequest, VercelResponse } from "@vercel/node";
import { rispondiBacheca } from "../_bachecaApi.js";
import { leggiTestoComunicazione } from "../_classeviva.js";

/** POST /api/bacheca/testo?id=bacheca-123 → { testo }. Segna la comunicazione come letta su ClasseViva. */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  await rispondiBacheca(req, res, "POST", async (session, id) => {
    const { testo } = await leggiTestoComunicazione(session, id);
    res.status(200).json({ testo });
  });
}