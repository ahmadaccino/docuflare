import { newId, nowIso } from './lib';

/** Login rate limiting: 5 failed attempts per 15 minutes, tracked per IP and per email in D1. */
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_MAX_FAILURES = 5;

export interface RateLimitResult {
  limited: boolean;
  retryAfterSeconds: number;
}

export async function checkLoginRateLimit(
  db: D1Database,
  input: { ip: string; email: string; now?: number },
): Promise<RateLimitResult> {
  const now = input.now ?? Date.now();
  const since = new Date(now - LOGIN_WINDOW_MS).toISOString();
  const email = input.email.trim().toLowerCase();
  const [ipRow, emailRow] = await Promise.all([
    db
      .prepare('SELECT COUNT(*) AS count, MAX(created_at) AS latest FROM login_attempts WHERE ip = ? AND created_at > ?')
      .bind(input.ip, since)
      .first<{ count: number; latest: string | null }>(),
    db
      .prepare('SELECT COUNT(*) AS count, MAX(created_at) AS latest FROM login_attempts WHERE email = ? AND created_at > ?')
      .bind(email, since)
      .first<{ count: number; latest: string | null }>(),
  ]);
  const ipCount = ipRow?.count ?? 0;
  const emailCount = emailRow?.count ?? 0;
  if (ipCount < LOGIN_MAX_FAILURES && emailCount < LOGIN_MAX_FAILURES) {
    return { limited: false, retryAfterSeconds: 0 };
  }
  const latest = [ipRow?.latest, emailRow?.latest]
    .filter((value): value is string => Boolean(value))
    .sort()
    .pop();
  const latestMs = latest ? Date.parse(latest) : now;
  const retryAfterSeconds = Math.max(1, Math.ceil((latestMs + LOGIN_WINDOW_MS - now) / 1000));
  return { limited: true, retryAfterSeconds };
}

export async function recordLoginFailure(
  db: D1Database,
  input: { ip: string; email: string; now?: number },
): Promise<void> {
  const now = input.now ?? Date.now();
  await db
    .prepare('INSERT INTO login_attempts (id, ip, email, created_at) VALUES (?, ?, ?, ?)')
    .bind(newId(), input.ip, input.email.trim().toLowerCase(), new Date(now).toISOString())
    .run();
}

export async function clearLoginFailures(db: D1Database, input: { ip: string; email: string }): Promise<void> {
  await db
    .prepare('DELETE FROM login_attempts WHERE ip = ? OR email = ?')
    .bind(input.ip, input.email.trim().toLowerCase())
    .run();
}

export function clientIpFromHeaders(headers: Headers): string {
  // Cloudflare overwrites X-Forwarded-For with the true connecting client, so prefer it; fall back
  // to CF-Connecting-IP. (Tests set a distinct XFF to isolate rate-limit buckets.)
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0]!.trim().slice(0, 100);
  const cf = headers.get('cf-connecting-ip');
  if (cf) return cf.slice(0, 100);
  return 'local';
}

export { nowIso };
