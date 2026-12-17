import { createApp, reactive } from 'vue';
import Form from '../../app/javascript/submission_form/form.vue';
import { renderDocumentPreviews } from './pdf-preview.js';
import '../../app/javascript/application.scss';

// Mounts the upstream DocuSeal signing form Vue app (`submission_form`) inside a custom element,
// mirroring upstream app/javascript/form.js. Page preview images are rendered client-side from the
// stored PDFs (pdf.js) because this port has no Rails ActiveStorage preview pipeline.
class SubmissionFormElement extends HTMLElement {
  connectedCallback() {
    if (this.app) return;
    const ds = this.dataset;
    this.appElem = document.createElement('div');
    this.app = createApp(Form, {
      submitter: JSON.parse(ds.submitter || '{}'),
      inviteSubmitters: JSON.parse(ds.inviteSubmitters || '[]'),
      optionalInviteSubmitters: JSON.parse(ds.optionalInviteSubmitters || '[]'),
      schema: JSON.parse(ds.schema || '[]'),
      canSendEmail: false,
      prefillSignature: null,
      prefillInitials: null,
      currentUser: null,
      goToLast: false,
      isDemo: false,
      attribution: true,
      scrollPadding: ds.scrollPadding || '-110px',
      signatureText: null,
      language: ds.language || 'en',
      paymentProvider: null,
      dryRun: ds.dryRun === 'true',
      withSearch: false,
      viewToken: null,
      expand: null,
      withSignatureId: false,
      requireSigningReason: false,
      withConfetti: false,
      nativePlatform: null,
      withFieldLabels: ds.withFieldLabels !== 'false',
      withDisclosure: false,
      reuseSignature: ds.reuseSignature !== 'false',
      withTypedSignature: ds.withTypedSignature !== 'false',
      authenticityToken: '',
      rememberSignature: false,
      values: reactive(JSON.parse(ds.values || '{}')),
      completedButton: {},
      withQrButton: false,
      completedMessage: {},
      completedRedirectUrl: ds.completedRedirectUrl || null,
      attachments: reactive(JSON.parse(ds.attachments || '[]')),
      fields: JSON.parse(ds.fields || '[]'),
      completeButtonContainer: document.getElementById('complete_button_container'),
      searchContainer: document.getElementById('search_container'),
      completeButtonScrollContainer: document.getElementById('complete_button_container_scroll'),
    });
    this.app.mount(this.appElem);
    this.appendChild(this.appElem);
    renderDocumentPreviews();
  }

  disconnectedCallback() {
    this.app?.unmount();
    this.appElem?.remove();
    this.app = null;
  }
}


// Signer decline modal (server-rendered glue for the upstream decline flow; the copied
// submission_form Vue app does not render a decline control under this port's props).
document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const opener = target ? target.closest('[data-decline-open]') : null;
  if (!opener) return;
  event.preventDefault();
  const dialog = document.getElementById('decline_modal');
  if (dialog instanceof HTMLDialogElement && !dialog.open) dialog.showModal();
});

if (!window.customElements.get('submission-form')) {
  window.customElements.define('submission-form', SubmissionFormElement);
}

// If no <submission-form> is on the page (completed view), previews are still useful.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    if (!document.querySelector('submission-form')) renderDocumentPreviews();
  });
} else if (!document.querySelector('submission-form')) {
  renderDocumentPreviews();
}
