import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ZodError } from 'zod';
import type { Env } from './env';
import type { WaitUntil } from './webhooks';
import type { AuthUser } from '@shared/types';

export interface AppBindings {
  Bindings: Env;
  Variables: {
    user: AuthUser;
    csrfToken: string;
    /** Extra origins allowed in the response CSP's form-action (OAuth consent redirects). */
    formActionOrigins?: string[];
  };
}

export type AppContext = Context<AppBindings>;

export function fail(c: Context<AppBindings>, status: ContentfulStatusCode, error: string, message: string) {
  return c.json({ error, message }, status);
}

export function zodMessage(error: ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Invalid request';
  const path = issue.path.join('.');
  return path ? `${path}: ${issue.message}` : issue.message;
}

export function clientMeta(c: AppContext): { ip: string | null; userAgent: string | null } {
  const ip = c.req.header('cf-connecting-ip') ?? null;
  const userAgent = c.req.header('user-agent') ?? null;
  return { ip, userAgent };
}

/** Background-work hook for webhook deliveries; undefined outside a Workers request (unit tests). */
export function waitUntilOf(c: AppContext): WaitUntil | undefined {
  try {
    const ctx = c.executionCtx;
    return (promise: Promise<unknown>) => ctx.waitUntil(promise);
  } catch {
    return undefined;
  }
}
