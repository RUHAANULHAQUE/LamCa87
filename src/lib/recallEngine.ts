import type {
  ResourceNodeRecord,
  ResourcePdfIndexRecord,
  WorkspaceData,
} from '../types/lamca';

export const RECALL_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface RecallQueueItem {
  resource: ResourceNodeRecord;
  skillName: string;
  subjectName: string | null;
  pdfs: ResourcePdfIndexRecord[];
  hoursSinceStudied: number;
  isOverdue24h: boolean;
}

function parseTimestampMs(iso?: string | null): number | null {
  if (!iso || typeof iso !== 'string') return null;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Determines whether a single Resource is due for its 24-hour recall check:
 * - Has a valid `lastStudiedAt` at least 24 hours before `nowMs`
 * - Has either never been recalled, OR was studied again more recently than `lastRecalledAt`
 */
export function isResourceDueForRecall(
  resource: ResourceNodeRecord,
  nowMs: number = Date.now(),
  intervalMs: number = RECALL_INTERVAL_MS
): boolean {
  if (!Number.isFinite(nowMs) || !Number.isFinite(intervalMs)) return false;
  const studiedMs = parseTimestampMs(resource.lastStudiedAt);
  if (studiedMs === null) return false;
  if (nowMs - studiedMs < intervalMs) return false;

  const recalledMs = parseTimestampMs(resource.lastRecalledAt);
  if (recalledMs !== null && recalledMs >= studiedMs) {
    return false;
  }
  return true;
}

function indexPdfsForRecall(documents: ResourcePdfIndexRecord[]) {
  const byResourceId = new Map<string, ResourcePdfIndexRecord[]>();
  const legacyByTabAndName = new Map<string, ResourcePdfIndexRecord[]>();

  for (const doc of documents) {
    if (doc.resourceId) {
      const list = byResourceId.get(doc.resourceId) ?? [];
      list.push(doc);
      byResourceId.set(doc.resourceId, list);
    } else if (doc.resource && doc.resource.trim()) {
      const key = `${doc.tabId ?? ''}::${doc.resource.trim().toLowerCase()}`;
      const list = legacyByTabAndName.get(key) ?? [];
      list.push(doc);
      legacyByTabAndName.set(key, list);
    }
  }

  return (res: ResourceNodeRecord): ResourcePdfIndexRecord[] => {
    const direct = byResourceId.get(res.id) ?? [];
    const legacy =
      legacyByTabAndName.get(`${res.tabId}::${res.name.trim().toLowerCase()}`) ?? [];
    if (legacy.length === 0) {
      return [...direct].sort((a, b) => a.fileName.localeCompare(b.fileName));
    }
    const seen = new Set(direct.map((d) => d.id));
    const merged = [...direct];
    for (const d of legacy) {
      if (!seen.has(d.id)) merged.push(d);
    }
    return merged.sort((a, b) => a.fileName.localeCompare(b.fileName));
  };
}

/**
 * Returns all Resources in the active map (or across all tabs when `tabId === null`)
 * that are currently due for 24-hour active recall, ordered oldest-studied first,
 * bundled with their parent Skill/Subject names and all attached PDFs.
 */
export function getDueRecallTopics(
  workspace: WorkspaceData,
  tabId: string | null,
  documents: ResourcePdfIndexRecord[],
  nowMs: number = Date.now(),
  intervalMs: number = RECALL_INTERVAL_MS
): RecallQueueItem[] {
  if (!Number.isFinite(nowMs) || !Number.isFinite(intervalMs)) return [];
  const skillById = new Map(workspace.skills.map((s) => [s.id, s]));
  const subjectById = new Map(workspace.subjects.map((s) => [s.id, s]));
  const getPdfs = indexPdfsForRecall(documents);

  const due: RecallQueueItem[] = [];

  for (const res of workspace.resources) {
    if (tabId !== null && res.tabId !== tabId) continue;
    if (!isResourceDueForRecall(res, nowMs, intervalMs)) continue;

    const studiedMs = parseTimestampMs(res.lastStudiedAt)!;
    const hoursSinceStudied = Math.max(1, Math.floor((nowMs - studiedMs) / (60 * 60 * 1000)));
    const pdfs = getPdfs(res);

    due.push({
      resource: res,
      skillName: skillById.get(res.skillId)?.name ?? 'Study Map',
      subjectName: res.subjectId ? subjectById.get(res.subjectId)?.name ?? null : null,
      pdfs,
      hoursSinceStudied,
      isOverdue24h: nowMs - studiedMs >= RECALL_INTERVAL_MS,
    });
  }

  due.sort((a, b) => {
    const aMs = parseTimestampMs(a.resource.lastStudiedAt) ?? 0;
    const bMs = parseTimestampMs(b.resource.lastStudiedAt) ?? 0;
    return aMs - bMs || a.resource.name.localeCompare(b.resource.name);
  });

  return due;
}

/**
 * Returns non-overdue resources in the active map that have study activity, notes, sketches, or PDFs
 * so students can still run an optional early practice recall queue on demand.
 */
export function getEarlyPracticeRecallTopics(
  workspace: WorkspaceData,
  tabId: string | null,
  documents: ResourcePdfIndexRecord[],
  nowMs: number = Date.now()
): RecallQueueItem[] {
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const skillById = new Map(workspace.skills.map((s) => [s.id, s]));
  const subjectById = new Map(workspace.subjects.map((s) => [s.id, s]));
  const getPdfs = indexPdfsForRecall(documents);

  const items: RecallQueueItem[] = [];
  for (const res of workspace.resources) {
    if (tabId !== null && res.tabId !== tabId) continue;
    const pdfs = getPdfs(res);
    const hasContent =
      Boolean(res.lastStudiedAt) ||
      Boolean(res.referenceNotes?.trim()) ||
      Boolean(res.referenceSketches && res.referenceSketches.length > 0) ||
      pdfs.length > 0;
    if (!hasContent) continue;

    const studiedMs = parseTimestampMs(res.lastStudiedAt);
    const hoursSinceStudied =
      studiedMs !== null ? Math.max(0, Math.floor((safeNow - studiedMs) / (60 * 60 * 1000))) : 0;

    items.push({
      resource: res,
      skillName: skillById.get(res.skillId)?.name ?? 'Study Map',
      subjectName: res.subjectId ? subjectById.get(res.subjectId)?.name ?? null : null,
      pdfs,
      hoursSinceStudied,
      isOverdue24h: isResourceDueForRecall(res, safeNow),
    });
  }

  items.sort((a, b) => {
    if (a.isOverdue24h !== b.isOverdue24h) return a.isOverdue24h ? -1 : 1;
    return b.pdfs.length - a.pdfs.length || a.resource.name.localeCompare(b.resource.name);
  });

  return items;
}

/**
 * Formats an optional append of the student's recalled notes onto their permanent Notebook Notes.
 */
export function buildRecallMergedNotes(
  existingNotes: string,
  recallNotes: string,
  timestampIso: string
): string {
  const cleanedRecall = recallNotes.trim();
  if (!cleanedRecall) return existingNotes;
  const parsed = new Date(timestampIso);
  const dateLabel = Number.isNaN(parsed.getTime())
    ? timestampIso.slice(0, 10)
    : `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(
        parsed.getDate()
      ).padStart(2, '0')}`;
  const block = `[24h Recall · ${dateLabel}]\n${cleanedRecall}`;
  const base = existingNotes.trimEnd();
  return base ? `${base}\n\n${block}` : block;
}
