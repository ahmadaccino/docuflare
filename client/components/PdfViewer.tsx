import { useEffect, useRef, useState, type ReactNode } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { DocumentMeta } from '@shared/types';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;

export interface PdfPageInfo {
  documentId: string;
  pageIndex: number;
  width: number;
  height: number;
}

interface PageSize {
  width: number;
  height: number;
}

interface LoadedDoc {
  meta: DocumentMeta;
  pdf: PDFDocumentProxy;
  pages: PageSize[];
}

interface PdfViewerProps {
  documents: DocumentMeta[];
  docUrl: (documentId: string) => string;
  renderOverlay?: (page: PdfPageInfo) => ReactNode;
  renderPageFooter?: (page: PdfPageInfo) => ReactNode;
}

export function PdfViewer({ documents, docUrl, renderOverlay, renderPageFooter }: PdfViewerProps) {
  const [loaded, setLoaded] = useState<LoadedDoc[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const docsRef = useRef<LoadedDoc[]>([]);

  useEffect(() => {
    let cancelled = false;
    const previous = docsRef.current;
    docsRef.current = [];
    for (const doc of previous) void doc.pdf.destroy();
    setLoading(true);
    setError(null);
    setLoaded([]);

    void (async () => {
      try {
        const next: LoadedDoc[] = [];
        for (const meta of documents) {
          const response = await fetch(docUrl(meta.id), { credentials: 'same-origin' });
          if (!response.ok) throw new Error(`Could not load ${meta.name} (HTTP ${response.status})`);
          const data = new Uint8Array(await response.arrayBuffer());
          const pdf = await pdfjsLib.getDocument({ data }).promise;
          const pageCount = pdf.numPages;
          const pages: PageSize[] = [];
          for (let i = 0; i < pageCount; i++) {
            const page = await pdf.getPage(i + 1);
            const viewport = page.getViewport({ scale: 1 });
            pages.push({ width: viewport.width, height: viewport.height });
          }
          next.push({ meta, pdf, pages });
          if (cancelled) {
            void pdf.destroy();
            return;
          }
        }
        if (cancelled) {
          for (const doc of next) void doc.pdf.destroy();
          return;
        }
        docsRef.current = next;
        setLoaded(next);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load the PDF');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      for (const doc of docsRef.current) void doc.pdf.destroy();
      docsRef.current = [];
    };
  }, [documents, docUrl]);

  if (error) {
    return (
      <div className="banner banner-error" role="alert">
        {error}
      </div>
    );
  }

  if (loading) {
    return (
      <div className="pdf-loading" role="status" aria-live="polite">
        <span className="spinner" aria-hidden="true" />
        <span>Loading document…</span>
      </div>
    );
  }

  if (documents.length === 0) {
    return <div className="pdf-empty">No document uploaded yet.</div>;
  }

  return (
    <div className="pdf-stack">
      {loaded.map((doc) =>
        doc.pages.map((size, pageIndex) => {
          const info: PdfPageInfo = {
            documentId: doc.meta.id,
            pageIndex,
            width: size.width,
            height: size.height,
          };
          return (
            <div className="pdf-page-wrap" key={`${doc.meta.id}-${pageIndex}`}>
              <div className="pdf-page" style={{ aspectRatio: `${size.width} / ${size.height}` }}>
                <PdfPageCanvas pdf={doc.pdf} pageIndex={pageIndex} />
                {renderOverlay ? <div className="pdf-overlay">{renderOverlay(info)}</div> : null}
              </div>
              {renderPageFooter ? <div className="pdf-page-footer">{renderPageFooter(info)}</div> : null}
            </div>
          );
        }),
      )}
    </div>
  );
}

function PdfPageCanvas({ pdf, pageIndex }: { pdf: PDFDocumentProxy; pageIndex: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let renderTask: ReturnType<NonNullable<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']>> | null = null;

    void (async () => {
      try {
        const page = await pdf.getPage(pageIndex + 1);
        if (cancelled) return;
        const viewport = page.getViewport({ scale: 1.6 });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const context = canvas.getContext('2d');
        if (!context) return;
        renderTask = page.render({ canvas, canvasContext: context, viewport });
        await renderTask.promise;
      } catch (err) {
        if (!cancelled) console.error('PDF page render failed', err);
      }
    })();

    return () => {
      cancelled = true;
      if (renderTask) renderTask.cancel();
    };
  }, [pdf, pageIndex]);

  return <canvas ref={canvasRef} className="pdf-canvas" aria-label={`Document page ${pageIndex + 1}`} />;
}
