import type { VercelRequest } from "@vercel/node";

/**
 * Limite ai tentativi di login falliti (finestra fissa, in memoria).
 *
 * ATTENZIONE: su Vercel ogni istanza serverless ha la propria memoria, che si
 * azzera a ogni cold start. Il limite è quindi "best effort": ferma i tentativi
 * ripetuti più comuni, ma non è un blocco garantito. Per un limite rigido usa
 * una regola di Rate Limiting nel Firewall di Vercel o uno store condiviso
 * (es. Upstash Redis).
 */

interface Bucket {
  count: number;
  resetAt: number;
}

export const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES_PER_USER = 5;
const MAX_FAILURES_PER_IP = 10;
const MAX_BUCKETS = 10_000;

const buckets = new Map<string, Bucket>();

function getActive(key: string, now: number): Bucket | undefined {
  const bucket = buckets.get(key);
  if (!bucket) return undefined;
  if (bucket.resetAt <= now) {
    buckets.delete(key);
    return undefined;
  }
  return bucket;
}

function prune(now: number): void {
  if (buckets.size <= MAX_BUCKETS) return;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
  // Ancora troppi: elimino i più vecchi (ordine di inserimento)
  for (const key of buckets.keys()) {
    if (buckets.size <= MAX_BUCKETS) break;
    buckets.delete(key);
  }
}

function ipKey(ip: string): string {
  return `ip:${ip}`;
}

function userKey(username: string): string {
  return `user:${username.trim().toLowerCase()}`;
}

/** IP del client: su Vercel `x-real-ip` / `x-forwarded-for` sono impostati dalla piattaforma. */
export function getClientIp(req: Pick<VercelRequest, "headers" | "socket">): string {
  const real = req.headers["x-real-ip"];
  if (typeof real === "string" && real.trim()) return real.trim();

  const forwarded = req.headers["x-forwarded-for"];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)
    ?.split(",")[0]
    ?.trim();
  if (first) return first;

  return req.socket?.remoteAddress ?? "unknown";
}

export type LoginCheck =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

/** Da chiamare PRIMA di contattare ClasseViva. */
export function checkLoginAllowed(ip: string, username: string): LoginCheck {
  const now = Date.now();
  let retryMs = 0;

  const byUser = getActive(userKey(username), now);
  if (byUser && byUser.count >= MAX_FAILURES_PER_USER) {
    retryMs = Math.max(retryMs, byUser.resetAt - now);
  }

  const byIp = getActive(ipKey(ip), now);
  if (byIp && byIp.count >= MAX_FAILURES_PER_IP) {
    retryMs = Math.max(retryMs, byIp.resetAt - now);
  }

  if (retryMs > 0) {
    return { allowed: false, retryAfterSeconds: Math.ceil(retryMs / 1000) };
  }
  return { allowed: true };
}

/** Da chiamare solo per credenziali errate (non per errori di ClasseViva). */
export function registerLoginFailure(ip: string, username: string): void {
  const now = Date.now();
  prune(now);

  for (const key of [userKey(username), ipKey(ip)]) {
    const bucket = getActive(key, now);
    if (bucket) {
      bucket.count += 1;
    } else {
      buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
    }
  }
}

/** Login riuscito: azzera il contatore dell'utente (quello dell'IP resta). */
export function registerLoginSuccess(username: string): void {
  buckets.delete(userKey(username));
}