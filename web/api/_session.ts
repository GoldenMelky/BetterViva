import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { VercelRequest } from "@vercel/node";

export interface Credentials {
  username: string;
  password: string;
}

interface SessionPayload extends Credentials {
  /** Scadenza in millisecondi (epoch) */
  exp: number;
}

const COOKIE_NAME = "bv_session";

/** Durata con "Resta connesso" attivo */
export const REMEMBER_MAX_AGE_S = 60 * 60 * 24 * 30;
/** Durata massima senza "Resta connesso" (cookie di sessione + scadenza lato server) */
export const SESSION_MAX_AGE_S = 60 * 60 * 12;

function loadSecret(): string {
  const fromEnv = process.env.SESSION_SECRET;
  if (fromEnv) return fromEnv;

  // Fallback solo per lo sviluppo locale (stesso problema già visto con CV_*)
  try {
    const raw = readFileSync(join(process.cwd(), ".env.local"), "utf8");
    const match = raw.match(/^\s*SESSION_SECRET\s*=\s*(.+?)\s*$/m);
    if (match) return match[1].replace(/^["']|["']$/g, "");
  } catch {
    // .env.local assente: gestito sotto
  }

  throw new Error("SESSION_SECRET non configurata");
}

function getKey(): Buffer {
  return createHash("sha256").update(loadSecret()).digest();
}

/** Cifra le credenziali (AES-256-GCM) in una stringa sicura per i cookie. */
export function sealSession(
  credentials: Credentials,
  maxAgeSeconds: number,
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  const payload: SessionPayload = {
    username: credentials.username,
    password: credentials.password,
    exp: Date.now() + maxAgeSeconds * 1000,
  };
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(payload), "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [iv, tag, encrypted].map((part) => part.toString("base64url")).join(".");
}

function openSession(value: string): Credentials | null {
  try {
    const [ivB64, tagB64, dataB64] = value.split(".");
    if (!ivB64 || !tagB64 || !dataB64) return null;

    const decipher = createDecipheriv(
      "aes-256-gcm",
      getKey(),
      Buffer.from(ivB64, "base64url"),
    );
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    const json = Buffer.concat([
      decipher.update(Buffer.from(dataB64, "base64url")),
      decipher.final(),
    ]).toString("utf8");

    const payload = JSON.parse(json) as Partial<SessionPayload>;
    if (
      typeof payload.username !== "string" ||
      typeof payload.password !== "string" ||
      typeof payload.exp !== "number" ||
      payload.exp < Date.now()
    ) {
      return null;
    }
    return { username: payload.username, password: payload.password };
  } catch {
    // Cookie manomesso, scaduto o cifrato con un'altra chiave
    return null;
  }
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

/** Legge le credenziali dal cookie di sessione (null se assente o non valido). */
export function readSession(
  req: Pick<VercelRequest, "headers">,
): Credentials | null {
  const value = parseCookies(req.headers.cookie)[COOKIE_NAME];
  return value ? openSession(value) : null;
}

function isSecureCookie(): boolean {
  // In `vercel dev` si lavora su http://localhost
  return process.env.VERCEL_ENV !== "development";
}

/**
 * Cookie di sessione: HttpOnly (non leggibile da JS), SameSite=Lax.
 * Senza `maxAgeSeconds` il cookie scade alla chiusura del browser.
 */
export function buildSessionCookie(
  value: string,
  maxAgeSeconds?: number,
): string {
  const attrs = [`${COOKIE_NAME}=${value}`, "Path=/", "HttpOnly", "SameSite=Lax"];
  if (isSecureCookie()) attrs.push("Secure");
  if (maxAgeSeconds !== undefined) attrs.push(`Max-Age=${maxAgeSeconds}`);
  return attrs.join("; ");
}

export function buildClearCookie(): string {
  return buildSessionCookie("", 0);
}