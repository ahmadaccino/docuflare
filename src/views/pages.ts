import type {
  AuthUser,
  DocumentMeta,
  FieldValue,
  FieldValues,
  SubmissionDetail,
  TemplateDetail,
  TemplateField,
  TemplatePreferences,
} from '@shared/types';
import { esc, escWbr, formatDateTime, formatLongDate, formatShortDate, jsonAttr, poweredBy, docusealBanner } from './base';
import { svgIcon } from './icons';
import { t } from './i18n';
import { logoSvg } from './logo';
import { packetBadgeLink } from './packets';
import type { PacketBadge } from '../packets';

const ROLE_COLORS = [
  'bg-red-500',
  'bg-sky-500',
  'bg-emerald-500',
  'bg-yellow-300',
  'bg-purple-600',
  'bg-pink-500',
  'bg-cyan-500',
  'bg-orange-500',
  'bg-lime-500',
  'bg-indigo-500',
];

export function roleColor(index: number): string {
  return ROLE_COLORS[index % ROLE_COLORS.length] ?? ROLE_COLORS[0]!;
}

function submitterStatusLabel(status: string): string {
  if (status === 'pending') return t('awaiting');
  if (status === 'opened') return t('opened');
  if (status === 'completed') return t('completed');
  if (status === 'declined') return t('declined');
  return status;
}

function submitterBadgeClass(status: string): string {
  if (status === 'completed') return 'badge-success';
  if (status === 'opened') return 'badge-warning';
  if (status === 'declined') return 'badge-error';
  return 'badge-info';
}

function dateOrDash(iso: string | null | undefined): string {
  return iso ? formatShortDate(iso) : '—';
}

/* ------------------------------------------------------------------ */
/* Upstream shared partial equivalents                                 */
/* ------------------------------------------------------------------ */

/**
 * Upstream dashboard/_toggle_view.html.erb: the DaisyUI `tooltip` class lives on a wrapper
 * element, never on the `.btn` itself — `.tooltip` sets display:inline-block/block which would
 * override the button's inline-flex centering and shove the icon into the top-left corner.
 */
export function viewToggle(selected: 'templates' | 'submissions'): string {
  const templatesClass =
    selected === 'templates'
      ? 'btn btn-neutral !rounded-lg btn-square !p-0 hover:text-neutral-300 !btn-sm !h-8 !w-9 disabled:btn-neutral'
      : 'btn !border !rounded-lg btn-square !p-0 !btn-sm !h-8 !w-9 disabled:btn-neutral';
  const submissionsClass =
    selected === 'submissions'
      ? 'btn btn-neutral !rounded-lg btn-square !p-0 hover:text-neutral-300 !btn-sm !h-8 !w-9 disabled:btn-neutral'
      : 'btn !border !rounded-lg btn-square !p-0 !btn-sm !h-8 !w-9 disabled:btn-neutral';
  return `<div class="bg-base-200 px-1.5 rounded-xl py-1 whitespace-nowrap inline-flex items-center">
  <span class="tooltip tooltip-top tooltip-no-touch" data-tip="${esc(t('templates'))}">
    <a href="/" class="${templatesClass}" aria-label="${esc(t('templates'))}">${svgIcon('layout_grid', 'w-6 h-6 stroke-2')}</a>
  </span>
  <span class="tooltip tooltip-top tooltip-no-touch" data-tip="${esc(t('submissions'))}">
    <a href="/submissions" class="${submissionsClass}" aria-label="${esc(t('submissions'))}">${svgIcon('layout_list', 'w-6 h-6 stroke-2')}</a>
  </span>
</div>`;
}

function uploadFormHeader(): string {
  return `<form method="post" action="/templates_upload" enctype="multipart/form-data" class="inline-flex items-center gap-2">
  <input id="upload_template" name="files[]" class="hidden" type="file" accept="application/pdf,.pdf" multiple data-autosubmit>
  <label for="upload_template" id="templates_upload_button" class="btn btn-ghost text-base cursor-pointer">
    <span class="flex items-center justify-center space-x-2">
      ${svgIcon('upload', 'w-6 h-6 stroke-2')}
      <span class="hidden md:block">${esc(t('upload'))}</span>
    </span>
  </label>
  <label for="upload_template" class="white-button !border gap-2 cursor-pointer" aria-label="${esc(t('create'))}">
    ${svgIcon('plus', 'w-6 h-6 stroke-2')}
    <span class="hidden md:block">${esc(t('create'))}</span>
  </label>
</form>`;
}

function dropzoneForm(): string {
  return `<form method="post" action="/templates_upload" enctype="multipart/form-data" class="mt-8 block">
  <input id="file_dropzone_input" name="files[]" class="hidden" type="file" accept="application/pdf,.pdf" multiple data-autosubmit>
  <label for="file_dropzone_input" class="w-full block h-52 relative hover:bg-base-200/30 rounded-xl border-2 border-base-300 border-dashed cursor-pointer">
    <div class="absolute top-0 right-0 left-0 bottom-0 flex items-center justify-center p-2 pointer-events-none">
      <div class="flex flex-col items-center text-center">
        <span class="flex flex-col items-center mb-5">
          <span>${svgIcon('cloud_upload', 'w-10 h-10')}</span>
          <div class="font-medium mb-1">${esc(t('upload_a_new_document'))}</div>
          <div class="text-sm">
            <span class="md:hidden">${esc(t('click_to_upload'))}</span>
            <span class="hidden md:inline">${esc(t('click_to_upload_or_drag_and_drop_html'))}</span>
          </div>
        </span>
      </div>
    </div>
  </label>
</form>`;
}

function searchInput(opts: { action: string; q: string; hidden?: Record<string, string> }): string {
  const hidden = Object.entries(opts.hidden ?? {})
    .map(([name, value]) => `<input type="hidden" name="${esc(name)}" value="${esc(value)}">`)
    .join('');
  return `<form method="get" action="${esc(opts.action)}" class="relative w-full md:w-64">
  ${hidden}
  <input type="search" name="q" value="${esc(opts.q)}" placeholder="${esc(t('search'))}" aria-label="${esc(t('search'))}" class="base-input !pl-9">
  <span class="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none">${svgIcon('search', 'w-4 h-4 opacity-60')}</span>
</form>`;
}

/* ------------------------------------------------------------------ */
/* Auth pages                                                          */
/* ------------------------------------------------------------------ */

export function loginBody(email = '', redirect: string | null = null): string {
  return `<div class="max-w-lg mx-auto px-2">
  <h1 class="text-4xl font-bold text-center mt-8">${esc(t('sign_in'))}</h1>
  <form method="post" action="/login" class="space-y-6 mt-8">${redirect ? `<input type="hidden" name="redirect" value="${esc(redirect)}">` : ''}
    <div class="space-y-2" dir="auto">
      <div class="form-control">
        <label for="user_email" class="label">${esc(t('email'))}</label>
        <input type="email" name="email" id="user_email" value="${esc(email)}" autofocus autocomplete="email" class="base-input">
      </div>
      <div class="form-control">
        <label for="user_password" class="label">${esc(t('password'))}</label>
        <input type="password" name="password" id="user_password" autocomplete="current-password" class="base-input">
      </div>
    </div>
    <div class="form-control">
      <button type="submit" class="base-button">${esc(t('sign_in'))}</button>
    </div>
  </form>
</div>`;
}

/** OAuth consent screen: an MCP client asks the signed-in user to authorize access. */
export function oauthConsentBody(input: {
  clientName: string;
  redirectTarget: string;
  email: string;
  hidden: Record<string, string>;
  scopeLabel: string;
}): string {
  const hiddenFields = Object.entries(input.hidden)
    .map(([name, value]) => `<input type="hidden" name="${esc(name)}" value="${esc(value)}">`)
    .join('\n        ');
  return `<div class="max-w-lg mx-auto px-2 mt-10">
  <div class="card bg-base-200">
    <div class="card-body p-6 md:p-8 space-y-5">
      <div class="flex items-center space-x-3">
        ${logoSvg()}
        <span class="text-2xl font-bold">DocuFlare</span>
      </div>
      <h1 class="text-3xl font-bold">Authorize ${esc(input.clientName)}?</h1>
      <p class="opacity-80"><strong>${esc(input.clientName)}</strong> wants to access your DocuFlare account through the MCP server.</p>
      <div class="rounded-2xl bg-base-100 p-4 space-y-3 text-sm">
        <div class="flex justify-between gap-4">
          <span class="opacity-70">Signed in as</span>
          <span class="font-medium break-all text-right">${esc(input.email)}</span>
        </div>
        <div class="flex justify-between gap-4">
          <span class="opacity-70">Returns to</span>
          <span class="font-medium break-all text-right font-mono">${esc(input.redirectTarget)}</span>
        </div>
        <div class="flex justify-between gap-4">
          <span class="opacity-70">Access</span>
          <span class="font-medium text-right">${esc(input.scopeLabel)}</span>
        </div>
      </div>
      <p class="text-sm opacity-70">Only approve if you started this from ${esc(input.clientName)} and expect it to connect to DocuFlare.</p>
      <form method="post" action="/oauth/authorize">
        ${hiddenFields}
        <div class="flex flex-col-reverse md:flex-row md:justify-end gap-3 mt-2">
          <button type="submit" name="decision" value="deny" class="white-button justify-center">Deny</button>
          <button type="submit" name="decision" value="approve" class="base-button justify-center">Approve</button>
        </div>
      </form>
    </div>
  </div>
</div>`;
}

export function setupBody(): string {
  return `<div class="max-w-xl mx-auto px-2">
  <h1 class="flex text-4xl font-bold items-center justify-center my-8 space-x-2">
    <span>${esc(t('initial_setup'))}</span>
    ${svgIcon('waving_hand', 'h-10 w-10')}
  </h1>
  <form method="post" action="/setup" class="space-y-6">
    <div class="space-y-2">
      <div class="grid gap-2 md:grid-cols-2 md:gap-4">
        <div class="form-control">
          <label for="user_first_name" class="label">${esc(t('first_name'))}</label>
          <input required type="text" name="first_name" id="user_first_name" autocomplete="given-name" class="base-input">
        </div>
        <div class="form-control">
          <label for="user_last_name" class="label">${esc(t('last_name'))}</label>
          <input required type="text" name="last_name" id="user_last_name" autocomplete="family-name" class="base-input">
        </div>
      </div>
      <div class="form-control">
        <label for="user_email" class="label">${esc(t('email'))}</label>
        <input required type="email" name="email" id="user_email" autocomplete="email" class="base-input">
      </div>
      <div class="form-control">
        <label for="account_name" class="label">${esc(t('company_name'))}</label>
        <input type="text" name="company_name" id="account_name" autocomplete="organization" class="base-input">
      </div>
      <div class="form-control">
        <label for="user_password" class="label">${esc(t('password'))}</label>
        <input required type="password" name="password" id="user_password" autocomplete="new-password" placeholder="************" class="base-input w-full pr-10">
      </div>
    </div>
    <div class="form-control">
      <button type="submit" class="base-button">${esc(t('initial_setup'))}</button>
    </div>
  </form>
  <p class="text-center text-sm mt-6 opacity-70">The first account created becomes the owner. Sign-up is locked afterwards.</p>
</div>`;
}

/* ------------------------------------------------------------------ */
/* Templates dashboard                                                 */
/* ------------------------------------------------------------------ */

export interface TemplateCardView {
  id: string;
  name: string;
  createdAt: string;
  authorName: string;
  archivedAt?: string | null;
  submissionCount?: number;
}

function templateCardActions(template: TemplateCardView): string {
  const archived = Boolean(template.archivedAt);
  const edit = archived
    ? `<span class="tooltip tooltip-left tooltip-no-touch" data-tip="${esc(t('restore'))}">
    <form method="post" action="/templates/${esc(template.id)}/restore" class="inline-flex">
      <button type="submit" class="btn btn-xs hover:btn-outline bg-base-200 btn-circle" aria-label="${esc(t('restore'))}">${svgIcon('rotate', 'w-4 h-4')}</button>
    </form>
  </span>`
    : `<span class="tooltip tooltip-left tooltip-no-touch" data-tip="${esc(t('edit'))}">
    <a href="/templates/${esc(template.id)}/edit" class="btn btn-xs hover:btn-outline bg-base-200 btn-circle" aria-label="${esc(t('edit'))}">${svgIcon('pencil', 'w-4 h-4')}</a>
  </span>
  <span class="tooltip tooltip-left tooltip-no-touch" data-tip="${esc(t('send'))}">
    <a href="/templates/${esc(template.id)}/submissions/new" class="btn btn-xs hover:btn-outline bg-base-200 btn-circle" aria-label="${esc(t('send'))}">${svgIcon('send', 'w-4 h-4')}</a>
  </span>`;
  const clone = `<span class="tooltip tooltip-left tooltip-no-touch" data-tip="${esc(t('clone'))}">
    <form method="post" action="/templates/${esc(template.id)}/clone" class="inline-flex">
      <button type="submit" class="btn btn-xs hover:btn-outline bg-base-200 btn-circle" aria-label="${esc(t('clone'))}">${svgIcon('copy', 'w-4 h-4')}</button>
    </form>
  </span>`;
  const archive = archived
    ? `<span class="tooltip tooltip-left tooltip-no-touch" data-tip="${esc(t('delete'))}">
    <form method="post" action="/templates/${esc(template.id)}/delete" class="inline-flex" data-confirm="${esc(t('template_deletion_is_irreversible_and_will_permanently_remove_all_associated_signed_documents_with_it_are_you_sure_'))}">
      <button type="submit" class="btn btn-xs hover:btn-outline bg-base-200 btn-circle" aria-label="${esc(t('delete'))}">${svgIcon('trash', 'w-4 h-4')}</button>
    </form>
  </span>`
    : `<span class="tooltip tooltip-left tooltip-no-touch" data-tip="${esc(t('archive'))}">
    <form method="post" action="/templates/${esc(template.id)}/archive" class="inline-flex">
      <button type="submit" class="btn btn-xs hover:btn-outline bg-base-200 btn-circle" aria-label="${esc(t('archive'))}">${svgIcon('archive', 'w-4 h-4')}</button>
    </form>
  </span>`;
  return `${edit}${clone}${archive}`;
}

export function templatesDashboardBody(input: {
  templates: TemplateCardView[];
  q?: string;
  archived?: boolean;
  hasArchived?: boolean;
}): string {
  const cards = input.templates
    .map(
      (template) => `<div class="h-36 relative group min-w-0">
  <a href="/templates/${esc(template.id)}/edit" class="flex h-full flex-col justify-between rounded-2xl pt-6 px-7 w-full bg-base-200 before:border-2 before:border-base-300 before:border-dashed before:absolute before:left-0 before:right-0 before:top-0 before:bottom-0 before:hidden before:rounded-2xl">
    <div class="text-xl font-semibold" style="line-height: 1.6rem; overflow: hidden; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;">${escWbr(template.name)}</div>
    <div class="pb-6 pt-1 space-y-1">
      <p class="flex items-center space-x-1 text-xs text-base-content/60">
        ${svgIcon('user', 'w-4 h-4')}
        <span>${esc(template.authorName)}</span>
      </p>
      <p class="flex text-xs text-base-content/60">
        <span class="flex items-center space-x-1 w-1/2 md:w-2/3 lg:w-1/2 whitespace-nowrap">
          ${svgIcon('calendar', 'w-4 h-4 flex-shrink-0')}
          <span>${esc(formatShortDate(template.createdAt))}</span>
        </span>
      </p>
    </div>
  </a>
  <div class="absolute top-0 bottom-0 w-0 items-center hidden md:group-hover:flex" style="right: 37px">
    <div class="space-y-1">
      ${templateCardActions(template)}
    </div>
  </div>
  <div class="absolute bottom-3 right-3 flex space-x-1 md:hidden">
    ${templateCardActions(template)}
  </div>
</div>`,
    )
    .join('\n');

  const body = `<div class="group/header flex flex-wrap gap-2 justify-between items-center w-full mb-4">
  <div class="flex items-center flex-grow min-w-0">
    <div class="mr-2">${viewToggle('templates')}</div>
    <h1 class="text-2xl truncate md:text-3xl sm:text-4xl font-bold md:block">${input.archived ? esc(t('archived')) : t('document_templates_html')}</h1>
  </div>
  <div class="flex space-x-2 items-center">
    ${searchInput({ action: input.archived ? '/templates/archived' : '/', q: input.q ?? '' })}
    ${uploadFormHeader()}
  </div>
</div>
${
    input.archived
      ? `<div class="mb-4"><a href="/" class="flex items-center space-x-0.5 font-medium">${svgIcon('arrow_left', 'w-4 h-4 stroke-2')}<span>${esc(t('back'))}</span></a></div>`
      : ''
  }
${input.templates.length > 0 ? `<div class="grid gap-4 md:grid-cols-3">${cards}</div>` : ''}
${input.templates.length === 0 ? (input.q ? `<div class="text-center mt-16 text-2xl font-semibold">${esc(t('templates_not_found'))}</div>` : input.archived ? `<div class="text-center mt-16 text-2xl font-semibold">${esc(t('templates_not_found'))}</div>` : dropzoneForm()) : ''}
${
    !input.archived && input.hasArchived
      ? `<div class="mt-4"><a href="/templates/archived" class="link text-sm">${esc(t('view_archived'))}</a></div>`
      : ''
  }`;
  return body;
}

/* ------------------------------------------------------------------ */
/* Submissions dashboard                                               */
/* ------------------------------------------------------------------ */

export interface SubmissionCardSubmitter {
  id: string;
  roleName: string;
  name: string;
  email: string | null;
  status: string;
  token: string;
  openedAt: string | null;
  completedAt: string | null;
  declinedAt?: string | null;
  declineReason?: string | null;
}

export interface SubmissionCardView {
  id: string;
  templateId: string;
  templateName: string;
  name: string;
  status: 'pending' | 'completed' | 'declined';
  createdAt: string;
  submitters: SubmissionCardSubmitter[];
  ownerName: string;
  archivedAt?: string | null;
  declinedAt?: string | null;
  declineReason?: string | null;
  packet?: PacketBadge | null;
}

function downloadLinkButton(href: string, extraClass = ''): string {
  return `<a href="${esc(href)}" class="btn btn-sm max-sm:text-[13px] btn-neutral text-white w-full md:w-36 ${extraClass}" download>
  <span class="flex items-center justify-center space-x-1 md:space-x-2">
    ${svgIcon('download', 'w-5 h-5 max-sm:w-4 max-sm:h-4 stroke-2')}
    <span class="inline">${esc(t('download'))}</span>
  </span>
</a>`;
}

function copyLinkButton(url: string, extraClass = ''): string {
  return `<button type="button" data-copy-value="${esc(url)}" data-copied-text="${esc(t('copied'))}" class="btn btn-sm max-sm:text-[13px] btn-neutral text-white md:w-36 flex ${extraClass}">
  <span class="flex items-center justify-center space-x-1 md:space-x-2">
    ${svgIcon('copy', 'w-5 h-5 max-sm:w-4 max-sm:h-4 text-white')}
    <span class="inline" data-copy-label>${esc(t('copy_link'))}</span>
  </span>
</button>`;
}

function archiveSubmissionButton(card: SubmissionCardView): string {
  if (card.archivedAt) {
    return `<form method="post" action="/submissions/${esc(card.id)}/restore" class="inline-flex">
    <button type="submit" class="btn btn-outline btn-sm w-full md:w-fit" aria-label="${esc(t('unarchive'))}" title="${esc(t('unarchive'))}">${svgIcon('rotate', 'w-6 h-6')}</button>
  </form>
  <form method="post" action="/submissions/${esc(card.id)}/delete" class="inline-flex" data-confirm="${esc(t('submission_deletion_is_irreversible_and_will_permanently_remove_all_associated_signed_documents_with_it_are_you_sure_'))}">
    <button type="submit" class="btn btn-outline btn-sm w-full md:w-fit" aria-label="${esc(t('delete'))}" title="${esc(t('delete'))}">${svgIcon('trash', 'w-6 h-6')}</button>
  </form>`;
  }
  return `<form method="post" action="/submissions/${esc(card.id)}/archive" class="inline-flex">
    <button type="submit" class="btn btn-outline btn-sm w-full md:w-fit" aria-label="${esc(t('archive'))}" title="${esc(t('archive'))}">${svgIcon('archive', 'w-6 h-6')}</button>
  </form>`;
}

function submissionCard(card: SubmissionCardView, origin: string): string {
  const submitters = card.submitters;
  const single = submitters.length === 1;
  const isCompleted = card.status === 'completed';
  const isDeclined = card.status === 'declined';
  const declineReason =
    card.declineReason ?? submitters.find((submitter) => submitter.declineReason)?.declineReason ?? '';
  const latest = submitters
    .filter((s) => s.completedAt)
    .sort((a, b) => (a.completedAt! < b.completedAt! ? 1 : -1))[0];

  const packetLink = card.packet ? `<div class="mb-2">${packetBadgeLink(card.packet)}</div>` : '';

  const templateBlock = `<a href="/templates/${esc(card.templateId)}/edit" class="px-5 lg:pr-3 py-3 lg:pb-4 group lg:rounded-l-2xl lg:rounded-tr-none rounded-t-2xl flex lg:flex-col justify-between lg:w-52 w-full flex-shrink-0 bg-base-300/60 space-x-2 lg:space-x-0">
  <div>
    <div class="font-medium items-start w-full group-hover:link text-sm flex space-x-1">
      ${svgIcon('file_text', 'w-4 h-4 mt-0.5 flex-shrink-0')}
      <span style="overflow: hidden; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;">${escWbr(card.templateName)}</span>
    </div>
  </div>
  <div class="flex-shrink-0 lg:mt-2 max-w-[50%] lg:max-w-full">
    <div class="flex text-xs flex-col text-base-content/60 space-y-0.5">
      <span class="flex items-center space-x-1">${svgIcon('user', 'w-4 h-4 flex-shrink-0')}<span class="truncate">${esc(card.ownerName)}</span></span>
      <span class="flex items-center space-x-1">${svgIcon('calendar', 'w-4 h-4 flex-shrink-0')}<span>${esc(formatShortDate(card.createdAt))}</span></span>
    </div>
  </div>
</a>`;

  if (single) {
    const submitter = submitters[0]!;
    const action = submitter.completedAt
      ? `<div class="flex-1 min-w-0 md:flex-none"><div class="w-full md:w-fit">${downloadLinkButton(`/api/submissions/${card.id}/document`)}</div></div>`
      : card.archivedAt || submitter.status === 'declined' || isDeclined
        ? ''
        : `<div class="flex-1 min-w-0 md:flex-none">${copyLinkButton(`${origin}/sign/${submitter.token}`)}</div>`;
    return `<div class="bg-base-200 rounded-2xl flex flex-col lg:flex-row">
  ${templateBlock}
  <div class="w-full min-w-0 flex flex-col md:flex-row space-y-4 md:space-y-0 md:justify-between px-5 md:px-6 pb-5 md:items-center pt-5 relative cursor-pointer">
    <div class="min-w-0">
      ${packetLink}
      <div class="flex items-center space-x-4">
        <span class="flex flex-col md:flex-row md:items-center gap-3 min-w-0">
          <a href="/submissions/${esc(card.id)}" class="flex z-[1]">
            <span class="badge ${submitterBadgeClass(submitter.status)} md:w-32 badge-lg bg-opacity-50 uppercase text-sm max-sm:text-[13px] font-semibold tooltip tooltip-no-touch" data-tip="${esc(dateOrDash(submitter.completedAt ?? submitter.openedAt ?? card.createdAt))}">${esc(submitterStatusLabel(submitter.status))}</span>
          </a>
          <span class="flex items-center z-[1] min-w-0">
            <a href="/submissions/${esc(card.id)}" class="text-lg truncate peer">${esc(submitter.name || submitter.email || '')}</a>
          </span>
        </span>
      </div>
      ${declineReason ? `<div class="mt-1 text-sm opacity-80 break-words"><span class="font-medium">${esc(t('decline_reason'))}:</span> <span class="whitespace-pre-wrap">${esc(declineReason)}</span></div>` : ''}
    </div>
    <div class="flex space-x-2 items-center z-[1]">
      ${action}
      <div class="flex-1 min-w-0 md:flex-none z-[1]">
        <a href="/submissions/${esc(card.id)}" class="btn btn-outline btn-sm max-sm:text-[13px] w-full md:w-24">${esc(t('view'))}</a>
      </div>
      <div class="flex space-x-1 items-center z-[1]">${archiveSubmissionButton(card)}</div>
    </div>
    <a href="/submissions/${esc(card.id)}" class="top-0 bottom-0 left-0 right-0 absolute" aria-label="${esc(card.name)}"></a>
  </div>
</div>`;
  }

  const rows = submitters
    .map(
      (submitter) => `<div class="relative flex justify-between items-center space-x-3">
  <span class="flex items-center gap-2 min-w-0">
    ${
      !isCompleted
        ? `<a href="/submissions/${esc(card.id)}" class="z-[1] tooltip tooltip-no-touch flex shrink-0" data-tip="${esc(dateOrDash(submitter.completedAt ?? submitter.openedAt ?? card.createdAt))}">
      <span class="badge max-md:w-6 max-md:h-6 max-md:p-0 md:w-24 ${submitterBadgeClass(submitter.status)} bg-opacity-50 uppercase text-xs font-semibold">
        ${svgIcon(submitter.status === 'completed' ? 'circle_check' : 'clock', 'w-4 h-4 md:hidden')}
        <span class="hidden md:inline">${esc(submitterStatusLabel(submitter.status))}</span>
      </span>
    </a>`
        : ''
    }
    <span class="flex items-center z-[1] min-w-0">
      <a href="/submissions/${esc(card.id)}" class="text-lg truncate peer">${esc(submitter.name || submitter.email || '')}</a>
    </span>
  </span>
</div>`,
    )
    .join('');

  return `<div class="bg-base-200 rounded-2xl flex flex-col lg:flex-row">
  ${templateBlock}
  <div class="w-full min-w-0 flex flex-col md:flex-row space-y-4 md:space-y-0 md:justify-between px-5 md:px-6 pb-5 md:items-center pt-5 relative cursor-pointer">
    <div class="space-y-1 w-full min-w-0 md:mr-2">
      ${packetLink}
      <div class="flex flex-col md:flex-row md:items-center gap-3">
        ${
          isCompleted
            ? `<a href="/submissions/${esc(card.id)}" class="z-[1] tooltip tooltip-no-touch flex" data-tip="${esc(dateOrDash(latest?.completedAt ?? card.createdAt))}">
          <span class="badge ${submitterBadgeClass('completed')} md:w-32 bg-opacity-50 badge-lg uppercase text-sm max-sm:text-[13px] font-semibold">${esc(t('completed'))}</span>
        </a>`
            : isDeclined
              ? `<a href="/submissions/${esc(card.id)}" class="z-[1] tooltip tooltip-no-touch flex" data-tip="${esc(dateOrDash(card.declinedAt ?? card.createdAt))}">
          <span class="badge badge-error md:w-32 bg-opacity-50 badge-lg uppercase text-sm max-sm:text-[13px] font-semibold">${esc(t('declined'))}</span>
        </a>`
              : ''
        }
        <div class="w-full min-w-0 ${isCompleted || isDeclined ? 'space-y-1' : 'space-y-4'} md:space-y-0">${rows}</div>
      </div>
      ${declineReason ? `<div class="mt-1 text-sm opacity-80 break-words"><span class="font-medium">${esc(t('decline_reason'))}:</span> <span class="whitespace-pre-wrap">${esc(declineReason)}</span></div>` : ''}
    </div>
    <div class="flex space-x-2 items-center z-[1]">
      ${isCompleted ? `<div class="flex-1 min-w-0 md:flex-none"><div class="w-full md:w-fit">${downloadLinkButton(`/api/submissions/${card.id}/document`, 'z-[1]')}</div></div>` : ''}
      <div class="flex-1 min-w-0 md:flex-none z-[1]">
        <a href="/submissions/${esc(card.id)}" class="btn btn-outline btn-sm max-sm:text-[13px] w-full md:w-24">${esc(t('view'))}</a>
      </div>
      <div class="flex space-x-1 items-center z-[1]">${archiveSubmissionButton(card)}</div>
    </div>
    <a href="/submissions/${esc(card.id)}" class="top-0 bottom-0 left-0 right-0 absolute" aria-label="${esc(card.name)}"></a>
  </div>
</div>`;
}

export function submissionsListBody(input: {
  submissions: SubmissionCardView[];
  statusFilter: string;
  origin: string;
  q?: string;
  counts?: { all: number; pending: number; completed: number; declined: number };
  archived?: boolean;
}): string {
  const tabs: Array<{ key: string; label: string; icon: string; count?: number }> = [
    { key: '', label: t('all'), icon: 'list', count: input.counts?.all },
    { key: 'pending', label: t('pending'), icon: 'clock', count: input.counts?.pending },
    { key: 'completed', label: t('completed'), icon: 'circle_check', count: input.counts?.completed },
    { key: 'declined', label: t('declined'), icon: 'x_circle', count: input.counts?.declined },
  ];
  const tabHref = (key: string) => {
    const params = new URLSearchParams();
    if (input.archived) params.set('archived', '1');
    if (key) params.set('status', key);
    if (input.q) params.set('q', input.q);
    const qs = params.toString();
    return `/submissions${qs ? `?${qs}` : ''}`;
  };
  const tabsHtml = `<div class="flex items-center flex-col md:flex-row md:flex-wrap gap-2 mb-4">
  <div class="grid grid-cols-2 gap-2 w-full md:flex md:items-end md:w-fit">
    ${tabs
      .map(
        (tab) => `<a href="${esc(tabHref(tab.key))}" class="${input.statusFilter === tab.key ? 'border-neutral-700' : 'border-neutral-300'} flex h-10 px-2 py-1 text-sm md:text-lg items-center justify-center md:justify-between gap-1 border text-center text-neutral font-semibold rounded-xl min-w-0 md:flex-none md:w-48 hover:border-neutral-700">
      <div class="flex items-center space-x-1 min-w-0"><span class="hidden md:inline-flex">${svgIcon(tab.icon, 'w-5 h-5 flex-shrink-0')}</span><span class="font-normal whitespace-nowrap">${esc(tab.label)}</span></div>
      <div class="badge badge-neutral badge-outline font-medium ml-1 flex-shrink-0">${esc(tab.count ?? 0)}</div>
    </a>`,
      )
      .join('')}
  </div>
  <div class="flex items-center md:items-end gap-2 w-full md:w-fit">
    ${searchInput({ action: '/submissions', q: input.q ?? '', hidden: input.archived ? { archived: '1' } : {} })}
  </div>
</div>`;

  const cards = input.submissions.map((submission) => submissionCard(submission, input.origin)).join('\n');
  return `<div class="group/header flex flex-wrap gap-2 justify-between items-center w-full mb-4">
  <div class="flex items-center flex-grow min-w-0">
    <div class="mr-2 flex-none">${viewToggle('submissions')}</div>
    <h1 class="text-xl sm:text-2xl md:text-3xl font-bold min-w-0 break-words md:truncate">${input.archived ? esc(t('archived_submissions')) : esc(t('submissions'))}</h1>
  </div>
  <div class="flex space-x-2 items-center">${uploadFormHeader()}</div>
</div>
${tabsHtml}
${
    input.archived
      ? `<div class="mb-4"><a href="/submissions" class="flex items-center space-x-0.5 font-medium">${svgIcon('arrow_left', 'w-4 h-4 stroke-2')}<span>${esc(t('back'))}</span></a></div>`
      : ''
  }
${
    input.submissions.length > 0
      ? `<div class="space-y-4">${cards}</div>`
      : `<div class="text-center"><div class="mt-16 text-3xl font-semibold">${
          input.q || input.statusFilter || input.archived ? esc(t('submissions_not_found')) : esc(t('no_submissions_yet'))
        }</div></div>${!input.statusFilter && !input.q && !input.archived ? `<p class="text-center mt-3 opacity-70">Upload a document template and send it to a signer to create a submission.</p>` : ''}`
  }`;
}

/* ------------------------------------------------------------------ */
/* Submissions (send) page                                             */
/* ------------------------------------------------------------------ */

function partyRows(roles: TemplateDetail['submitters'], fieldPrefix: string, idPrefix: string): string {
  return roles
    .map(
      (role, index) => `<div class="border border-base-300 rounded-2xl p-4 space-y-3">
  <div class="flex items-center space-x-2">
    <span class="mx-1 w-3 h-3 shrink-0 rounded-full ${roleColor(index)}"></span>
    <span class="text-lg font-medium" dir="auto">${esc(role.role || `Signer ${index + 1}`)}</span>
  </div>
  <div class="form-control">
    <label for="${idPrefix}signer_name_${index}" class="label">${esc(t('name'))}</label>
    <input required type="text" name="${fieldPrefix}signers[${index}][name]" id="${idPrefix}signer_name_${index}" autocomplete="off" class="base-input" placeholder="${esc(role.role || 'Signer')}">
  </div>
  <div class="form-control">
    <label for="${idPrefix}signer_email_${index}" class="label">${esc(t('email'))}</label>
    <input type="email" name="${fieldPrefix}signers[${index}][email]" id="${idPrefix}signer_email_${index}" autocomplete="off" class="base-input" placeholder="name@example.com">
  </div>
</div>`,
    )
    .join('\n');
}

export function sendSubmissionBody(input: {
  template: TemplateDetail;
  preferences?: TemplatePreferences;
  values?: { message?: string; subject?: string; signingOrder?: string };
  emailConfigured?: boolean;
}): string {
  const roles = input.template.submitters;
  const prefs = input.preferences ?? input.template.preferences ?? {};
  const order = input.values?.signingOrder ?? prefs.signingOrder ?? 'any';
  const roleRows = partyRows(roles, '', '');
  const extraTemplate = partyRows(roles, 'extra[__GROUP__]', 'extra___GROUP___').replaceAll('__GROUP__', '__GROUP__');

  return `<div class="max-w-2xl mx-auto px-2">
  <h1 class="text-4xl font-bold text-center mt-8 mb-2">${esc(t('add_new_recipients'))}</h1>
  <p class="text-center opacity-70 mb-8">${esc(input.template.name)}</p>
  <form method="post" action="/templates/${esc(input.template.id)}/submissions" class="space-y-6" data-submission-form>
    <div class="space-y-4" data-submission-group>
      ${roleRows}
    </div>
    <div id="extra_submission_groups" class="space-y-4"></div>
    <template id="submission_group_template">
      <div class="space-y-4 border-t border-base-300 pt-4">
        <div class="flex items-center justify-between">
          <span class="text-lg font-semibold">${esc(t('add_new_recipients'))} #__GROUP_PLUS_ONE__</span>
          <button type="button" class="btn btn-ghost btn-sm" data-remove-submission-group>${esc(t('remove'))}</button>
        </div>
        ${extraTemplate}
      </div>
    </template>
    <div class="flex flex-col md:flex-row gap-2">
      <button type="button" class="white-button !border justify-center" data-add-submission-group>${svgIcon('plus', 'w-5 h-5')}<span>${esc(t('add_new'))}</span></button>
    </div>
    <div class="form-control">
      <label for="signing_order" class="label">${esc(t('preserve_order'))}</label>
      <select name="signing_order" id="signing_order" class="base-select">
        <option value="any" ${order !== 'preserved' ? 'selected' : ''}>${esc(t('none'))}</option>
        <option value="preserved" ${order === 'preserved' ? 'selected' : ''}>${esc(t('preserve_order'))}</option>
      </select>
      <p class="text-sm opacity-70 mt-1">${esc(t('when_checked_notifications_will_be_sent_to_the_second_party_once_the_form_is_completed_by_the_previous_party_uncheck_this_option_to_send_notifications_to_all_parties_simultaneously_right_away'))}</p>
    </div>
    <div class="collapse collapse-arrow border border-base-300">
      <input type="checkbox">
      <div class="collapse-title text-lg font-medium">${esc(t('edit_message'))}</div>
      <div class="collapse-content space-y-3">
        <div class="form-control">
          <label for="send_subject" class="label">${esc(t('subject'))}</label>
          <input type="text" name="subject" id="send_subject" value="${esc(input.values?.subject ?? '')}" class="base-input" placeholder="${esc(`Please sign: ${input.template.name}`)}">
        </div>
        <div class="form-control">
          <label for="send_message" class="label">${esc(t('body'))}</label>
          <textarea name="message" id="send_message" rows="4" class="base-input" placeholder="${esc(prefs.message ?? '')}">${esc(input.values?.message ?? '')}</textarea>
        </div>
      </div>
    </div>
    <div class="form-control">
      <label class="label cursor-pointer justify-start gap-2">
        <input type="checkbox" name="send_email" value="1" class="base-checkbox" ${input.emailConfigured ? 'checked' : 'disabled'}>
        <span>${esc(t('send_emails'))}</span>
      </label>
      ${
        input.emailConfigured
          ? `<p class="text-sm opacity-70 mt-1">Invitation emails with the signing link are sent automatically using the configured provider.</p>`
          : `<p class="text-sm opacity-70 mt-1">Email is not configured yet — signing links can be copied from the submission page. <a href="/settings/email" class="link">Configure email settings</a></p>`
      }
    </div>
    <div class="form-control">
      <button type="submit" class="base-button">${esc(t('send'))}</button>
    </div>
  </form>
</div>`;
}

/* ------------------------------------------------------------------ */
/* Submission detail page                                              */
/* ------------------------------------------------------------------ */

function fieldValueText(field: TemplateField, value: FieldValue | undefined): string {
  if (!value) return '';
  if (field.type === 'checkbox') return value.checked ? '✓' : '';
  if (field.type === 'signature' || field.type === 'initials') return '';
  if (field.type === 'multiple') return (value.selections ?? []).join(', ');
  if (field.type === 'image' || field.type === 'stamp' || field.type === 'file') {
    return (value.attachments ?? []).map((item) => item.filename).join(', ');
  }
  return value.text ?? '';
}

function hasFieldValue(field: TemplateField, value: FieldValue | undefined): boolean {
  if (!value) return false;
  if (field.type === 'signature' || field.type === 'initials') return Boolean(value.imageDataUrl);
  if (field.type === 'checkbox') return value.checked === true;
  if (field.type === 'multiple') return (value.selections ?? []).length > 0;
  if (field.type === 'image' || field.type === 'stamp' || field.type === 'file') {
    return (value.attachments ?? []).length > 0;
  }
  return Boolean(value.text && value.text.trim());
}

function attachmentUrl(attachmentId: string, submitterTokenByAttachment: Map<string, string>): string | null {
  const token = submitterTokenByAttachment.get(attachmentId);
  return token ? `/api/sign/${encodeURIComponent(token)}/attachments/${encodeURIComponent(attachmentId)}` : null;
}

function fieldValueCard(
  field: TemplateField,
  value: FieldValue | undefined,
  submitterTokenByAttachment: Map<string, string>,
): string {
  if (!hasFieldValue(field, value)) return '';
  const label = esc(field.name || field.type);
  if (field.type === 'signature' || field.type === 'initials') {
    return `<div class="pt-2.5 border-b border-base-300">
  <div class="text-xs font-medium uppercase mb-0.5" dir="auto">${label}</div>
  <div dir="auto">
    <div class="w-full bg-base-300 py-1">
      <img class="object-contain mx-auto" style="max-height: ${field.type === 'signature' ? '100px' : '50px'}" src="${esc(value?.imageDataUrl)}" alt="${label}">
    </div>
  </div>
</div>`;
  }
  if (field.type === 'checkbox') {
    return `<div class="pt-2.5 border-b border-base-300">
  <div class="text-xs font-medium uppercase mb-0.5" dir="auto">${label}</div>
  <div dir="auto">${svgIcon('check', 'w-6 h-6')}</div>
</div>`;
  }
  if (field.type === 'image' || field.type === 'stamp') {
    const item = value?.attachments?.[0];
    const url = item ? attachmentUrl(item.id, submitterTokenByAttachment) : null;
    return `<div class="pt-2.5 border-b border-base-300">
  <div class="text-xs font-medium uppercase mb-0.5" dir="auto">${label}</div>
  <div dir="auto">${url ? `<img class="object-contain mx-auto max-h-32" src="${esc(url)}" alt="${esc(item?.filename ?? label)}">` : `<div class="whitespace-pre-wrap">${esc(fieldValueText(field, value))}</div>`}</div>
</div>`;
  }
  if (field.type === 'file') {
    const links = (value?.attachments ?? [])
      .map((item) => {
        const url = attachmentUrl(item.id, submitterTokenByAttachment);
        return url
          ? `<a class="link" target="_blank" href="${esc(url)}">${esc(item.filename)}</a>`
          : `<span>${esc(item.filename)}</span>`;
      })
      .join('<br>');
    return `<div class="pt-2.5 border-b border-base-300">
  <div class="text-xs font-medium uppercase mb-0.5" dir="auto">${label}</div>
  <div dir="auto">${links}</div>
</div>`;
  }
  return `<div class="pt-2.5 border-b border-base-300">
  <div class="text-xs font-medium uppercase mb-0.5" dir="auto">${label}</div>
  <div dir="auto"><div class="whitespace-pre-wrap">${esc(fieldValueText(field, value))}</div></div>
</div>`;
}

function pageOverlay(
  fields: TemplateField[],
  valuesByField: Map<string, FieldValue>,
  submitterTokenByAttachment: Map<string, string>,
  documentId: string,
  pageIndex: number,
): string {
  return fields
    .flatMap((field) => {
      const value = valuesByField.get(field.id);
      if (!hasFieldValue(field, value)) return [];
      return field.areas
        .filter((area) => area.documentId === documentId && area.page === pageIndex)
        .map((area) => {
          const position = `width: ${area.w * 100}%; height: ${area.h * 100}%; left: ${area.x * 100}%; top: ${area.y * 100}%;`;
          if (field.type === 'signature' || field.type === 'initials') {
            return `<div class="absolute overflow-visible" style="${position}"><img class="w-full h-full object-contain" src="${esc(value?.imageDataUrl)}" alt=""></div>`;
          }
          if (field.type === 'checkbox') {
            return `<div class="absolute overflow-visible" style="${position}"><div class="flex h-full w-full items-center justify-center">${svgIcon('check', 'w-full h-full')}</div></div>`;
          }
          if (field.type === 'multiple' || field.type === 'radio') {
            const options = field.options ?? [];
            const selected = (option: (typeof options)[number], index: number) => {
              const name = option.value || `Option ${index + 1}`;
              return field.type === 'multiple'
                ? (value?.selections ?? []).includes(name)
                : value?.text === name;
            };
            let showCheck = false;
            if (area.optionUuid) {
              const index = options.findIndex((option) => option.uuid === area.optionUuid);
              if (index >= 0 && selected(options[index]!, index)) showCheck = true;
            } else if (field.type === 'multiple' && (value?.selections ?? []).length > 0) {
              return `<div class="absolute overflow-hidden" style="${position}"><div class="flex h-full w-full items-center px-1"><span class="w-full truncate text-sm">${esc((value?.selections ?? []).join(', '))}</span></div></div>`;
            } else if (field.type === 'radio' && value?.text) {
              return `<div class="absolute overflow-hidden" style="${position}"><div class="flex h-full w-full items-center px-1"><span class="w-full truncate text-sm">${esc(value.text)}</span></div></div>`;
            }
            return showCheck
              ? `<div class="absolute overflow-visible" style="${position}"><div class="flex h-full w-full items-center justify-center">${svgIcon('check', 'w-full h-full')}</div></div>`
              : '';
          }
          if (field.type === 'image' || field.type === 'stamp') {
            const item = value?.attachments?.[0];
            const url = item ? attachmentUrl(item.id, submitterTokenByAttachment) : null;
            return `<div class="absolute overflow-visible" style="${position}">${url ? `<img class="w-full h-full object-contain" src="${esc(url)}" alt="">` : ''}</div>`;
          }
          const text = value?.text ?? '';
          return `<div class="absolute overflow-hidden" style="${position}"><div class="flex h-full w-full items-center px-1"><span class="w-full truncate text-sm">${esc(text)}</span></div></div>`;
        });
    })
    .join('');
}

export function submissionDetailBody(input: { detail: SubmissionDetail; origin: string; packet?: PacketBadge | null }): string {
  const { detail, origin } = input;
  const pagesHtml: string[] = [];

  const valuesByField = new Map<string, FieldValue>();
  const submitterTokenByAttachment = new Map<string, string>();
  for (const submitter of detail.submitters) {
    for (const [fieldId, value] of Object.entries(submitter.values)) {
      valuesByField.set(fieldId, value);
      for (const attachment of value.attachments ?? []) {
        submitterTokenByAttachment.set(attachment.id, submitter.token);
      }
    }
  }

  const fieldsByPage = new Map<string, TemplateField[]>();
  for (const field of detail.fields) {
    for (const area of field.areas) {
      const key = `${area.documentId}:${area.page}`;
      const list = fieldsByPage.get(key) ?? [];
      list.push(field);
      fieldsByPage.set(key, list);
    }
  }

  for (const doc of detail.documents) {
    const pageCount = Math.max(doc.pageCount, 1);
    const docPages: string[] = [];
    for (let index = 0; index < pageCount; index++) {
      docPages.push(`<page-container id="page-${esc(doc.id)}-${index}" data-pdf-page class="block relative mb-4" style="container-type: size; aspect-ratio: 612 / 792">
  <img loading="lazy" class="w-full h-full rounded" alt="${esc(doc.name)} - ${esc(t('page'))} ${index + 1}">
  <div class="top-0 bottom-0 left-0 right-0 absolute">${pageOverlay(fieldsByPage.get(`${doc.id}:${index}`) ?? [], valuesByField, submitterTokenByAttachment, doc.id, index)}</div>
</page-container>`);
    }
    pagesHtml.push(`<div id="document-${esc(doc.id)}" data-document-pdf-url="/api/templates/${esc(detail.templateId)}/documents/${esc(doc.id)}/file">${docPages.join('\n')}</div>`);
  }

  const parties = detail.submitters
    .map((submitter, index) => {
      const roleFields = detail.fields.filter((field) => field.submitterId === submitter.templateSubmitterId);
      const valuesCards = roleFields
        .map((field) => fieldValueCard(field, submitter.values[field.id], submitterTokenByAttachment))
        .join('');
      const declined = submitter.status === 'declined';
      const pending = submitter.status !== 'completed' && !declined;
      const signLink = `${origin}/sign/${submitter.token}`;
      return `<div class="sticky -top-1 bg-base-100 pt-1 -mt-1">
  <div class="group border border-base-300 rounded-md px-2 py-1 mb-1">
    <div class="flex items-center justify-between">
      <div class="flex items-center space-x-1">
        <span class="mx-1 w-3 h-3 shrink-0 rounded-full ${roleColor(index)}"></span>
        <span class="text-lg" dir="auto">${esc(submitter.roleName)}</span>
      </div>
    </div>
    <div class="flex items-center space-x-1 mt-1">${svgIcon('user', 'w-5 h-5 shrink-0')}<span class="truncate">${esc(submitter.name)}</span></div>
    ${submitter.email ? `<div class="flex items-center space-x-1 mt-1">${svgIcon('mail', 'w-5 h-5 shrink-0')}<span class="truncate">${esc(submitter.email)}</span></div>` : ''}
    <div class="flex items-center space-x-1 mt-1">
      ${svgIcon('writing', 'w-5 h-5 shrink-0')}
      <span class="truncate">${
        submitter.completedAt
          ? `${esc(t('signed_on_time', { time: formatLongDate(submitter.completedAt) }))}`
          : declined
            ? esc(
                submitter.declinedAt
                  ? t('declined_on_time', { time: formatLongDate(submitter.declinedAt) })
                  : t('declined'),
              )
            : esc(t('not_completed_yet'))
      }</span>
    </div>
    ${
      declined && submitter.declineReason
        ? `<div class="mt-1 text-sm"><span class="font-medium">${esc(t('decline_reason'))}:</span> <span class="whitespace-pre-wrap break-words">${esc(submitter.declineReason)}</span></div>`
        : ''
    }
    ${
      pending
        ? `<div class="mt-2 mb-1">
      <button type="button" data-copy-value="${esc(signLink)}" data-copied-text="${esc(t('copied'))}" class="btn btn-sm btn-primary w-full">
        <span class="flex items-center justify-center space-x-1">${svgIcon('copy', 'w-4 h-4')}<span data-copy-label>${esc(t('copy_link'))}</span></span>
      </button>
    </div>
    <div class="mt-2 mb-1">
      <a class="btn btn-sm btn-primary w-full" target="_blank" href="/sign/${esc(submitter.token)}">${esc(t('sign_in_person'))}</a>
    </div>${
            submitter.email
              ? `<form method="post" action="/submissions/${esc(detail.id)}/submitters/${esc(submitter.id)}/resend" class="mt-2 mb-1">
      <button type="submit" class="btn btn-sm btn-outline w-full">${esc(t('re_send_email'))}</button>
    </form>`
              : ''
          }`
        : ''
    }
  </div>
</div>
<div class="px-1.5 mb-4">${valuesCards}</div>`;
    })
    .join('\n');

  const firstPending = detail.submitters.find(
    (submitter) => submitter.status === 'pending' || submitter.status === 'opened',
  );
  const decliner = detail.submitters.find((submitter) => submitter.status === 'declined');
  const topActions = detail.hasSignedPdf
    ? `<a href="/api/submissions/${esc(detail.id)}/document" class="base-button" download aria-label="${esc(t('download'))}">
  <span class="flex items-center justify-center space-x-2">${svgIcon('download', 'w-6 h-6')}<span class="hidden md:inline">${esc(t('download'))}</span></span>
</a>`
    : firstPending
      ? `<button type="button" data-copy-value="${esc(`${origin}/sign/${firstPending.token}`)}" data-copied-text="${esc(t('copied'))}" class="base-button" aria-label="${esc(t('copy_link'))}">
  <span class="flex items-center justify-center space-x-2">${svgIcon('copy', 'w-6 h-6')}<span class="hidden md:inline" data-copy-label>${esc(t('copy_link'))}</span></span>
</button>`
      : '';

  const auditItems = detail.events
    .map(
      (event) => `<div class="flex flex-col gap-1 py-2 border-b border-base-300 last:border-b-0">
  <div class="flex flex-wrap items-center gap-2 text-sm">
    <span class="font-mono text-xs opacity-70">${esc(formatDateTime(event.createdAt))}</span>
    <span class="font-medium">${esc(event.type)}</span>
  </div>
  <span class="text-sm opacity-80 break-words">${esc(event.detail)}</span>
</div>`,
    )
    .join('');

  return `<div style="max-width: 1600px" class="mx-auto pl-4">
  <div class="flex justify-between items-center pr-4 sticky top-0 md:relative z-10 bg-base-100 py-1.5">
    <a href="/templates/${esc(detail.templateId)}/edit" class="flex items-center space-x-3 py-1">
      <span>${logoSvg({ width: '48', height: '48' })}</span>
      <h1 class="text-xl md:text-3xl font-semibold focus:text-clip" style="overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;">${escWbr(detail.name || detail.templateName)}</h1>
    </a>
    <div class="flex items-center gap-3">${topActions}</div>
  </div>
  ${input.packet ? `<div class="mb-3">${packetBadgeLink(input.packet)}</div>` : ''}
  ${
    detail.status === 'declined'
      ? `<div class="alert alert-error mx-4 mb-4" role="status">
    <div>
      <div class="font-semibold">${esc(t('declined'))}${decliner ? ` — ${esc(decliner.roleName)}: ${esc(decliner.name)}` : ''}</div>
      <div class="text-sm">${
        detail.declinedAt ? esc(t('declined_on_time', { time: formatLongDate(detail.declinedAt) })) : ''
      }</div>
      ${
        detail.declineReason
          ? `<div class="text-sm mt-1"><span class="font-medium">${esc(t('decline_reason'))}:</span> <span class="whitespace-pre-wrap break-words">${esc(detail.declineReason)}</span></div>`
          : ''
      }
    </div>
  </div>`
      : ''
  }
  <div class="flex flex-col lg:flex-row lg:gap-4">
    <div id="document_view" class="w-full min-w-0 overflow-y-auto overflow-x-hidden mt-0.5 pt-0.5" tabindex="0">
      <div class="pr-3.5 pl-0.5 max-md:pr-4 max-md:pl-0">
        ${pagesHtml.join('\n')}
        <details class="mt-6 mb-4 bg-base-200 rounded-2xl p-4">
          <summary class="cursor-pointer font-semibold text-lg">${esc(t('event_log'))}</summary>
          <div class="mt-2">${auditItems}</div>
        </details>
      </div>
    </div>
    <div id="parties_view" class="relative w-full lg:w-80 flex-none pt-0.5 pr-4 pl-0.5 max-md:pl-0 overflow-auto lg:max-h-[calc(100vh-80px)]" tabindex="0">
      ${parties}
    </div>
  </div>
</div>`;
}

/* ------------------------------------------------------------------ */
/* Signer page (upstream submit_form/show.html.erb shell)              */
/* ------------------------------------------------------------------ */

export interface SignerShellInput {
  token: string;
  submissionName: string;
  submitterUuid: string;
  submitterName: string;
  submitterEmail: string | null;
  fields: unknown[];
  values: Record<string, unknown>;
  attachments: Array<{ uuid: string; url: string; filename: string; content_type: string; created_at: string }>;
  schema: Array<{ attachment_uuid: string; name: string }>;
  documents: DocumentMeta[];
  documentUrlBase?: string;
  completedRedirectUrl?: string;
  /** Replaces the logo banner, e.g. with packet progress. */
  header?: string;
  /** Tailwind `top-*` class keeping the title row below a sticky `header`. */
  stickyOffsetClass?: string;
  /** Decline form target; defaults to this signer's own decline route. */
  declineAction?: string;
  dryRun?: boolean;
}

export function signerBody(input: SignerShellInput): string {
  const documentUrlBase = input.documentUrlBase ?? `/api/sign/${input.token}/documents`;
  const docsHtml = input.documents
    .map((doc) => {
      const pages = Array.from({ length: Math.max(doc.pageCount, 1) }, (_, index) => {
        const width = 612;
        const height = 792;
        return `<page-container class="block relative my-4 shadow-md" data-pdf-page data-page-index="${index}" style="container-type: size; aspect-ratio: ${width} / ${height}">
  <img loading="lazy" width="${width}" height="${height}" alt="${esc(doc.name)} - ${esc(t('page'))} ${index + 1}" class="w-full h-full">
  <div id="page-${esc(doc.id)}-${index}" class="top-0 bottom-0 left-0 right-0 absolute"></div>
</page-container>`;
      });
      return `<div id="document-${esc(doc.id)}" data-document-pdf-url="${esc(documentUrlBase)}/${esc(doc.id)}">
  <div class="sr_only_content"></div>
  ${pages.join('\n')}
</div>`;
    })
    .join('\n');

  return `<div style="max-height: -webkit-fill-available;">
  <div id="scrollbox">
    <div id="sr_only_content"></div>
    <div class="mx-auto block pb-72" style="max-width: 1000px">
      ${input.header ?? `<div class="flex mt-4">${docusealBanner()}</div>`}
      <header id="signing_form_header" class="sticky min-[1230px]:static ${input.stickyOffsetClass ?? 'top-0'} z-50 bg-base-100 py-2 px-2 flex items-center md:-mx-[8px]" style="margin-bottom: -16px">
        <h1 class="text-xl md:text-2xl font-medium focus:text-clip" style="width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${esc(input.submissionName)}</h1>
        <div class="flex items-center gap-2 group" style="margin-left: 20px; flex-shrink: 0">
          ${
            input.dryRun
              ? ''
              : `<button id="decline_button" type="button" data-decline-open class="btn btn-sm md:!px-5 px-2" aria-label="${esc(t('decline'))}">
            <span class="hidden md:inline">${esc(t('decline'))}</span>
            <span class="inline md:hidden">${svgIcon('x', 'w-5 h-5')}</span>
          </button>`
          }
          <span id="complete_button_container" class="peer contents"></span>
        </div>
      </header>
      <div id="search_container" class="sticky top-8 min-[1230px]:-top-4 h-0 z-30"></div>
      ${docsHtml}
      ${poweredBy('/start')}
    </div>
  </div>
</div>
<div class="fixed bottom-0 w-full h-0 z-50">
  <div class="mx-auto" style="max-width: 1000px">
    <div class="relative md:mx-32">
      <submission-form
        data-attribution="true"
        data-schema="${jsonAttr(input.schema)}"
        data-reuse-signature="false"
        data-require-signing-reason="false"
        data-with-signature-id="false"
        data-with-field-labels="true"
        data-with-confetti="false"
        data-completed-redirect-url="${esc(input.completedRedirectUrl ?? `/sign/${input.token}/completed`)}"
        data-completed-message="{}"
        data-completed-button="{}"
        data-go-to-last="false"
        data-submitter="${jsonAttr({ uuid: input.submitterUuid, slug: input.token, name: input.submitterName, phone: '', email: input.submitterEmail ?? '' })}"
        data-can-send-email="false"
        data-optional-invite-submitters="[]"
        data-invite-submitters="[]"
        data-attachments="${jsonAttr(input.attachments)}"
        data-fields="${jsonAttr(input.fields)}"
        data-values="${jsonAttr(input.values)}"
        data-with-typed-signature="true"
        data-remember-signature="false"
        data-dry-run="${input.dryRun ? 'true' : 'false'}"
        data-expand="null"
        data-scroll-padding="${input.header ? '-186px' : '-110px'}"
        data-language="en"
      ></submission-form>
    </div>
  </div>
</div>
${
  input.dryRun
    ? ''
    : `<dialog id="decline_modal" class="modal items-start overflow-y-auto" aria-labelledby="decline_modal_title">
  <div class="modal-box pt-4 pb-6 px-6 mt-20 max-h-none">
    <div class="flex justify-between items-center border-b pb-2 mb-2 font-medium">
      <span id="decline_modal_title">${esc(t('decline'))}</span>
      <form method="dialog">
        <button class="text-xl cursor-pointer w-6 h-6" aria-label="${esc(t('close'))}">&times;</button>
      </form>
    </div>
    <form method="post" action="${esc(input.declineAction ?? `/sign/${input.token}/decline`)}">
      <div class="form-control mt-4">
        <label class="label justify-center" for="decline_reason_input">${esc(t('notify_the_sender_with_the_reason_you_declined'))}</label>
        <textarea name="reason" id="decline_reason_input" class="base-input w-full py-2 h-40" dir="auto" placeholder="${esc(t('provide_a_reason'))}" style="height: 200px" rows="10"></textarea>
      </div>
      <div class="form-control mt-4">
        <button type="submit" class="base-button">${esc(t('decline'))}</button>
      </div>
    </form>
  </div>
  <form method="dialog" class="modal-backdrop">
    <button aria-label="${esc(t('close'))}"></button>
  </form>
</dialog>`
}`;
}

/** Rounded document card with one status line; `subtitleHtml` must already be escaped. */
function statusCard(title: string, subtitleHtml: string): string {
  return `<div class="flex items-center bg-base-200 rounded-xl p-4 mb-4">
        <div class="flex items-center min-w-0">
          <div class="mr-3 flex-shrink-0">${svgIcon('writing_sign', 'w-10 h-10')}</div>
          <div dir="auto" class="min-w-0 break-words">
            <p class="text-lg font-bold mb-1">${esc(title)}</p>
            <p class="text-sm">${subtitleHtml}</p>
          </div>
        </div>
      </div>`;
}

export function declinedCard(input: { submissionName: string; declinedAt: string | null }): string {
  return statusCard(
    input.submissionName,
    input.declinedAt
      ? t('form_has_been_declined_on_html', { time: formatLongDate(input.declinedAt) })
      : esc(t('form_has_been_declined')),
  );
}

export function awaitingCard(input: { submissionName: string }): string {
  return statusCard(input.submissionName, esc(t('awaiting_completion_by_the_other_party')));
}

export function completedCard(input: { submissionName: string; completedAt: string | null }): string {
  return statusCard(
    input.submissionName,
    esc(input.completedAt ? t('signed_on_time', { time: formatLongDate(input.completedAt) }) : t('completed')),
  );
}

function statusPage(card: string): string {
  return `<div class="max-w-md mx-auto px-2 mt-12 mb-4">
  <div class="space-y-6 mx-auto">
    <div class="space-y-6">
      <div class="flex items-center justify-center">${docusealBanner()}</div>
      ${card}
    </div>
  </div>
</div>
${poweredBy('/start')}`;
}

export function declinedBody(input: { submissionName: string; declinedAt: string | null }): string {
  return statusPage(declinedCard(input));
}

export function awaitingBody(input: { submissionName: string }): string {
  return statusPage(awaitingCard(input));
}

export function completedBody(input: {
  token: string;
  submissionName: string;
  submitterName: string;
  roleName: string;
  completedAt: string | null;
  canDownloadFinal: boolean;
}): string {
  return `<div class="max-w-md mx-auto px-2 mt-12 mb-4">
  <div class="space-y-6 mx-auto">
    <div class="space-y-6">
      <div class="flex items-center justify-center">${docusealBanner()}</div>
      ${completedCard(input)}
    </div>
    <div>
      ${
        input.canDownloadFinal
          ? `<a href="/api/sign/${esc(input.token)}/document/final" class="base-button w-full" download>
        <span class="flex items-center justify-center space-x-2">
          ${svgIcon('download', 'w-6 h-6')}
          <span>${esc(t('download_documents'))}</span>
        </span>
      </a>`
          : `<p class="text-center text-base-content/70">All done, ${esc(input.submitterName)}. Other signers still need to sign — re-open this link later to download the final signed PDF.</p>`
      }
    </div>
    <p class="text-center text-sm text-base-content/60">Signed as ${esc(input.roleName)}</p>
  </div>
</div>
${poweredBy('/start')}`;
}

export function builderShellBody(payload: unknown): string {
  return `<template-builder class="block w-full" data-template="${jsonAttr(payload)}"></template-builder>`;
}

export function simpleMessageBody(title: string, message: string): string {
  return `<div class="max-w-xl mx-auto text-center px-2 mt-16">
  <h1 class="text-3xl font-bold mb-4">${esc(title)}</h1>
  <p class="opacity-70">${esc(message)}</p>
</div>`;
}

/* ------------------------------------------------------------------ */
/* Template preferences & preview                                      */
/* ------------------------------------------------------------------ */

export function templatePreferencesBody(input: {
  template: TemplateDetail;
  prefs: TemplatePreferences;
  origin: string;
}): string {
  const p = input.prefs;
  return `<div class="max-w-xl mx-auto px-2">
  <div class="mb-4"><a href="/templates/${esc(input.template.id)}/edit" class="flex items-center space-x-0.5 font-medium">${svgIcon('arrow_left', 'w-4 h-4 stroke-2')}<span>${esc(t('back'))}</span></a></div>
  <h1 class="text-3xl md:text-4xl font-bold mb-4">${esc(t('preferences'))}</h1>
  <p class="opacity-70 mb-6">${esc(input.template.name)}</p>
  <form method="post" action="/templates/${esc(input.template.id)}/preferences" class="space-y-4">
    <div class="form-control">
      <label for="signing_order" class="label">${esc(t('preserve_order'))}</label>
      <select name="signing_order" id="signing_order" class="base-select">
        <option value="any" ${p.signingOrder !== 'preserved' ? 'selected' : ''}>${esc(t('none'))}</option>
        <option value="preserved" ${p.signingOrder === 'preserved' ? 'selected' : ''}>${esc(t('preserve_order'))}</option>
      </select>
      <p class="text-sm opacity-70 mt-1">${esc(t('when_checked_notifications_will_be_sent_to_the_second_party_once_the_form_is_completed_by_the_previous_party_uncheck_this_option_to_send_notifications_to_all_parties_simultaneously_right_away'))}</p>
    </div>
    <div class="form-control">
      <label for="pref_subject" class="label">${esc(t('email_subject'))}</label>
      <input type="text" name="subject" id="pref_subject" value="${esc(p.subject ?? '')}" class="base-input" placeholder="${esc(`Please sign: ${input.template.name}`)}">
    </div>
    <div class="form-control">
      <label for="pref_message" class="label">${esc(t('email_body'))}</label>
      <textarea name="message" id="pref_message" rows="4" class="base-input">${esc(p.message ?? '')}</textarea>
    </div>
    <div class="form-control">
      <label for="pref_completed_message" class="label">${esc(t('completion_message'))}</label>
      <textarea name="completed_message" id="pref_completed_message" rows="3" class="base-input">${esc(p.completedMessage ?? '')}</textarea>
    </div>
    <div class="form-control">
      <label for="pref_expire_days" class="label">${esc(t('default_expiration'))}</label>
      <select name="expire_days" id="pref_expire_days" class="base-select">
        <option value="" ${!p.expireDays ? 'selected' : ''}>${esc(t('none'))}</option>
        <option value="1" ${p.expireDays === 1 ? 'selected' : ''}>${esc(t('one_day'))}</option>
        <option value="3" ${p.expireDays === 3 ? 'selected' : ''}>${esc(t('three_days'))}</option>
        <option value="7" ${p.expireDays === 7 ? 'selected' : ''}>${esc(t('seven_days'))}</option>
        <option value="14" ${p.expireDays === 14 ? 'selected' : ''}>${esc(t('two_weeks'))}</option>
        <option value="30" ${p.expireDays === 30 ? 'selected' : ''}>${esc(t('one_month'))}</option>
      </select>
    </div>
    <div class="form-control pt-2">
      <button type="submit" class="base-button">${esc(t('save'))}</button>
    </div>
  </form>
  <div class="mt-8 space-y-2">
    <label for="template_id" class="text-sm font-semibold">${esc(t('template_id'))}</label>
    <div class="flex gap-2">
      <input id="template_id" type="text" value="${esc(input.template.id)}" class="base-input w-full" readonly>
      <button type="button" class="base-button" data-copy-value="${esc(input.template.id)}" data-copied-text="${esc(t('copied'))}">
        <span class="flex items-center justify-center space-x-2">${svgIcon('copy', 'w-6 h-6')}<span class="hidden md:inline" data-copy-label>${esc(t('copy'))}</span></span>
      </button>
    </div>
  </div>
</div>`;
}

export function templatePreviewBody(input: {
  templateId: string;
  templateName: string;
  submitters: Array<{ uuid: string; name: string }>;
  selectedUuid: string;
  signerHtml: string;
}): string {
  const options = input.submitters
    .map(
      (submitter) =>
        `<option value="${esc(submitter.uuid)}" ${submitter.uuid === input.selectedUuid ? 'selected' : ''}>${esc(submitter.name)}</option>`,
    )
    .join('');
  return `<div class="sticky top-0 z-50 bg-base-100 py-2 px-2 flex items-center" style="margin: 0px -8px -16px -8px">
  <div class="text-xl md:text-3xl font-semibold focus:text-clip" style="width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${esc(input.templateName)}</div>
  <div class="flex items-center" style="margin-left: 20px; flex-shrink: 0">
    ${
      input.submitters.length > 1
        ? `<form action="/templates/${esc(input.templateId)}/form" method="get" class="mr-3">
      <select name="uuid" class="select base-input text-center font-normal" style="width: 180px; flex-shrink: 0;" data-autosubmit-select>${options}</select>
    </form>`
        : ''
    }
    <a href="/templates/${esc(input.templateId)}/edit" class="base-button" style="flex-shrink: 0; padding: 0px 24px;">${esc(t('exit_preview'))}</a>
  </div>
</div>
${input.signerHtml}`;
}

/* ------------------------------------------------------------------ */
/* Settings pages                                                      */
/* ------------------------------------------------------------------ */

export function settingsNav(active: string): string {
  const item = (href: string, label: string, key: string) =>
    `<li><a href="${href}" class="${active === key ? 'active text-base hover:bg-base-300 font-semibold' : 'text-base hover:bg-base-300'}">${esc(label)}</a></li>`;
  return `<div class="w-full md:w-52 flex-none mb-4 md:mb-0">
  <div class="md:hidden w-full">
    <a href="/settings/profile" class="flex items-center space-x-0.5 font-medium">${svgIcon('arrow_left', 'w-4 h-4 stroke-2')}<span>${esc(t('settings'))}</span></a>
  </div>
  <div id="account_settings_menu" class="hidden md:block">
    <ul class="menu px-0">
      <li class="menu-title py-0 !bg-transparent"><span class="!bg-transparent">${esc(t('settings'))}</span></li>
      <li></li>
      ${item('/settings/profile', t('profile'), 'profile')}
      ${item('/settings/email', t('email'), 'email')}
      ${item('/settings/api', 'API', 'api')}
      ${item('/settings/webhooks', 'Webhooks', 'webhooks')}
      ${item('/settings/users', t('users'), 'users')}
    </ul>
  </div>
</div>`;
}

export function settingsProfileBody(input: {
  user: AuthUser;
  firstName: string;
  flash?: 'profile' | 'password' | null;
}): string {
  const nameParts = input.user.name.trim().split(/\s+/);
  const first = input.firstName || nameParts[0] || '';
  const last = nameParts.slice(1).join(' ');
  return `<div class="flex flex-wrap space-y-4 md:flex-nowrap md:space-y-0">
  ${settingsNav('profile')}
  <div class="flex-grow max-w-xl mx-auto">
    <h1 class="text-3xl md:text-4xl font-bold mb-4">${esc(t('profile'))}</h1>
    ${
      input.flash === 'profile'
        ? `<div class="alert mb-4"><span>${esc(t('contact_information_has_been_update'))}</span></div>`
        : input.flash === 'password'
          ? `<div class="alert mb-4"><span>${esc(t('password_has_been_changed'))}</span></div>`
          : ''
    }
    <form method="post" action="/settings/profile" autocomplete="off" class="space-y-4">
      <div class="grid md:grid-cols-2 gap-4">
        <div class="form-control">
          <label for="user_first_name" class="label">${esc(t('first_name'))}</label>
          <input type="text" name="first_name" id="user_first_name" required value="${esc(first)}" class="base-input" dir="auto">
        </div>
        <div class="form-control">
          <label for="user_last_name" class="label">${esc(t('last_name'))}</label>
          <input type="text" name="last_name" id="user_last_name" value="${esc(last)}" class="base-input" dir="auto">
        </div>
      </div>
      <div class="form-control">
        <label for="user_email" class="label">${esc(t('email'))}</label>
        <input type="email" name="email" id="user_email" autocomplete="off" value="${esc(input.user.email)}" class="base-input">
      </div>
      <div class="form-control pt-2">
        <button type="submit" class="base-button">${esc(t('update'))}</button>
      </div>
    </form>
    <p class="text-2xl font-bold mt-8 mb-4">${esc(t('change_password'))}</p>
    <form method="post" action="/settings/profile/password" autocomplete="off" class="space-y-3">
      <div class="form-control">
        <label for="new_password" class="label">${esc(t('new_password'))}</label>
        <input type="password" name="new_password" id="new_password" autocomplete="new-password" required minlength="8" class="base-input">
      </div>
      <div class="form-control">
        <label for="confirm_password" class="label">${esc(t('confirm_password'))}</label>
        <input type="password" name="password_confirmation" id="confirm_password" autocomplete="new-password" required class="base-input">
      </div>
      <div class="form-control">
        <label for="current_password" class="label">${esc(t('current_password'))}</label>
        <input type="password" name="current_password" id="current_password" autocomplete="current-password" required class="base-input">
      </div>
      <div class="form-control pt-2">
        <button type="submit" class="base-button">${esc(t('update'))}</button>
      </div>
    </form>
  </div>
  <div class="w-0 lg:w-52"></div>
</div>`;
}

export function settingsApiBody(input: {
  user: AuthUser;
  tokenPrefix: string | null;
  tokenMasked: string | null;
  newToken?: string | null;
  origin: string;
}): string {
  const tokenValue = input.newToken ?? input.tokenMasked ?? '';
  return `<div class="flex flex-wrap space-y-4 md:flex-nowrap md:space-y-0 md:space-x-10">
  ${settingsNav('api')}
  <div class="flex-grow min-w-0">
    <div class="flex flex-col gap-2 md:flex-row md:justify-between md:items-end mb-4">
      <h1 class="text-3xl md:text-4xl font-bold">API</h1>
    </div>
    ${
      input.newToken
        ? `<div class="alert alert-success mb-4"><span>${esc(t('api_token_has_been_updated'))} ${esc(t('please_copy_the_token_below_now_as_it_wont_be_shown_again'))}</span></div>`
        : ''
    }
    <div class="card bg-base-200">
      <div class="card-body p-6">
        <label for="api_key" class="text-sm font-semibold">X-Auth-Token</label>
        ${
          input.tokenPrefix
            ? `<div class="flex flex-col md:flex-row gap-4 mt-2">
          <div class="flex w-full space-x-4">
            <input id="api_key" type="text" value="${esc(tokenValue)}" class="input font-mono input-bordered w-full" autocomplete="off" readonly>
            ${
              input.newToken
                ? `<button type="button" data-copy-value="${esc(input.newToken)}" data-copied-text="${esc(t('copied'))}" class="base-button" aria-label="${esc(t('copy'))}">
              <span class="flex items-center justify-center space-x-2">${svgIcon('copy', 'w-6 h-6 text-white')}<span class="hidden md:inline" data-copy-label>${esc(t('copy'))}</span></span>
            </button>`
                : ''
            }
          </div>
          <form method="post" action="/settings/api/rotate" class="inline-flex" data-confirm="${esc(t('remove_existing_api_token_and_generated_a_new_one_are_you_sure_'))}">
            <button type="submit" class="white-button w-full justify-center">${svgIcon('reload', 'w-6 h-6')}<span>${esc(t('rotate'))}</span></button>
          </form>
        </div>`
            : `<div class="mt-2">
          <p class="opacity-70 mb-3">No API token has been generated yet. Generate one to authenticate REST API requests with the <code>X-Auth-Token</code> header.</p>
          <form method="post" action="/settings/api/rotate">
            <button type="submit" class="base-button">${svgIcon('plus', 'w-6 h-6')}<span>Generate API token</span></button>
          </form>
        </div>`
        }
      </div>
    </div>
    <div class="space-y-4 mt-4">
      <div class="collapse collapse-plus bg-base-200 px-1">
        <input type="checkbox">
        <div class="collapse-title text-xl font-medium">
          <div>${esc(t('request_signature_multiple_submitters_with_default_values'))}</div>
          <div class="mt-1"><span class="badge badge-warning badge-lg">POST</span> <span class="badge badge-primary badge-lg">${esc(input.origin)}/api/submissions</span></div>
        </div>
        <div class="collapse-content">
          <div class="mockup-code overflow-hidden"><pre data-prefix="$"><code>curl --location '${esc(input.origin)}/api/submissions' \\
  --header 'X-Auth-Token: API_TOKEN' \\
  --header 'Content-Type: application/json' \\
  --data-raw '{
    "template_id": 1,
    "submitters": [
      { "role": "First Party", "email": "signer@example.com", "values": { "Field name": "Default Value" } }
    ]
  }'</code></pre></div>
        </div>
      </div>
      <div class="collapse collapse-plus bg-base-200 px-1">
        <input type="checkbox">
        <div class="collapse-title text-xl font-medium">
          <div>${esc(t('template_details'))}</div>
          <div class="mt-1"><span class="badge badge-info badge-lg">GET</span> <span class="badge badge-primary badge-lg">${esc(input.origin)}/api/templates/:id</span></div>
        </div>
        <div class="collapse-content">
          <div class="mockup-code overflow-hidden"><pre data-prefix="$"><code>curl '${esc(input.origin)}/api/templates/1' \\
  --header 'X-Auth-Token: API_TOKEN'</code></pre></div>
        </div>
      </div>
      <div class="collapse collapse-plus bg-base-200 px-1">
        <input type="checkbox">
        <div class="collapse-title text-xl font-medium">
          <div>Submissions &amp; submitters</div>
          <div class="mt-1">
            <span class="badge badge-info badge-lg">GET</span> <span class="badge badge-primary badge-lg">/api/submissions/:id</span>
            <span class="badge badge-info badge-lg">GET</span> <span class="badge badge-primary badge-lg">/api/submitters/:id</span>
          </div>
        </div>
        <div class="collapse-content">
          <p class="opacity-80">Templates and submissions accept the same <code>X-Auth-Token</code> header. Create a submission with <code>POST /api/submissions</code>, list templates with <code>GET /api/templates</code>, and fetch a signer with <code>GET /api/submitters/:id</code>.</p>
        </div>
      </div>
    </div>
  </div>
</div>`;
}

export interface EmailSettingsView {
  provider: string;
  fromEmail: string;
  fromName: string;
  apiKeyMasked: string | null;
  mailgunDomain: string;
  mailgunRegion: string;
  webhookUrl: string;
  webhookAuthMasked: string | null;
}

const EMAIL_PROVIDER_LABELS: Record<string, string> = {
  resend: 'Resend API',
  postmark: 'Postmark API',
  mailgun: 'Mailgun API',
  webhook: 'Custom Webhook / HTTP relay',
  cloudflare: 'Cloudflare Email Sending (send_email binding)',
};

export function settingsEmailBody(input: {
  settings: EmailSettingsView | null;
  providers: readonly string[];
  hasCloudflareBinding: boolean;
  cloudflareFrom?: string | null;
}): string {
  const s = input.settings;
  const cloudflareFrom = input.cloudflareFrom ?? null;
  const selectedProvider = s?.provider ?? (cloudflareFrom ? 'cloudflare' : null);
  const providerOptions = input.providers
    .map(
      (provider) =>
        `<option value="${esc(provider)}" ${selectedProvider === provider ? 'selected' : ''}>${esc(EMAIL_PROVIDER_LABELS[provider] ?? provider)}</option>`,
    )
    .join('\n        ');
  const apiKeyPlaceholder = s?.apiKeyMasked
    ? `Stored: ${s.apiKeyMasked} — leave blank to keep`
    : 'Paste your API key / server token';
  const webhookAuthPlaceholder = s?.webhookAuthMasked
    ? `Stored: ${s.webhookAuthMasked} — leave blank to keep`
    : 'Optional Authorization header value';
  return `<div class="flex flex-wrap space-y-4 md:flex-nowrap md:space-y-0 md:space-x-10">
  ${settingsNav('email')}
  <div class="flex-grow min-w-0 max-w-3xl">
    <h1 class="text-3xl md:text-4xl font-bold mb-4">${esc(t('email'))}</h1>
    <p class="opacity-80 mb-4">Configure how DocuFlare sends signing invitations, completion notifications and decline notifications. When no provider is configured, signing links are shared manually by copying them.</p>
    ${
      s
        ? `<div class="alert mb-4"><span>${esc(t('email_has_been_sent'))} Provider: ${esc(EMAIL_PROVIDER_LABELS[s.provider] ?? s.provider)} — From: ${esc(s.fromEmail)}</span></div>`
        : cloudflareFrom
          ? `<div class="alert mb-4"><span>Email is configured: Cloudflare Email Sending via ${esc(cloudflareFrom)} (Worker send_email binding).</span></div>`
          : `<div class="alert mb-4"><span>Email is not configured yet. Signing links can be copied manually from the submission page.</span></div>`
    }
    <div class="card bg-base-200">
      <div class="card-body p-6">
        <h2 class="text-xl font-semibold">Email provider</h2>
        <form method="post" action="/settings/email" autocomplete="off" class="space-y-4 mt-2">
          <div class="form-control">
            <label for="email_provider" class="label">Provider</label>
            <select name="provider" id="email_provider" class="base-select" required>
        ${providerOptions}
            </select>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="form-control">
              <label for="email_from_email" class="label">From email</label>
              <input type="email" name="from_email" id="email_from_email" class="base-input" required value="${esc(s?.fromEmail ?? cloudflareFrom ?? '')}" placeholder="notifications@example.com">
            </div>
            <div class="form-control">
              <label for="email_from_name" class="label">From name <span class="opacity-60">(optional)</span></label>
              <input type="text" name="from_name" id="email_from_name" class="base-input" value="${esc(s?.fromName ?? '')}" placeholder="DocuFlare">
            </div>
          </div>
          <div class="form-control">
            <label for="email_api_key" class="label">API key / server token</label>
            <input type="password" name="api_key" id="email_api_key" class="base-input" autocomplete="new-password" placeholder="${esc(apiKeyPlaceholder)}">
            <p class="text-sm opacity-70 mt-1">Used by Resend, Postmark and Mailgun. ${s?.apiKeyMasked ? `Currently stored: ${esc(s.apiKeyMasked)} — leave blank to keep it.` : 'Not set.'}</p>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="form-control">
              <label for="email_mailgun_domain" class="label">Mailgun domain <span class="opacity-60">(Mailgun only)</span></label>
              <input type="text" name="mailgun_domain" id="email_mailgun_domain" class="base-input" value="${esc(s?.mailgunDomain ?? '')}" placeholder="mg.example.com">
            </div>
            <div class="form-control">
              <label for="email_mailgun_region" class="label">Mailgun region</label>
              <select name="mailgun_region" id="email_mailgun_region" class="base-select">
                <option value="us" ${s?.mailgunRegion !== 'eu' ? 'selected' : ''}>US (api.mailgun.net)</option>
                <option value="eu" ${s?.mailgunRegion === 'eu' ? 'selected' : ''}>EU (api.eu.mailgun.net)</option>
              </select>
            </div>
          </div>
          <div class="form-control">
            <label for="email_webhook_url" class="label">Webhook relay URL <span class="opacity-60">(Custom webhook only)</span></label>
            <input type="url" name="webhook_url" id="email_webhook_url" class="base-input" value="${esc(s?.webhookUrl ?? '')}" placeholder="https://relay.example.com/send">
            <p class="text-sm opacity-70 mt-1">Receives a JSON POST with <code>to</code>, <code>from</code>, <code>subject</code>, <code>text</code> and <code>html</code>.</p>
          </div>
          <div class="form-control">
            <label for="email_webhook_auth" class="label">Webhook Authorization header <span class="opacity-60">(optional)</span></label>
            <input type="password" name="webhook_auth" id="email_webhook_auth" class="base-input" autocomplete="new-password" placeholder="${esc(webhookAuthPlaceholder)}">
            <p class="text-sm opacity-70 mt-1">${s?.webhookAuthMasked ? `Currently stored: ${esc(s.webhookAuthMasked)} — leave blank to keep it.` : 'Sent verbatim when it contains a space, otherwise as <code>Bearer &lt;value&gt;</code>.'}</p>
          </div>
          <div class="form-control pt-2">
            <button type="submit" class="base-button">${esc(t('save'))}</button>
          </div>
        </form>
        <p class="text-sm opacity-70 mt-3">${
          input.hasCloudflareBinding
            ? `Cloudflare Email Sending is available through the Worker send_email binding${cloudflareFrom ? ` (${esc(cloudflareFrom)})` : ''}.`
            : 'Cloudflare Email Sending is not available on this Worker (no send_email binding is configured).'
        }</p>
      </div>
    </div>
    <div class="card bg-base-200 mt-6">
      <div class="card-body p-6">
        <h2 class="text-xl font-semibold">Send test email</h2>
        <p class="text-sm opacity-80">Sends a real test message through the saved provider configuration and reports the provider response.</p>
        <form method="post" action="/settings/email/test" class="mt-2 space-y-4">
          <div class="form-control">
            <label for="test_email_to" class="label">To</label>
            <input type="email" name="to" id="test_email_to" class="base-input" required placeholder="you@example.com">
          </div>
          <div class="form-control">
            <button type="submit" class="white-button justify-center">Send test email</button>
          </div>
        </form>
      </div>
    </div>
  </div>
</div>`;
}

export interface WebhookView {
  id: string;
  url: string;
  events: string[];
  secret: string;
  hmacSecret: string;
  lastStatus: string | null;
  lastResponseStatus: number | null;
  lastAt: string | null;
}

export function settingsWebhooksBody(input: {
  webhooks: WebhookView[];
  availableEvents: readonly string[];
  defaultEvents: string[];
  flash?: string | null;
}): string {
  const rows = input.webhooks
    .map(
      (webhook) => `<div class="card bg-base-200">
  <div class="card-body p-6 min-w-0">
    <div class="flex flex-col md:flex-row md:items-start md:justify-between gap-2">
      <div class="min-w-0">
        <p class="flex items-center space-x-1">
          ${svgIcon('world', 'w-6 h-6 shrink-0')}
          <span class="text-xl font-semibold truncate">${esc(webhook.url)}</span>
        </p>
        <div class="flex flex-wrap gap-2 mt-2">
          ${webhook.events.map((event) => `<span class="badge badge-outline">${esc(event)}</span>`).join('')}
        </div>
        <p class="text-sm opacity-70 mt-2 break-all">HMAC signing secret: <code>${esc(webhook.hmacSecret)}</code></p>
        <p class="text-sm opacity-70 mt-1">Last delivery: ${
          webhook.lastStatus
            ? `${esc(webhook.lastStatus)}${webhook.lastResponseStatus ? ` (HTTP ${webhook.lastResponseStatus})` : ''} at ${esc(webhook.lastAt ?? '')}`
            : 'no deliveries yet'
        }</p>
      </div>
      <form method="post" action="/settings/webhooks/${esc(webhook.id)}/delete" class="inline-flex" data-confirm="${esc(t('are_you_sure_'))}">
        <button type="submit" class="btn btn-warning btn-sm">${esc(t('delete'))}</button>
      </form>
    </div>
  </div>
</div>`,
    )
    .join('\n');

  return `<div class="flex flex-wrap space-y-4 md:flex-nowrap md:space-y-0 md:space-x-10">
  ${settingsNav('webhooks')}
  <div class="flex-grow min-w-0">
    <div class="flex flex-col gap-2 md:flex-row md:justify-between md:items-end mb-4">
      <h1 class="text-3xl md:text-4xl font-bold">Webhooks</h1>
    </div>
    ${input.flash ? `<div class="alert mb-4"><span>${esc(input.flash)}</span></div>` : ''}
    <div class="space-y-4">
      ${rows || `<div class="card bg-base-200"><div class="card-body p-6 opacity-70">No webhooks configured yet. Add one below to receive form and submission events.</div></div>`}
    </div>
    <div class="card bg-base-200 mt-6">
      <div class="card-body p-6">
        <h2 class="text-xl font-semibold">${esc(t('new_webhook'))}</h2>
        <form method="post" action="/settings/webhooks" class="space-y-4 mt-2">
          <div class="form-control">
            <label for="webhook_url" class="label">Webhook URL</label>
            <input type="url" name="url" id="webhook_url" class="base-input" placeholder="https://example.com/hook" required>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-y-2">
            ${input.availableEvents
              .map(
                (event) => `<label class="flex items-center space-x-2">
              <input type="checkbox" name="events[]" value="${esc(event)}" class="base-checkbox" ${input.defaultEvents.includes(event) ? 'checked' : ''}>
              <span>${esc(event)}</span>
            </label>`,
              )
              .join('')}
          </div>
          <div class="form-control pt-2">
            <button type="submit" class="base-button">${esc(t('save'))}</button>
          </div>
        </form>
      </div>
    </div>
  </div>
</div>`;
}

export function settingsUsersBody(input: {
  users: Array<{ id: string; name: string; email: string; createdAt: string }>;
}): string {
  const rows = input.users
    .map(
      (user) => `<tr>
  <td>${esc(user.name)}</td>
  <td>${esc(user.email)}</td>
  <td>${esc(t('owner'))}</td>
  <td>${esc(formatShortDate(user.createdAt))}</td>
</tr>`,
    )
    .join('');
  return `<div class="flex flex-wrap space-y-4 md:flex-nowrap md:space-y-0">
  ${settingsNav('users')}
  <div class="flex-grow max-w-3xl">
    <h1 class="text-3xl md:text-4xl font-bold mb-4">${esc(t('users'))}</h1>
    <div class="overflow-x-auto">
      <table class="table">
        <thead><tr><th>${esc(t('name'))}</th><th>${esc(t('email'))}</th><th>${esc(t('role'))}</th><th>${esc(t('created_at'))}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  </div>
</div>`;
}

export interface DashboardUser {
  name: string;
}

export type { AuthUser };
