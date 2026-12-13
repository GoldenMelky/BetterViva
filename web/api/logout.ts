import type { VercelRequest, VercelResponse } from "@vercel/node";
import { buildClearCookie } from "./_session.js";

export default function handler(req: VercelRequest, res: VercelResponse): void {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Metodo non consentito" });
    return;
  }

  res.setHeader("Set-Cookie", buildClearCookie());
  res.status(200).json({ ok: true });
}