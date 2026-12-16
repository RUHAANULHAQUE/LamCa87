import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BoardDocRecord,
  DocBoardPosition,
  DocumentLinkRecord,
  HistoryNotice,
  LearnFirstLink,
  RecallLogEntry,
  RecallSelfCheckRating,
  ResourceLink,
  ResourceNodeRecord,
  ResourcePdfStoredRecord,
  ResourceStatus,
  SketchStroke,
  SkillNodeRecord,
  StudyEffort,
  SubjectNodeRecord,
  TimeLogDocContext,
  TimeLogSource,
  WorkspaceData,
} from '../types/lamca';
import { createBlankWorkspace, createSampleWorkspace } from '../data/seedWorkspace';
import {
  applyResourceTimeLog,
  clampMinutes,
  formatDuration,
  inferLinkKind,
  makeResourceNodeId,
  makeSkillNodeId,
  makeSubjectNodeId,
  normalizeExternalUrl,
  latestLogTimestamp,
  validateWorkspaceImport,
} from '../lib/masteryEngine';
import {
  createHistory,
  recordEntry,
  takeRedo,
  takeUndo,
  type HistoryState,
  type SideEffects,
} from '../lib/history';
import {
  blockWorkspaceSaving,
  flushWorkspaceSave,
  onSaveProblemChange,
  quarantineStoredWorkspace,
  readStoredWorkspaceStatus,
  scheduleWorkspaceSave,
  unblockWorkspaceSaving,
} from '../lib/workspaceStorage';
import { resolveStoredWorkspace } from '../lib/workspaceLoad';
import {
  buildTopicIndex,
  checkLearnFirstLink,
  keepValidLinks,
  type LearnFirstCheck,
} from '../lib/learnFirst';
import { materializeMapPack, type MaterializedMapPack, type ParsedMapPack } from '../lib/mapPack';
import { parseNodeId } from '../lib/nodeIds';

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function makeIdBatch(): (prefix: string) => string {
  const stamp = Date.now().toString(36);
  const salt = Math.random().toString(36).slice(2, 5);
  let n = 0;
  return (prefix) => `${prefix}-${stamp}-${salt}-${(n += 1).toString(36)}-p`;
}

function withoutOrphanLinks(ws: WorkspaceData): WorkspaceData {
  const nodeIds = new Set<string>([
    ...ws.skills.map((s) => makeSkillNodeId(s.id)),
    ...ws.subjects.map((s) => makeSubjectNodeId(s.id)),
    ...ws.resources.map((r) => makeResourceNodeId(r.id)),
  ]);
  const kept = ws.learnFirstLinks.filter((l) => nodeIds.has(l.firstId) && nodeIds.has(l.thenId));
  return kept.length === ws.learnFirstLinks.length ? ws : { ...ws, learnFirstLinks: kept };
}

/**
 * Cleans up dangling docLinks, boardDocs, and docBoardPositions after deleting a Tab, Skill, Subject, or Resource.
 */
function pruneDanglingDocRefs(
  ws: WorkspaceData,
  removedResourceIds: Set<string>,
  removedBoardDocIds: Set<string> = new Set()
): WorkspaceData {
  const isRemovedNode = (docNodeId: string): boolean => {
    if (docNodeId.startsWith('ext:')) {
      const parts = docNodeId.split(':');
      return parts.length >= 2 && removedResourceIds.has(parts[1]);
    }
    if (docNodeId.startsWith('doc:')) {
      return removedBoardDocIds.has(docNodeId.slice(4));
    }
    return false;
  };

  const nextDocLinks = ws.docLinks.filter((l) => !isRemovedNode(l.fromId) && !isRemovedNode(l.toId));
  const nextBoardDocs = ws.boardDocs.map((d) =>
    d.resourceId && removedResourceIds.has(d.resourceId) ? { ...d, resourceId: null } : d
  );

  let posChanged = false;
  const nextPositions: Record<string, DocBoardPosition> = {};
  for (const [k, pos] of Object.entries(ws.docBoardPositions)) {
    if (isRemovedNode(k)) {
      posChanged = true;
    } else {
      nextPositions[k] = pos;
    }
  }

  return withoutOrphanLinks({
    ...ws,
    docLinks: nextDocLinks,
    boardDocs: nextBoardDocs,
    docBoardPositions: posChanged ? nextPositions : ws.docBoardPositions,
  });
}

/**
 * Reconciles boardDocs and docLinks when one or more resources move between map tabs.
 */
function migrateMovedDocRefs(
  ws: WorkspaceData,
  movedResourceIds: Set<string>,
  fromTabId: string,
  toTabId: string
): WorkspaceData {
  if (fromTabId === toTabId || movedResourceIds.size === 0) return ws;
  const movedBoardDocIds = new Set<string>();
  const nextBoardDocs = ws.boardDocs.map((d) => {
    if (d.tabId === fromTabId && d.resourceId && movedResourceIds.has(d.resourceId)) {
      movedBoardDocIds.add(d.id);
      return { ...d, tabId: toTabId };
    }
    return d;
  });

  const isMovedDocNode = (nodeId: string): boolean => {
    if (nodeId.startsWith('ext:')) {
      const parts = nodeId.split(':');
      return parts.length >= 2 && movedResourceIds.has(parts[1]);
    }
    if (nodeId.startsWith('doc:')) {
      return movedBoardDocIds.has(nodeId.slice(4));
    }
    return false;
  };

  const nextDocLinks: DocumentLinkRecord[] = [];
  for (const link of ws.docLinks) {
    if (link.tabId !== fromTabId) {
      nextDocLinks.push(link);
      continue;
    }
    const fromMoved = isMovedDocNode(link.fromId);
    const toMoved = isMovedDocNode(link.toId);
    if (fromMoved && toMoved) {
      nextDocLinks.push({ ...link, tabId: toTabId });
    } else if (!fromMoved && !toMoved) {
      nextDocLinks.push(link);
    }
    // Links that would span two different map tabs are dropped cleanly
  }

  return {
    ...ws,
    boardDocs: nextBoardDocs,
    docLinks: nextDocLinks,
  };
}

function withValidLinks(ws: WorkspaceData, tabIds: string[]): { ws: WorkspaceData; dropped: number } {
  let dropped = 0;
  let links = ws.learnFirstLinks;
  for (const tabId of new Set(tabIds)) {
    const index = buildTopicIndex(ws.skills, ws.subjects, ws.resources, tabId);
    const tabLinks = links.filter((l) => l.tabId === tabId);
    const result = keepValidLinks(index, tabLinks);
    if (result.dropped === 0) continue;
    dropped += result.dropped;
    const keep = new Set(result.links);
    links = links.filter((l) => l.tabId !== tabId || keep.has(l));
  }
  return { ws: dropped > 0 ? { ...ws, learnFirstLinks: links } : ws, dropped };
}

function withoutCrossMapLinks(ws: WorkspaceData): WorkspaceData {
  const tabOf = new Map<string, string>([
    ...ws.skills.map((s) => [makeSkillNodeId(s.id), s.tabId] as [string, string]),
    ...ws.subjects.map((s) => [makeSubjectNodeId(s.id), s.tabId] as [string, string]),
    ...ws.resources.map((r) => [makeResourceNodeId(r.id), r.tabId] as [string, string]),
  ]);
  const kept = ws.learnFirstLinks.filter(
    (l) => tabOf.get(l.firstId) === l.tabId && tabOf.get(l.thenId) === l.tabId
  );
  return kept.length === ws.learnFirstLinks.length ? ws : { ...ws, learnFirstLinks: kept };
}

function droppedNote(dropped: number): string {
  if (dropped === 0) return '';
  return dropped === 1
    ? ' and removed a learn-first link that no longer fits'
    : ` and removed ${dropped} learn-first links that no longer fit`;
}

function findTopic(
  ws: WorkspaceData,
  nodeId: string
): { name: string; tabId: string } | undefined {
  const parsed = parseNodeId(nodeId);
  if (!parsed) return undefined;
  const list: Array<{ id: string; name: string; tabId: string }> =
    parsed.tier === 'skill' ? ws.skills : parsed.tier === 'subject' ? ws.subjects : ws.resources;
  return list.find((r) => r.id === parsed.entityId);
}

function topicName(ws: WorkspaceData, nodeId: string): string {
  return findTopic(ws, nodeId)?.name ?? 'a topic';
}

export type StartupReport =
  | { kind: 'ok' }
  | { kind: 'repaired'; repairs: string[] }
  | { kind: 'unreadable'; keptAt: string | null; errors: string[] }
  | { kind: 'locked'; error: string; code?: string }
  | { kind: 'newer'; message: string };

function shouldAutostartSample(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('autostart') === '1' || params.get('sample') === '1';
  } catch {
    return false;
  }
}

function loadInitialWorkspace(): { workspace: WorkspaceData; report: StartupReport } {
  const readStatus = readStoredWorkspaceStatus();
  if (readStatus.kind === 'locked') {
    blockWorkspaceSaving();
    return {
      workspace: createBlankWorkspace(),
      report: { kind: 'locked', error: readStatus.error, code: readStatus.code },
    };
  }
  if (readStatus.kind === 'damaged') {
    return {
      workspace: createBlankWorkspace(),
      report: {
        kind: 'unreadable',
        keptAt: readStatus.keptPath,
        errors: ['The saved workspace file was not valid JSON and was moved aside safely.'],
      },
    };
  }
  const result = resolveStoredWorkspace(readStatus.kind === 'ok' ? readStatus.candidates : []);
  switch (result.kind) {
    case 'fresh':
      return {
        workspace: shouldAutostartSample() ? createSampleWorkspace() : createBlankWorkspace(),
        report: { kind: 'ok' },
      };
    case 'loaded':
      if (shouldAutostartSample() && result.data.skills.length === 0) {
        return { workspace: createSampleWorkspace(), report: { kind: 'ok' } };
      }
      return {
        workspace: result.data,
        report:
          result.repairs.length > 0
            ? { kind: 'repaired', repairs: result.repairs }
            : { kind: 'ok' },
      };
    case 'newer':
      blockWorkspaceSaving();
      return { workspace: createBlankWorkspace(), report: { kind: 'newer', message: result.message } };
    case 'unreadable': {
      const keptAt = quarantineStoredWorkspace();
      if (keptAt === null) blockWorkspaceSaving();
      return {
        workspace: createBlankWorkspace(),
        report: { kind: 'unreadable', keptAt, errors: result.errors },
      };
    }
  }
}

function newResourceRecord(fields: {
  id: string;
  tabId: string;
  skillId: string;
  subjectId: string | null;
  name: string;
  createdAt: string;
}): ResourceNodeRecord {
  return {
    ...fields,
    status: 'not_started',
    timeSpentMinutes: 0,
    timeLogs: [],
    links: [],
    referenceNotes: '',
    lastStudiedAt: null,
    lastDocId: null,
  };
}

function findResourceParent(
  ws: WorkspaceData,
  parentNodeId: string
): { tabId: string; skillId: string; subjectId: string | null; name: string } | null {
  const parsed = parseNodeId(parentNodeId);
  if (parsed?.tier === 'subject') {
    const subject = ws.subjects.find((s) => s.id === parsed.entityId);
    return subject
      ? { tabId: subject.tabId, skillId: subject.skillId, subjectId: subject.id, name: subject.name }
      : null;
  }
  if (parsed?.tier === 'skill') {
    const skill = ws.skills.find((s) => s.id === parsed.entityId);
    return skill ? { tabId: skill.tabId, skillId: skill.id, subjectId: null, name: skill.name } : null;
  }
  return null;
}

export interface CreateSkillResult {
  skillId: string;
  resourceId?: string;
  focusNodeId: string;
}

interface CommitOptions {
  mergeKey?: string;
  announce?: boolean;
  effects?: SideEffects;
}

export function useWorkspaceStore() {
  const [initial] = useState(loadInitialWorkspace);
  const [startupReport, setStartupReport] = useState<StartupReport>(initial.report);
  const [workspace, setWorkspace] = useState<WorkspaceData>(initial.workspace);
  const workspaceRef = useRef<WorkspaceData>(workspace);
  const historyRef = useRef<HistoryState<WorkspaceData>>(createHistory<WorkspaceData>());
  const busyRef = useRef(false);
  const [, setHistoryVersion] = useState(0);
  const [notice, setNotice] = useState<HistoryNotice | null>(null);

  const bumpHistory = useCallback(() => setHistoryVersion((v) => v + 1), []);

  useEffect(() => {
    scheduleWorkspaceSave(workspace);
  }, [workspace]);

  useEffect(() => {
    window.addEventListener('beforeunload', flushWorkspaceSave);
    return () => window.removeEventListener('beforeunload', flushWorkspaceSave);
  }, []);

  const [saveProblem, setSaveProblem] = useState<string | null>(null);
  useEffect(() => onSaveProblemChange(setSaveProblem), []);

  const applySnapshot = useCallback((snapshot: WorkspaceData) => {
    workspaceRef.current = snapshot;
    scheduleWorkspaceSave(snapshot);
    setWorkspace(snapshot);
  }, []);

  const commit = useCallback(
    (
      label: string,
      recipe: (prev: WorkspaceData) => WorkspaceData,
      options: CommitOptions = {}
    ): boolean => {
      const prev = workspaceRef.current;
      const next = recipe(prev);
      if (next === prev) return false;
      historyRef.current = recordEntry(historyRef.current, {
        kind: 'snapshot',
        label,
        before: prev,
        after: next,
        mergeKey: options.mergeKey,
        at: Date.now(),
        effects: options.effects,
      });
      applySnapshot(next);
      setNotice(options.announce ? { id: makeId('notice'), message: label, action: 'undo' } : null);
      bumpHistory();
      return true;
    },
    [applySnapshot, bumpHistory]
  );

  const recordExternalChange = useCallback(
    (
      label: string,
      undo: () => void | Promise<void>,
      redo: () => void | Promise<void>,
      announce = false
    ) => {
      historyRef.current = recordEntry(historyRef.current, {
        kind: 'external',
        label,
        undo,
        redo,
      });
      setNotice(announce ? { id: makeId('notice'), message: label, action: 'undo' } : null);
      bumpHistory();
    },
    [bumpHistory]
  );

  const undo = useCallback(async () => {
    if (busyRef.current) return;
    const prevHistory = historyRef.current;
    const prevWorkspace = workspaceRef.current;
    const taken = takeUndo(prevHistory);
    if (!taken) return;
    busyRef.current = true;
    try {
      if (taken.entry.kind === 'snapshot') {
        applySnapshot(taken.entry.before);
        await taken.entry.effects?.undo();
      } else {
        await taken.entry.undo();
      }
      historyRef.current = taken.state;
      setNotice({ id: makeId('notice'), message: `Undid: ${taken.entry.label}`, action: 'redo' });
    } catch (err) {
      console.error(err);
      historyRef.current = prevHistory;
      if (workspaceRef.current !== prevWorkspace) {
        applySnapshot(prevWorkspace);
      }
      setNotice(null);
    } finally {
      busyRef.current = false;
      bumpHistory();
    }
  }, [applySnapshot, bumpHistory]);

  const redo = useCallback(async () => {
    if (busyRef.current) return;
    const prevHistory = historyRef.current;
    const prevWorkspace = workspaceRef.current;
    const taken = takeRedo(prevHistory);
    if (!taken) return;
    busyRef.current = true;
    try {
      if (taken.entry.kind === 'snapshot') {
        applySnapshot(taken.entry.after);
        await taken.entry.effects?.redo();
      } else {
        await taken.entry.redo();
      }
      historyRef.current = taken.state;
      setNotice({ id: makeId('notice'), message: `Redid: ${taken.entry.label}`, action: 'undo' });
    } catch (err) {
      console.error(err);
      historyRef.current = prevHistory;
      if (workspaceRef.current !== prevWorkspace) {
        applySnapshot(prevWorkspace);
      }
      setNotice(null);
    } finally {
      busyRef.current = false;
      bumpHistory();
    }
  }, [applySnapshot, bumpHistory]);

  const dismissNotice = useCallback(() => setNotice(null), []);
  const dismissStartupReport = useCallback(() => setStartupReport({ kind: 'ok' }), []);

  const retryLoadWorkspace = useCallback(() => {
    unblockWorkspaceSaving();
    const reloaded = loadInitialWorkspace();
    workspaceRef.current = reloaded.workspace;
    setWorkspace(reloaded.workspace);
    setStartupReport(reloaded.report);
  }, []);

  const resourceIdsUnder = useCallback(
    (kind: 'tab' | 'skill' | 'subject' | 'resource', id: string): string[] => {
      const ws = workspaceRef.current;
      if (kind === 'resource') return ws.resources.some((r) => r.id === id) ? [id] : [];
      const inside = (r: ResourceNodeRecord) =>
        kind === 'tab' ? r.tabId === id : kind === 'skill' ? r.skillId === id : r.subjectId === id;
      return ws.resources.filter(inside).map((r) => r.id);
    },
    []
  );

  const pastEntries = historyRef.current.past;
  const futureEntries = historyRef.current.future;
  const undoLabel = pastEntries.length > 0 ? pastEntries[pastEntries.length - 1].label : null;
  const redoLabel = futureEntries.length > 0 ? futureEntries[futureEntries.length - 1].label : null;

  // --- Maps (tabs) ---
  const activeTab = useMemo(
    () => workspace.tabs.find((t) => t.id === workspace.activeTabId) ?? workspace.tabs[0],
    [workspace.tabs, workspace.activeTabId]
  );

  const activeResources = useMemo(
    () => workspace.resources.filter((r) => r.tabId === activeTab.id),
    [workspace.resources, activeTab.id]
  );

  const activeLearnFirstLinks = useMemo(
    () => workspace.learnFirstLinks.filter((l) => l.tabId === activeTab.id),
    [workspace.learnFirstLinks, activeTab.id]
  );

  const activeDocLinks = useMemo(
    () => workspace.docLinks.filter((l) => l.tabId === activeTab.id),
    [workspace.docLinks, activeTab.id]
  );

  const activeBoardDocs = useMemo(
    () => workspace.boardDocs.filter((d) => d.tabId === activeTab.id),
    [workspace.boardDocs, activeTab.id]
  );

  const setActiveTabId = useCallback(
    (tabId: string) => {
      const prev = workspaceRef.current;
      if (prev.activeTabId === tabId || !prev.tabs.some((t) => t.id === tabId)) return;
      applySnapshot({ ...prev, activeTabId: tabId });
    },
    [applySnapshot]
  );

  const createTab = useCallback(
    (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const newTab = {
        id: makeId('tab'),
        name: trimmed,
        createdAt: new Date().toISOString(),
      };
      commit(`Added map "${trimmed}"`, (prev) => ({
        ...prev,
        tabs: [...prev.tabs, newTab],
        activeTabId: newTab.id,
      }));
    },
    [commit]
  );

  const renameTab = useCallback(
    (tabId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      commit(`Renamed map to "${trimmed}"`, (prev) => {
        const target = prev.tabs.find((t) => t.id === tabId);
        if (!target || target.name === trimmed) return prev;
        return {
          ...prev,
          tabs: prev.tabs.map((t) => (t.id === tabId ? { ...t, name: trimmed } : t)),
        };
      });
    },
    [commit]
  );

  const deleteTab = useCallback(
    (tabId: string, effects?: SideEffects) => {
      const current = workspaceRef.current;
      const target = current.tabs.find((t) => t.id === tabId);
      if (!target || current.tabs.length <= 1) return false;
      return commit(
        `Deleted map "${target.name}"`,
        (prev) => {
          const remainingTabs = prev.tabs.filter((t) => t.id !== tabId);
          const removedResIds = new Set(prev.resources.filter((r) => r.tabId === tabId).map((r) => r.id));
          const removedBoardDocIds = new Set(prev.boardDocs.filter((d) => d.tabId === tabId).map((d) => d.id));
          return pruneDanglingDocRefs(
            {
              ...prev,
              tabs: remainingTabs,
              activeTabId: prev.activeTabId === tabId ? remainingTabs[0].id : prev.activeTabId,
              skills: prev.skills.filter((s) => s.tabId !== tabId),
              subjects: prev.subjects.filter((s) => s.tabId !== tabId),
              resources: prev.resources.filter((r) => r.tabId !== tabId),
              learnFirstLinks: prev.learnFirstLinks.filter((l) => l.tabId !== tabId),
              docLinks: prev.docLinks.filter((l) => l.tabId !== tabId),
              boardDocs: prev.boardDocs.filter((d) => d.tabId !== tabId),
            },
            removedResIds,
            removedBoardDocIds
          );
        },
        { announce: true, effects }
      );
    },
    [commit]
  );

  // --- Skills ---
  const createSkill = useCallback(
    (input: { name: string; firstResourceName?: string; tabId?: string }): CreateSkillResult | null => {
      const skillName = input.name.trim();
      if (!skillName) return null;

      const current = workspaceRef.current;
      const targetTabId = input.tabId ?? current.activeTabId;
      const nowIso = new Date().toISOString();
      const skillId = makeId('sk');
      const resourceName = input.firstResourceName?.trim() || '';

      const newSkill: SkillNodeRecord = {
        id: skillId,
        tabId: targetTabId,
        name: skillName,
        createdAt: nowIso,
      };

      const newResource: ResourceNodeRecord | null = resourceName
        ? newResourceRecord({
            id: makeId('res'),
            tabId: targetTabId,
            skillId,
            subjectId: null,
            name: resourceName,
            createdAt: nowIso,
          })
        : null;

      commit(`Added Skill "${skillName}"`, (prev) => ({
        ...prev,
        skills: [...prev.skills, newSkill],
        resources: newResource ? [...prev.resources, newResource] : prev.resources,
      }));

      const focusNodeId = newResource
        ? makeResourceNodeId(newResource.id)
        : makeSkillNodeId(skillId);

      return { skillId, resourceId: newResource?.id, focusNodeId };
    },
    [commit]
  );

  const renameSkill = useCallback(
    (skillId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      commit(`Renamed Skill to "${trimmed}"`, (prev) => {
        const target = prev.skills.find((s) => s.id === skillId);
        if (!target || target.name === trimmed) return prev;
        return {
          ...prev,
          skills: prev.skills.map((s) => (s.id === skillId ? { ...s, name: trimmed } : s)),
        };
      });
    },
    [commit]
  );

  const deleteSkill = useCallback(
    (skillId: string, effects?: SideEffects) => {
      const target = workspaceRef.current.skills.find((s) => s.id === skillId);
      if (!target) return false;
      return commit(
        `Deleted Skill "${target.name}"`,
        (prev) => {
          const removedResIds = new Set(prev.resources.filter((res) => res.skillId === skillId).map((r) => r.id));
          return pruneDanglingDocRefs(
            {
              ...prev,
              skills: prev.skills.filter((s) => s.id !== skillId),
              subjects: prev.subjects.filter((sub) => sub.skillId !== skillId),
              resources: prev.resources.filter((res) => res.skillId !== skillId),
            },
            removedResIds
          );
        },
        { announce: true, effects }
      );
    },
    [commit]
  );

  // --- Subjects ---
  const createSubjects = useCallback(
    (skillId: string, names: string[]): { nodeIds: string[] } | null => {
      const cleaned = names.map((n) => n.trim()).filter(Boolean);
      if (cleaned.length === 0) return null;
      const skill = workspaceRef.current.skills.find((s) => s.id === skillId);
      if (!skill) return null;
      const nextId = makeIdBatch();
      const createdAt = new Date().toISOString();
      const added: SubjectNodeRecord[] = cleaned.map((name) => ({
        id: nextId('sub'),
        tabId: skill.tabId,
        skillId,
        name,
        createdAt,
      }));
      commit(
        added.length === 1
          ? `Added Subject "${added[0].name}"`
          : `Added ${added.length} Subjects to "${skill.name}"`,
        (prev) => ({ ...prev, subjects: [...prev.subjects, ...added] }),
        { announce: added.length > 1 }
      );
      return { nodeIds: added.map((s) => makeSubjectNodeId(s.id)) };
    },
    [commit]
  );

  const renameSubject = useCallback(
    (subjectId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      commit(`Renamed Subject to "${trimmed}"`, (prev) => {
        const target = prev.subjects.find((s) => s.id === subjectId);
        if (!target || target.name === trimmed) return prev;
        return {
          ...prev,
          subjects: prev.subjects.map((s) => (s.id === subjectId ? { ...s, name: trimmed } : s)),
        };
      });
    },
    [commit]
  );

  const moveSubject = useCallback(
    (subjectId: string, newSkillId: string, effects?: SideEffects): boolean => {
      const current = workspaceRef.current;
      const subject = current.subjects.find((s) => s.id === subjectId);
      const targetSkill = current.skills.find((s) => s.id === newSkillId);
      if (!subject || !targetSkill || subject.skillId === newSkillId) return false;
      const movedResourceIds = new Set(
        current.resources.filter((res) => res.subjectId === subjectId).map((res) => res.id)
      );
      const moved = withValidLinks(
        withoutCrossMapLinks(
          migrateMovedDocRefs(
            {
              ...current,
              subjects: current.subjects.map((sub) =>
                sub.id === subjectId ? { ...sub, skillId: newSkillId, tabId: targetSkill.tabId } : sub
              ),
              resources: current.resources.map((res) =>
                res.subjectId === subjectId
                  ? { ...res, skillId: newSkillId, tabId: targetSkill.tabId }
                  : res
              ),
            },
            movedResourceIds,
            subject.tabId,
            targetSkill.tabId
          )
        ),
        [subject.tabId, targetSkill.tabId]
      );
      return commit(
        `Moved Subject "${subject.name}" to "${targetSkill.name}"${droppedNote(moved.dropped)}`,
        () => moved.ws,
        { announce: moved.dropped > 0, effects }
      );
    },
    [commit]
  );

  const deleteSubject = useCallback(
    (subjectId: string, effects?: SideEffects) => {
      const target = workspaceRef.current.subjects.find((s) => s.id === subjectId);
      if (!target) return false;
      return commit(
        `Deleted Subject "${target.name}"`,
        (prev) => {
          const removedResIds = new Set(prev.resources.filter((r) => r.subjectId === subjectId).map((r) => r.id));
          return pruneDanglingDocRefs(
            {
              ...prev,
              subjects: prev.subjects.filter((s) => s.id !== subjectId),
              resources: prev.resources.filter((r) => r.subjectId !== subjectId),
            },
            removedResIds
          );
        },
        { announce: true, effects }
      );
    },
    [commit]
  );

  // --- Resources ---
  const createResources = useCallback(
    (parentNodeId: string, names: string[]): { nodeIds: string[] } | null => {
      const cleaned = names.map((n) => n.trim()).filter(Boolean);
      if (cleaned.length === 0) return null;
      const parent = findResourceParent(workspaceRef.current, parentNodeId);
      if (!parent) return null;
      const nextId = makeIdBatch();
      const createdAt = new Date().toISOString();
      const added: ResourceNodeRecord[] = cleaned.map((name) =>
        newResourceRecord({
          id: nextId('res'),
          tabId: parent.tabId,
          skillId: parent.skillId,
          subjectId: parent.subjectId,
          name,
          createdAt,
        })
      );
      commit(
        added.length === 1
          ? `Added Resource "${added[0].name}"`
          : `Added ${added.length} Resources to "${parent.name}"`,
        (prev) => ({ ...prev, resources: [...prev.resources, ...added] }),
        { announce: added.length > 1 }
      );
      return { nodeIds: added.map((r) => makeResourceNodeId(r.id)) };
    },
    [commit]
  );

  const renameResource = useCallback(
    (resourceId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      commit(`Renamed Resource to "${trimmed}"`, (prev) => {
        const target = prev.resources.find((r) => r.id === resourceId);
        if (!target || target.name === trimmed) return prev;
        return {
          ...prev,
          resources: prev.resources.map((r) =>
            r.id === resourceId ? { ...r, name: trimmed } : r
          ),
        };
      });
    },
    [commit]
  );

  const moveResource = useCallback(
    (resourceId: string, parentNodeId: string, effects?: SideEffects): boolean => {
      const current = workspaceRef.current;
      const resource = current.resources.find((r) => r.id === resourceId);
      const target = findResourceParent(current, parentNodeId);
      if (!resource || !target) return false;
      if (resource.skillId === target.skillId && resource.subjectId === target.subjectId) return false;
      const moved = withValidLinks(
        withoutCrossMapLinks(
          migrateMovedDocRefs(
            {
              ...current,
              resources: current.resources.map((r) =>
                r.id === resourceId
                  ? { ...r, skillId: target.skillId, subjectId: target.subjectId, tabId: target.tabId }
                  : r
              ),
            },
            new Set([resourceId]),
            resource.tabId,
            target.tabId
          )
        ),
        [resource.tabId, target.tabId]
      );
      return commit(
        `Moved Resource "${resource.name}" to "${target.name}"${droppedNote(moved.dropped)}`,
        () => moved.ws,
        { announce: moved.dropped > 0, effects }
      );
    },
    [commit]
  );

  const updateResourceNotes = useCallback(
    (resourceId: string, notes: string) => {
      const target = workspaceRef.current.resources.find((r) => r.id === resourceId);
      if (!target || target.referenceNotes === notes) return;
      commit(
        `Edited notes on "${target.name}"`,
        (prev) => ({
          ...prev,
          resources: prev.resources.map((r) =>
            r.id === resourceId ? { ...r, referenceNotes: notes } : r
          ),
        }),
        { mergeKey: `notes:${resourceId}` }
      );
    },
    [commit]
  );

  const updateResourceSketches = useCallback(
    (resourceId: string, sketches: SketchStroke[]) => {
      const target = workspaceRef.current.resources.find((r) => r.id === resourceId);
      if (!target) return;
      commit(
        `Updated sketch on "${target.name}"`,
        (prev) => ({
          ...prev,
          resources: prev.resources.map((r) =>
            r.id === resourceId
              ? { ...r, referenceSketches: sketches.length > 0 ? sketches : undefined }
              : r
          ),
        }),
        { mergeKey: `sketch:${resourceId}` }
      );
    },
    [commit]
  );

  const recordResourceRecall = useCallback(
    (
      resourceId: string,
      rating: RecallSelfCheckRating,
      notesPreview?: string,
      nowIso: string = new Date().toISOString(),
      options?: {
        mergedNotes?: string;
        recallSketch?: SketchStroke[];
        isEarlyPractice?: boolean;
      }
    ) => {
      const target = workspaceRef.current.resources.find((r) => r.id === resourceId);
      if (!target) return;
      const entry: RecallLogEntry = {
        id: makeId('rec'),
        timestamp: nowIso,
        rating,
        ...(notesPreview?.trim() ? { notesPreview: notesPreview.trim().slice(0, 300) } : {}),
      };
      const sketchToAdd =
        options?.recallSketch && options.recallSketch.length > 0 ? options.recallSketch : null;
      commit(
        options?.isEarlyPractice
          ? `Practiced recall for "${target.name}"`
          : `Completed 24h recall for "${target.name}"`,
        (prev) => ({
          ...prev,
          resources: prev.resources.map((r) => {
            if (r.id !== resourceId) return r;
            const nextSketches = sketchToAdd
              ? [...(r.referenceSketches ?? []), ...sketchToAdd]
              : r.referenceSketches;
            return {
              ...r,
              ...(options?.mergedNotes !== undefined ? { referenceNotes: options.mergedNotes } : {}),
              ...(nextSketches !== undefined ? { referenceSketches: nextSketches } : {}),
              // Early practice keeps the real 24h scheduled recall intact
              lastRecalledAt: options?.isEarlyPractice ? r.lastRecalledAt ?? null : nowIso,
              recallHistory: [...(r.recallHistory ?? []), entry].slice(-100),
            };
          }),
        })
      );
    },
    [commit]
  );

  const setResourceDone = useCallback(
    (resourceId: string, done: boolean) => {
      const target = workspaceRef.current.resources.find((r) => r.id === resourceId);
      if (!target || (target.status === 'completed') === done) return;
      const status: ResourceStatus = done
        ? 'completed'
        : target.timeSpentMinutes > 0
        ? 'in_progress'
        : 'not_started';
      commit(
        done ? `Marked "${target.name}" as done` : `Marked "${target.name}" as not done`,
        (prev) => ({
          ...prev,
          resources: prev.resources.map((r) => (r.id === resourceId ? { ...r, status } : r)),
        })
      );
    },
    [commit]
  );

  /** Remembers which doc was last opened on a Resource (not an undoable edit). */
  const setResourceLastDoc = useCallback(
    (resourceId: string, lastDocId: string | null) => {
      const prev = workspaceRef.current;
      const target = prev.resources.find((r) => r.id === resourceId);
      if (!target || target.lastDocId === lastDocId) return;
      applySnapshot({
        ...prev,
        resources: prev.resources.map((r) => (r.id === resourceId ? { ...r, lastDocId } : r)),
      });
    },
    [applySnapshot]
  );

  const deleteResource = useCallback(
    (resourceId: string, effects?: SideEffects) => {
      const target = workspaceRef.current.resources.find((r) => r.id === resourceId);
      if (!target) return false;
      return commit(
        `Deleted Resource "${target.name}"`,
        (prev) =>
          pruneDanglingDocRefs(
            {
              ...prev,
              resources: prev.resources.filter((r) => r.id !== resourceId),
            },
            new Set([resourceId])
          ),
        { announce: true, effects }
      );
    },
    [commit]
  );

  /** Removes dangling docLinks, board positions, and lastDocId pointers for a PDF inside undo history. */
  const cleanupPdfReferences = useCallback(
    (pdfId: string, undoLabel?: string, effects?: SideEffects) => {
      const prev = workspaceRef.current;
      const pdfNodeId = `pdf:${pdfId}`;
      const hasLink = prev.docLinks.some((l) => l.fromId === pdfNodeId || l.toId === pdfNodeId);
      const hasPos = Object.prototype.hasOwnProperty.call(prev.docBoardPositions, pdfNodeId);
      const hasLastDoc = prev.resources.some((r) => r.lastDocId === pdfNodeId || r.lastDocId === pdfId);
      if (!hasLink && !hasPos && !hasLastDoc) {
        if (undoLabel && effects) {
          recordExternalChange(undoLabel, effects.undo, effects.redo, true);
        }
        return;
      }
      const recipe = (state: WorkspaceData): WorkspaceData => {
        const nextPositions = Object.prototype.hasOwnProperty.call(state.docBoardPositions, pdfNodeId)
          ? { ...state.docBoardPositions }
          : state.docBoardPositions;
        if (nextPositions !== state.docBoardPositions) delete nextPositions[pdfNodeId];
        return {
          ...state,
          docLinks: state.docLinks.filter((l) => l.fromId !== pdfNodeId && l.toId !== pdfNodeId),
          docBoardPositions: nextPositions,
          resources: state.resources.map((r) =>
            r.lastDocId === pdfNodeId || r.lastDocId === pdfId ? { ...r, lastDocId: null } : r
          ),
        };
      };
      if (undoLabel && effects) {
        commit(undoLabel, recipe, { announce: true, effects });
      } else {
        applySnapshot(recipe(prev));
      }
    },
    [applySnapshot, commit, recordExternalChange]
  );

  // --- Links, notes, time logs & effort ---
  const addResourceLink = useCallback(
    (resourceId: string, title: string, rawUrl: string): boolean => {
      const normalizedUrl = normalizeExternalUrl(rawUrl);
      if (!normalizedUrl) return false;
      const link: ResourceLink = {
        id: makeId('lnk'),
        title: title.trim() || new URL(normalizedUrl).hostname,
        url: normalizedUrl,
        kind: inferLinkKind(normalizedUrl),
      };
      commit(`Added link "${link.title}"`, (prev) => ({
        ...prev,
        resources: prev.resources.map((r) =>
          r.id === resourceId ? { ...r, links: [...r.links, link] } : r
        ),
      }));
      return true;
    },
    [commit]
  );

  const removeResourceLink = useCallback(
    (resourceId: string, linkId: string) => {
      const link = workspaceRef.current.resources
        .find((r) => r.id === resourceId)
        ?.links.find((l) => l.id === linkId);
      if (!link) return;
      const extNodeId = `ext:${resourceId}:${linkId}`;
      commit(`Removed link "${link.title}"`, (prev) => ({
        ...prev,
        resources: prev.resources.map((r) =>
          r.id === resourceId ? { ...r, links: r.links.filter((l) => l.id !== linkId) } : r
        ),
        docLinks: prev.docLinks.filter((l) => l.fromId !== extNodeId && l.toId !== extNodeId),
      }));
    },
    [commit]
  );

  const appendResourceNote = useCallback(
    (resourceId: string, noteLine: string) => {
      const trimmed = noteLine.trim();
      const target = workspaceRef.current.resources.find((r) => r.id === resourceId);
      if (!trimmed || !target) return;
      commit(`Added a note to "${target.name}"`, (prev) => ({
        ...prev,
        resources: prev.resources.map((r) => {
          if (r.id !== resourceId) return r;
          const nextNotes = r.referenceNotes.trim()
            ? `${r.referenceNotes.trim()}\n- ${trimmed}`
            : `- ${trimmed}`;
          return { ...r, referenceNotes: nextNotes };
        }),
      }));
    },
    [commit]
  );

  const logResourceTime = useCallback(
    (
      resourceId: string,
      durationMinutes: number,
      source: TimeLogSource,
      note?: string,
      options: {
        announce?: boolean;
        effort?: StudyEffort;
        docContext?: TimeLogDocContext;
        timestampIso?: string;
      } = {}
    ) => {
      const clean = clampMinutes(durationMinutes);
      const target = workspaceRef.current.resources.find((r) => r.id === resourceId);
      if (clean <= 0 || !target) return;
      commit(
        `Logged ${formatDuration(clean)} on "${target.name}"`,
        (prev) => ({
          ...prev,
          resources: applyResourceTimeLog(
            prev.resources,
            resourceId,
            clean,
            source,
            note ?? '',
            options.timestampIso ?? new Date().toISOString(),
            makeId('tlog'),
            options.effort,
            options.docContext
          ),
        }),
        { announce: options.announce }
      );
    },
    [commit]
  );

  const updateTimeLogEffort = useCallback(
    (resourceId: string, logId: string, effort: StudyEffort) => {
      const resource = workspaceRef.current.resources.find((r) => r.id === resourceId);
      const log = resource?.timeLogs.find((l) => l.id === logId);
      if (!resource || !log || log.effort === effort) return;
      commit(`Marked "${resource.name}" session as ${effort} effort`, (prev) => ({
        ...prev,
        resources: prev.resources.map((r) =>
          r.id === resourceId
            ? {
                ...r,
                timeLogs: r.timeLogs.map((l) => (l.id === logId ? { ...l, effort } : l)),
              }
            : r
        ),
      }));
    },
    [commit]
  );

  const removeResourceTimeLog = useCallback(
    (resourceId: string, logId: string) => {
      const resource = workspaceRef.current.resources.find((r) => r.id === resourceId);
      const log = resource?.timeLogs.find((l) => l.id === logId);
      if (!resource || !log) return;
      commit(`Removed ${formatDuration(log.durationMinutes)} from "${resource.name}"`, (prev) => ({
        ...prev,
        resources: prev.resources.map((r) => {
          if (r.id !== resourceId) return r;
          const nextLogs = r.timeLogs.filter((l) => l.id !== logId);
          const nextMinutes = Math.max(0, r.timeSpentMinutes - log.durationMinutes);
          const nextStatus: ResourceStatus =
            nextMinutes === 0 && r.status === 'in_progress' ? 'not_started' : r.status;
          return {
            ...r,
            status: nextStatus,
            timeSpentMinutes: nextMinutes,
            timeLogs: nextLogs,
            lastStudiedAt: latestLogTimestamp(nextLogs),
          };
        }),
      }));
    },
    [commit]
  );

  // --- Learn-first links ---
  const addLearnFirstLink = useCallback(
    (firstId: string, thenId: string): LearnFirstCheck => {
      const current = workspaceRef.current;
      const tabId = findTopic(current, thenId)?.tabId;
      if (!tabId) {
        return { ok: false, reason: 'missing', message: 'That topic is no longer on this map.' };
      }
      const index = buildTopicIndex(current.skills, current.subjects, current.resources, tabId);
      const tabLinks = current.learnFirstLinks.filter((l) => l.tabId === tabId);
      const check = checkLearnFirstLink(index, tabLinks, firstId, thenId);
      if (!check.ok) return check;
      const link: LearnFirstLink = {
        id: makeId('lf'),
        tabId,
        firstId,
        thenId,
        createdAt: new Date().toISOString(),
      };
      commit(
        `Added link: "${topicName(current, firstId)}" before "${topicName(current, thenId)}"`,
        (prev) => ({ ...prev, learnFirstLinks: [...prev.learnFirstLinks, link] })
      );
      return check;
    },
    [commit]
  );

  const removeLearnFirstLink = useCallback(
    (linkId: string) => {
      const current = workspaceRef.current;
      const link = current.learnFirstLinks.find((l) => l.id === linkId);
      if (!link) return;
      commit(
        `Removed link: "${topicName(current, link.firstId)}" before "${topicName(current, link.thenId)}"`,
        (prev) => ({
          ...prev,
          learnFirstLinks: prev.learnFirstLinks.filter((l) => l.id !== linkId),
        })
      );
    },
    [commit]
  );

  // --- Free-flowing Documents: doc-to-doc links, board docs & positions ---
  const addDocLink = useCallback(
    (fromId: string, toId: string, label?: string): boolean => {
      if (!fromId || !toId || fromId === toId) return false;
      const current = workspaceRef.current;
      const tabId = current.activeTabId;
      const exists = current.docLinks.some(
        (l) => l.tabId === tabId && l.fromId === fromId && l.toId === toId
      );
      if (exists) return false;
      const newLink: DocumentLinkRecord = {
        id: makeId('dlnk'),
        tabId,
        fromId,
        toId,
        ...(label?.trim() ? { label: label.trim().slice(0, 80) } : {}),
        createdAt: new Date().toISOString(),
      };
      commit('Linked two documents', (prev) => ({
        ...prev,
        docLinks: [...prev.docLinks, newLink],
      }));
      return true;
    },
    [commit]
  );

  const removeDocLink = useCallback(
    (linkId: string) => {
      const target = workspaceRef.current.docLinks.find((l) => l.id === linkId);
      if (!target) return;
      commit('Removed document link', (prev) => ({
        ...prev,
        docLinks: prev.docLinks.filter((l) => l.id !== linkId),
      }));
    },
    [commit]
  );

  const addBoardDoc = useCallback(
    (input: {
      title: string;
      url: string;
      kind?: ResourceLink['kind'];
      resourceId?: string | null;
      note?: string;
      pos?: DocBoardPosition;
    }): BoardDocRecord | null => {
      const normalizedUrl = normalizeExternalUrl(input.url);
      if (!normalizedUrl) return null;
      const current = workspaceRef.current;
      const doc: BoardDocRecord = {
        id: makeId('bdoc'),
        tabId: current.activeTabId,
        resourceId: input.resourceId ?? null,
        title: input.title.trim() || new URL(normalizedUrl).hostname,
        url: normalizedUrl,
        kind: input.kind ?? inferLinkKind(normalizedUrl),
        ...(input.note?.trim() ? { note: input.note.trim() } : {}),
        createdAt: new Date().toISOString(),
      };
      commit(`Added doc "${doc.title}"`, (prev) => ({
        ...prev,
        boardDocs: [...prev.boardDocs, doc],
        docBoardPositions: input.pos
          ? { ...prev.docBoardPositions, [`doc:${doc.id}`]: input.pos }
          : prev.docBoardPositions,
      }));
      return doc;
    },
    [commit]
  );

  const removeBoardDoc = useCallback(
    (boardDocId: string) => {
      const target = workspaceRef.current.boardDocs.find((d) => d.id === boardDocId);
      if (!target) return;
      const nodeId = `doc:${boardDocId}`;
      commit(
        `Removed doc "${target.title}"`,
        (prev) => {
          const nextPositions = { ...prev.docBoardPositions };
          delete nextPositions[nodeId];
          return {
            ...prev,
            boardDocs: prev.boardDocs.filter((d) => d.id !== boardDocId),
            docLinks: prev.docLinks.filter((l) => l.fromId !== nodeId && l.toId !== nodeId),
            docBoardPositions: nextPositions,
          };
        },
        { announce: true }
      );
    },
    [commit]
  );

  /** Updates a card's dragged position on the Documents board (quietly persisted, no undo spam). */
  const setDocBoardPosition = useCallback(
    (docNodeId: string, pos: DocBoardPosition) => {
      const prev = workspaceRef.current;
      const clean = { x: Math.round(pos.x), y: Math.round(pos.y) };
      const curr = prev.docBoardPositions[docNodeId];
      if (curr && curr.x === clean.x && curr.y === clean.y) return;
      applySnapshot({
        ...prev,
        docBoardPositions: {
          ...prev.docBoardPositions,
          [docNodeId]: clean,
        },
      });
    },
    [applySnapshot]
  );

  const setDocBoardPositionsBatch = useCallback(
    (positions: Record<string, DocBoardPosition>) => {
      const prev = workspaceRef.current;
      applySnapshot({
        ...prev,
        docBoardPositions: {
          ...prev.docBoardPositions,
          ...positions,
        },
      });
    },
    [applySnapshot]
  );

  // --- Shared maps & sample map ---
  const prepareMapPack = useCallback((pack: ParsedMapPack): MaterializedMapPack => {
    const current = workspaceRef.current;
    return materializeMapPack(pack, {
      makeId: makeIdBatch(),
      takenMapNames: current.tabs.map((t) => t.name),
    });
  }, []);

  const commitMaterializedMapPack = useCallback(
    (made: MaterializedMapPack, effects?: SideEffects) => {
      commit(
        `Opened shared map "${made.tab.name}"`,
        (prev) => ({
          ...prev,
          tabs: [...prev.tabs, made.tab],
          activeTabId: made.tab.id,
          skills: [...prev.skills, ...made.skills],
          subjects: [...prev.subjects, ...made.subjects],
          resources: [...prev.resources, ...made.resources],
          learnFirstLinks: [...prev.learnFirstLinks, ...made.learnFirstLinks],
          boardDocs: [...prev.boardDocs, ...made.boardDocs],
          docLinks: [...prev.docLinks, ...made.docLinks],
          docBoardPositions: { ...prev.docBoardPositions, ...made.docBoardPositions },
        }),
        { announce: true, effects }
      );
    },
    [commit]
  );

  const importMapPack = useCallback(
    (
      pack: ParsedMapPack,
      effects?: SideEffects
    ): { mapName: string; droppedLinks: number; pdfsToRestore: ResourcePdfStoredRecord[] } => {
      const made = prepareMapPack(pack);
      commitMaterializedMapPack(made, effects);
      return {
        mapName: made.tab.name,
        droppedLinks: made.droppedLinks,
        pdfsToRestore: made.pdfsToRestore,
      };
    },
    [prepareMapPack, commitMaterializedMapPack]
  );

  const loadSampleMap = useCallback(
    (effects?: SideEffects) => {
      commit('Loaded sample study sketchbook', () => createSampleWorkspace(), { announce: true, effects });
    },
    [commit]
  );

  const resetToBlank = useCallback(
    (effects?: SideEffects) => {
      commit('Cleared all maps', () => createBlankWorkspace(), { announce: true, effects });
    },
    [commit]
  );

  const importWorkspace = useCallback(
    (
      raw: unknown,
      effects?: SideEffects
    ): { ok: true; repairs: string[] } | { ok: false; errors: string[] } => {
      const checked = validateWorkspaceImport(raw);
      if (!checked.ok) {
        return { ok: false, errors: checked.errors };
      }
      commit('Imported a backup', () => checked.data, { announce: true, effects });
      return { ok: true, repairs: checked.repairs };
    },
    [commit]
  );

  return {
    workspace,
    saveProblem,
    startupReport,
    dismissStartupReport,
    retryLoadWorkspace,
    resourceIdsUnder,
    activeTab,
    activeResources,
    activeLearnFirstLinks,
    activeDocLinks,
    activeBoardDocs,
    canUndo: undoLabel !== null,
    canRedo: redoLabel !== null,
    undoLabel,
    redoLabel,
    undo,
    redo,
    recordExternalChange,
    notice,
    dismissNotice,
    setActiveTabId,
    createTab,
    renameTab,
    deleteTab,
    createSkill,
    renameSkill,
    deleteSkill,
    createSubjects,
    renameSubject,
    moveSubject,
    deleteSubject,
    createResources,
    renameResource,
    moveResource,
    updateResourceNotes,
    updateResourceSketches,
    recordResourceRecall,
    setResourceDone,
    setResourceLastDoc,
    deleteResource,
    cleanupPdfReferences,
    addResourceLink,
    removeResourceLink,
    appendResourceNote,
    logResourceTime,
    updateTimeLogEffort,
    removeResourceTimeLog,
    addLearnFirstLink,
    removeLearnFirstLink,
    addDocLink,
    removeDocLink,
    addBoardDoc,
    removeBoardDoc,
    setDocBoardPosition,
    setDocBoardPositionsBatch,
    prepareMapPack,
    commitMaterializedMapPack,
    importMapPack,
    loadSampleMap,
    resetToBlank,
    importWorkspace,
  };
}
