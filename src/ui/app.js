import '../../app/javascript/application.scss';
import { renderDocumentPreviews } from './pdf-preview.js';

// Minimal interaction glue for the server-rendered DocuSeal pages. Dropdowns and other
// DaisyUI behaviours rely on native CSS/focus; this only handles uploads, copy, flash and tabs.

document.addEventListener('change', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.matches('input[type="file"][data-autosubmit]')) {
    const form = target.form;
    if (form && target.files && target.files.length > 0) form.submit();
  }
});

document.addEventListener('click', async (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  const copyButton = target.closest('[data-copy-value]');
  if (copyButton) {
    event.preventDefault();
    const value = copyButton.getAttribute('data-copy-value') || '';
    try {
      await navigator.clipboard.writeText(value);
      const label = copyButton.querySelector('[data-copy-label]');
      if (label) {
        const original = label.textContent;
        label.textContent = copyButton.getAttribute('data-copied-text') || 'Copied';
        window.setTimeout(() => {
          label.textContent = original;
        }, 2000);
      }
    } catch {
      window.prompt('Copy this link', value);
    }
    return;
  }

  const trigger = target.closest('[data-trigger-input]');
  if (trigger) {
    const input = document.getElementById(trigger.getAttribute('data-trigger-input'));
    if (input) {
      event.preventDefault();
      input.click();
    }
  }
});

document.addEventListener('submit', (event) => {
  const form = event.target instanceof HTMLFormElement ? event.target : null;
  if (!form) return;
  const message = form.getAttribute('data-confirm');
  if (message && !window.confirm(message)) event.preventDefault();
});

let submissionGroupIndex = 1;
document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const addButton = target.closest('[data-add-submission-group]');
  if (addButton) {
    event.preventDefault();
    const template = document.getElementById('submission_group_template');
    const container = document.getElementById('extra_submission_groups');
    if (!template || !container) return;
    const index = submissionGroupIndex++;
    const html = template.innerHTML
      .replaceAll('__GROUP__', String(index))
      .replaceAll('__GROUP_PLUS_ONE__', String(index + 1));
    const wrapper = document.createElement('div');
    wrapper.innerHTML = html.trim();
    const group = wrapper.firstElementChild;
    if (group) container.appendChild(group);
    return;
  }
  const removeButton = target.closest('[data-remove-submission-group]');
  if (removeButton) {
    event.preventDefault();
    const group = removeButton.closest('#extra_submission_groups > *');
    group?.remove();
  }
});

document.addEventListener('change', (event) => {
  const target = event.target;
  if (target instanceof HTMLSelectElement && target.matches('[data-autosubmit-select]')) {
    target.form?.submit();
  }
});

window.addEventListener('DOMContentLoaded', () => {
  renderDocumentPreviews();
  const flash = document.querySelector('[data-flash]');
  if (flash) {
    window.setTimeout(() => flash.remove(), 6000);
    // Flash messages live in query params (?notice= / ?error=). Strip them after rendering so a
    // reload does not show a stale status line.
    const url = new URL(window.location.href);
    if (url.searchParams.has('notice') || url.searchParams.has('error')) {
      url.searchParams.delete('notice');
      url.searchParams.delete('error');
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    }
  }
});
