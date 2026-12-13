import type { VercelRequest, VercelResponse } from "@vercel/node";
import { segnaLettaNota } from "../_classeviva.js";
import { rispondiBacheca } from "../_bachecaApi.js";

/** POST /api/note/letta?id=nota-NTCL-123 — segna come letta una nota su ClasseViva */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  await rispondiBacheca(req, res, "POST", async (session, id) => {
    const { testo } = await segnaLettaNota(session, id);
    res.status(200).json({ ok: true, testo });
  });
}