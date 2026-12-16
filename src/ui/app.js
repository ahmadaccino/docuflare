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

window.addEventListener('DOMContentLoaded', () => {
  renderDocumentPreviews();
  const flash = document.querySelector('[data-flash]');
  if (flash) {
    window.setTimeout(() => flash.remove(), 6000);
  }
});
