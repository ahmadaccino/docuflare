import { logoSvg } from './logo';
import { svgIcon } from './icons';
import { t } from './i18n';

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch] ?? ch);
}

/** JSON safe inside a double-quoted HTML attribute (data-*). */
export function jsonAttr(value: unknown): string {
  return esc(JSON.stringify(value));
}

/** Upstream splits names on underscores and adds <wbr> opportunities. */
export function escWbr(value: string): string {
  return esc(value)
    .split(/(_)/)
    .map((part) => `${part}<wbr>`)
    .join('');
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const letters = parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '');
  return letters.join('') || '?';
}

function toDate(iso: string): Date {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
}

/** Rails `l(date, format: :short)` equivalent for English ("Dec 16"). */
export function formatShortDate(iso: string): string {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(toDate(iso));
}

/** Rails `l(date, format: :long)` equivalent ("December 16, 2026"). */
export function formatLongDate(iso: string): string {
  return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(
    toDate(iso),
  );
}

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(toDate(iso));
}

/** Upstream start_form/_docuseal_logo partial. */
export function docusealBanner(): string {
  return `<a href="/" class="flex justify-center items-center">
  <span class="mr-3">${logoSvg({ width: '50', height: '50' })}</span>
  <h1 class="text-5xl font-bold text-center">DocuFlare</h1>
</a>`;
}

/** Upstream shared/_powered_by partial (DocuSeal attribution required by LICENSE_ADDITIONAL_TERMS). */
export function poweredBy(linkPath = '/start'): string {
  return `<div class="text-center px-2">
  ${esc(t('powered_by'))}
  <a href="https://www.docuseal.com${esc(linkPath)}" class="underline">DocuSeal</a> - ${esc(t('open_source_documents_software'))}
</div>`;
}

export function arrowUpRightIcon(cls = 'w-4 h-4'): string {
  return svgIcon('external_link', cls);
}
