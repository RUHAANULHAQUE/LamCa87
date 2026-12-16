import type {
  BoardDocRecord,
  DailyCadenceBucket,
  DocBoardPosition,
  DocumentLinkRecord,
  GraphHierarchyLink,
  GraphNeighborhood,
  GraphNode,
  GraphSearchResult,
  GraphTopology,
  ResourceLink,
  ResourceLinkKind,
  ResourceNodeRecord,
  ResourceStatus,
  SkillNodeRecord,
  StudyEffort,
  SubjectNodeRecord,
  TaxonomyTier,
  TimeLogDocContext,
  TimeLogEntry,
  TimeLogSource,
  WeeklyCadenceSummary,
  WorkspaceData,
  WorkspaceTab,
} from '../types/lamca';
import { makeResourceNodeId, makeSkillNodeId, makeSubjectNodeId } from './nodeIds.ts';
import { readLearnFirstLinks } from './learnFirst.ts';

export function clampMinutes(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

/**
 * Formats integer minutes cleanly for tabular UI display (e.g. "0m", "45m", "1h 30m", "12h").
 */
export function formatDuration(totalMinutes: number): string {
  const safe = clampMinutes(totalMinutes);
  if (safe === 0) return '0m';
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

export function formatClockHMS(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds)) return '00:00:00';
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(
    2,
    '0'
  )}`;
}

export { makeSkillNodeId, makeSubjectNodeId, makeResourceNodeId } from './nodeIds.ts';

export function inferLinkKind(rawUrl: string): ResourceLinkKind {
  const lower = rawUrl.toLowerCase();
  if (lower.includes('youtube.com') || lower.includes('youtu.be') || lower.includes('vimeo.com')) {
    return 'video';
  }
  if (lower.includes('github.com') || lower.includes('gitlab.com')) {
    return 'repo';
  }
  if (
    lower.includes('coursera.org') ||
    lower.includes('udemy.com') ||
    lower.includes('edx.org') ||
    lower.includes('mit.edu') ||
    lower.includes('stanford.edu')
  ) {
    return 'course';
  }
  if (
    lower.includes('docs.') ||
    lower.includes('/docs') ||
    lower.includes('developer.mozilla.org') ||
    lower.includes('openstax.org') ||
    lower.includes('spec')
  ) {
    return 'docs';
  }
  if (
    lower.includes('medium.com') ||
    lower.includes('substack.com') ||
    lower.includes('wikipedia.org') ||
    lower.includes('khanacademy.org') ||
    lower.includes('blog')
  ) {
    return 'article';
  }
  return 'other';
}

const UNSAFE_SCHEME_RE =
  /^(?:javascript|data|vbscript|file|blob|about|mailto|tel|ftp|ws|wss|chrome|edge|lamca):/i;
const GENERIC_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d+(?:\/|$|\?|#))/;

function isValidWebHostname(hostname: string): boolean {
  if (!hostname) return false;
  const lower = hostname.toLowerCase();
  if (lower === 'localhost') return true;
  // IPv6 literal (URL.hostname wraps IPv6 in brackets)
  if (lower.startsWith('[') && lower.endsWith(']')) return true;
  // IPv4 address
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(lower)) return true;
  // Standard domain with at least one dot and valid labels
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(lower);
}

export function normalizeExternalUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\x00-\x1f\x7f\s]/.test(trimmed)) return null;
  const hasHttpScheme = /^https?:\/\//i.test(trimmed);
  if (!hasHttpScheme) {
    if (UNSAFE_SCHEME_RE.test(trimmed) || GENERIC_SCHEME_RE.test(trimmed)) {
      return null;
    }
  }
  const withScheme = hasHttpScheme ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!isValidWebHostname(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function hashString(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Gives every Skill, Subject and Resource node a distinct colored-pencil / gouache hue
 * that stays legible on both Warm Paper Notebook and Dark Sketchbook canvases.
 */
export function assignUniqueNodeColors(nodeIds: string[]): Map<string, string> {
  const map = new Map<string, string>();
  const saturationCycle = [66, 62, 70, 58, 64];
  const lightnessCycle = [50, 54, 48, 56, 52];

  for (const id of nodeIds) {
    const hash = hashString(id);
    const hue = Number(((hash % 3600) / 10).toFixed(1));
    const sat = saturationCycle[(hash >>> 12) % saturationCycle.length];
    const light = lightnessCycle[(hash >>> 20) % lightnessCycle.length];
    map.set(id, `hsl(${hue}, ${sat}%, ${light}%)`);
  }

  return map;
}

const SUBJECT_COMFORT_RADIUS = 14;
const RESOURCE_COMFORT_RADIUS = 24;
const SUBJECT_RING_GAP = 3.0;
const RESOURCE_RING_GAP = 3.2;

export interface TierRings {
  rings: number;
  baseRadius: number;
  outerRadius: number;
  gap: number;
  slots: number;
}

export function planTierRings(
  count: number,
  spacing: number,
  minRadius: number,
  comfortRadius: number,
  gap: number
): TierRings {
  const rings = Math.max(1, Math.ceil((count * spacing) / (2 * Math.PI * comfortRadius)));
  const perRing = Math.ceil(Math.max(1, count) / rings);
  const baseRadius = Math.max(minRadius, Number(((perRing * spacing) / (2 * Math.PI)).toFixed(2)));
  return {
    rings,
    baseRadius,
    outerRadius: baseRadius + (rings - 1) * gap,
    gap,
    slots: perRing * rings,
  };
}

export function spreadAngles(angles: number[], minGap: number): number[] {
  const n = angles.length;
  const TAU = 2 * Math.PI;
  const safeAngles = angles.map((a, i) => (Number.isFinite(a) ? a : (i * TAU) / Math.max(1, n)));
  if (n < 2) return safeAngles;
  const safeMinGap = Number.isFinite(minGap) && minGap >= 0 ? minGap : 0;
  const gap = Math.min(safeMinGap, TAU / n);

  let cut = 0;
  let widest = -Infinity;
  for (let i = 0; i < n; i += 1) {
    const next = i + 1 < n ? safeAngles[i + 1] : safeAngles[0] + TAU;
    if (next - safeAngles[i] > widest) {
      widest = next - safeAngles[i];
      cut = (i + 1) % n;
    }
  }
  const order: number[] = [];
  const line: number[] = [];
  for (let k = 0; k < n; k += 1) {
    const idx = (cut + k) % n;
    let a = safeAngles[idx];
    if (k > 0 && a < line[k - 1]) {
      a += Math.ceil((line[k - 1] - a) / TAU) * TAU;
    }
    order.push(idx);
    line.push(a);
  }

  const blocks: Array<{ sum: number; count: number }> = [];
  for (let k = 0; k < n; k += 1) {
    blocks.push({ sum: line[k] - k * gap, count: 1 });
    while (blocks.length > 1) {
      const last = blocks[blocks.length - 1];
      const prev = blocks[blocks.length - 2];
      if (prev.sum / prev.count <= last.sum / last.count) break;
      prev.sum += last.sum;
      prev.count += last.count;
      blocks.pop();
    }
  }
  let placed: number[] = [];
  for (const block of blocks) {
    for (let i = 0; i < block.count; i += 1) placed.push(block.sum / block.count);
  }
  placed = placed.map((b, k) => b + k * gap);

  if (placed[n - 1] - placed[0] > TAU - gap + 1e-9) {
    const step = TAU / n;
    const mean = placed.reduce((sum, a) => sum + a, 0) / n;
    const start = mean - (step * (n - 1)) / 2;
    placed = placed.map((_, k) => start + k * step);
  }

  const out = new Array<number>(n);
  for (let k = 0; k < n; k += 1) out[order[k]] = placed[k];
  return out;
}

export function buildGraphTopology(
  skills: SkillNodeRecord[],
  subjects: SubjectNodeRecord[],
  resources: ResourceNodeRecord[],
  tabId: string
): GraphTopology {
  const tabSkills = skills
    .filter((s) => s.tabId === tabId)
    .sort((a, b) => a.name.localeCompare(b.name));
  const tabSubjects = subjects.filter((s) => s.tabId === tabId);
  const tabResources = resources.filter((r) => r.tabId === tabId);

  const hubY = 5.2;
  const skillY = 2.8;
  const subjectY = 0.0;
  const resourceY = -3.0;

  if (tabSkills.length === 0) {
    return {
      center: {
        x3d: 0,
        y3d: hubY,
        z3d: 0,
        totalMinutes: 0,
        skillCount: 0,
        subjectCount: 0,
        resourceCount: 0,
        completedResources: 0,
      },
      strata3d: {
        hubY,
        skillY,
        subjectY,
        resourceY,
        skillRadius: 3.2,
        subjectRadius: 6.4,
        resourceRadius: 9.8,
      },
      nodes: [],
      hierarchyLinks: [],
    };
  }

  const subjectsBySkill = new Map<string, SubjectNodeRecord[]>();
  for (const sub of tabSubjects) {
    const list = subjectsBySkill.get(sub.skillId) ?? [];
    list.push(sub);
    subjectsBySkill.set(sub.skillId, list);
  }
  for (const list of subjectsBySkill.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }

  const resourcesBySubject = new Map<string, ResourceNodeRecord[]>();
  const directResourcesBySkill = new Map<string, ResourceNodeRecord[]>();
  for (const res of tabResources) {
    const groups = res.subjectId === null ? directResourcesBySkill : resourcesBySubject;
    const key = res.subjectId ?? res.skillId;
    const list = groups.get(key) ?? [];
    list.push(res);
    groups.set(key, list);
  }
  for (const list of [...resourcesBySubject.values(), ...directResourcesBySkill.values()]) {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }

  interface SubjectAgg {
    record: SubjectNodeRecord;
    nodeId: string;
    resources: ResourceNodeRecord[];
    totalMinutes: number;
    completedResources: number;
    leafSlots: number;
  }
  interface SkillAgg {
    record: SkillNodeRecord;
    nodeId: string;
    subjects: SubjectAgg[];
    directResources: ResourceNodeRecord[];
    totalMinutes: number;
    completedResources: number;
    totalResources: number;
    leafSlots: number;
  }

  const skillAggs: SkillAgg[] = [];
  let totalSubjectCount = 0;
  let totalResourceCount = 0;
  let totalCompletedResources = 0;
  let totalLeafSlots = 0;

  for (const sk of tabSkills) {
    const childSubjects = subjectsBySkill.get(sk.id) ?? [];
    const subAggs: SubjectAgg[] = [];

    for (const sub of childSubjects) {
      const childResources = resourcesBySubject.get(sub.id) ?? [];
      const subMinutes = childResources.reduce(
        (sum, r) => sum + clampMinutes(r.timeSpentMinutes),
        0
      );
      const subCompleted = childResources.filter((r) => r.status === 'completed').length;
      const slots = Math.max(1, childResources.length);

      subAggs.push({
        record: sub,
        nodeId: makeSubjectNodeId(sub.id),
        resources: childResources,
        totalMinutes: subMinutes,
        completedResources: subCompleted,
        leafSlots: slots,
      });

      totalSubjectCount += 1;
      totalResourceCount += childResources.length;
      totalCompletedResources += subCompleted;
    }

    const direct = directResourcesBySkill.get(sk.id) ?? [];
    const directMinutes = direct.reduce((sum, r) => sum + clampMinutes(r.timeSpentMinutes), 0);
    const directCompleted = direct.filter((r) => r.status === 'completed').length;
    totalResourceCount += direct.length;
    totalCompletedResources += directCompleted;

    const skillMinutes = subAggs.reduce((sum, s) => sum + s.totalMinutes, directMinutes);
    const skillCompleted = subAggs.reduce((sum, s) => sum + s.completedResources, directCompleted);
    const skillResources = subAggs.reduce((sum, s) => sum + s.resources.length, direct.length);
    const childSlots = subAggs.reduce((sum, s) => sum + s.leafSlots, direct.length);
    const skillSlots = Math.max(1, childSlots);

    skillAggs.push({
      record: sk,
      nodeId: makeSkillNodeId(sk.id),
      subjects: subAggs,
      directResources: direct,
      totalMinutes: skillMinutes,
      completedResources: skillCompleted,
      totalResources: skillResources,
      leafSlots: skillSlots,
    });
    totalLeafSlots += skillSlots;
  }

  const totalWorkspaceMinutes = skillAggs.reduce((sum, s) => sum + s.totalMinutes, 0);

  const orderedNodeIds: string[] = [];
  for (const sk of skillAggs) orderedNodeIds.push(sk.nodeId);
  for (const sk of skillAggs) {
    for (const sub of sk.subjects) orderedNodeIds.push(sub.nodeId);
  }
  for (const sk of skillAggs) {
    for (const sub of sk.subjects) {
      for (const res of sub.resources) orderedNodeIds.push(makeResourceNodeId(res.id));
    }
    for (const res of sk.directResources) orderedNodeIds.push(makeResourceNodeId(res.id));
  }
  const colorById = assignUniqueNodeColors(orderedNodeIds);

  const skillRings = planTierRings(skillAggs.length, 3.1, 3.8, Infinity, 0);
  const subjectRings = planTierRings(
    Math.max(1, totalSubjectCount),
    3.1,
    skillRings.outerRadius + 3.4,
    SUBJECT_COMFORT_RADIUS,
    SUBJECT_RING_GAP
  );
  const resourceRings = planTierRings(
    Math.max(1, totalLeafSlots),
    3.2,
    subjectRings.outerRadius + 3.8,
    RESOURCE_COMFORT_RADIUS,
    RESOURCE_RING_GAP
  );
  const skillRadius3d = skillRings.outerRadius;
  const subjectRadius3d = subjectRings.baseRadius;
  const resourceRadius3d = resourceRings.outerRadius;

  const nodes: GraphNode[] = [];
  const hierarchyLinks: GraphHierarchyLink[] = [];

  const anglePerSlot = (2 * Math.PI) / Math.max(1, resourceRings.slots);
  let slotCursor = 0;

  const placeResource = (
    res: ResourceNodeRecord,
    sk: SkillAgg,
    parent: { nodeId: string; totalMinutes: number; subject: SubjectNodeRecord | null }
  ): number => {
    const resNodeId = makeResourceNodeId(res.id);
    const angle = -Math.PI / 2 + (slotCursor + 0.5) * anglePerSlot;
    const resRadius3d = resourceRings.baseRadius + (slotCursor % resourceRings.rings) * resourceRings.gap;
    slotCursor += 1;

    const x3d = Number((resRadius3d * Math.cos(angle)).toFixed(3));
    const z3d = Number((resRadius3d * Math.sin(angle)).toFixed(3));
    const resColor = colorById.get(resNodeId)!;
    const mins = clampMinutes(res.timeSpentMinutes);

    const shareOfParentPct =
      parent.totalMinutes > 0 ? Math.round((mins / parent.totalMinutes) * 100) : 0;
    const shareOfWorkspacePct =
      totalWorkspaceMinutes > 0 ? Math.round((mins / totalWorkspaceMinutes) * 100) : 0;

    nodes.push({
      id: resNodeId,
      entityId: res.id,
      tier: 'resource',
      label: res.name,
      parentId: parent.nodeId,
      childIds: [],
      skillId: sk.record.id,
      skillName: sk.record.name,
      ...(parent.subject
        ? { subjectId: parent.subject.id, subjectName: parent.subject.name }
        : {}),
      resourceId: res.id,
      resourceName: res.name,
      color: resColor,
      totalMinutes: mins,
      status: res.status,
      completedResources: res.status === 'completed' ? 1 : 0,
      totalResources: 1,
      shareOfParentPct,
      shareOfWorkspacePct,
      angle,
      x3d,
      y3d: resourceY,
      z3d,
      radius3d: resRadius3d,
    });

    hierarchyLinks.push({
      id: `${parent.nodeId}->${resNodeId}`,
      sourceId: parent.nodeId,
      targetId: resNodeId,
      color: resColor,
    });
    return angle;
  };

  for (const sk of skillAggs) {
    const skillStartSlot = slotCursor;
    const childAngles: number[] = [];

    if (sk.subjects.length === 0 && sk.directResources.length === 0) {
      slotCursor += 1;
    }

    for (const sub of sk.subjects) {
      const subStartSlot = slotCursor;
      const resAngles: number[] = [];

      if (sub.resources.length === 0) {
        slotCursor += 1;
      }

      for (const res of sub.resources) {
        resAngles.push(
          placeResource(res, sk, {
            nodeId: sub.nodeId,
            totalMinutes: sub.totalMinutes,
            subject: sub.record,
          })
        );
      }

      const subAngle =
        resAngles.length > 0
          ? (resAngles[0] + resAngles[resAngles.length - 1]) / 2
          : -Math.PI / 2 + (subStartSlot + 0.5) * anglePerSlot;
      childAngles.push(subAngle);

      const x3d = Number((subjectRadius3d * Math.cos(subAngle)).toFixed(3));
      const z3d = Number((subjectRadius3d * Math.sin(subAngle)).toFixed(3));
      const subColor = colorById.get(sub.nodeId)!;

      const shareOfParentPct =
        sk.totalMinutes > 0 ? Math.round((sub.totalMinutes / sk.totalMinutes) * 100) : 0;
      const shareOfWorkspacePct =
        totalWorkspaceMinutes > 0
          ? Math.round((sub.totalMinutes / totalWorkspaceMinutes) * 100)
          : 0;

      const subStatus: ResourceStatus =
        sub.resources.length > 0 && sub.completedResources === sub.resources.length
          ? 'completed'
          : sub.totalMinutes > 0 || sub.completedResources > 0
          ? 'in_progress'
          : 'not_started';

      nodes.push({
        id: sub.nodeId,
        entityId: sub.record.id,
        tier: 'subject',
        label: sub.record.name,
        parentId: sk.nodeId,
        childIds: sub.resources.map((r) => makeResourceNodeId(r.id)),
        skillId: sk.record.id,
        skillName: sk.record.name,
        subjectId: sub.record.id,
        subjectName: sub.record.name,
        color: subColor,
        totalMinutes: sub.totalMinutes,
        status: subStatus,
        completedResources: sub.completedResources,
        totalResources: sub.resources.length,
        shareOfParentPct,
        shareOfWorkspacePct,
        angle: subAngle,
        x3d,
        y3d: subjectY,
        z3d,
        radius3d: subjectRadius3d,
      });

      hierarchyLinks.push({
        id: `${sk.nodeId}->${sub.nodeId}`,
        sourceId: sk.nodeId,
        targetId: sub.nodeId,
        color: subColor,
      });
    }

    for (const res of sk.directResources) {
      childAngles.push(
        placeResource(res, sk, { nodeId: sk.nodeId, totalMinutes: sk.totalMinutes, subject: null })
      );
    }

    const skillAngle =
      childAngles.length > 0
        ? (childAngles[0] + childAngles[childAngles.length - 1]) / 2
        : -Math.PI / 2 + (skillStartSlot + 0.5) * anglePerSlot;

    const x3d = Number((skillRadius3d * Math.cos(skillAngle)).toFixed(3));
    const z3d = Number((skillRadius3d * Math.sin(skillAngle)).toFixed(3));
    const skillColor = colorById.get(sk.nodeId)!;
    const shareOfWorkspacePct =
      totalWorkspaceMinutes > 0
        ? Math.round((sk.totalMinutes / totalWorkspaceMinutes) * 100)
        : 0;

    const skillStatus: ResourceStatus =
      sk.totalResources > 0 && sk.completedResources === sk.totalResources
        ? 'completed'
        : sk.totalMinutes > 0 || sk.completedResources > 0
        ? 'in_progress'
        : 'not_started';

    nodes.push({
      id: sk.nodeId,
      entityId: sk.record.id,
      tier: 'skill',
      label: sk.record.name,
      parentId: null,
      childIds: [
        ...sk.subjects.map((s) => s.nodeId),
        ...sk.directResources.map((r) => makeResourceNodeId(r.id)),
      ],
      skillId: sk.record.id,
      skillName: sk.record.name,
      color: skillColor,
      totalMinutes: sk.totalMinutes,
      status: skillStatus,
      completedResources: sk.completedResources,
      totalResources: sk.totalResources,
      shareOfParentPct: shareOfWorkspacePct,
      shareOfWorkspacePct,
      angle: skillAngle,
      x3d,
      y3d: skillY,
      z3d,
      radius3d: skillRadius3d,
    });
  }

  const placeOnRings = (tierNodes: GraphNode[], rings: TierRings, minSpacing: number) => {
    for (let ring = 0; ring < rings.rings; ring += 1) {
      const onRing = tierNodes.filter((_, i) => i % rings.rings === ring);
      const radius = rings.baseRadius + ring * rings.gap;
      const spread = spreadAngles(
        onRing.map((n) => n.angle),
        minSpacing / radius
      );
      onRing.forEach((n, i) => {
        n.angle = spread[i];
        n.radius3d = radius;
        n.x3d = Number((radius * Math.cos(spread[i])).toFixed(3));
        n.z3d = Number((radius * Math.sin(spread[i])).toFixed(3));
      });
    }
  };
  placeOnRings(
    nodes.filter((n) => n.tier === 'subject'),
    subjectRings,
    3.1
  );
  placeOnRings(
    nodes.filter((n) => n.tier === 'skill'),
    skillRings,
    3.1
  );

  const tierOrder: Record<TaxonomyTier, number> = { skill: 0, subject: 1, resource: 2 };
  nodes.sort((a, b) => tierOrder[a.tier] - tierOrder[b.tier] || a.label.localeCompare(b.label));

  return {
    center: {
      x3d: 0,
      y3d: hubY,
      z3d: 0,
      totalMinutes: totalWorkspaceMinutes,
      skillCount: skillAggs.length,
      subjectCount: totalSubjectCount,
      resourceCount: totalResourceCount,
      completedResources: totalCompletedResources,
    },
    strata3d: {
      hubY,
      skillY,
      subjectY,
      resourceY,
      skillRadius: skillRadius3d,
      subjectRadius: subjectRings.outerRadius,
      resourceRadius: resourceRadius3d,
    },
    nodes,
    hierarchyLinks,
  };
}

let timeLogIdSeq = 0;

function generateUniqueTimeLogId(): string {
  timeLogIdSeq += 1;
  return `tlog-${Date.now().toString(36)}-${timeLogIdSeq.toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

/**
 * Pure time logger for a Resource.
 * Adds exact minutes, appends TimeLogEntry (with optional 1-tap effort & docContext),
 * updates lastStudiedAt (without rewinding past a newer date), and auto-advances status from 'not_started' -> 'in_progress'.
 */
export function applyResourceTimeLog(
  resources: ResourceNodeRecord[],
  resourceId: string,
  durationMinutes: number,
  source: TimeLogSource,
  note: string = '',
  nowIso: string = new Date().toISOString(),
  logId: string = generateUniqueTimeLogId(),
  effort?: StudyEffort,
  docContext?: TimeLogDocContext
): ResourceNodeRecord[] {
  const cleanMinutes = clampMinutes(durationMinutes);
  if (cleanMinutes <= 0) return resources;

  const entry: TimeLogEntry = {
    id: logId,
    timestamp: nowIso,
    durationMinutes: cleanMinutes,
    source,
    ...(note.trim() ? { note: note.trim() } : {}),
    ...(effort ? { effort } : {}),
    ...(docContext ? { docContext } : {}),
  };

  const nextMs = Date.parse(nowIso);

  return resources.map((res) => {
    if (res.id !== resourceId) return res;
    const existingMs = res.lastStudiedAt ? Date.parse(res.lastStudiedAt) : Number.NaN;
    const nextLastStudiedAt =
      res.lastStudiedAt && Number.isFinite(existingMs) && (!Number.isFinite(nextMs) || existingMs > nextMs)
        ? res.lastStudiedAt
        : nowIso;
    return {
      ...res,
      timeSpentMinutes: clampMinutes(res.timeSpentMinutes) + cleanMinutes,
      timeLogs: [...res.timeLogs, entry],
      status: res.status === 'not_started' ? 'in_progress' : res.status,
      lastStudiedAt: nextLastStudiedAt,
    };
  });
}

/** The calendar day of a moment in the computer's own time zone, as YYYY-MM-DD. */
export function localDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function computeWeeklyCadence(
  resources: ResourceNodeRecord[],
  nowDate: Date = new Date()
): WeeklyCadenceSummary {
  const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const buckets: DailyCadenceBucket[] = [];
  const mapByKey = new Map<string, DailyCadenceBucket>();

  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() - offset, 12);
    const dateKey = localDateKey(d);
    const bucket: DailyCadenceBucket = {
      dateKey,
      weekdayLabel: weekdayNames[d.getDay()],
      minutes: 0,
    };
    buckets.push(bucket);
    mapByKey.set(dateKey, bucket);
  }

  for (const res of resources) {
    for (const log of res.timeLogs) {
      const when = new Date(log.timestamp);
      if (Number.isNaN(when.getTime())) continue;
      const bucket = mapByKey.get(localDateKey(when));
      if (bucket) {
        bucket.minutes += clampMinutes(log.durationMinutes);
      }
    }
  }

  const thisWeekMinutes = buckets.reduce((sum, b) => sum + b.minutes, 0);
  const activeDays = buckets.filter((b) => b.minutes > 0).length;
  const maxDayMinutes = buckets.reduce((max, b) => Math.max(max, b.minutes), 0);

  return {
    thisWeekMinutes,
    activeDays,
    maxDayMinutes,
    days: buckets,
  };
}

export function getGraphNeighborhood(
  topology: GraphTopology,
  focusNodeIds: string[]
): GraphNeighborhood {
  const nodeIds = new Set<string>(focusNodeIds);
  const hierarchyLinkIds = new Set<string>();

  if (focusNodeIds.length === 0) {
    return { nodeIds, hierarchyLinkIds };
  }

  const nodeById = new Map(topology.nodes.map((n) => [n.id, n]));

  for (const startId of focusNodeIds) {
    let curr = nodeById.get(startId);
    while (curr && curr.parentId) {
      nodeIds.add(curr.parentId);
      curr = nodeById.get(curr.parentId);
    }

    const queue = [startId];
    while (queue.length > 0) {
      const id = queue.shift()!;
      const n = nodeById.get(id);
      if (!n) continue;
      for (const childId of n.childIds) {
        if (!nodeIds.has(childId)) {
          nodeIds.add(childId);
          queue.push(childId);
        }
      }
    }
  }

  for (const link of topology.hierarchyLinks) {
    if (nodeIds.has(link.sourceId) && nodeIds.has(link.targetId)) {
      hierarchyLinkIds.add(link.id);
    }
  }

  return { nodeIds, hierarchyLinkIds };
}

export function searchGraphItems(
  topology: GraphTopology,
  query: string,
  limit: number = 10
): GraphSearchResult[] {
  const q = query.trim().toLowerCase();
  const tierLabels: Record<TaxonomyTier, string> = {
    skill: 'Skill',
    subject: 'Subject',
    resource: 'Resource',
  };

  if (!q) {
    return topology.nodes.slice(0, limit).map((node) => ({
      id: `node:${node.id}`,
      nodeId: node.id,
      label: node.label,
      detail: `${tierLabels[node.tier]} · ${formatDuration(node.totalMinutes)}`,
      tier: node.tier,
      color: node.color,
    }));
  }

  const results: Array<{ score: number; item: GraphSearchResult }> = [];

  for (const node of topology.nodes) {
    const labelLower = node.label.toLowerCase();
    const tierLower = tierLabels[node.tier].toLowerCase();
    const pathLower = `${node.skillName} ${node.subjectName ?? ''} ${
      node.resourceName ?? ''
    }`.toLowerCase();
    let score = 0;
    if (labelLower === q) score = 100;
    else if (labelLower.startsWith(q)) score = 80;
    else if (labelLower.includes(q)) score = 60;
    else if (tierLower.includes(q) || pathLower.includes(q)) score = 30;

    if (score > 0) {
      results.push({
        score,
        item: {
          id: `node:${node.id}`,
          nodeId: node.id,
          label: node.label,
          detail: `${tierLabels[node.tier]} · ${formatDuration(node.totalMinutes)}`,
          tier: node.tier,
          color: node.color,
        },
      });
    }
  }

  return results
    .sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label))
    .slice(0, limit)
    .map((r) => r.item);
}

export function joinTopicPath(...names: Array<string | null | undefined>): string {
  return names.filter((name): name is string => Boolean(name)).join(' / ');
}

export function exportResourceToMarkdown(
  resource: ResourceNodeRecord,
  skillName: string,
  subjectName: string | null
): string {
  const escapeMdLabel = (text: string) => text.replace(/([\\[\]])/g, '\\$1').replace(/\r?\n+/g, ' ');
  const escapeMdUrl = (url: string) => url.replace(/\(/g, '%28').replace(/\)/g, '%29');
  const escapeMdCell = (text: string) => text.replace(/\r?\n+/g, ' ').replace(/\|/g, '/').trim();

  const linkLines =
    resource.links.length > 0
      ? resource.links
          .map((l) => `- [${escapeMdLabel(l.title)}](${escapeMdUrl(l.url)}) (${l.kind})`)
          .join('\n')
      : '- (No external links saved)';

  const logLines =
    resource.timeLogs.length > 0
      ? resource.timeLogs
          .map(
            (log) =>
              `| ${log.timestamp.slice(0, 10)} | ${formatDuration(log.durationMinutes)} | ${
                log.effort ?? (log.durationMinutes > 50 ? 'deep' : log.durationMinutes >= 20 ? 'steady' : 'light')
              } | ${
                log.source === 'timer'
                  ? 'Timer'
                  : log.source === 'stopwatch'
                  ? 'Stopwatch'
                  : 'Manual'
              } | ${log.note ? escapeMdCell(log.note) : '—'} |`
          )
          .join('\n')
      : '| — | — | — | — | — |';

  const statusLabel =
    resource.status === 'completed'
      ? 'Completed'
      : resource.status === 'in_progress'
      ? 'In Progress'
      : 'Not Started';

  return [
    `# ${resource.name}`,
    '',
    `- **Path**: ${joinTopicPath(skillName, subjectName, resource.name)}`,
    `- **Status**: ${statusLabel} · **Time Spent**: ${formatDuration(resource.timeSpentMinutes)}`,
    '',
    '## Links',
    linkLines,
    '',
    '## Notes',
    resource.referenceNotes.trim() || '_No notes recorded yet._',
    '',
    '## Study Log',
    '| Date | Duration | Effort | Source | Note |',
    '| --- | ---: | --- | --- | --- |',
    logLines,
    '',
  ].join('\n');
}

export function latestLogTimestamp(logs: TimeLogEntry[]): string | null {
  let latest: string | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const log of logs) {
    const ms = Date.parse(log.timestamp);
    if (!Number.isFinite(ms)) continue;
    if (latest === null || ms > latestMs) {
      latest = log.timestamp;
      latestMs = ms;
    }
  }
  return latest;
}

function normalizeDocContext(raw: unknown): TimeLogDocContext | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const docId = typeof obj.docId === 'string' && obj.docId.trim() ? obj.docId.trim() : undefined;
  const docTitle = typeof obj.docTitle === 'string' && obj.docTitle.trim() ? obj.docTitle.trim() : undefined;
  const pageNumber =
    typeof obj.pageNumber === 'number' && Number.isFinite(obj.pageNumber) && obj.pageNumber >= 1
      ? Math.round(obj.pageNumber)
      : undefined;
  const externalUrl =
    typeof obj.externalUrl === 'string' ? normalizeExternalUrl(obj.externalUrl) ?? undefined : undefined;
  if (!docId && !docTitle && !pageNumber && !externalUrl) return undefined;
  return {
    ...(docId ? { docId } : {}),
    ...(docTitle ? { docTitle } : {}),
    ...(pageNumber ? { pageNumber } : {}),
    ...(externalUrl ? { externalUrl } : {}),
  };
}

function normalizeTimeLogs(raw: unknown, prefix: string): TimeLogEntry[] {
  if (!Array.isArray(raw)) return [];
  const validSources = new Set<TimeLogSource>(['timer', 'stopwatch', 'manual']);
  const validEfforts = new Set<StudyEffort>(['light', 'steady', 'deep']);
  const out: TimeLogEntry[] = [];
  raw.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const log = item as Record<string, unknown>;
    let timestamp: string;
    if (typeof log.timestamp === 'string') {
      if (!Number.isFinite(Date.parse(log.timestamp))) return;
      timestamp = log.timestamp;
    } else if (log.timestamp === undefined || log.timestamp === null) {
      timestamp = new Date().toISOString();
    } else {
      return;
    }
    const durationMinutes = clampMinutes(Number(log.durationMinutes ?? 0));
    if (durationMinutes <= 0) return;
    const rawSrc = typeof log.source === 'string' ? log.source : 'manual';
    const source: TimeLogSource = validSources.has(rawSrc as TimeLogSource)
      ? (rawSrc as TimeLogSource)
      : 'manual';
    const effort =
      typeof log.effort === 'string' && validEfforts.has(log.effort as StudyEffort)
        ? (log.effort as StudyEffort)
        : undefined;
    const docContext = normalizeDocContext(log.docContext);
    out.push({
      id: typeof log.id === 'string' && log.id.trim() ? log.id.trim() : `${prefix}-${idx}`,
      timestamp,
      durationMinutes,
      source,
      ...(typeof log.note === 'string' && log.note.trim() ? { note: log.note.trim() } : {}),
      ...(effort ? { effort } : {}),
      ...(docContext ? { docContext } : {}),
    });
  });
  return out;
}

function normalizeLinks(raw: unknown, prefix: string): ResourceLink[] {
  if (!Array.isArray(raw)) return [];
  const validKinds = new Set<ResourceLinkKind>([
    'video',
    'docs',
    'course',
    'repo',
    'article',
    'other',
  ]);
  const seen = new Set<string>();
  const out: ResourceLink[] = [];
  raw.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const obj = item as Record<string, unknown>;
    const normalizedUrl = typeof obj.url === 'string' ? normalizeExternalUrl(obj.url) : null;
    if (!normalizedUrl) return;
    const rawKind = typeof obj.kind === 'string' ? obj.kind : '';
    const kind: ResourceLinkKind = validKinds.has(rawKind as ResourceLinkKind)
      ? (rawKind as ResourceLinkKind)
      : inferLinkKind(normalizedUrl);
    const rawId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
    let id = rawId && !seen.has(rawId) ? rawId : `${prefix}-lnk-${idx}`;
    while (seen.has(id)) id = `${id}-x`;
    seen.add(id);
    out.push({
      id,
      title:
        typeof obj.title === 'string' && obj.title.trim()
          ? obj.title.trim()
          : new URL(normalizedUrl).hostname,
      url: normalizedUrl,
      kind,
    });
  });
  return out;
}

function normalizeBoardDocs(
  raw: unknown,
  tabIds: Set<string>,
  resourceTabById: Map<string, string>,
  activeTabId: string,
  nowIso: string
): BoardDocRecord[] {
  if (!Array.isArray(raw)) return [];
  const validKinds = new Set<ResourceLinkKind>(['video', 'docs', 'course', 'repo', 'article', 'other']);
  const seen = new Set<string>();
  const out: BoardDocRecord[] = [];
  for (const [idx, item] of raw.entries()) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const url = typeof obj.url === 'string' ? normalizeExternalUrl(obj.url) : null;
    if (!url) continue;
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `bdoc-${idx}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const tabId = typeof obj.tabId === 'string' && tabIds.has(obj.tabId) ? obj.tabId : activeTabId;
    const resourceId =
      typeof obj.resourceId === 'string' && resourceTabById.get(obj.resourceId) === tabId
        ? obj.resourceId
        : null;
    const rawKind = typeof obj.kind === 'string' ? obj.kind : '';
    const kind: ResourceLinkKind = validKinds.has(rawKind as ResourceLinkKind)
      ? (rawKind as ResourceLinkKind)
      : inferLinkKind(url);
    out.push({
      id,
      tabId,
      resourceId,
      title: typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : new URL(url).hostname,
      url,
      kind,
      ...(typeof obj.note === 'string' && obj.note.trim() ? { note: obj.note.trim() } : {}),
      createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : nowIso,
    });
  }
  return out;
}

function normalizeDocLinks(raw: unknown, tabIds: Set<string>, activeTabId: string, nowIso: string): DocumentLinkRecord[] {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const seenPairs = new Set<string>();
  const out: DocumentLinkRecord[] = [];
  for (const [idx, item] of raw.entries()) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const fromId = typeof obj.fromId === 'string' ? obj.fromId.trim() : '';
    const toId = typeof obj.toId === 'string' ? obj.toId.trim() : '';
    if (!fromId || !toId || fromId === toId) continue;
    const tabId = typeof obj.tabId === 'string' && tabIds.has(obj.tabId) ? obj.tabId : activeTabId;
    const pairKey = `${tabId}::${fromId}->${toId}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);
    const id = typeof obj.id === 'string' && obj.id.trim() && !seenIds.has(obj.id.trim())
      ? obj.id.trim()
      : `dlnk-${idx}-${out.length}`;
    seenIds.add(id);
    out.push({
      id,
      tabId,
      fromId,
      toId,
      ...(typeof obj.label === 'string' && obj.label.trim() ? { label: obj.label.trim().slice(0, 80) } : {}),
      createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : nowIso,
    });
  }
  return out;
}

const FORBIDDEN_RECORD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function normalizeDocBoardPositions(raw: unknown): Record<string, DocBoardPosition> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, DocBoardPosition> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || FORBIDDEN_RECORD_KEYS.has(key)) continue;
    if (!val || typeof val !== 'object') continue;
    const p = val as Record<string, unknown>;
    if (typeof p.x === 'number' && Number.isFinite(p.x) && typeof p.y === 'number' && Number.isFinite(p.y)) {
      out[key] = { x: Math.round(p.x), y: Math.round(p.y) };
    }
  }
  return out;
}

/**
 * The newest workspace format this version of Lamca can read and write.
 * 5 removes resource checklists/milestones & targetMinutes, and adds study effort/doc context
 * plus free-flowing docLinks, boardDocs, and docBoardPositions.
 */
export const CURRENT_SCHEMA_VERSION = 5;

export type WorkspaceValidationResult =
  | { ok: true; data: WorkspaceData; repairs: string[] }
  | { ok: false; errors: string[]; newerVersion?: boolean };

const RECOVERED_NAME = 'Recovered';

export function validateWorkspaceImport(raw: unknown): WorkspaceValidationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['Root JSON payload must be an object.'] };
  }

  const obj = raw as Record<string, unknown>;
  if (typeof obj.schemaVersion === 'number' && obj.schemaVersion > CURRENT_SCHEMA_VERSION) {
    return {
      ok: false,
      newerVersion: true,
      errors: [
        `This file was made by a newer version of Lamca (format ${obj.schemaVersion}). Update Lamca to open it.`,
      ],
    };
  }
  if (![1, 2, 3, 4, 5].includes(obj.schemaVersion as number)) {
    return {
      ok: false,
      errors: [
        `Unsupported or missing schemaVersion (expected 1 to 5, received ${String(
          obj.schemaVersion
        )}).`,
      ],
    };
  }
  if (!Array.isArray(obj.tabs)) {
    return { ok: false, errors: ['Field "tabs" must be a non-empty array of workspace tabs.'] };
  }

  const repairs: string[] = [];
  const normalizedTabs: WorkspaceTab[] = [];
  const tabIds = new Set<string>();
  for (const tab of obj.tabs as unknown[]) {
    if (!tab || typeof tab !== 'object') {
      repairs.push('Skipped a map entry that was not readable.');
      continue;
    }
    const t = tab as Record<string, unknown>;
    if (typeof t.id !== 'string' || !t.id.trim() || tabIds.has(t.id)) {
      repairs.push('Skipped a map entry with a missing or repeated id.');
      continue;
    }
    tabIds.add(t.id);
    normalizedTabs.push({
      id: t.id,
      name: typeof t.name === 'string' && t.name.trim() ? t.name : 'Untitled map',
      createdAt: typeof t.createdAt === 'string' ? t.createdAt : new Date().toISOString(),
    });
  }

  if (normalizedTabs.length === 0) {
    return { ok: false, errors: ['Field "tabs" must be a non-empty array of workspace tabs.'] };
  }

  let activeTabId = typeof obj.activeTabId === 'string' ? obj.activeTabId : '';
  if (!tabIds.has(activeTabId)) {
    activeTabId = normalizedTabs[0].id;
  }

  const exportedAt = typeof obj.exportedAt === 'string' ? obj.exportedAt : undefined;

  if (obj.schemaVersion !== 1) {
    const errors: string[] = [];
    if (!Array.isArray(obj.skills)) errors.push('Field "skills" must be an array.');
    if (!Array.isArray(obj.subjects)) errors.push('Field "subjects" must be an array.');
    if (!Array.isArray(obj.resources)) errors.push('Field "resources" must be an array.');
    if (errors.length > 0) return { ok: false, errors };

    const nowIso = new Date().toISOString();
    const usedIds = new Set<string>();
    const readRecord = (
      item: unknown,
      kind: string
    ): (Record<string, unknown> & { id: string; name: string }) | null => {
      if (!item || typeof item !== 'object') {
        repairs.push(`Skipped a ${kind} that was not readable.`);
        return null;
      }
      const r = item as Record<string, unknown>;
      if (typeof r.id !== 'string' || !r.id.trim()) {
        repairs.push(`Skipped a ${kind} without an id.`);
        return null;
      }
      if (usedIds.has(r.id)) {
        repairs.push(`Skipped a ${kind} with a repeated id.`);
        return null;
      }
      if (typeof r.name !== 'string' || !r.name.trim()) {
        repairs.push(`Skipped a ${kind} without a name.`);
        return null;
      }
      usedIds.add(r.id);
      return r as Record<string, unknown> & { id: string; name: string };
    };
    const tabOrActive = (value: unknown): string =>
      typeof value === 'string' && tabIds.has(value) ? value : activeTabId;

    const skills: SkillNodeRecord[] = [];
    const skillById = new Map<string, SkillNodeRecord>();
    for (const item of obj.skills as unknown[]) {
      const s = readRecord(item, 'Skill');
      if (!s) continue;
      const tabId = tabOrActive(s.tabId);
      if (tabId !== s.tabId) repairs.push(`Moved Skill "${s.name.trim()}" to a map that exists.`);
      const record: SkillNodeRecord = {
        id: s.id,
        tabId,
        name: s.name.trim(),
        createdAt: typeof s.createdAt === 'string' ? s.createdAt : nowIso,
      };
      skills.push(record);
      skillById.set(record.id, record);
    }

    const recoveredSkills = new Map<string, SkillNodeRecord>();
    const recoveredSkillFor = (tabId: string): SkillNodeRecord => {
      let skill = recoveredSkills.get(tabId);
      if (!skill) {
        let id = `sk-recovered-${tabId}`;
        while (usedIds.has(id)) id = `${id}-x`;
        usedIds.add(id);
        skill = { id, tabId, name: RECOVERED_NAME, createdAt: nowIso };
        recoveredSkills.set(tabId, skill);
        skills.push(skill);
        skillById.set(id, skill);
      }
      return skill;
    };

    const subjects: SubjectNodeRecord[] = [];
    const subjectById = new Map<string, SubjectNodeRecord>();
    for (const item of obj.subjects as unknown[]) {
      const s = readRecord(item, 'Subject');
      if (!s) continue;
      let skill = typeof s.skillId === 'string' ? skillById.get(s.skillId) : undefined;
      if (!skill) {
        skill = recoveredSkillFor(tabOrActive(s.tabId));
        repairs.push(`Moved Subject "${s.name.trim()}" under "${RECOVERED_NAME}" (its Skill was missing).`);
      }
      const record: SubjectNodeRecord = {
        id: s.id,
        tabId: skill.tabId,
        skillId: skill.id,
        name: s.name.trim(),
        createdAt: typeof s.createdAt === 'string' ? s.createdAt : nowIso,
      };
      subjects.push(record);
      subjectById.set(record.id, record);
    }

    const validStatuses = new Set<ResourceStatus>(['not_started', 'in_progress', 'completed']);
    const resources: ResourceNodeRecord[] = [];
    for (const [idx, item] of (obj.resources as unknown[]).entries()) {
      const r = readRecord(item, 'Resource');
      if (!r) continue;
      const subject = typeof r.subjectId === 'string' ? subjectById.get(r.subjectId) : undefined;
      let skill = subject
        ? skillById.get(subject.skillId)!
        : typeof r.skillId === 'string'
        ? skillById.get(r.skillId)
        : undefined;
      if (!skill) {
        skill = recoveredSkillFor(tabOrActive(r.tabId));
        repairs.push(
          `Moved Resource "${r.name.trim()}" under "${RECOVERED_NAME}" (its Subject or Skill was missing).`
        );
      } else if (!subject && typeof r.subjectId === 'string') {
        repairs.push(
          `Moved Resource "${r.name.trim()}" directly under its Skill (its Subject was missing).`
        );
      }

      const logs = normalizeTimeLogs(r.timeLogs, `tlog-${idx}`);
      const mins =
        typeof r.timeSpentMinutes === 'number' && Number.isFinite(r.timeSpentMinutes)
          ? clampMinutes(r.timeSpentMinutes)
          : logs.reduce((sum, l) => sum + l.durationMinutes, 0);
      const rawStatus = typeof r.status === 'string' ? r.status : '';
      const status: ResourceStatus = validStatuses.has(rawStatus as ResourceStatus)
        ? (rawStatus as ResourceStatus)
        : mins > 0
        ? 'in_progress'
        : 'not_started';

      const rawSketches = Array.isArray(r.referenceSketches)
        ? r.referenceSketches
            .slice(0, 400)
            .filter((st): st is Record<string, unknown> => Boolean(st && typeof st === 'object'))
            .map((st, sIdx) => {
              const pts = Array.isArray(st.points)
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
                : [];
              return {
                id: typeof st.id === 'string' && st.id.trim() ? st.id.trim() : `st-${idx}-${sIdx}`,
                tool: (st.tool === 'highlighter' ? 'highlighter' : 'pen') as 'pen' | 'highlighter',
                color: typeof st.color === 'string' && st.color.trim() ? st.color.trim().slice(0, 32) : 'ink',
                width:
                  typeof st.width === 'number' && Number.isFinite(st.width)
                    ? Math.max(1, Math.min(48, st.width))
                    : 2.5,
                points: pts,
              };
            })
            .filter((st) => st.points.length > 0)
        : undefined;

      const validRatings = new Set(['solid', 'partial', 'needs_review']);
      const rawRecallHistory = Array.isArray(r.recallHistory)
        ? r.recallHistory
            .slice(0, 200)
            .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
            .map((entry, eIdx) => ({
              id:
                typeof entry.id === 'string' && entry.id.trim()
                  ? entry.id.trim()
                  : `rec-${idx}-${eIdx}`,
              timestamp:
                typeof entry.timestamp === 'string' && Number.isFinite(Date.parse(entry.timestamp))
                  ? entry.timestamp
                  : nowIso,
              rating: (typeof entry.rating === 'string' && validRatings.has(entry.rating)
                ? entry.rating
                : 'solid') as 'solid' | 'partial' | 'needs_review',
              ...(typeof entry.notesPreview === 'string' && entry.notesPreview.trim()
                ? { notesPreview: entry.notesPreview.trim().slice(0, 300) }
                : {}),
            }))
        : undefined;

      const validLastStudiedAt =
        typeof r.lastStudiedAt === 'string' && Number.isFinite(Date.parse(r.lastStudiedAt))
          ? r.lastStudiedAt
          : latestLogTimestamp(logs);
      const validLastRecalledAt =
        typeof r.lastRecalledAt === 'string' && Number.isFinite(Date.parse(r.lastRecalledAt))
          ? r.lastRecalledAt
          : null;

      resources.push({
        id: r.id,
        tabId: skill.tabId,
        skillId: skill.id,
        subjectId: subject?.id ?? null,
        name: r.name.trim(),
        status,
        timeSpentMinutes: mins,
        timeLogs: logs,
        links: normalizeLinks(r.links, `res-${idx}`),
        referenceNotes: typeof r.referenceNotes === 'string' ? r.referenceNotes : '',
        ...(rawSketches && rawSketches.length > 0 ? { referenceSketches: rawSketches } : {}),
        lastStudiedAt: validLastStudiedAt,
        lastRecalledAt: validLastRecalledAt,
        ...(rawRecallHistory && rawRecallHistory.length > 0 ? { recallHistory: rawRecallHistory } : {}),
        lastDocId: typeof r.lastDocId === 'string' && r.lastDocId.trim() ? r.lastDocId.trim() : null,
        createdAt: typeof r.createdAt === 'string' ? r.createdAt : nowIso,
      });
    }

    const linkResult = readLearnFirstLinks(obj.learnFirstLinks, { skills, subjects, resources }, nowIso);
    if (linkResult.dropped > 0) {
      repairs.push(
        linkResult.dropped === 1
          ? 'Removed a learn-first link that pointed to a missing topic, repeated another link or made a loop.'
          : `Removed ${linkResult.dropped} learn-first links that pointed to missing topics, repeated other links or made loops.`
      );
    }

    const resourceTabById = new Map(resources.map((r) => [r.id, r.tabId]));
    const boardDocs = normalizeBoardDocs(obj.boardDocs, tabIds, resourceTabById, activeTabId, nowIso);
    const docLinks = normalizeDocLinks(obj.docLinks, tabIds, activeTabId, nowIso);
    const docBoardPositions = normalizeDocBoardPositions(obj.docBoardPositions);

    return {
      ok: true,
      repairs,
      data: {
        schemaVersion: 5,
        exportedAt,
        tabs: normalizedTabs,
        activeTabId,
        skills,
        subjects,
        resources,
        learnFirstLinks: linkResult.links,
        docLinks,
        boardDocs,
        docBoardPositions,
      },
    };
  }

  const errors: string[] = [];

  if (!Array.isArray(obj.tasks)) {
    return { ok: false, errors: ['Field "tasks" must be an array for schemaVersion 1 backups.'] };
  }

  const nowIso = new Date().toISOString();
  const skills: SkillNodeRecord[] = [];
  const subjects: SubjectNodeRecord[] = [];
  const resources: ResourceNodeRecord[] = [];

  const skillKeyMap = new Map<string, SkillNodeRecord>();
  const subjectKeyMap = new Map<string, SubjectNodeRecord>();
  const resourceKeyMap = new Map<string, ResourceNodeRecord>();

  for (const [idx, item] of (obj.tasks as unknown[]).entries()) {
    if (!item || typeof item !== 'object') {
      errors.push(`tasks[${idx}] must be an object.`);
      continue;
    }
    const t = item as Record<string, unknown>;
    if (typeof t.tabId !== 'string' || !tabIds.has(t.tabId)) {
      errors.push(`tasks[${idx}].tabId references unknown tab.`);
      continue;
    }
    const skillName =
      typeof t.skill === 'string' && t.skill.trim() ? t.skill.trim() : 'Core Skill';
    const subjectName =
      typeof t.subject === 'string' && t.subject.trim() ? t.subject.trim() : 'Core Subject';
    const resourceName =
      typeof t.resource === 'string' && t.resource.trim()
        ? t.resource.trim()
        : typeof t.topic === 'string' && t.topic.trim()
        ? t.topic.trim()
        : typeof t.title === 'string' && t.title.trim()
        ? t.title.trim()
        : 'Study Resource';

    const skKey = `${t.tabId}::${skillName}`;
    let skRec = skillKeyMap.get(skKey);
    if (!skRec) {
      skRec = {
        id: `sk-mig-${skills.length + 1}`,
        tabId: t.tabId,
        name: skillName,
        createdAt: nowIso,
      };
      skillKeyMap.set(skKey, skRec);
      skills.push(skRec);
    }

    const subKey = `${skRec.id}::${subjectName}`;
    let subRec = subjectKeyMap.get(subKey);
    if (!subRec) {
      subRec = {
        id: `sub-mig-${subjects.length + 1}`,
        tabId: t.tabId,
        skillId: skRec.id,
        name: subjectName,
        createdAt: nowIso,
      };
      subjectKeyMap.set(subKey, subRec);
      subjects.push(subRec);
    }

    const logs = normalizeTimeLogs(t.timeLogs, `mig-${idx}`);
    let mins = 0;
    if (typeof t.timeSpentMinutes === 'number' && Number.isFinite(t.timeSpentMinutes)) {
      mins = clampMinutes(t.timeSpentMinutes);
    } else if (logs.length > 0) {
      mins = logs.reduce((sum, l) => sum + l.durationMinutes, 0);
    } else if (typeof t.drillCount === 'number' && t.drillCount > 0) {
      mins = clampMinutes(t.drillCount * 45);
    }

    const noteChunk = typeof t.referenceNotes === 'string' ? t.referenceNotes.trim() : '';
    const lastTs = latestLogTimestamp(logs);

    const resKey = `${subRec.id}::${resourceName}`;
    const existingRes = resourceKeyMap.get(resKey);
    if (!existingRes) {
      const resRec: ResourceNodeRecord = {
        id: `res-mig-${resources.length + 1}`,
        tabId: t.tabId,
        skillId: skRec.id,
        subjectId: subRec.id,
        name: resourceName,
        status: mins > 0 ? 'in_progress' : 'not_started',
        timeSpentMinutes: mins,
        timeLogs: logs,
        links: [],
        referenceNotes: noteChunk,
        lastStudiedAt: lastTs,
        lastDocId: null,
        createdAt: nowIso,
      };
      resourceKeyMap.set(resKey, resRec);
      resources.push(resRec);
    } else {
      existingRes.timeSpentMinutes += mins;
      existingRes.timeLogs = [...existingRes.timeLogs, ...logs];
      if (noteChunk) {
        existingRes.referenceNotes = existingRes.referenceNotes
          ? `${existingRes.referenceNotes}\n\n${noteChunk}`
          : noteChunk;
      }
      if (existingRes.timeSpentMinutes > 0 && existingRes.status === 'not_started') {
        existingRes.status = 'in_progress';
      }
      if (
        lastTs &&
        (!existingRes.lastStudiedAt || Date.parse(lastTs) > Date.parse(existingRes.lastStudiedAt))
      ) {
        existingRes.lastStudiedAt = lastTs;
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors: errors.slice(0, 10) };
  }

  return {
    ok: true,
    repairs,
    data: {
      schemaVersion: 5,
      exportedAt,
      tabs: normalizedTabs,
      activeTabId,
      skills,
      subjects,
      resources,
      learnFirstLinks: [],
      docLinks: [],
      boardDocs: [],
      docBoardPositions: {},
    },
  };
}
