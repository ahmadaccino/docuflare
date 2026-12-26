import type { Env } from './env';

const DEFAULT_APP_URL = 'https://docuflare.ahmad-096.workers.dev';

/** Public origin for absolute links: the triggering request's origin, else APP_URL, else the live app. */
export function publicOrigin(env: Pick<Env, 'APP_URL'>, requestOrigin?: string): string {
  return (requestOrigin || env.APP_URL || DEFAULT_APP_URL).replace(/\/+$/, '');
}

export function submissionUrl(origin: string, submissionId: string): string {
  return `${origin}/submissions/${submissionId}`;
}

export function templateEditUrl(origin: string, templateId: string): string {
  return `${origin}/templates/${templateId}/edit`;
}

export function signingUrl(origin: string, token: string): string {
  return `${origin}/sign/${token}`;
}

export function packetUrl(origin: string, packetId: string): string {
  return `${origin}/packets/${packetId}`;
}

export function packetSigningUrl(origin: string, token: string): string {
  return `${origin}/packet/${token}`;
}

/** Token-scoped download of the final signed PDF; needs no session or API token. */
export function signedDocumentUrl(origin: string, token: string): string {
  return `${origin}/api/sign/${token}/document/final`;
}
