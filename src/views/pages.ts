import type {
  AuthUser,
  DocumentMeta,
  FieldValue,
  FieldValues,
  SubmissionDetail,
  TemplateDetail,
  TemplateField,
} from '@shared/types';
import { esc, escWbr, formatDateTime, formatLongDate, formatShortDate, jsonAttr, poweredBy, docusealBanner } from './base';
import { svgIcon } from './icons';
import { t } from './i18n';
import { logoSvg } from './logo';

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

const ROLE_FIELD_COLORS = [
  'bg-red-100',
  'bg-sky-100',
  'bg-emerald-100',
  'bg-yellow-100',
  'bg-purple-100',
  'bg-pink-100',
  'bg-cyan-100',
  'bg-orange-100',
  'bg-lime-100',
  'bg-indigo-100',
];

export function roleColor(index: number): string {
  return ROLE_COLORS[index % ROLE_COLORS.length] ?? ROLE_COLORS[0]!;
}

function submitterStatusLabel(status: string): string {
  if (status === 'pending') return t('awaiting');
  if (status === 'opened') return t('opened');
  if (status === 'completed') return t('completed');
  return status;
}

function submitterBadgeClass(status: string): string {
  if (status === 'completed') return 'badge-success';
  if (status === 'opened') return 'badge-warning';
  return 'badge-info';
}

function dateOrDash(iso: string | null | undefined): string {
  return iso ? formatShortDate(iso) : '—';
}

function deadOrDash(value: string | null | undefined): string {
  return value && value.trim() ? value : '—';
}

/* ------------------------------------------------------------------ */
/* Upstream shared partial equivalents                                 */
/* ------------------------------------------------------------------ */

export function viewToggle(selected: 'templates' | 'submissions'): string {
  const templatesClass =
    selected === 'templates'
      ? 'btn btn-neutral hover:text-neutral-300 !rounded-lg btn-square !p-0 !btn-sm !h-8 !w-9'
      : 'btn !border !rounded-lg btn-square !p-0 !btn-sm !h-8 !w-9';
  const submissionsClass =
    selected === 'submissions'
      ? 'btn btn-neutral hover:text-neutral-300 !rounded-lg btn-square !p-0 !btn-sm !h-8 !w-9'
      : 'btn !border !rounded-lg btn-square !p-0 !btn-sm !h-8 !w-9';
  return `<div class="bg-base-200 px-1.5 rounded-xl py-1 whitespace-nowrap inline-flex items-center">
  <a href="/" class="tooltip tooltip-top tooltip-no-touch ${templatesClass}" data-tip="${esc(t('templates'))}" aria-label="${esc(t('templates'))}">${svgIcon('layout_grid', 'w-6 h-6 stroke-2')}</a>
  <a href="/submissions" class="tooltip tooltip-top tooltip-no-touch ${submissionsClass}" data-tip="${esc(t('submissions'))}" aria-label="${esc(t('submissions'))}">${svgIcon('layout_list', 'w-6 h-6 stroke-2')}</a>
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

/* ------------------------------------------------------------------ */
/* Auth pages                                                          */
/* ------------------------------------------------------------------ */

export function loginBody(): string {
  return `<div class="max-w-lg mx-auto px-2">
  <h1 class="text-4xl font-bold text-center mt-8">${esc(t('sign_in'))}</h1>
  <form method="post" action="/login" class="space-y-6 mt-8">
    <div class="space-y-2" dir="auto">
      <div class="form-control">
        <label for="user_email" class="label">${esc(t('email'))}</label>
        <input type="email" name="email" id="user_email" autofocus autocomplete="email" class="base-input">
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
}

export function templatesDashboardBody(input: { templates: TemplateCardView[] }): string {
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
      <span class="tooltip tooltip-left tooltip-no-touch" data-tip="${esc(t('edit'))}">
        <a href="/templates/${esc(template.id)}/edit" class="btn btn-xs hover:btn-outline bg-base-200 btn-circle" aria-label="${esc(t('edit'))}">${svgIcon('pencil', 'w-4 h-4')}</a>
      </span>
      <span class="tooltip tooltip-left tooltip-no-touch" data-tip="${esc(t('send'))}">
        <a href="/templates/${esc(template.id)}/submissions/new?with_link=true" class="btn btn-xs hover:btn-outline bg-base-200 btn-circle" aria-label="${esc(t('send'))}">${svgIcon('send', 'w-4 h-4')}</a>
      </span>
    </div>
  </div>
</div>`,
    )
    .join('\n');

  const body = `<div class="group/header flex justify-between items-center w-full mb-4">
  <div class="flex items-center flex-grow min-w-0">
    <div class="mr-2">${viewToggle('templates')}</div>
    <h1 class="text-2xl truncate md:text-3xl sm:text-4xl font-bold md:block">${t('document_templates_html')}</h1>
  </div>
  <div class="flex space-x-2 items-center">${uploadFormHeader()}</div>
</div>
${input.templates.length > 0 ? `<div class="grid gap-4 md:grid-cols-3">${cards}</div>` : ''}
${input.templates.length === 0 ? dropzoneForm() : ''}`;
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
}

export interface SubmissionCardView {
  id: string;
  templateId: string;
  templateName: string;
  name: string;
  status: 'pending' | 'completed';
  createdAt: string;
  submitters: SubmissionCardSubmitter[];
  ownerName: string;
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
    <span class="inline">${esc(t('copy_link'))}</span>
  </span>
</button>`;
}

function submissionCard(card: SubmissionCardView, origin: string): string {
  const submitters = card.submitters;
  const single = submitters.length === 1;
  const isCompleted = card.status === 'completed';
  const latest = submitters
    .filter((s) => s.completedAt)
    .sort((a, b) => (a.completedAt! < b.completedAt! ? 1 : -1))[0];
  const firstPending = submitters.find((s) => s.status !== 'completed');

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
      : `<div class="flex-1 min-w-0 md:flex-none">${copyLinkButton(`${origin}/sign/${submitter.token}`)}</div>`;
    return `<div class="bg-base-200 rounded-2xl flex flex-col lg:flex-row">
  ${templateBlock}
  <div class="w-full min-w-0 flex flex-col md:flex-row space-y-4 md:space-y-0 md:justify-between px-5 md:px-6 pb-5 md:items-center pt-5 relative cursor-pointer">
    <div class="min-w-0">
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
    </div>
    <div class="flex space-x-2 items-center z-[1]">
      ${action}
      <div class="flex-1 min-w-0 md:flex-none z-[1]">
        <a href="/submissions/${esc(card.id)}" class="btn btn-outline btn-sm max-sm:text-[13px] w-full md:w-24">${esc(t('view'))}</a>
      </div>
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
      <div class="flex flex-col md:flex-row md:items-center gap-3">
        ${
          isCompleted
            ? `<a href="/submissions/${esc(card.id)}" class="z-[1] tooltip tooltip-no-touch flex" data-tip="${esc(dateOrDash(latest?.completedAt ?? card.createdAt))}">
          <span class="badge ${submitterBadgeClass('completed')} md:w-32 bg-opacity-50 badge-lg uppercase text-sm max-sm:text-[13px] font-semibold">${esc(t('completed'))}</span>
        </a>`
            : ''
        }
        <div class="w-full min-w-0 ${isCompleted ? 'space-y-1' : 'space-y-4'} md:space-y-0">${rows}</div>
      </div>
    </div>
    <div class="flex space-x-2 items-center z-[1]">
      ${isCompleted ? `<div class="flex-1 min-w-0 md:flex-none"><div class="w-full md:w-fit">${downloadLinkButton(`/api/submissions/${card.id}/document`, 'z-[1]')}</div></div>` : ''}
      <div class="flex-1 min-w-0 md:flex-none z-[1]">
        <a href="/submissions/${esc(card.id)}" class="btn btn-outline btn-sm max-sm:text-[13px] w-full md:w-24">${esc(t('view'))}</a>
      </div>
    </div>
    <a href="/submissions/${esc(card.id)}" class="top-0 bottom-0 left-0 right-0 absolute" aria-label="${esc(card.name)}"></a>
  </div>
</div>`;
}

export function submissionsListBody(input: {
  submissions: SubmissionCardView[];
  statusFilter: string;
  origin: string;
}): string {
  const tabs: Array<{ key: string; label: string; icon: string }> = [
    { key: '', label: t('all'), icon: 'list' },
    { key: 'pending', label: t('pending'), icon: 'clock' },
    { key: 'completed', label: t('completed'), icon: 'circle_check' },
  ];
  const tabsHtml = `<div class="flex items-center flex-col md:flex-row md:flex-wrap gap-2 mb-4">
  <div class="flex md:items-end gap-2 md:w-fit">
    ${tabs
      .map(
        (tab) => `<a href="/submissions${tab.key ? `?status=${tab.key}` : ''}" class="${input.statusFilter === tab.key ? 'border-neutral-700' : 'border-neutral-300'} flex h-10 px-2 py-1 text-lg items-center justify-between border text-center text-neutral font-semibold rounded-xl w-full md:w-48 hover:border-neutral-600">
      <div class="flex items-center space-x-1">${svgIcon(tab.icon, 'w-5 h-5')}<span class="font-normal">${esc(tab.label)}</span></div>
    </a>`,
      )
      .join('')}
  </div>
</div>`;

  const cards = input.submissions.map((submission) => submissionCard(submission, input.origin)).join('\n');
  return `<div class="group/header flex justify-between items-center w-full mb-4">
  <div class="flex items-center flex-grow min-w-0">
    <div class="mr-2">${viewToggle('submissions')}</div>
    <h1 class="text-2xl truncate md:text-3xl sm:text-4xl font-bold md:block">${esc(t('submissions'))}</h1>
  </div>
  <div class="flex space-x-2 items-center">${uploadFormHeader()}</div>
</div>
${tabsHtml}
${
    input.submissions.length > 0
      ? `<div class="space-y-4">${cards}</div>`
      : `<div class="text-center"><div class="mt-16 text-3xl font-semibold">${
          input.statusFilter ? esc(t('submissions_not_found')) : esc(t('no_submissions_yet'))
        }</div></div>${!input.statusFilter ? `<p class="text-center mt-3 opacity-70">Upload a document template and send it to a signer to create a submission.</p>` : ''}`
  }`;
}

/* ------------------------------------------------------------------ */
/* Submissions (send) page                                             */
/* ------------------------------------------------------------------ */

export function sendSubmissionBody(input: { template: TemplateDetail }): string {
  const roles = input.template.submitters;
  const roleRows = roles
    .map(
      (role, index) => `<div class="border border-base-300 rounded-2xl p-4 space-y-3">
  <div class="flex items-center space-x-2">
    <span class="mx-1 w-3 h-3 shrink-0 rounded-full ${roleColor(index)}"></span>
    <span class="text-lg font-medium" dir="auto">${esc(role.role || `Signer ${index + 1}`)}</span>
  </div>
  <div class="form-control">
    <label for="signer_name_${index}" class="label">${esc(t('name'))}</label>
    <input required type="text" name="signers[${index}][name]" id="signer_name_${index}" autocomplete="off" class="base-input" placeholder="${esc(role.role || 'Signer')}">
  </div>
  <div class="form-control">
    <label for="signer_email_${index}" class="label">${esc(t('email'))}</label>
    <input type="email" name="signers[${index}][email]" id="signer_email_${index}" autocomplete="off" class="base-input" placeholder="name@example.com">
  </div>
</div>`,
    )
    .join('\n');

  return `<div class="max-w-2xl mx-auto px-2">
  <h1 class="text-4xl font-bold text-center mt-8 mb-2">${esc(t('add_new_recipients'))}</h1>
  <p class="text-center opacity-70 mb-8">${esc(input.template.name)}</p>
  <form method="post" action="/templates/${esc(input.template.id)}/submissions" class="space-y-6">
    <div class="space-y-4">${roleRows}</div>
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
  return value.text ?? '';
}

function hasFieldValue(field: TemplateField, value: FieldValue | undefined): boolean {
  if (!value) return false;
  if (field.type === 'signature' || field.type === 'initials') return Boolean(value.imageDataUrl);
  if (field.type === 'checkbox') return value.checked === true;
  return Boolean(value.text && value.text.trim());
}

function fieldValueCard(field: TemplateField, value: FieldValue | undefined): string {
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
  return `<div class="pt-2.5 border-b border-base-300">
  <div class="text-xs font-medium uppercase mb-0.5" dir="auto">${label}</div>
  <div dir="auto"><div class="whitespace-pre-wrap">${esc(fieldValueText(field, value))}</div></div>
</div>`;
}

function pageOverlay(
  fields: TemplateField[],
  valuesByField: Map<string, FieldValue>,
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
        const text = field.type === 'date' ? (value?.text ?? '') : (value?.text ?? '');
        return `<div class="absolute overflow-hidden" style="${position}"><div class="flex h-full w-full items-center px-1"><span class="w-full truncate text-sm">${esc(text)}</span></div></div>`;
      });
    })
    .join('');
}

export function submissionDetailBody(input: { detail: SubmissionDetail; origin: string }): string {
  const { detail, origin } = input;
  const pagesHtml: string[] = [];
  const docIndex = new Map(detail.documents.map((doc) => [doc.id, doc]));

  // Values across all submitters keyed by field id (matches upstream merging of submitter values).
  const valuesByField = new Map<string, FieldValue>();
  for (const submitter of detail.submitters) {
    for (const [fieldId, value] of Object.entries(submitter.values)) valuesByField.set(fieldId, value);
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
  <div class="top-0 bottom-0 left-0 right-0 absolute">${pageOverlay(fieldsByPage.get(`${doc.id}:${index}`) ?? [], valuesByField, doc.id, index)}</div>
</page-container>`);
    }
    pagesHtml.push(`<div id="document-${esc(doc.id)}" data-document-pdf-url="/api/templates/${esc(detail.templateId)}/documents/${esc(doc.id)}/file">${docPages.join('\n')}</div>`);
  }

  const parties = detail.submitters
    .map((submitter, index) => {
      const roleFields = detail.fields.filter((field) => field.submitterId === submitter.templateSubmitterId);
      const valuesCards = roleFields
        .map((field) => fieldValueCard(field, submitter.values[field.id]))
        .join('');
      const pending = submitter.status !== 'completed';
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
          : esc(t('not_completed_yet'))
      }</span>
    </div>
    ${
      pending
        ? `<div class="mt-2 mb-1">
      <button type="button" data-copy-value="${esc(signLink)}" data-copied-text="${esc(t('copied'))}" class="btn btn-sm btn-primary w-full">
        <span class="flex items-center justify-center space-x-1">${svgIcon('copy', 'w-4 h-4')}<span>${esc(t('copy_link'))}</span></span>
      </button>
    </div>
    <div class="mt-2 mb-1">
      <a class="btn btn-sm btn-primary w-full" target="_blank" href="/sign/${esc(submitter.token)}">${esc(t('sign_in_person'))}</a>
    </div>`
        : ''
    }
  </div>
</div>
<div class="px-1.5 mb-4">${valuesCards}</div>`;
    })
    .join('\n');

  const firstPending = detail.submitters.find((submitter) => submitter.status !== 'completed');
  const topActions = detail.hasSignedPdf
    ? `<a href="/api/submissions/${esc(detail.id)}/document" class="base-button" download aria-label="${esc(t('download'))}">
  <span class="flex items-center justify-center space-x-2">${svgIcon('download', 'w-6 h-6')}<span class="hidden md:inline">${esc(t('download'))}</span></span>
</a>`
    : firstPending
      ? `<button type="button" data-copy-value="${esc(`${origin}/sign/${firstPending.token}`)}" data-copied-text="${esc(t('copied'))}" class="base-button" aria-label="${esc(t('copy_link'))}">
  <span class="flex items-center justify-center space-x-2">${svgIcon('copy', 'w-6 h-6')}<span class="hidden md:inline">${esc(t('copy_link'))}</span></span>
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
  values: Record<string, string | boolean>;
  attachments: Array<{ uuid: string; url: string; filename: string; content_type: string; created_at: string }>;
  schema: Array<{ attachment_uuid: string; name: string }>;
  documents: DocumentMeta[];
}

export function signerBody(input: SignerShellInput): string {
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
      return `<div id="document-${esc(doc.id)}" data-document-pdf-url="/api/sign/${esc(input.token)}/documents/${esc(doc.id)}">
  <div class="sr_only_content"></div>
  ${pages.join('\n')}
</div>`;
    })
    .join('\n');

  return `<div style="max-height: -webkit-fill-available;">
  <div id="scrollbox">
    <div id="sr_only_content"></div>
    <div class="mx-auto block pb-72" style="max-width: 1000px">
      <div class="flex mt-4">${docusealBanner()}</div>
      <header id="signing_form_header" class="sticky min-[1230px]:static top-0 z-50 bg-base-100 py-2 px-2 flex items-center md:-mx-[8px]" style="margin-bottom: -16px">
        <h1 class="text-xl md:text-2xl font-medium focus:text-clip" style="width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${esc(input.submissionName)}</h1>
        <div class="flex items-center gap-2 group" style="margin-left: 20px; flex-shrink: 0">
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
        data-completed-redirect-url="/sign/${esc(input.token)}/completed"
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
        data-dry-run="false"
        data-expand="null"
        data-scroll-padding="-110px"
        data-language="en"
      ></submission-form>
    </div>
  </div>
</div>`;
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
      <div class="flex items-center bg-base-200 rounded-xl p-4 mb-4">
        <div class="flex items-center">
          <div class="mr-3">${svgIcon('writing_sign', 'w-10 h-10')}</div>
          <div>
            <p dir="auto" class="text-lg font-bold mb-1">${esc(input.submissionName)}</p>
            <p dir="auto" class="text-sm">${
              input.completedAt
                ? esc(t('signed_on_time', { time: formatLongDate(input.completedAt) }))
                : esc(t('completed'))
            }</p>
          </div>
        </div>
      </div>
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

export interface DashboardUser {
  name: string;
}

export type { AuthUser };
