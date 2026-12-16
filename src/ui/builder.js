import { createApp, reactive } from 'vue';
import TemplateBuilder from '../../app/javascript/template_builder/builder.vue';
import { renderPdfPages } from './pdf-preview.js';
import '../../app/javascript/application.scss';

// The upstream template-builder Vue app is used as-is; this custom element mounts it with the
// template JSON rendered by the Worker and supplies client-rendered PDF page previews (pdf.js)
// in place of Rails ActiveStorage preview URLs.
const SUPPORTED_FIELD_TYPES = ['signature', 'initials', 'text', 'date', 'checkbox'];

if (!window.Turbo) {
  window.Turbo = { visit: (url) => { window.location.href = url; } };
}

class TemplateBuilderElement extends HTMLElement {
  connectedCallback() {
    if (this.app) return;
    const template = reactive(JSON.parse(this.dataset.template || '{}'));
    if (!Array.isArray(template.documents)) template.documents = [];
    if (!Array.isArray(template.fields)) template.fields = [];
    if (!Array.isArray(template.submitters)) template.submitters = [];
    if (!Array.isArray(template.schema)) template.schema = [];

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
      withUploadButton: false,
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
      authenticityToken: '',
      withKba: false,
      withVerification: false,
    });

    this.component = this.app.mount(this);

    for (const doc of template.documents) {
      if (!doc.pdf_url) continue;
      renderPdfPages(doc.pdf_url)
        .then((pages) => {
          if (!Array.isArray(doc.preview_images)) doc.preview_images = [];
          pages.forEach((page, index) => {
            const existing = doc.preview_images.find((img) => Number.parseInt(img.filename, 10) === index);
            if (existing) {
              existing.url = page.dataUrl;
              existing.metadata = { width: page.width, height: page.height };
            } else {
              doc.preview_images.push({
                id: `${doc.uuid}-${index}`,
                url: page.dataUrl,
                metadata: { width: page.width, height: page.height },
                filename: String(index),
              });
            }
          });
          if (!doc.metadata) doc.metadata = {};
          if (!doc.metadata.pdf) doc.metadata.pdf = {};
          doc.metadata.pdf.number_of_pages = pages.length;
        })
        .catch((error) => console.error('Failed to render builder page previews', error));
    }
  }

  disconnectedCallback() {
    this.app?.unmount();
    this.app = null;
  }
}

if (!window.customElements.get('template-builder')) {
  window.customElements.define('template-builder', TemplateBuilderElement);
}
