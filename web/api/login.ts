import type { VercelRequest, VercelResponse } from "@vercel/node";
import {
  ClasseVivaRifiutataError,
  loginClasseViva,
  ProfileSelectionError,
  WrongCredentialsError,
} from "./_classeviva.js";
import {
  checkLoginAllowed,
  getClientIp,
  registerLoginFailure,
  registerLoginSuccess,
} from "./_rateLimit.js";
import {
  REMEMBER_MAX_AGE_S,
  SESSION_MAX_AGE_S,
  buildSessionCookie,
  sealSession,
} from "./_session.js";

interface LoginBody {
  username?: unknown;
  password?: unknown;
  remember?: unknown;
}

function parseBody(body: unknown): LoginBody {
  if (typeof body === "string") {
    try {
      return JSON.parse(body) as LoginBody;
    } catch {
      return {};
    }
  }
  return typeof body === "object" && body !== null ? (body as LoginBody) : {};
}

function formatWait(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return minutes === 1 ? "1 minuto" : `${minutes} minuti`;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = parseBody(req.body);
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const remember = body.remember === true;

  if (!username || !password || username.length > 256 || password.length > 256) {
    return res.status(400).json({ error: "Inserisci username e password." });
  }

  // Limite tentativi: controllo prima di contattare ClasseViva
  const ip = getClientIp(req);
  const limit = checkLoginAllowed(ip, username);
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(limit.retryAfterSeconds));
    return res.status(429).json({
      error: `Troppi tentativi di accesso. Riprova tra ${formatWait(limit.retryAfterSeconds)}.`,
    });
  }

  // Verifico le credenziali con la stessa logica usata da /api/dashboard
  try {
    await loginClasseViva(username, password);
  } catch (err) {
    if (err instanceof WrongCredentialsError) {
      registerLoginFailure(ip, username);
      return res.status(401).json({ error: "Username o password non corretti." });
    }
    if (err instanceof ProfileSelectionError) {
      return res.status(400).json({ error: err.message });
    }
    if (err instanceof ClasseVivaRifiutataError) {
      console.error("[/api/login] richiesta rifiutata", err.status);
      return res.status(502).json({
        error: `ClasseViva ha rifiutato la richiesta dal server (codice ${err.status}). Riprova più tardi.`,
      });
    }
    console.error("[/api/login error]", err);
    return res.status(502).json({
      error: "ClasseViva non risponde. Riprova tra poco.",
    });
  }

  registerLoginSuccess(username);

  try {
    const maxAge = remember ? REMEMBER_MAX_AGE_S : SESSION_MAX_AGE_S;
    const sealed = sealSession({ username, password }, maxAge);
    res.setHeader(
      "Set-Cookie",
      buildSessionCookie(sealed, remember ? REMEMBER_MAX_AGE_S : undefined),
    );
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("[/api/login session error]", (err as Error).message);
    return res
      .status(500)
      .json({ error: "Configurazione del server incompleta (SESSION_SECRET)." });
  }
}