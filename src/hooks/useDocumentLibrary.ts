import { useCallback, useEffect, useRef, useState } from 'react';
import type { PdfPageText, ResourcePdfIndexRecord, ResourcePdfStoredRecord } from '../types/lamca';
import { validatePdfFile } from '../lib/documentSearch';
import {
  deleteResourceDocument,
  getResourceDocumentBinary,
  listAllDocumentIndexes,
  listTabDocumentIndexes,
  loadDocumentText,
  loadTabPdfsForShare,
  reassignResourceDocument,
  restoreTrashedDocument,
  saveResourceDocument,
  setAsideDocuments,
  trashResourceDocument,
  updateResourceDocumentProgress,
} from '../lib/pdfStorage';

export interface PdfUploadProgress {
  resource: string;
  fileName: string;
  currentPage: number;
  totalPages: number;
}

export interface PdfAttachTarget {
  resourceId: string;
  resourceName: string;
}

const PROGRESS_INTERVAL_MS = 250;

function withoutText(record: ResourcePdfIndexRecord | ResourcePdfStoredRecord): ResourcePdfIndexRecord {
  const { pdfData: _bytes, pages: _pages, ...index } = record as ResourcePdfStoredRecord;
  return index;
}

export function useDocumentLibrary(tabId: string) {
  const [documents, setDocuments] = useState<ResourcePdfIndexRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [textsLoading, setTextsLoading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<PdfUploadProgress | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);

  const tabIdRef = useRef(tabId);
  const documentsRef = useRef(documents);
  tabIdRef.current = tabId;
  documentsRef.current = documents;

  const textCacheRef = useRef(new Map<string, PdfPageText[]>());
  const wantTextsRef = useRef(false);
  const loadTextsSeqRef = useRef(0);
  const pdfOpQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  const enqueuePdfOp = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const next = pdfOpQueueRef.current.catch(() => {}).then(task);
    pdfOpQueueRef.current = next;
    return next;
  }, []);

  const withCachedText = useCallback((doc: ResourcePdfIndexRecord): ResourcePdfIndexRecord => {
    const pages = textCacheRef.current.get(doc.id);
    return pages ? { ...doc, pages } : doc;
  }, []);

  const loadTexts = useCallback(async () => {
    wantTextsRef.current = true;
    const requestTabId = tabIdRef.current;
    const missing = documentsRef.current.filter((d) => !textCacheRef.current.has(d.id));
    if (missing.length === 0) return;
    const seq = ++loadTextsSeqRef.current;
    setTextsLoading(true);
    try {
      const loaded = await Promise.all(
        missing.map(async (doc) => [doc.id, await loadDocumentText(doc.id)] as const)
      );
      for (const [id, pages] of loaded) textCacheRef.current.set(id, pages);
      if (tabIdRef.current === requestTabId) {
        setDocuments((prev) => prev.map(withCachedText));
      }
    } catch (err) {
      if (tabIdRef.current === requestTabId) {
        setUploadError(err instanceof Error ? err.message : 'Unable to read the text of your PDFs.');
      }
    } finally {
      if (loadTextsSeqRef.current === seq) {
        setTextsLoading(false);
      }
    }
  }, [withCachedText]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setUploadError(null);
    setUploadNotice(null);

    listTabDocumentIndexes(tabId)
      .then((records) => {
        if (cancelled) return;
        const next = records.map((r) => {
          if (r.pages) textCacheRef.current.set(r.id, r.pages);
          return withCachedText(r);
        });
        documentsRef.current = next;
        setDocuments(next);
        if (wantTextsRef.current) void loadTexts();
      })
      .catch((err) => {
        if (!cancelled) {
          setUploadError(err instanceof Error ? err.message : 'Unable to load your PDFs.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tabId, withCachedText, loadTexts]);

  useEffect(() => {
    if (!uploadNotice) return;
    const timer = window.setTimeout(() => {
      setUploadNotice(null);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [uploadNotice]);

  const attachPdf = useCallback(
    async (target: PdfAttachTarget, file: File): Promise<ResourcePdfIndexRecord | null> => {
      setUploadError(null);
      setUploadNotice(null);

      const resourceName = target.resourceName.trim() || 'Resource';
      const check = validatePdfFile({
        name: file.name,
        type: file.type,
        size: file.size,
      });
      if (!check.ok) {
        setUploadError(check.error);
        return null;
      }

      try {
        setUploadProgress({
          resource: resourceName,
          fileName: file.name,
          currentPage: 0,
          totalPages: 0,
        });

        const [{ extractPdfPages }, arrayBuffer] = await Promise.all([
          import('../lib/pdfProcessor'),
          file.arrayBuffer(),
        ]);
        let lastProgressMs = 0;
        const extracted = await extractPdfPages(arrayBuffer, (currentPage, totalPages) => {
          const now = performance.now();
          if (currentPage !== totalPages && now - lastProgressMs < PROGRESS_INTERVAL_MS) return;
          lastProgressMs = now;
          setUploadProgress({
            resource: resourceName,
            fileName: file.name,
            currentPage,
            totalPages,
          });
        });

        const id = `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const stored: ResourcePdfStoredRecord = {
          id,
          tabId,
          resourceId: target.resourceId,
          resource: resourceName,
          fileName: file.name,
          sizeBytes: file.size,
          pageCount: extracted.pageCount,
          searchablePageCount: extracted.searchablePageCount,
          uploadedAt: new Date().toISOString(),
          lastPageNumber: 1,
          pages: extracted.pages,
          pdfData: arrayBuffer,
        };

        await saveResourceDocument(stored);
        textCacheRef.current.set(id, extracted.pages);
        const index = withoutText(stored);
        if (tabIdRef.current === tabId) {
          setDocuments((prev) => [withCachedText(index), ...prev]);
        }

        if (extracted.searchablePageCount === 0) {
          setUploadNotice(
            `Attached "${file.name}" (${extracted.pageCount} pages), but no selectable text was found. You can still read every page.`
          );
        } else {
          setUploadNotice(
            `Attached "${file.name}" (${extracted.pageCount} ${
              extracted.pageCount === 1 ? 'page' : 'pages'
            }) to ${resourceName}.`
          );
        }

        return index;
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to read this PDF. It may be damaged or password-protected.';
        setUploadError(`Could not read "${file.name}": ${message}`);
        return null;
      } finally {
        setUploadProgress(null);
      }
    },
    [tabId, withCachedText]
  );

  /** Restores embedded PDFs when opening a shared `.lamca-map.json` file. Rolls back cleanly on partial failure. */
  const importBundledPdfs = useCallback(
    async (records: ResourcePdfStoredRecord[]): Promise<ResourcePdfIndexRecord[]> => {
      const saved: ResourcePdfIndexRecord[] = [];
      try {
        for (const rec of records) {
          await saveResourceDocument(rec);
          if (rec.pages) textCacheRef.current.set(rec.id, rec.pages);
          saved.push(withoutText(rec));
        }
      } catch (err) {
        // Roll back any PDFs already written in this batch so partial failure (e.g. ENOSPC) leaves no orphans.
        for (const item of saved) {
          textCacheRef.current.delete(item.id);
          try {
            await deleteResourceDocument(item.id);
          } catch {
            // Best-effort rollback
          }
        }
        throw err;
      }
      const forCurrent = saved.filter((s) => s.tabId === tabIdRef.current);
      if (forCurrent.length > 0) {
        setDocuments((prev) => [...forCurrent.map(withCachedText), ...prev]);
      }
      return saved;
    },
    [withCachedText]
  );

  /** Saves the last viewed page on a PDF so reopening resumes there automatically. */
  const updateDocumentProgress = useCallback(
    async (docId: string, pageNumber: number) => {
      const existing = documentsRef.current.find((d) => d.id === docId);
      if (!existing) return;
      const clamped = Math.max(1, Math.min(Math.max(1, existing.pageCount), Math.round(pageNumber)));
      if (existing.lastPageNumber === clamped) return;
      const nowIso = new Date().toISOString();
      setDocuments((prev) =>
        prev.map((d) => (d.id === docId ? { ...d, lastPageNumber: clamped, lastOpenedAt: nowIso } : d))
      );
      try {
        await updateResourceDocumentProgress(existing, clamped);
      } catch (err) {
        console.error('Lamca: could not save PDF reading progress.', err);
      }
    },
    []
  );

  /** Reassigns an already registered PDF to another Resource note without re-uploading. */
  const reassignDocument = useCallback(
    (
      docId: string,
      target: { resourceId: string; resourceName: string; tabId?: string }
    ): Promise<{ previous: ResourcePdfIndexRecord; updated: ResourcePdfIndexRecord } | null> =>
      enqueuePdfOp(async () => {
        setUploadError(null);
        let existing = documentsRef.current.find((d) => d.id === docId) ?? null;
        if (!existing) {
          const all = await listAllDocumentIndexes();
          existing = all.find((d) => d.id === docId) ?? null;
        }
        if (!existing) return null;

        const previous = withoutText(existing);
        try {
          const saved = await reassignResourceDocument(previous, target);
          const nextWithText = withCachedText(saved);
          if (saved.tabId === tabIdRef.current) {
            setDocuments((prev) => {
              const exists = prev.some((d) => d.id === docId);
              return exists
                ? prev.map((d) => (d.id === docId ? nextWithText : d))
                : [nextWithText, ...prev];
            });
          } else {
            setDocuments((prev) => prev.filter((d) => d.id !== docId));
          }
          setUploadNotice(`Moved "${saved.fileName}" to ${saved.resource}.`);
          return { previous, updated: withoutText(saved) };
        } catch (err) {
          setUploadError(
            err instanceof Error ? err.message : 'Unable to move this PDF to another resource.'
          );
          return null;
        }
      }),
    [enqueuePdfOp, withCachedText]
  );

  const trashDocument = useCallback(
    (docId: string): Promise<ResourcePdfIndexRecord | null> =>
      enqueuePdfOp(async () => {
        setUploadError(null);
        setUploadNotice(null);
        try {
          let index = documentsRef.current.find((d) => d.id === docId) ?? null;
          if (!index) {
            const all = await listAllDocumentIndexes();
            index = all.find((d) => d.id === docId) ?? null;
          }
          await trashResourceDocument(docId);
          setDocuments((prev) => prev.filter((d) => d.id !== docId));
          return index ? withoutText(index) : null;
        } catch (err) {
          setUploadError(err instanceof Error ? err.message : 'Unable to remove this PDF.');
          return null;
        }
      }),
    [enqueuePdfOp]
  );

  const untrashDocument = useCallback(
    (index: ResourcePdfIndexRecord) =>
      enqueuePdfOp(async () => {
        setUploadNotice(null);
        await restoreTrashedDocument(index.id);
        if (index.tabId === tabIdRef.current) {
          setDocuments((prev) =>
            prev.some((d) => d.id === index.id) ? prev : [withCachedText(index), ...prev]
          );
        }
      }),
    [enqueuePdfOp, withCachedText]
  );

  const trashDocumentsOfResources = useCallback(
    (resourceIds: string[]): Promise<ResourcePdfIndexRecord[]> =>
      enqueuePdfOp(async () => {
        if (resourceIds.length === 0) return [];
        const wanted = new Set(resourceIds);
        const all = await listAllDocumentIndexes();
        const doomed = all.filter((d) => d.resourceId && wanted.has(d.resourceId));
        for (const doc of doomed) await trashResourceDocument(doc.id);
        const doomedIds = new Set(doomed.map((d) => d.id));
        setDocuments((prev) => prev.filter((d) => !doomedIds.has(d.id)));
        return doomed.map(withoutText);
      }),
    [enqueuePdfOp]
  );

  const moveDocumentsOfResourcesToTab = useCallback(
    (
      resourceIds: string[],
      targetTabId: string
    ): Promise<Array<{ docId: string; previousTabId: string; resourceId: string; resourceName: string }>> =>
      enqueuePdfOp(async () => {
        if (resourceIds.length === 0) return [];
        const wanted = new Set(resourceIds);
        const all = await listAllDocumentIndexes();
        const affected = all.filter(
          (d) => d.resourceId && wanted.has(d.resourceId) && d.tabId !== targetTabId
        );
        const moved: Array<{
          docId: string;
          previousTabId: string;
          resourceId: string;
          resourceName: string;
        }> = [];
        for (const doc of affected) {
          const previousTabId = doc.tabId;
          const updated = await reassignResourceDocument(doc, {
            resourceId: doc.resourceId!,
            resourceName: doc.resource,
            tabId: targetTabId,
          });
          moved.push({
            docId: doc.id,
            previousTabId,
            resourceId: doc.resourceId!,
            resourceName: doc.resource,
          });
          if (targetTabId === tabIdRef.current) {
            setDocuments((prev) =>
              prev.some((d) => d.id === doc.id)
                ? prev.map((d) => (d.id === doc.id ? withCachedText(updated) : d))
                : [withCachedText(updated), ...prev]
            );
          } else {
            setDocuments((prev) => prev.filter((d) => d.id !== doc.id));
          }
        }
        return moved;
      }),
    [enqueuePdfOp, withCachedText]
  );

  const setAsideOrphans = useCallback(async (existingResourceIds: Set<string>) => {
    const all = await listAllDocumentIndexes();
    const orphans = all.filter((d) => d.resourceId && !existingResourceIds.has(d.resourceId));
    await setAsideDocuments(orphans.map((d) => d.id));
    if (orphans.length > 0) {
      const ids = new Set(orphans.map((d) => d.id));
      setDocuments((prev) => prev.filter((d) => !ids.has(d.id)));
    }
    return orphans.length;
  }, []);

  const loadDocumentBinary = useCallback(async (docId: string) => {
    return getResourceDocumentBinary(docId);
  }, []);

  const exportTabPdfs = useCallback(async (targetTabId: string) => {
    return loadTabPdfsForShare(targetTabId);
  }, []);

  const clearFeedback = useCallback(() => {
    setUploadError(null);
    setUploadNotice(null);
  }, []);

  return {
    documents,
    loading,
    textsLoading,
    uploadProgress,
    uploadError,
    uploadNotice,
    attachPdf,
    importBundledPdfs,
    updateDocumentProgress,
    reassignDocument,
    trashDocument,
    untrashDocument,
    trashDocumentsOfResources,
    moveDocumentsOfResourcesToTab,
    setAsideOrphans,
    loadTexts,
    loadDocumentBinary,
    exportTabPdfs,
    clearFeedback,
  };
}
