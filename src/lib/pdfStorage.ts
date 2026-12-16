import type {
  PdfPageText,
  ResourcePdfIndexRecord,
  ResourcePdfStoredRecord,
} from '../types/lamca';
import type { ShareablePdfInput } from './mapPack.ts';
import { desktopApi } from './desktop.ts';

function normalizeRecord(
  raw: (ResourcePdfIndexRecord | ResourcePdfStoredRecord) & { topic?: string }
): ResourcePdfIndexRecord {
  const { pdfData: _ignored, topic: legacyTopic, ...rest } = raw as ResourcePdfStoredRecord & {
    topic?: string;
  };
  return {
    ...rest,
    resource: rest.resource || legacyTopic || 'General',
  };
}

export async function listTabDocumentIndexes(tabId: string): Promise<ResourcePdfIndexRecord[]> {
  const records = await desktopApi().listPdfs(tabId);
  return records.map((r) => normalizeRecord(r));
}

export async function listAllDocumentIndexes(): Promise<ResourcePdfIndexRecord[]> {
  const records = await desktopApi().listPdfs(null);
  return records.map((r) => normalizeRecord(r));
}

export function loadDocumentText(docId: string): Promise<PdfPageText[]> {
  return desktopApi().readPdfText(docId);
}

export async function saveResourceDocument(record: ResourcePdfStoredRecord): Promise<void> {
  const { pdfData, ...index } = record;
  await desktopApi().savePdf(index, pdfData);
}

export async function getResourceDocumentBinary(docId: string): Promise<ArrayBuffer | null> {
  const bytes = await desktopApi().readPdf(docId);
  if (!bytes) return null;
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

const progressQueues = new Map<string, Promise<unknown>>();

async function readLatestPersistedMeta(
  api: ReturnType<typeof desktopApi>,
  fallbackRecord: ResourcePdfIndexRecord
): Promise<ResourcePdfIndexRecord | null> {
  if (typeof api.listPdfs !== 'function') {
    return normalizeRecord(fallbackRecord);
  }
  const all = await api.listPdfs(null);
  const found = all.find((d) => d.id === fallbackRecord.id);
  return found ? normalizeRecord(found) : null;
}

async function persistMergedMeta(
  api: ReturnType<typeof desktopApi>,
  updated: ResourcePdfIndexRecord,
  fallbackPages?: PdfPageText[]
): Promise<void> {
  if (typeof api.updatePdfMeta === 'function') {
    await api.updatePdfMeta(updated);
    return;
  }
  const [bytes, pages] = await Promise.all([
    api.readPdf(updated.id),
    fallbackPages
      ? Promise.resolve(fallbackPages)
      : typeof api.readPdfText === 'function'
        ? api.readPdfText(updated.id)
        : Promise.resolve([]),
  ]);
  if (bytes) {
    await api.savePdf({ ...updated, pages }, bytes);
  }
}

/**
 * Persists the last page the student read on a PDF without rewriting its binary or extracted text.
 * Serializes rapid concurrent updates and merges onto the latest persisted metadata so concurrent
 * reassignments are never overwritten and deleted/trashed PDFs are never resurrected.
 */
export function updateResourceDocumentProgress(
  record: ResourcePdfIndexRecord,
  pageNumber: number
): Promise<ResourcePdfIndexRecord> {
  const prev = progressQueues.get(record.id) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async (): Promise<ResourcePdfIndexRecord> => {
      const api = desktopApi();
      const latest = await readLatestPersistedMeta(api, record);
      if (!latest) {
        return record;
      }
      const clampedPage = Math.max(
        1,
        Math.min(Math.max(1, latest.pageCount), Math.round(pageNumber))
      );
      const updated: ResourcePdfIndexRecord = {
        ...latest,
        lastPageNumber: clampedPage,
        lastOpenedAt: new Date().toISOString(),
      };
      await persistMergedMeta(api, updated, record.pages);
      return updated;
    });

  progressQueues.set(record.id, next);
  next.finally(() => {
    if (progressQueues.get(record.id) === next) {
      progressQueues.delete(record.id);
    }
  });
  return next;
}

/**
 * Reassigns an existing registered PDF to a different Resource note (same or another map tab)
 * without re-uploading the binary or re-extracting searchable text.
 */
export function reassignResourceDocument(
  record: ResourcePdfIndexRecord,
  target: { resourceId: string; resourceName: string; tabId?: string }
): Promise<ResourcePdfIndexRecord> {
  const prev = progressQueues.get(record.id) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async (): Promise<ResourcePdfIndexRecord> => {
      const api = desktopApi();
      const latest = await readLatestPersistedMeta(api, record);
      if (!latest) {
        return record;
      }
      const updated: ResourcePdfIndexRecord = {
        ...latest,
        resourceId: target.resourceId,
        resource: target.resourceName.trim() || latest.resource,
        tabId: target.tabId ?? latest.tabId,
      };
      await persistMergedMeta(api, updated, record.pages);
      return updated;
    });

  progressQueues.set(record.id, next);
  next.finally(() => {
    if (progressQueues.get(record.id) === next) {
      progressQueues.delete(record.id);
    }
  });
  return next;
}

/**
 * Loads all PDFs (binaries + searchable text) for a map so they can be bundled into a single
 * `.lamca-map.json` shared file.
 */
export async function loadTabPdfsForShare(tabId: string): Promise<ShareablePdfInput[]> {
  const indexes = await listTabDocumentIndexes(tabId);
  const items = await Promise.all(
    indexes.map(async (record): Promise<ShareablePdfInput | null> => {
      const [bytes, pages] = await Promise.all([
        desktopApi().readPdf(record.id),
        desktopApi().readPdfText(record.id),
      ]);
      if (!bytes || bytes.length === 0) return null;
      return { record, data: bytes, pages };
    })
  );
  return items.filter((item): item is ShareablePdfInput => item !== null);
}

export function deleteResourceDocument(docId: string): Promise<void> {
  return desktopApi().deletePdf(docId);
}

export function trashResourceDocument(docId: string): Promise<void> {
  return desktopApi().trashPdf(docId);
}

export function restoreTrashedDocument(docId: string): Promise<void> {
  return desktopApi().restorePdf(docId);
}

export async function setAsideDocuments(docIds: string[]): Promise<void> {
  if (docIds.length === 0) return;
  await desktopApi().setAsidePdfs(docIds);
}
