import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

/**
 * Render every page of a PDF (fetched from `url`) to JPEG data URLs for use as page previews
 * in the upstream DocuSeal builder and signer views, which expect preview image URLs.
 */
export async function renderPdfPages(url, { scale = 1.4 } = {}) {
  const response = await fetch(url, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`Failed to load PDF (${response.status})`);
  const data = new Uint8Array(await response.arrayBuffer());
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  const pages = [];
  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas 2D context unavailable');
      await page.render({ canvas, canvasContext: context, viewport }).promise;
      pages.push({
        dataUrl: canvas.toDataURL('image/jpeg', 0.82),
        width: Math.round(base.width),
        height: Math.round(base.height),
      });
    }
  } finally {
    await pdf.destroy();
  }
  return pages;
}

/**
 * Fills server-rendered page containers (`[data-document-pdf-url]` groups with `[data-pdf-page]`
 * children and an `<img>`) with client-rendered previews from the stored PDF.
 */
export function renderDocumentPreviews(root = document) {
  root.querySelectorAll('[data-document-pdf-url]').forEach((group) => {
    const url = group.getAttribute('data-document-pdf-url');
    if (!url) return;
    renderPdfPages(url)
      .then((pages) => {
        group.querySelectorAll('[data-pdf-page]').forEach((container, index) => {
          const page = pages[index];
          if (!page) return;
          container.style.aspectRatio = `${page.width} / ${page.height}`;
          const img = container.querySelector('img');
          if (img) img.src = page.dataUrl;
        });
      })
      .catch((error) => console.error('Failed to render document page previews', error));
  });
}
