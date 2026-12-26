import type { AuthUser } from '@shared/types';
import { ASSETS } from '../generated-assets';
import { esc, initials } from './base';
import { logoSvg } from './logo';
import { svgIcon } from './icons';
import { t } from './i18n';

export interface FlashMessage {
  type: 'notice' | 'alert';
  message: string;
}

function dedupe(values: string[]): string[] {
  return [...new Set(values)];
}

function cssLinks(files: string[]): string {
  return dedupe(files)
    .map((href) => `<link rel="stylesheet" href="${esc(href)}">`)
    .join('\n');
}

function scriptTags(files: string[]): string {
  return dedupe(files)
    .map((src) => `<script type="module" src="${esc(src)}" defer></script>`)
    .join('\n');
}

function headMeta(title: string): string {
  const description =
    'Open source, self-hosted tool to streamline document filling and signing. Create custom PDF forms to complete and sign with an easy to use online tool.';
  return `<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="DocuFlare">
<meta name="theme-color" content="#faf7f5">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-icon-180x180.png">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
<link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png">
<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">`;
}

export function renderFlash(flash?: FlashMessage | null): string {
  if (!flash) return '';
  const notice = flash.type === 'notice';
  return `<div id="flash" data-flash class="fixed top-0 inset-x-0 z-50 block pointer-events-none">
  <div class="w-fit max-w-xl mx-auto mt-1.5 pointer-events-auto">
    <div class="px-4 py-3 rounded-2xl bg-base-200 shadow flex items-center gap-3 mx-4 md:mx-0">
      ${svgIcon(notice ? 'info_circle' : 'exclamation_circle', `flex-none w-6 h-6 ${notice ? 'stroke-info' : 'stroke-error'}`)}
      <div class="mr-1"><span>${esc(flash.message)}</span></div>
    </div>
  </div>
</div>`;
}

/** Upstream shared/_navbar (adapted: single-owner instance, only available links). */
export function navbar(user: AuthUser | null, path: string): string {
  const brand = `<a href="/" class="text-2xl font-bold items-center flex space-x-2">${logoSvg()} <span>DocuFlare</span></a>`;
  if (!user) {
    const showSignIn = path !== '/login' && path !== '/setup';
    return `<nav class="max-w-6xl mb-4 mx-auto px-4 md:px-2 py-3 flex items-center justify-between">
  <div class="flex items-center space-x-4">${brand}</div>
  <div class="flex space-x-2">
    ${
      showSignIn
        ? `<a href="/login" class="font-medium text-lg"><span class="flex items-center justify-center space-x-1">${svgIcon('login', 'w-6 h-6')}<span>${esc(t('sign_in'))}</span></span></a>`
        : ''
    }
  </div>
</nav>`;
  }
  return `<nav class="max-w-6xl mb-4 mx-auto px-4 md:px-2 py-3 flex items-center justify-between">
  <div class="flex items-center space-x-4">${brand}</div>
  <div class="space-x-4 flex items-center">
    <div class="flex items-center justify-center space-x-4 mr-1">
      <a href="/settings/profile" class="hidden md:inline-flex font-medium text-lg" id="account_settings_button">${esc(t('settings'))}</a>
    </div>
    <div class="dropdown dropdown-end">
      <label tabindex="0" class="cursor-pointer bg-base-content text-purple-300 rounded-full p-2 w-9 justify-center flex">
        <span class="text-sm align-text-top">${esc(initials(user.name))}</span>
      </label>
      <ul tabindex="0" class="z-10 dropdown-content p-2 mt-2 shadow menu text-base bg-base-100 rounded-box text-right" style="min-width: 180px;">
        <li class="md:hidden">
          <a href="/settings/profile" class="flex items-center">
            ${svgIcon('adjustments', 'w-5 h-5 flex-shrink-0 stroke-2')}
            <span class="mr-1 whitespace-nowrap">${esc(t('settings'))}</span>
          </a>
        </li>
        <li class="hidden md:list-item">
          <a href="/settings/profile" class="flex items-center">
            ${svgIcon('adjustments', 'w-5 h-5 flex-shrink-0 stroke-2')}
            <span class="mr-1 whitespace-nowrap">${esc(t('profile'))}</span>
          </a>
        </li>
        <li>
          <a href="/settings/email" class="flex items-center">
            ${svgIcon('mail', 'w-5 h-5 flex-shrink-0 stroke-2')}
            <span class="mr-1 whitespace-nowrap">Email</span>
          </a>
        </li>
        <li>
          <a href="/settings/api" class="flex items-center">
            ${svgIcon('api', 'w-5 h-5 flex-shrink-0 stroke-2')}
            <span class="mr-1 whitespace-nowrap">API</span>
          </a>
        </li>
        <li>
          <a href="/settings/webhooks" class="flex items-center">
            ${svgIcon('world', 'w-5 h-5 flex-shrink-0 stroke-2')}
            <span class="mr-1 whitespace-nowrap">Webhooks</span>
          </a>
        </li>
        <li>
          <button form="destroy_user_session_form" class="text-left">
            ${svgIcon('logout', 'w-5 h-5 flex-shrink-0 stroke-2 inline')}
            <span class="whitespace-nowrap">${esc(t('sign_out'))}</span>
          </button>
          <form id="destroy_user_session_form" method="post" action="/logout" class="hidden"></form>
        </li>
      </ul>
    </div>
  </div>
</nav>`;
}

export interface StandardPageOptions {
  title?: string;
  body: string;
  user: AuthUser | null;
  path: string;
  flash?: FlashMessage | null;
  extraScripts?: string[];
  extraCss?: string[];
}

/** Upstream layouts/application.html.erb equivalent: navbar + max-w-6xl main + flash. */
export function standardPage(options: StandardPageOptions): string {
  const title = options.title ?? 'DocuFlare';
  return `<!DOCTYPE html>
<html data-theme="docuseal" lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${headMeta(title)}
${cssLinks([...ASSETS.app.css, ...(options.extraCss ?? [])])}
${scriptTags([ASSETS.app.file, ...(options.extraScripts ?? [])])}
</head>
<body>
${navbar(options.user, options.path)}
<main class="max-w-6xl mx-auto px-4 md:px-2 mb-8">
${options.body}
</main>
${renderFlash(options.flash)}
</body>
</html>`;
}

/** Upstream layouts/plain.html.erb equivalent (used by the template builder). */
export function plainPage(options: { title: string; body: string; extraScripts?: string[]; extraCss?: string[] }): string {
  return `<!DOCTYPE html>
<html data-theme="docuseal" lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${headMeta(options.title)}
${cssLinks([...ASSETS.builder.css, ...(options.extraCss ?? [])])}
${scriptTags([ASSETS.app.file, ...(options.extraScripts ?? [])])}
</head>
<body>
<main>
${options.body}
</main>
</body>
</html>`;
}

/** Upstream layouts/form.html.erb equivalent (used by the signer form and completed view). */
export function formPage(options: { title: string; body: string; extraScripts?: string[]; extraHead?: string }): string {
  return `<!DOCTYPE html>
<html data-theme="docuseal" lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${headMeta(options.title)}
${cssLinks(ASSETS.sign.css)}
${scriptTags([ASSETS.sign.file, ...(options.extraScripts ?? [])])}
${options.extraHead ?? ''}
</head>
<body>
<main>
${options.body}
</main>
</body>
</html>`;
}

/** Upstream static 404 page (app/views/errors/404.html) used for invalid signing links. */
export function notFoundPage(message = "Sorry, we couldn't find this page."): string {
  return `<!DOCTYPE html>
<html data-theme="docuseal" lang="en">
  <head>
    <title>The page you were looking for doesn't exist (404)</title>
    <meta name="viewport" content="width=device-width,initial-scale=1">
    ${cssLinks(ASSETS.app.css)}
    <style>
    .error-page { background-color: #FAF7F4; color: #2E2F30; text-align: center; font-family: inherit; margin: 0; }
    .error-page h1 { font-weight: 700; font-size: 10em; color: #3BBFF7; margin: 0 0 0.1em; }
    .error-page h2 { font-weight: 600; font-size: 1.75em; color: #291434; margin: 0.5em 0; }
    .error-page a.btn { display: inline-block; width: auto; background-color: #291434; padding: 1em 1.5em; border-radius: 25px; color: #ffffff; text-decoration: none; margin: 1em 0; text-transform: uppercase; }
    .error-page div.dialog { width: 95%; max-width: 33em; margin: 6em auto 0; }
    .error-page h2 { font-family: inherit; }
    </style>
  </head>
  <body class="error-page">
    <div class="dialog">
      <div>
        <h1>404</h1>
        <h2>${esc(message)}</h2>
      </div>
      <a rel="noopener noreferrer" href="/" class="btn">Back to homepage</a>
    </div>
  </body>
</html>`;
}
