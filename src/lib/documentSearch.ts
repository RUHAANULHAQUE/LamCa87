import type {
  DocumentKeywordMatch,
  DocumentKeywordSearchResult,
  HighlightSegment,
  PageKeywordMatch,
  ResourcePdfIndexRecord,
} from '../types/lamca';

export const MAX_PDF_BYTES = 15 * 1024 * 1024; // 15 MB

export function validatePdfFile(file: {
  name: string;
  type: string;
  size: number;
}): { ok: true } | { ok: false; error: string } {
  const lowerName = file.name.toLowerCase();
  const isPdfType = file.type === 'application/pdf' || lowerName.endsWith('.pdf');
  if (!isPdfType) {
    return {
      ok: false,
      error: `"${file.name}" is not a PDF file. Please upload a .pdf document.`,
    };
  }
  if (file.size <= 0) {
    return {
      ok: false,
      error: `"${file.name}" appears to be empty.`,
    };
  }
  if (file.size > MAX_PDF_BYTES) {
    return {
      ok: false,
      error: `"${file.name}" is ${formatFileSize(file.size)}, which exceeds the 15 MB limit.`,
    };
  }
  return { ok: true };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizePageText(raw: string): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim();
}

export function buildHighlightSegments(text: string, keyword: string): HighlightSegment[] {
  const cleanKeyword = keyword.trim();
  if (!cleanKeyword || !text) {
    return text ? [{ text, match: false }] : [];
  }

  const regex = new RegExp(`(${escapeRegExp(cleanKeyword)})`, 'gi');
  const parts = text.split(regex);
  const segments: HighlightSegment[] = [];

  for (const part of parts) {
    if (!part) continue;
    segments.push({
      text: part,
      match: part.toLowerCase() === cleanKeyword.toLowerCase(),
    });
  }

  return segments;
}

export function extractContextSnippet(
  normalizedText: string,
  matchIndex: number,
  matchLength: number,
  radius: number = 105
): string {
  if (!normalizedText) return '';
  let start = Math.max(0, matchIndex - radius);
  let end = Math.min(normalizedText.length, matchIndex + matchLength + radius);

  if (start > 0) {
    const nextSpace = normalizedText.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace < matchIndex) {
      start = nextSpace + 1;
    }
  }

  if (end < normalizedText.length) {
    const prevSpace = normalizedText.lastIndexOf(' ', end);
    if (prevSpace > matchIndex + matchLength) {
      end = prevSpace;
    }
  }

  const prefix = start > 0 ? '…' : '';
  const suffix = end < normalizedText.length ? '…' : '';
  return `${prefix}${normalizedText.slice(start, end).trim()}${suffix}`;
}

/**
 * Pure deterministic single-word (or phrase) keyword search across all uploaded Resource PDFs.
 * Returns ranked documents, matching page numbers, hit counts, and safe highlighted excerpts.
 */
export function searchResourceDocuments(
  documents: ResourcePdfIndexRecord[],
  rawKeyword: string
): DocumentKeywordSearchResult | null {
  const keyword = rawKeyword.trim().replace(/\s+/g, ' ');
  if (!keyword) return null;

  const escaped = escapeRegExp(keyword);
  const substringRe = new RegExp(escaped, 'gi');
  const startsWord = /^[\p{L}\p{N}_]/u.test(keyword);
  const endsWord = /[\p{L}\p{N}_]$/u.test(keyword);
  const prefixBoundary = startsWord ? '(?<![\\p{L}\\p{N}_])' : '(?<=^|[\\s(\\[{"\'`])';
  const suffixBoundary = endsWord ? '(?![\\p{L}\\p{N}_])' : '(?=$|[\\s)\\]}"\'`,;:!?])';
  const wholeWordRe = new RegExp(`${prefixBoundary}${escaped}${suffixBoundary}`, 'giu');

  const docMatches: DocumentKeywordMatch[] = [];
  const matchedResourceSet = new Set<string>();
  let totalHits = 0;
  let totalMatchedPages = 0;

  for (const doc of documents) {
    const scoredPageMatches: Array<{ match: PageKeywordMatch; wholeWordHits: number }> = [];
    let docHits = 0;
    let docWholeWordHits = 0;

    for (const page of doc.pages ?? []) {
      const text = normalizePageText(page.text);
      if (!text) continue;

      const allMatches = Array.from(text.matchAll(substringRe));
      if (allMatches.length === 0) continue;

      const wholeMatches = Array.from(text.matchAll(wholeWordRe));
      const firstMatch = wholeMatches[0] ?? allMatches[0];
      const firstIdx = firstMatch.index ?? 0;

      const preview = extractContextSnippet(text, firstIdx, keyword.length, 105);
      const segments = buildHighlightSegments(preview, keyword);

      scoredPageMatches.push({
        match: {
          docId: doc.id,
          resource: doc.resource,
          fileName: doc.fileName,
          pageNumber: page.pageNumber,
          hitCount: allMatches.length,
          preview,
          segments,
        },
        wholeWordHits: wholeMatches.length,
      });

      docHits += allMatches.length;
      docWholeWordHits += wholeMatches.length;
    }

    if (scoredPageMatches.length > 0) {
      scoredPageMatches.sort(
        (a, b) =>
          b.wholeWordHits - a.wholeWordHits ||
          b.match.hitCount - a.match.hitCount ||
          a.match.pageNumber - b.match.pageNumber
      );
      const pageMatches = scoredPageMatches.map((entry) => entry.match);
      docMatches.push({
        doc,
        totalHits: docHits,
        wholeWordHits: docWholeWordHits,
        pageMatches,
      });
      matchedResourceSet.add(doc.resource);
      totalHits += docHits;
      totalMatchedPages += pageMatches.length;
    }
  }

  docMatches.sort(
    (a, b) =>
      b.wholeWordHits - a.wholeWordHits ||
      b.totalHits - a.totalHits ||
      b.pageMatches.length - a.pageMatches.length ||
      a.doc.fileName.localeCompare(b.doc.fileName)
  );

  return {
    keyword,
    totalHits,
    totalMatchedPages,
    matchedResources: Array.from(matchedResourceSet).sort(),
    docMatches,
  };
}

export interface DocRestResourceNode {
  id: string;
  resource: string;
  docCount: number;
  pageCount: number;
  x: number;
  y: number;
}

export interface DocRestPdfNode {
  id: string;
  doc: ResourcePdfIndexRecord;
  x: number;
  y: number;
}

export interface DocRestLayout {
  resourceNodes: DocRestResourceNode[];
  pdfNodes: DocRestPdfNode[];
  links: Array<{ id: string; sourceId: string; targetId: string }>;
  maxY: number;
}

/**
 * Computes calm 2-column layout (Resources -> Uploaded PDFs) when no keyword is active.
 */
export function buildDocumentRestLayout(
  resources: string[],
  documents: ResourcePdfIndexRecord[]
): DocRestLayout {
  const uniqueResources = Array.from(
    new Set([...resources, ...documents.map((d) => d.resource)].filter(Boolean))
  ).sort();

  const sortedDocs = [...documents].sort(
    (a, b) => a.resource.localeCompare(b.resource) || a.fileName.localeCompare(b.fileName)
  );

  const rowCount = Math.max(uniqueResources.length, sortedDocs.length, 1);
  const contentHeight = Math.max(360, rowCount * 76);

  const resourceNodes: DocRestResourceNode[] = uniqueResources.map((resource, idx) => {
    const resDocs = sortedDocs.filter((d) => d.resource === resource);
    const stepY =
      uniqueResources.length > 1 ? (contentHeight - 80) / (uniqueResources.length - 1) : 0;
    return {
      id: `doc-resource:${resource}`,
      resource,
      docCount: resDocs.length,
      pageCount: resDocs.reduce((sum, d) => sum + d.pageCount, 0),
      x: 210,
      y: uniqueResources.length === 1 ? 250 : Math.round(122 + idx * stepY),
    };
  });

  const pdfNodes: DocRestPdfNode[] = sortedDocs.map((doc, idx) => {
    const stepY = sortedDocs.length > 1 ? (contentHeight - 80) / (sortedDocs.length - 1) : 0;
    return {
      id: doc.id,
      doc,
      x: 690,
      y: sortedDocs.length === 1 ? 250 : Math.round(122 + idx * stepY),
    };
  });

  const links = pdfNodes.map((pn) => ({
    id: `doc-resource:${pn.doc.resource}->${pn.id}`,
    sourceId: `doc-resource:${pn.doc.resource}`,
    targetId: pn.id,
  }));

  const maxNodeY = Math.max(
    ...resourceNodes.map((n) => n.y),
    ...pdfNodes.map((n) => n.y),
    360
  );

  return {
    resourceNodes,
    pdfNodes,
    links,
    maxY: Math.max(520, maxNodeY + 150),
  };
}

export interface KeywordGraphDocNode {
  id: string;
  match: DocumentKeywordMatch;
  x: number;
  y: number;
}

export interface KeywordGraphPageNode {
  id: string;
  docId: string;
  pageMatch?: PageKeywordMatch;
  overflowCount?: number;
  label: string;
  sublabel: string;
  x: number;
  y: number;
}

export interface KeywordGraphLayout {
  keywordNode: {
    keyword: string;
    totalHits: number;
    totalMatchedPages: number;
    docCount: number;
    x: number;
    y: number;
  };
  docNodes: KeywordGraphDocNode[];
  pageNodes: KeywordGraphPageNode[];
  maxY: number;
}

const MAX_PAGE_NODES_PER_DOC = 5;

/**
 * Computes 3-column Keyword Search Graph layout:
 * Left = Keyword Hub -> Center = Matched PDF Documents -> Right = Page Hit Nodes.
 */
export function buildKeywordGraphLayout(
  searchResult: DocumentKeywordSearchResult
): KeywordGraphLayout {
  const docNodes: KeywordGraphDocNode[] = [];
  const pageNodes: KeywordGraphPageNode[] = [];

  let cursorY = 122;
  const PAGE_STEP = 50;
  const DOC_GROUP_GAP = 26;

  for (const match of searchResult.docMatches) {
    const visiblePages = match.pageMatches.slice(0, MAX_PAGE_NODES_PER_DOC);
    const overflowCount = Math.max(0, match.pageMatches.length - MAX_PAGE_NODES_PER_DOC);
    const slotCount = visiblePages.length + (overflowCount > 0 ? 1 : 0);

    const groupStartY = cursorY;
    const groupEndY = cursorY + Math.max(0, slotCount - 1) * PAGE_STEP;
    const docY = Math.round((groupStartY + groupEndY) / 2);

    docNodes.push({
      id: match.doc.id,
      match,
      x: 455,
      y: docY,
    });

    visiblePages.forEach((pm, idx) => {
      pageNodes.push({
        id: `${match.doc.id}:p${pm.pageNumber}`,
        docId: match.doc.id,
        pageMatch: pm,
        label: `Page ${pm.pageNumber}`,
        sublabel: `${pm.hitCount} ${pm.hitCount === 1 ? 'hit' : 'hits'}`,
        x: 795,
        y: groupStartY + idx * PAGE_STEP,
      });
    });

    if (overflowCount > 0) {
      pageNodes.push({
        id: `${match.doc.id}:more`,
        docId: match.doc.id,
        overflowCount,
        label: `+${overflowCount} more ${overflowCount === 1 ? 'page' : 'pages'}`,
        sublabel: 'Open drawer',
        x: 795,
        y: groupStartY + visiblePages.length * PAGE_STEP,
      });
    }

    cursorY = groupEndY + PAGE_STEP + DOC_GROUP_GAP;
  }

  const centerY =
    docNodes.length > 0
      ? Math.round((docNodes[0].y + docNodes[docNodes.length - 1].y) / 2)
      : 220;

  const maxNodeY = Math.max(
    centerY,
    ...docNodes.map((n) => n.y),
    ...pageNodes.map((n) => n.y),
    360
  );

  return {
    keywordNode: {
      keyword: searchResult.keyword,
      totalHits: searchResult.totalHits,
      totalMatchedPages: searchResult.totalMatchedPages,
      docCount: searchResult.docMatches.length,
      x: 135,
      y: centerY,
    },
    docNodes,
    pageNodes,
    maxY: Math.max(520, maxNodeY + 150),
  };
}
