/**
 * Shared Maps (v3): one self-contained `.lamca-map.json` file containing everything in a map:
 * Skills, Subjects, Resources, Learn-First links, notes, external links, board doc cards,
 * doc-to-doc links, board positions, and attached PDFs (base64 binary + searchable text).
 *
 * Study history, timer logs, Done ticks, and last-read page numbers are NEVER included
 * so personal study data stays private without needing any toggle.
 *
 * Also opens legacy `.lamca-pack.json` files (formatVersion 1 & 2) seamlessly.
 */
import type {
  BoardDocRecord,
  DocBoardPosition,
  DocumentLinkRecord,
  LearnFirstLink,
  PdfPageText,
  ResourceNodeRecord,
  ResourcePdfIndexRecord,
  ResourcePdfStoredRecord,
  SketchStroke,
  SkillNodeRecord,
  SubjectNodeRecord,
  WorkspaceData,
  WorkspaceTab,
} from '../types/lamca';
import { makeResourceNodeId, makeSkillNodeId, makeSubjectNodeId } from './nodeIds.ts';
import { buildTopicIndex, keepValidLinks } from './learnFirst.ts';
import { inferLinkKind, normalizeExternalUrl } from './masteryEngine.ts';
import { MAX_PDF_BYTES } from './documentSearch.ts';

export const MAP_PACK_FORMAT = 'lamca-map-pack';
export const MAP_PACK_VERSION = 3;

export interface ShareablePdfInput {
  record: ResourcePdfIndexRecord;
  data: Uint8Array;
  pages: PdfPageText[];
}

export interface MapPackPdfEntry {
  id: string;
  resourceId: string;
  fileName: string;
  sizeBytes: number;
  pageCount: number;
  searchablePageCount: number;
  dataBase64: string;
  pages?: PdfPageText[];
}

export interface MapPackBoardDocEntry {
  id: string;
  resourceId?: string;
  title: string;
  url: string;
  note?: string;
}

export interface MapPackDocLinkEntry {
  fromId: string;
  toId: string;
  label?: string;
}

/** The JSON written to a `.lamca-map.json` file. */
export interface MapPackFile {
  format: typeof MAP_PACK_FORMAT;
  formatVersion: number;
  name: string;
  exportedAt: string;
  skills: Array<{ id: string; name: string }>;
  subjects: Array<{ id: string; skillId: string; name: string }>;
  resources: Array<{
    id: string;
    subjectId?: string;
    skillId?: string;
    name: string;
    links?: Array<{ id?: string; title: string; url: string }>;
    notes?: string;
    sketches?: SketchStroke[];
  }>;
  learnFirst: Array<{ first: string; then: string }>;
  boardDocs?: MapPackBoardDocEntry[];
  docLinks?: MapPackDocLinkEntry[];
  docBoardPositions?: Record<string, DocBoardPosition>;
  pdfs?: MapPackPdfEntry[];
}

const LIMITS = {
  skills: 1_000,
  subjects: 5_000,
  resources: 20_000,
  learnFirst: 20_000,
  boardDocs: 5_000,
  docLinks: 20_000,
  pdfs: 200,
  nameLength: 200,
  linksPerResource: 100,
  notesLength: 200_000,
  maxPagesPerPdf: 2_000,
  maxPdfBase64Chars: Math.ceil((MAX_PDF_BYTES * 4) / 3) + 1024, // Matches MAX_PDF_BYTES (15 MB)
};

// ---------- Base64 helpers (works in Browser + Node) ----------

const STRICT_BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  );
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array | null {
  if (typeof base64 !== 'string') return null;
  const cleaned = base64.replace(/\s+/g, '');
  if (!cleaned || cleaned.length % 4 !== 0 || !STRICT_BASE64_RE.test(cleaned)) {
    return null;
  }
  try {
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(cleaned, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const binary = atob(cleaned);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

// ---------- Export ----------

/**
 * Packs everything in one map into a self-contained portable file:
 * Skills, Subjects, Resources, Learn-First links, notes, external links,
 * board doc cards, doc-to-doc links, board positions, and attached PDFs.
 * Never includes study time, timeLogs, status, or last-read page progress.
 */
export function buildMapPack(
  workspace: WorkspaceData,
  tabId: string,
  options: { pdfs?: ShareablePdfInput[] } = {},
  nowIso: string = new Date().toISOString()
): MapPackFile {
  const tab = workspace.tabs.find((t) => t.id === tabId);
  const index = buildTopicIndex(workspace.skills, workspace.subjects, workspace.resources, tabId);
  const packId = new Map<string, string>();
  const resourcePackKeyByEntityId = new Map<string, string>();
  const resourcePackKeyByName = new Map<string, string>();
  const docNodeKeyMap = new Map<string, string>();
  const counters = { skill: 0, subject: 0, resource: 0 };

  for (const nodeId of index.ordered) {
    const topic = index.topics.get(nodeId)!;
    counters[topic.tier] += 1;
    const key = `${topic.tier}-${counters[topic.tier]}`;
    packId.set(nodeId, key);
    if (topic.tier === 'resource') {
      resourcePackKeyByEntityId.set(topic.entityId, key);
      const lowerName = topic.name.trim().toLowerCase();
      if (lowerName && !resourcePackKeyByName.has(lowerName)) {
        resourcePackKeyByName.set(lowerName, key);
      }
    }
  }

  const pack: MapPackFile = {
    format: MAP_PACK_FORMAT,
    formatVersion: MAP_PACK_VERSION,
    name: tab?.name ?? 'Shared map',
    exportedAt: nowIso,
    skills: [],
    subjects: [],
    resources: [],
    learnFirst: [],
    boardDocs: [],
    docLinks: [],
    docBoardPositions: {},
    pdfs: [],
  };

  for (const nodeId of index.ordered) {
    const topic = index.topics.get(nodeId)!;
    const id = packId.get(nodeId)!;
    if (topic.tier === 'skill') {
      pack.skills.push({ id, name: topic.name });
    } else if (topic.tier === 'subject') {
      pack.subjects.push({ id, skillId: packId.get(topic.parentId!)!, name: topic.name });
    } else {
      const record = index.resources.get(topic.entityId)!;
      const parentKey = packId.get(topic.parentId!)!;
      const entry: MapPackFile['resources'][number] = record.subjectId
        ? { id, subjectId: parentKey, name: record.name }
        : { id, skillId: parentKey, name: record.name };
      if (record.links.length > 0) {
        entry.links = record.links.map((l, idx) => {
          const linkKey = `lnk-${idx + 1}`;
          docNodeKeyMap.set(`ext:${record.id}:${l.id}`, `ext:${id}:${linkKey}`);
          return { id: linkKey, title: l.title, url: l.url };
        });
      }
      if (record.referenceNotes.trim()) {
        entry.notes = record.referenceNotes;
      }
      if (record.referenceSketches && record.referenceSketches.length > 0) {
        entry.sketches = record.referenceSketches;
      }
      pack.resources.push(entry);
    }
  }

  for (const link of workspace.learnFirstLinks) {
    if (link.tabId !== tabId) continue;
    const first = packId.get(link.firstId);
    const then = packId.get(link.thenId);
    if (first && then) pack.learnFirst.push({ first, then });
  }

  // Board docs
  const tabBoardDocs = (workspace.boardDocs ?? []).filter((d) => d.tabId === tabId);
  tabBoardDocs.forEach((doc, idx) => {
    const docKey = `bdoc-${idx + 1}`;
    docNodeKeyMap.set(`doc:${doc.id}`, `doc:${docKey}`);
    const resKey = doc.resourceId ? resourcePackKeyByEntityId.get(doc.resourceId) : undefined;
    pack.boardDocs!.push({
      id: docKey,
      ...(resKey ? { resourceId: resKey } : {}),
      title: doc.title,
      url: doc.url,
      ...(doc.note ? { note: doc.note } : {}),
    });
  });

  // Embedded PDFs
  const pdfInputs = options.pdfs ?? [];
  pdfInputs.forEach((item, idx) => {
    const resKey =
      (item.record.resourceId ? resourcePackKeyByEntityId.get(item.record.resourceId) : undefined) ??
      (item.record.resource
        ? resourcePackKeyByName.get(item.record.resource.trim().toLowerCase())
        : undefined);
    if (!resKey) return;
    const pdfKey = `pdf-${idx + 1}`;
    docNodeKeyMap.set(`pdf:${item.record.id}`, `pdf:${pdfKey}`);
    pack.pdfs!.push({
      id: pdfKey,
      resourceId: resKey,
      fileName: item.record.fileName,
      sizeBytes: item.record.sizeBytes,
      pageCount: item.record.pageCount,
      searchablePageCount: item.record.searchablePageCount,
      dataBase64: bytesToBase64(item.data),
      ...(item.pages.length > 0 ? { pages: item.pages } : {}),
    });
  });

  // Doc-to-doc links (remapped to portable keys)
  for (const link of workspace.docLinks ?? []) {
    if (link.tabId !== tabId) continue;
    const fromKey = docNodeKeyMap.get(link.fromId);
    const toKey = docNodeKeyMap.get(link.toId);
    if (fromKey && toKey && fromKey !== toKey) {
      pack.docLinks!.push({
        fromId: fromKey,
        toId: toKey,
        ...(link.label ? { label: link.label } : {}),
      });
    }
  }

  // Board positions (remapped to portable keys)
  for (const [origNodeId, pos] of Object.entries(workspace.docBoardPositions ?? {})) {
    const mapped = docNodeKeyMap.get(origNodeId);
    if (mapped) {
      pack.docBoardPositions![mapped] = { x: Math.round(pos.x), y: Math.round(pos.y) };
    }
  }

  return pack;
}

const WINDOWS_RESERVED_SLUG_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** A file name for a shared map, safe on every system (including Windows reserved names). */
export function mapPackFileName(mapName: string): string {
  const rawSlug = mapName
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  const safeSlug = !rawSlug
    ? 'study-map'
    : WINDOWS_RESERVED_SLUG_RE.test(rawSlug)
    ? `map-${rawSlug}`
    : rawSlug;
  return `${safeSlug}.lamca-map.json`;
}

// ---------- Import ----------

export interface ParsedMapPackPdf {
  key: string;
  resourceKey: string;
  fileName: string;
  sizeBytes: number;
  pageCount: number;
  searchablePageCount: number;
  data: Uint8Array;
  pages: PdfPageText[];
}

export interface ParsedMapPack {
  name: string;
  skills: Array<{ key: string; name: string }>;
  subjects: Array<{ key: string; skillKey: string; name: string }>;
  resources: Array<{
    key: string;
    parentKey: string;
    name: string;
    links: Array<{ key: string; title: string; url: string }>;
    notes: string;
    sketches?: SketchStroke[];
  }>;
  learnFirst: Array<{ first: string; then: string }>;
  boardDocs: Array<{ key: string; resourceKey: string | null; title: string; url: string; note?: string }>;
  docLinks: Array<{ fromId: string; toId: string; label?: string }>;
  docBoardPositions: Record<string, DocBoardPosition>;
  pdfs: ParsedMapPackPdf[];
}

export type MapPackReadResult =
  | { ok: true; pack: ParsedMapPack; skipped: number }
  | { ok: false; error: string };

function cleanName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (!trimmed) return null;
  return trimmed.length > LIMITS.nameLength ? `${trimmed.slice(0, LIMITS.nameLength - 1)}…` : trimmed;
}

function cleanKey(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, 200) : null;
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/**
 * Checks a parsed JSON value as a shared Lamca map (v1, v2, or v3).
 */
export function readMapPack(raw: unknown): MapPackReadResult {
  const obj = asRecord(raw);
  if (!obj || obj.format !== MAP_PACK_FORMAT) {
    return {
      ok: false,
      error: 'This file is not a shared Lamca map. Shared maps end in .lamca-map.json or .lamca-pack.json.',
    };
  }
  const version = obj.formatVersion;
  if (typeof version === 'number' && version > MAP_PACK_VERSION) {
    return {
      ok: false,
      error: 'This shared map was made by a newer version of Lamca. Update Lamca to open it.',
    };
  }
  if (version !== 1 && version !== 2 && version !== MAP_PACK_VERSION) {
    return { ok: false, error: 'This shared map is damaged: its format version is missing.' };
  }
  const lists = {
    skills: obj.skills,
    subjects: obj.subjects,
    resources: obj.resources,
    learnFirst: obj.learnFirst ?? [],
  };
  for (const [key, value] of Object.entries(lists)) {
    if (!Array.isArray(value)) {
      return { ok: false, error: `This shared map is damaged: "${key}" is not a list.` };
    }
    if (value.length > LIMITS[key as keyof typeof lists]) {
      return {
        ok: false,
        error: `This shared map is too large to import (more than ${LIMITS[
          key as keyof typeof lists
        ].toLocaleString()} ${key === 'learnFirst' ? 'learn-first links' : key}).`,
      };
    }
  }

  let skipped = 0;
  const usedKeys = new Set<string>();
  const takeKey = (value: unknown): string | null => {
    const key = cleanKey(value);
    if (!key || usedKeys.has(key)) return null;
    usedKeys.add(key);
    return key;
  };

  const pack: ParsedMapPack = {
    name: cleanName(obj.name) ?? 'Shared map',
    skills: [],
    subjects: [],
    resources: [],
    learnFirst: [],
    boardDocs: [],
    docLinks: [],
    docBoardPositions: {},
    pdfs: [],
  };

  const skillKeys = new Set<string>();
  for (const item of lists.skills as unknown[]) {
    const r = asRecord(item);
    const name = cleanName(r?.name);
    const key = r && name ? takeKey(r.id) : null;
    if (!r || !name || !key) {
      skipped += 1;
      continue;
    }
    skillKeys.add(key);
    pack.skills.push({ key, name });
  }
  if (pack.skills.length === 0) {
    return { ok: false, error: 'This shared map has no Skills, so there is nothing to import.' };
  }

  const subjectKeys = new Set<string>();
  for (const item of lists.subjects as unknown[]) {
    const r = asRecord(item);
    const name = cleanName(r?.name);
    const skillKey = cleanKey(r?.skillId);
    const key = r && name && skillKey && skillKeys.has(skillKey) ? takeKey(r.id) : null;
    if (!r || !name || !skillKey || !key) {
      skipped += 1;
      continue;
    }
    subjectKeys.add(key);
    pack.subjects.push({ key, skillKey, name });
  }

  const resourceKeys = new Set<string>();
  const validDocNodeKeys = new Set<string>();

  for (const item of lists.resources as unknown[]) {
    const r = asRecord(item);
    const name = cleanName(r?.name);
    const subjectKey = cleanKey(r?.subjectId);
    const skillKey = cleanKey(r?.skillId);
    const parentKey =
      subjectKey !== null
        ? subjectKeys.has(subjectKey)
          ? subjectKey
          : null
        : skillKey !== null && skillKeys.has(skillKey)
        ? skillKey
        : null;
    const key = r && name && parentKey ? takeKey(r.id) : null;
    if (!r || !name || !parentKey || !key) {
      skipped += 1;
      continue;
    }
    resourceKeys.add(key);

    const links: Array<{ key: string; title: string; url: string }> = [];
    if (Array.isArray(r.links)) {
      r.links.slice(0, LIMITS.linksPerResource).forEach((linkItem, idx) => {
        const l = asRecord(linkItem);
        const url =
          typeof l?.url === 'string' && /^https?:\/\//i.test(l.url.trim())
            ? normalizeExternalUrl(l.url)
            : null;
        if (!url) {
          skipped += 1;
          return;
        }
        const linkKey = cleanKey(l?.id) ?? `lnk-${idx + 1}`;
        validDocNodeKeys.add(`ext:${key}:${linkKey}`);
        links.push({ key: linkKey, title: cleanName(l?.title) ?? new URL(url).hostname, url });
      });
    }

    const notes = typeof r.notes === 'string' ? r.notes.slice(0, LIMITS.notesLength) : '';
    const sketches: SketchStroke[] = Array.isArray(r.sketches)
      ? r.sketches
          .slice(0, 400)
          .filter((st): st is Record<string, unknown> => Boolean(st && typeof st === 'object'))
          .map((st, sIdx) => ({
            id: typeof st.id === 'string' && st.id.trim() ? st.id.trim().slice(0, 60) : `st-${sIdx}`,
            tool: (st.tool === 'highlighter' ? 'highlighter' : 'pen') as 'pen' | 'highlighter',
            color: typeof st.color === 'string' && st.color.trim() ? st.color.trim().slice(0, 32) : 'ink',
            width:
              typeof st.width === 'number' && Number.isFinite(st.width)
                ? Math.max(1, Math.min(48, st.width))
                : 3,
            points: Array.isArray(st.points)
              ? st.points
                  .slice(0, 2000)
                  .filter(
                    (pt): pt is { x: number; y: number } =>
                      Boolean(
                        pt &&
                          typeof pt === 'object' &&
                          typeof (pt as { x?: unknown }).x === 'number' &&
                          typeof (pt as { y?: unknown }).y === 'number' &&
                          Number.isFinite((pt as { x: number }).x) &&
                          Number.isFinite((pt as { y: number }).y)
                      )
                  )
                  .map((pt) => ({
                    x: Math.max(0, Math.min(1, Number(pt.x.toFixed(4)))),
                    y: Math.max(0, Math.min(1, Number(pt.y.toFixed(4)))),
                  }))
              : [],
          }))
          .filter((st) => st.points.length > 0)
      : [];
    pack.resources.push({
      key,
      parentKey,
      name,
      links,
      notes,
      ...(sketches.length > 0 ? { sketches } : {}),
    });
  }

  for (const item of lists.learnFirst as unknown[]) {
    const r = asRecord(item);
    const first = cleanKey(r?.first);
    const then = cleanKey(r?.then);
    if (!first || !then || !usedKeys.has(first) || !usedKeys.has(then)) {
      skipped += 1;
      continue;
    }
    pack.learnFirst.push({ first, then });
  }

  // Board docs (v3+)
  if (Array.isArray(obj.boardDocs)) {
    const seenBoardKeys = new Set<string>();
    for (const item of obj.boardDocs.slice(0, LIMITS.boardDocs)) {
      const d = asRecord(item);
      const url =
        typeof d?.url === 'string' && /^https?:\/\//i.test(d.url.trim())
          ? normalizeExternalUrl(d.url)
          : null;
      const key = cleanKey(d?.id);
      if (!d || !url || !key || seenBoardKeys.has(key)) {
        skipped += 1;
        continue;
      }
      seenBoardKeys.add(key);
      const rawResKey = cleanKey(d.resourceId);
      const resourceKey = rawResKey && resourceKeys.has(rawResKey) ? rawResKey : null;
      validDocNodeKeys.add(`doc:${key}`);
      pack.boardDocs.push({
        key,
        resourceKey,
        title: cleanName(d.title) ?? new URL(url).hostname,
        url,
        ...(typeof d.note === 'string' && d.note.trim() ? { note: d.note.trim().slice(0, 500) } : {}),
      });
    }
  }

  // Embedded PDFs (v3+)
  if (Array.isArray(obj.pdfs)) {
    const seenPdfKeys = new Set<string>();
    for (const item of obj.pdfs.slice(0, LIMITS.pdfs)) {
      const p = asRecord(item);
      const key = cleanKey(p?.id);
      const resourceKey = cleanKey(p?.resourceId);
      const fileName = cleanName(p?.fileName);
      const base64 = typeof p?.dataBase64 === 'string' ? p.dataBase64 : '';
      if (
        !p ||
        !key ||
        seenPdfKeys.has(key) ||
        !resourceKey ||
        !resourceKeys.has(resourceKey) ||
        !fileName ||
        !base64 ||
        base64.length > LIMITS.maxPdfBase64Chars
      ) {
        skipped += 1;
        continue;
      }
      const bytes = base64ToBytes(base64);
      if (!bytes || bytes.length === 0 || bytes.length > MAX_PDF_BYTES || !hasPdfMagicHeader(bytes)) {
        skipped += 1;
        continue;
      }
      seenPdfKeys.add(key);
      validDocNodeKeys.add(`pdf:${key}`);
      const pages: PdfPageText[] = Array.isArray(p.pages)
        ? p.pages
            .slice(0, LIMITS.maxPagesPerPdf)
            .filter((pg): pg is Record<string, unknown> => Boolean(pg && typeof pg === 'object'))
            .map((pg, idx) => ({
              pageNumber:
                typeof pg.pageNumber === 'number' && Number.isFinite(pg.pageNumber)
                  ? Math.max(1, Math.round(pg.pageNumber))
                  : idx + 1,
              text: typeof pg.text === 'string' ? pg.text : '',
            }))
        : [];
      pack.pdfs.push({
        key,
        resourceKey,
        fileName,
        sizeBytes: bytes.length,
        pageCount:
          typeof p.pageCount === 'number' && p.pageCount > 0 ? Math.round(p.pageCount) : Math.max(1, pages.length),
        searchablePageCount:
          typeof p.searchablePageCount === 'number' && p.searchablePageCount >= 0
            ? Math.round(p.searchablePageCount)
            : pages.filter((pg) => pg.text.trim().length > 0).length,
        data: bytes,
        pages,
      });
    }
  }

  // Doc-to-doc links (v3+)
  if (Array.isArray(obj.docLinks)) {
    for (const item of obj.docLinks.slice(0, LIMITS.docLinks)) {
      const l = asRecord(item);
      const fromId = cleanKey(l?.fromId);
      const toId = cleanKey(l?.toId);
      if (
        !fromId ||
        !toId ||
        fromId === toId ||
        !validDocNodeKeys.has(fromId) ||
        !validDocNodeKeys.has(toId)
      ) {
        skipped += 1;
        continue;
      }
      pack.docLinks.push({
        fromId,
        toId,
        ...(typeof l?.label === 'string' && l.label.trim() ? { label: l.label.trim().slice(0, 80) } : {}),
      });
    }
  }

  // Board positions (v3+)
  const rawPos = asRecord(obj.docBoardPositions);
  if (rawPos) {
    for (const [k, val] of Object.entries(rawPos)) {
      if (!validDocNodeKeys.has(k)) continue;
      const p = asRecord(val);
      if (
        p &&
        typeof p.x === 'number' &&
        Number.isFinite(p.x) &&
        typeof p.y === 'number' &&
        Number.isFinite(p.y)
      ) {
        pack.docBoardPositions[k] = { x: Math.round(p.x), y: Math.round(p.y) };
      }
    }
  }

  return { ok: true, pack, skipped };
}

/** Counts for the import/share preview. */
export function summarizeMapPack(pack: ParsedMapPack) {
  const notesCount = pack.resources.filter((r) => r.notes.trim().length > 0).length;
  const externalLinks = pack.resources.reduce((sum, r) => sum + r.links.length, 0);
  return {
    skills: pack.skills.length,
    subjects: pack.subjects.length,
    resources: pack.resources.length,
    learnFirst: pack.learnFirst.length,
    notes: notesCount,
    externalLinks,
    docLinks: pack.docLinks.length,
    boardDocs: pack.boardDocs.length,
    totalLinks: externalLinks + pack.boardDocs.length + pack.docLinks.length,
    pdfs: pack.pdfs.length,
  };
}

export function uniqueMapName(name: string, taken: string[]): string {
  const base = name.trim() || 'Shared map';
  const names = new Set(taken.map((t) => t.trim().toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base} (${n})`;
    if (!names.has(candidate.toLowerCase())) return candidate;
  }
}

export interface MaterializedMapPack {
  tab: WorkspaceTab;
  skills: SkillNodeRecord[];
  subjects: SubjectNodeRecord[];
  resources: ResourceNodeRecord[];
  learnFirstLinks: LearnFirstLink[];
  boardDocs: BoardDocRecord[];
  docLinks: DocumentLinkRecord[];
  docBoardPositions: Record<string, DocBoardPosition>;
  pdfsToRestore: ResourcePdfStoredRecord[];
  droppedLinks: number;
}

/**
 * Turns a checked shared map into a new map with fresh ids, restoring notes, doc links,
 * board cards, layout positions, and embedded PDFs while starting personal study progress clean.
 */
export function materializeMapPack(
  pack: ParsedMapPack,
  options: { makeId: (prefix: string) => string; takenMapNames: string[]; nowIso?: string }
): MaterializedMapPack {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const { makeId } = options;
  const tab: WorkspaceTab = {
    id: makeId('tab'),
    name: uniqueMapName(pack.name, options.takenMapNames),
    createdAt: nowIso,
  };

  const nodeIdOfKey = new Map<string, string>();
  const skillIdOfKey = new Map<string, string>();
  const subjectOfKey = new Map<string, SubjectNodeRecord>();
  const resourceOfKey = new Map<string, ResourceNodeRecord>();
  const docNodeIdOfPackKey = new Map<string, string>();

  const skills = pack.skills.map((s): SkillNodeRecord => {
    const id = makeId('sk');
    skillIdOfKey.set(s.key, id);
    nodeIdOfKey.set(s.key, makeSkillNodeId(id));
    return { id, tabId: tab.id, name: s.name, createdAt: nowIso };
  });

  const subjects = pack.subjects.map((s): SubjectNodeRecord => {
    const id = makeId('sub');
    nodeIdOfKey.set(s.key, makeSubjectNodeId(id));
    const record = { id, tabId: tab.id, skillId: skillIdOfKey.get(s.skillKey)!, name: s.name, createdAt: nowIso };
    subjectOfKey.set(s.key, record);
    return record;
  });

  const resources = pack.resources.map((r): ResourceNodeRecord => {
    const id = makeId('res');
    nodeIdOfKey.set(r.key, makeResourceNodeId(id));
    const subject = subjectOfKey.get(r.parentKey);
    const links = r.links.map((l) => {
      const linkId = makeId('lnk');
      docNodeIdOfPackKey.set(`ext:${r.key}:${l.key}`, `ext:${id}:${linkId}`);
      return {
        id: linkId,
        title: l.title,
        url: l.url,
        kind: inferLinkKind(l.url),
      };
    });
    const record: ResourceNodeRecord = {
      id,
      tabId: tab.id,
      skillId: subject ? subject.skillId : skillIdOfKey.get(r.parentKey)!,
      subjectId: subject?.id ?? null,
      name: r.name,
      status: 'not_started',
      timeSpentMinutes: 0,
      timeLogs: [],
      links,
      referenceNotes: r.notes,
      ...(r.sketches && r.sketches.length > 0 ? { referenceSketches: r.sketches } : {}),
      lastStudiedAt: null,
      lastDocId: null,
      createdAt: nowIso,
    };
    resourceOfKey.set(r.key, record);
    return record;
  });

  const boardDocs: BoardDocRecord[] = pack.boardDocs.map((d) => {
    const id = makeId('bdoc');
    docNodeIdOfPackKey.set(`doc:${d.key}`, `doc:${id}`);
    const linkedRes = d.resourceKey ? resourceOfKey.get(d.resourceKey) : undefined;
    return {
      id,
      tabId: tab.id,
      resourceId: linkedRes?.id ?? null,
      title: d.title,
      url: d.url,
      kind: inferLinkKind(d.url),
      ...(d.note ? { note: d.note } : {}),
      createdAt: nowIso,
    };
  });

  const pdfsToRestore: ResourcePdfStoredRecord[] = [];
  for (const p of pack.pdfs) {
    const res = resourceOfKey.get(p.resourceKey);
    if (!res) continue;
    const id = makeId('pdf');
    docNodeIdOfPackKey.set(`pdf:${p.key}`, `pdf:${id}`);
    const pdfData = p.data.buffer.slice(p.data.byteOffset, p.data.byteOffset + p.data.byteLength) as ArrayBuffer;
    pdfsToRestore.push({
      id,
      tabId: tab.id,
      resourceId: res.id,
      resource: res.name,
      fileName: p.fileName,
      sizeBytes: p.sizeBytes,
      pageCount: p.pageCount,
      searchablePageCount: p.searchablePageCount,
      uploadedAt: nowIso,
      pages: p.pages,
      pdfData,
    });
  }

  const docLinks: DocumentLinkRecord[] = [];
  for (const l of pack.docLinks) {
    const fromId = docNodeIdOfPackKey.get(l.fromId);
    const toId = docNodeIdOfPackKey.get(l.toId);
    if (fromId && toId && fromId !== toId) {
      docLinks.push({
        id: makeId('dlnk'),
        tabId: tab.id,
        fromId,
        toId,
        ...(l.label ? { label: l.label } : {}),
        createdAt: nowIso,
      });
    }
  }

  const docBoardPositions: Record<string, DocBoardPosition> = {};
  for (const [k, pos] of Object.entries(pack.docBoardPositions)) {
    const mapped = docNodeIdOfPackKey.get(k);
    if (mapped) docBoardPositions[mapped] = pos;
  }

  const candidates: LearnFirstLink[] = pack.learnFirst.map((l) => ({
    id: makeId('lf'),
    tabId: tab.id,
    firstId: nodeIdOfKey.get(l.first)!,
    thenId: nodeIdOfKey.get(l.then)!,
    createdAt: nowIso,
  }));
  const index = buildTopicIndex(skills, subjects, resources, tab.id);
  const { links, dropped } = keepValidLinks(index, candidates);

  return {
    tab,
    skills,
    subjects,
    resources,
    learnFirstLinks: links,
    boardDocs,
    docLinks,
    docBoardPositions,
    pdfsToRestore,
    droppedLinks: dropped,
  };
}
