import type { PacketBadge, PacketStatus } from '../packets';
import { esc, formatShortDate, poweredBy } from './base';
import { svgIcon } from './icons';
import { t } from './i18n';
import { logoSvg } from './logo';

/** Tailwind offset matching the sticky progress bar's height, for elements that stick below it. */
export const PACKET_BAR_OFFSET = 'top-[76px]';

/**
 * Fades between documents where the browser supports it; elsewhere the page simply loads. Belongs in
 * <head>: browsers read the opt-in before the body is parsed.
 */
export const PACKET_HEAD =
  '<style>@media (prefers-reduced-motion: no-preference) { @view-transition { navigation: auto; } }</style>';

export interface PacketStepView {
  href: string;
  title: string;
  state: PacketStatus;
  current: boolean;
}

const STATE_LABELS: Record<PacketStatus, string> = {
  completed: t('completed'),
  declined: t('declined'),
  pending: t('pending'),
};

const STATE_BADGES: Record<PacketStatus, string> = {
  completed: 'badge-success',
  declined: 'badge-error',
  pending: 'badge-warning',
};

function stateBadge(state: PacketStatus): string {
  return `<span class="badge ${STATE_BADGES[state]} bg-opacity-50 uppercase text-xs font-semibold flex-shrink-0">${esc(STATE_LABELS[state])}</span>`;
}

function progressText(completed: number, total: number, declined = 0): string {
  return `${completed} of ${total} completed${declined > 0 ? `, ${declined} declined` : ''}`;
}

function progressBar(completed: number, total: number): string {
  return `<progress class="progress progress-neutral w-full" value="${completed}" max="${total}" aria-label="Documents completed"></progress>`;
}

function stepMarker(step: PacketStepView, index: number): string {
  if (step.state === 'completed') return svgIcon('circle_check', 'w-5 h-5 flex-shrink-0 stroke-success');
  if (step.state === 'declined') return svgIcon('x_circle', 'w-5 h-5 flex-shrink-0 stroke-error');
  return `<span class="w-5 h-5 flex-shrink-0 rounded-full border border-neutral flex items-center justify-center text-xs ${step.current ? 'bg-neutral text-white' : ''}" aria-hidden="true">${index + 1}</span>`;
}

/** Progress shown above every packet view. The bar sticks while signing; the document list scrolls away. */
export function packetHeader(input: { packetName: string; steps: PacketStepView[] }): string {
  const total = input.steps.length;
  const completed = input.steps.filter((step) => step.state === 'completed').length;
  const declined = input.steps.filter((step) => step.state === 'declined').length;
  const currentIndex = input.steps.findIndex((step) => step.current);
  const steps = input.steps
    .map(
      (step, index) => `<li class="max-w-full">
      <a href="${esc(step.href)}" data-packet-step="${step.state}" ${step.current ? 'aria-current="step"' : ''} class="flex items-center gap-2 border rounded-xl px-3 py-1.5 text-sm hover:border-neutral-700 ${step.current ? 'border-neutral-700 bg-base-200 font-semibold' : 'border-neutral-300'}">
        ${stepMarker(step, index)}
        <span class="min-w-0 break-words" dir="auto">${esc(step.title)}</span>
        <span class="sr-only">(${esc(STATE_LABELS[step.state])})</span>
      </a>
    </li>`,
    )
    .join('\n');
  return `<div id="packet_progress" class="sticky top-0 z-50 bg-base-100 px-2 md:-mx-[8px] h-[76px] flex flex-col justify-center">
  <div class="flex items-center justify-between gap-3">
    <div class="flex items-center gap-2 min-w-0">
      <span class="flex-shrink-0">${logoSvg({ width: '24', height: '24' })}</span>
      <p class="font-semibold truncate" dir="auto" title="${esc(input.packetName)}">${esc(input.packetName)}</p>
    </div>
    ${currentIndex >= 0 ? `<p id="packet_position" class="text-sm font-medium whitespace-nowrap">Document ${currentIndex + 1} of ${total}</p>` : ''}
  </div>
  <div class="flex items-center gap-3 mt-2">
    ${progressBar(completed, total)}
    <p id="packet_count" class="text-sm whitespace-nowrap">${progressText(completed, total, declined)}</p>
  </div>
</div>
<nav aria-label="${esc(t('documents'))}" class="px-2 md:-mx-[8px] mt-1 mb-4">
  <ol class="flex flex-wrap gap-2">
    ${steps}
  </ol>
</nav>`;
}

/** Shell for packet views without a signing form. */
export function packetMessagePage(input: { header: string; body: string }): string {
  return `<div class="mx-auto pb-12" style="max-width: 1000px">
  ${input.header}
  <div class="max-w-md mx-auto px-2 mt-8 mb-8 space-y-4">
    ${input.body}
  </div>
  ${poweredBy('/start')}
</div>`;
}

function downloadButton(href: string, title: string): string {
  return `<a href="${esc(href)}" class="btn btn-sm btn-neutral text-white" download aria-label="Download signed PDF: ${esc(title)}">
  ${svgIcon('download', 'w-5 h-5')}<span>Download signed PDF</span>
</a>`;
}

/** Below a finished or blocked document: its download, and the way on. */
export function packetStepActions(input: {
  title: string;
  downloadUrl: string | null;
  note?: string;
  refreshHref?: string;
  next: { href: string; label: string } | null;
}): string {
  return `${input.note ? `<p class="text-center text-base-content/70">${esc(input.note)}</p>` : ''}
<div class="flex flex-col items-center gap-3">
  ${input.downloadUrl ? downloadButton(input.downloadUrl, input.title) : ''}
  ${input.refreshHref ? `<a href="${esc(input.refreshHref)}" class="white-button">Check again</a>` : ''}
  ${input.next ? `<a href="${esc(input.next.href)}" class="base-button">${esc(input.next.label)}</a>` : ''}
</div>`;
}

export function packetSummaryBody(input: {
  documents: Array<{ title: string; state: PacketStatus; downloadUrl: string | null }>;
}): string {
  const declined = input.documents.some((document) => document.state === 'declined');
  const waiting = input.documents.some((document) => document.state === 'completed' && !document.downloadUrl);
  const heading = declined ? 'You have finished this packet' : 'All documents signed';
  const note = waiting
    ? 'Other signers still need to sign. Open this link again later to download the remaining signed PDFs.'
    : declined
      ? 'Declined documents were not signed.'
      : 'Download your signed copies below.';
  const rows = input.documents
    .map(
      (document) => `<li class="bg-base-200 rounded-xl p-4" data-packet-document="${document.state}">
      <div class="flex items-start justify-between gap-3">
        <p class="font-semibold min-w-0 break-words" dir="auto">${esc(document.title)}</p>
        ${stateBadge(document.state)}
      </div>
      ${document.downloadUrl ? `<div class="mt-3">${downloadButton(document.downloadUrl, document.title)}</div>` : ''}
      ${document.state === 'completed' && !document.downloadUrl ? '<p class="mt-2 text-sm opacity-70">Waiting for other signers</p>' : ''}
    </li>`,
    )
    .join('\n');
  return `<div class="text-center" id="packet_summary">
  <h1 class="text-2xl font-bold">${heading}</h1>
  <p class="mt-2 text-base-content/70">${note}</p>
</div>
<ul class="space-y-3">${rows}</ul>`;
}

/* ------------------------------------------------------------------ */
/* Dashboard                                                           */
/* ------------------------------------------------------------------ */

export function packetBadgeLink(badge: PacketBadge): string {
  return `<a href="/packets/${esc(badge.packetId)}" class="relative z-[1] w-fit max-w-full flex items-center gap-1 text-sm font-medium link">${svgIcon('files', 'w-4 h-4 flex-shrink-0')}<span class="min-w-0 break-words">Packet: ${esc(badge.name)}</span></a>`;
}

export function packetDetailBody(input: {
  name: string;
  status: PacketStatus;
  createdAt: string;
  completedDocuments: number;
  documents: Array<{ title: string; submissionId: string; status: PacketStatus; hasSignedPdf: boolean }>;
  signers: Array<{ name: string; email: string | null; role: string; status: PacketStatus; url: string; completed: number; total: number }>;
}): string {
  const documents = input.documents
    .map(
      (document, index) => `<li class="bg-base-200 rounded-2xl p-4 flex flex-col md:flex-row md:items-center gap-3 md:justify-between">
      <div class="flex items-center gap-3 min-w-0">
        <span class="flex-shrink-0 opacity-70">${index + 1}.</span>
        <a href="/submissions/${esc(document.submissionId)}" class="text-lg link min-w-0 break-words" dir="auto">${esc(document.title)}</a>
        ${stateBadge(document.status)}
      </div>
      ${document.hasSignedPdf ? downloadButton(`/api/submissions/${document.submissionId}/document`, document.title) : ''}
    </li>`,
    )
    .join('\n');
  const signers = input.signers
    .map(
      (signer) => `<li class="border border-base-300 rounded-2xl p-4 flex flex-col md:flex-row md:items-center gap-3 md:justify-between">
      <div class="min-w-0">
        <div class="flex items-center gap-2"><span class="text-lg min-w-0 break-words" dir="auto">${esc(signer.name)}</span>${stateBadge(signer.status)}</div>
        <p class="text-sm opacity-70 break-words">${esc([signer.role, signer.email].filter(Boolean).join(' · '))}</p>
        <p class="text-sm mt-1">${progressText(signer.completed, signer.total)}</p>
      </div>
      <button type="button" data-copy-value="${esc(signer.url)}" data-copied-text="${esc(t('copied'))}" class="btn btn-sm btn-neutral text-white">
        ${svgIcon('copy', 'w-5 h-5')}<span data-copy-label>Copy packet link</span>
      </button>
    </li>`,
    )
    .join('\n');
  return `<div class="mb-4"><a href="/submissions" class="flex items-center space-x-0.5 font-medium">${svgIcon('arrow_left', 'w-4 h-4 stroke-2')}<span>${esc(t('submissions'))}</span></a></div>
<div class="flex flex-wrap items-center gap-3">
  <h1 class="text-2xl md:text-3xl font-bold min-w-0 break-words" dir="auto">${esc(input.name)}</h1>
  ${stateBadge(input.status)}
</div>
<p class="text-sm opacity-70 mt-1">Packet sent ${esc(formatShortDate(input.createdAt))}</p>
<div class="flex items-center gap-3 my-4 max-w-md">
  ${progressBar(input.completedDocuments, input.documents.length)}
  <span class="text-sm whitespace-nowrap">${progressText(input.completedDocuments, input.documents.length)}</span>
</div>
<h2 class="text-xl font-semibold mt-6 mb-3">${esc(t('documents'))}</h2>
<ol class="space-y-3">${documents}</ol>
<h2 class="text-xl font-semibold mt-6 mb-3">Signers</h2>
<ul class="space-y-3">${signers}</ul>`;
}
