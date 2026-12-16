import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PdfPageText } from '../types/lamca';
import { normalizePageText } from './documentSearch';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ExtractedPdfResult {
  pageCount: number;
  searchablePageCount: number;
  pages: PdfPageText[];
}

/**
 * Extracts text page-by-page locally in the browser using a bundled PDF.js worker.
 * Clones the ArrayBuffer slice before passing to the worker so the caller's buffer stays intact.
 */
export async function extractPdfPages(
  buffer: ArrayBuffer,
  onProgress?: (currentPage: number, totalPages: number) => void
): Promise<ExtractedPdfResult> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer.slice(0)),
  });

  const pdf = await loadingTask.promise;
  try {
    const pageCount = pdf.numPages;
    const pages: PdfPageText[] = [];
    let searchablePageCount = 0;

    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      onProgress?.(pageNumber, pageCount);
      const page = await pdf.getPage(pageNumber);
      const textContent = await page.getTextContent();
      const rawText = textContent.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ');
      const text = normalizePageText(rawText);
      if (text.length > 0) searchablePageCount += 1;
      pages.push({ pageNumber, text });
    }

    return {
      pageCount,
      searchablePageCount,
      pages,
    };
  } finally {
    await loadingTask.destroy();
  }
}

export interface OpenedPdfHandle {
  pdf: pdfjsLib.PDFDocumentProxy;
  destroy: () => Promise<void>;
}

/**
 * Opens a cached PDF document handle for smooth multi-page navigation inside the viewer modal.
 */
export async function openPdfDocumentHandle(buffer: ArrayBuffer): Promise<OpenedPdfHandle> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer.slice(0)),
  });
  const pdf = await loadingTask.promise;
  return {
    pdf,
    destroy: () => loadingTask.destroy(),
  };
}
