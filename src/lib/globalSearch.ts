import type {
  BoardDocRecord,
  GraphTopology,
  HighlightSegment,
  PageKeywordMatch,
  ResourceNodeRecord,
  ResourcePdfIndexRecord,
  SkillNodeRecord,
  SubjectNodeRecord,
} from '../types/lamca';
import {
  buildHighlightSegments,
  extractContextSnippet,
  normalizePageText,
  searchResourceDocuments,
} from './documentSearch.ts';
import { makeResourceNodeId } from './nodeIds.ts';

export type GlobalSearchResultKind = 'topic' | 'note' | 'pdf_doc' | 'pdf_page' | 'link';

export interface GlobalSearchResult {
  id: string;
  kind: GlobalSearchResultKind;
  title: string;
  subtitle: string;
  badge: string;
  color: string;
  snippet?: string;
  segments?: HighlightSegment[];
  nodeId?: string;
  resourceId?: string;
  doc?: ResourcePdfIndexRecord;
  pageNumber?: number;
  keyword?: string;
  matchedPages?: PageKeywordMatch[];
  url?: string;
  score: number;
}

export interface GlobalSearchInput {
  query: string;
  topology: GraphTopology;
  skills: SkillNodeRecord[];
  subjects: SubjectNodeRecord[];
  resources: ResourceNodeRecord[];
  documents: ResourcePdfIndexRecord[];
  boardDocs: BoardDocRecord[];
  maxResults?: number;
}

function tierBadge(tier: 'skill' | 'subject' | 'resource'): string {
  if (tier === 'skill') return 'Skill';
  if (tier === 'subject') return 'Subject';
  return 'Resource';
}

function nodeSubtitle(node: GraphTopology['nodes'][number]): string {
  if (node.tier === 'skill') return 'Skill';
  if (node.tier === 'subject') return node.skillName;
  return [node.skillName, node.subjectName].filter(Boolean).join(' · ') || 'Resource';
}

/**
 * Unified Search across the entire study map:
 * 1. Map nodes (Skills, Subjects, Resources)
 * 2. Notebook notes inside every Resource (with highlighted context snippet)
 * 3. Registered PDFs (filenames + full searchable page text via searchResourceDocuments)
 * 4. External links on Resources and freestanding Board Docs
 */
export function runGlobalSearch(input: GlobalSearchInput): GlobalSearchResult[] {
  const maxResults = input.maxResults ?? 40;
  if (!Number.isFinite(maxResults) || maxResults <= 0) {
    return [];
  }
  const rawQuery = input.query.trim().replace(/\s+/g, ' ');
  const q = rawQuery.toLowerCase();

  // Empty query -> show top map nodes so the dropdown feels immediately alive
  if (!q) {
    return input.topology.nodes.slice(0, Math.min(10, maxResults)).map((node) => ({
      id: `topic:${node.id}`,
      kind: 'topic' as const,
      title: node.label,
      subtitle: nodeSubtitle(node),
      badge: tierBadge(node.tier),
      color: node.color,
      nodeId: node.id,
      score: 10,
    }));
  }

  const results: GlobalSearchResult[] = [];

  const skillById = new Map(input.skills.map((s) => [s.id, s]));
  const subjectById = new Map(input.subjects.map((s) => [s.id, s]));
  const nodeColorByResourceId = new Map<string, string>();
  for (const node of input.topology.nodes) {
    if (node.tier === 'resource' && node.resourceId) {
      nodeColorByResourceId.set(node.resourceId, node.color);
    }
  }

  const resourceBreadcrumb = (res: ResourceNodeRecord): string => {
    const skill = skillById.get(res.skillId)?.name ?? '';
    const subject = res.subjectId ? subjectById.get(res.subjectId)?.name ?? '' : '';
    return [skill, subject].filter(Boolean).join(' · ') || 'Map resource';
  };

  // 1. Map Topology Topics (Skills, Subjects, Resources)
  for (const node of input.topology.nodes) {
    const labelLower = node.label.toLowerCase();
    const subText = nodeSubtitle(node);
    const subLower = subText.toLowerCase();
    if (labelLower.includes(q) || subLower.includes(q)) {
      const starts = labelLower.startsWith(q);
      const exact = labelLower === q;
      results.push({
        id: `topic:${node.id}`,
        kind: 'topic',
        title: node.label,
        subtitle: subText,
        badge: tierBadge(node.tier),
        color: node.color,
        nodeId: node.id,
        score: exact ? 120 : starts ? 105 : 90,
      });
    }
  }

  // 2. Notebook Notes across all Resources
  for (const res of input.resources) {
    const normalizedNotes = normalizePageText(res.referenceNotes || '');
    if (!normalizedNotes) continue;
    const idx = normalizedNotes.toLowerCase().indexOf(q);
    if (idx === -1) continue;

    const snippet = extractContextSnippet(normalizedNotes, idx, rawQuery.length, 75);
    const segments = buildHighlightSegments(snippet, rawQuery);
    results.push({
      id: `note:${res.id}`,
      kind: 'note',
      title: res.name,
      subtitle: resourceBreadcrumb(res),
      badge: 'Note',
      color: nodeColorByResourceId.get(res.id) ?? '#D97706',
      snippet,
      segments,
      nodeId: makeResourceNodeId(res.id),
      resourceId: res.id,
      score: 96,
    });
  }

  // 3. PDF Full-Text Matches (exact page numbers + highlighted excerpts)
  const docSearch = searchResourceDocuments(input.documents, rawQuery);
  const pdfIdsMatchedByContent = new Set<string>();
  if (docSearch) {
    for (const dm of docSearch.docMatches) {
      pdfIdsMatchedByContent.add(dm.doc.id);
      const topPages = dm.pageMatches.slice(0, 3);
      for (const pm of topPages) {
        results.push({
          id: `pdf-page:${dm.doc.id}:${pm.pageNumber}`,
          kind: 'pdf_page',
          title: dm.doc.fileName,
          subtitle: `${dm.doc.resource} · ${pm.hitCount} ${pm.hitCount === 1 ? 'hit' : 'hits'}`,
          badge: `PDF · p.${pm.pageNumber}`,
          color: '#1D4ED8',
          snippet: pm.preview,
          segments: pm.segments,
          doc: dm.doc,
          resourceId: dm.doc.resourceId,
          pageNumber: pm.pageNumber,
          keyword: rawQuery,
          matchedPages: dm.pageMatches,
          score: 94 + Math.min(10, pm.hitCount),
        });
      }
    }
  }

  // 4. PDF Filenames / Resource titles (catches PDFs even before text loads or when filename matches)
  for (const doc of input.documents) {
    const fileLower = doc.fileName.toLowerCase();
    const resLower = (doc.resource || '').toLowerCase();
    if (fileLower.includes(q) || resLower.includes(q)) {
      if (pdfIdsMatchedByContent.has(doc.id) && !fileLower.includes(q)) continue;
      results.push({
        id: `pdf-doc:${doc.id}`,
        kind: 'pdf_doc',
        title: doc.fileName,
        subtitle: `${doc.resource} · ${doc.pageCount} ${doc.pageCount === 1 ? 'page' : 'pages'}`,
        badge: 'PDF',
        color: '#2563EB',
        doc,
        resourceId: doc.resourceId,
        pageNumber: doc.lastPageNumber ?? 1,
        score: fileLower.includes(q) ? 100 : 82,
      });
    }
  }

  // 5. External Links inside Resources & Freestanding Board Docs
  for (const res of input.resources) {
    for (const link of res.links ?? []) {
      const hay = `${link.title} ${link.url}`.toLowerCase();
      if (!hay.includes(q)) continue;
      results.push({
        id: `res-link:${res.id}:${link.id}`,
        kind: 'link',
        title: link.title || link.url,
        subtitle: `${res.name} · Web link`,
        badge: 'Link',
        color: '#15803D',
        url: link.url,
        nodeId: makeResourceNodeId(res.id),
        resourceId: res.id,
        score: 78,
      });
    }
  }

  for (const bdoc of input.boardDocs) {
    const hay = `${bdoc.title} ${bdoc.url} ${bdoc.note ?? ''}`.toLowerCase();
    if (!hay.includes(q)) continue;
    results.push({
      id: `board-doc:${bdoc.id}`,
      kind: 'link',
      title: bdoc.title || bdoc.url,
      subtitle: bdoc.note ? bdoc.note : 'Docs board link',
      badge: 'Doc Link',
      color: '#15803D',
      url: bdoc.url,
      score: 76,
    });
  }

  results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  return results.slice(0, maxResults);
}
