import { createApp, reactive, watch } from 'vue';
import TemplateBuilder from '../../app/javascript/template_builder/builder.vue';
import { renderPdfPages } from './pdf-preview.js';
import '../../app/javascript/application.scss';
import './glue.css';

// The upstream template-builder Vue app is used as-is; this custom element mounts it into an
// inner <div> (upstream's ResizeObserver looks for `div[data-v-app]`, which Vue only sets on the
// mount container) with the template JSON rendered by the Worker and supplies client-rendered PDF
// page previews (pdf.js) in place of Rails ActiveStorage preview URLs.
const SUPPORTED_FIELD_TYPES = [
  'signature',
  'initials',
  'text',
  'date',
  'checkbox',
  'number',
  'select',
  'radio',
  'multiple',
  'image',
  'file',
  'stamp',
  'cells',
  'phone',
];

if (!window.Turbo) {
  window.Turbo = { visit: (url) => { window.location.href = url; } };
}

function csrfToken() {
  const meta = document.querySelector('meta[name="csrf-token"]');
  return meta ? meta.getAttribute('content') || '' : '';
}

class TemplateBuilderElement extends HTMLElement {
  connectedCallback() {
    if (this.app) return;
    const template = reactive(JSON.parse(this.dataset.template || '{}'));
    if (!Array.isArray(template.documents)) template.documents = [];
    if (!Array.isArray(template.fields)) template.fields = [];
    if (!Array.isArray(template.submitters)) template.submitters = [];
    if (!Array.isArray(template.schema)) template.schema = [];

    // Vue sets data-v-app on the mount container; upstream builder.vue queries it on resize.
    this.mountEl = document.createElement('div');
    this.mountEl.className = 'h-full';
    this.appendChild(this.mountEl);

    this.app = createApp(TemplateBuilder, {
      template,
      customFields: reactive([]),
      dateFormats: [],
      autosave: true,
      dynamicDocuments: reactive([]),
      backgroundColor: '#faf7f5',
      locale: 'en',
      fieldTypes: SUPPORTED_FIELD_TYPES,
      withPhone: false,
      withPayment: false,
      withStripe: false,
      withPaypal: false,
      isStripeConnected: false,
      isPaypalConnected: false,
      withFormula: false,
      withConditions: false,
      withDynamicDocuments: false,
      withGoogleDrive: false,
      withPrefillable: false,
      withCustomFields: false,
      withCustomFieldsTab: false,
      withLogo: true,
      withTitle: true,
      editable: true,
      withFieldsDetection: false,
      withDetectExistingFields: false,
      withRevisions: false,
      withRevisionsMenu: false,
      withSendButton: true,
      withSignYourselfButton: false,
      withUploadButton: true,
      withAddPageButton: false,
      withDownload: false,
      withReplaceAndCloneUpload: false,
      withSearch: false,
      withStickySubmitters: true,
      pagePreviewFormat: '.jpg',
      currencies: [],
      acceptFileTypes: 'application/pdf',
      showTourStartForm: false,
      nativePlatform: '',
      nativeView: '',
      authenticityToken: csrfToken(),
      withKba: false,
      withVerification: false,
    });

    this.component = this.app.mount(this.mountEl);

    const renderDocumentPreviews = () => {
      for (const doc of template.documents) {
        if (!doc.pdf_url) continue;
        const pages = Array.isArray(doc.preview_images) ? doc.preview_images : [];
        if (!Array.isArray(doc.preview_images)) doc.preview_images = pages;
        const complete = pages.length > 0 && pages.every((img) => img.url && img.url.startsWith('data:'));
        if (complete) continue;
        renderPdfPages(doc.pdf_url)
          .then((rendered) => {
            if (!Array.isArray(doc.preview_images)) doc.preview_images = [];
            doc.preview_images.splice(0, doc.preview_images.length);
            rendered.forEach((page, index) => {
              doc.preview_images.push({
                id: `${doc.uuid}-${index}`,
                url: page.dataUrl,
                metadata: { width: page.width, height: page.height },
                filename: String(index),
              });
            });
            if (!doc.metadata) doc.metadata = {};
            if (!doc.metadata.pdf) doc.metadata.pdf = {};
            doc.metadata.pdf.number_of_pages = rendered.length;
          })
          .catch((error) => console.error('Failed to render builder page previews', error));
      }
    };

    this.stopWatch = watch(
      () => template.documents.map((doc) => `${doc.uuid}:${doc.pdf_url ?? ''}`).join('|'),
      () => renderDocumentPreviews(),
    );
    renderDocumentPreviews();
  }

  disconnectedCallback() {
    this.stopWatch?.();
    this.app?.unmount();
    this.app = null;
  }
}

if (!window.customElements.get('template-builder')) {
  window.customElements.define('template-builder', TemplateBuilderElement);
}
