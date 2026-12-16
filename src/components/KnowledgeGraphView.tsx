import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Plus, Route, Sparkles } from 'lucide-react';
import type {
  BoardDocRecord,
  Camera3DPreset,
  DocBoardPosition,
  DocumentLinkRecord,
  GraphNode,
  GraphSubMode,
  LearnFirstLink,
  LearningPathStep,
  PageKeywordMatch,
  ResourceLinkKind,
  ResourceNodeRecord,
  ResourcePdfIndexRecord,
  SketchStroke,
  SkillNodeRecord,
  StudyEffort,
  SubjectNodeRecord,
  ThemeMode,
  TimeLogSource,
} from '../types/lamca';
import {
  buildGraphTopology,
  computeWeeklyCadence,
  formatDuration,
  getGraphNeighborhood,
} from '../lib/masteryEngine';
import { runGlobalSearch, type GlobalSearchResult } from '../lib/globalSearch';
import type { PdfAttachTarget, PdfUploadProgress } from '../hooks/useDocumentLibrary';
import { computeLearnFlow, type LearnFirstCheck, type TopicIndex } from '../lib/learnFirst';
import { KnowledgeGraph3DCanvas } from './KnowledgeGraph3DCanvas';
import { DocumentGraphCanvas } from './DocumentGraphCanvas';
import { StudyCalendarView } from './StudyCalendarView';
import { LearnFirstSection } from './LearnFirstSection';
import { LearningPathPanel } from './LearningPathPanel';
import { MapDock } from './MapDock';
import { ResourceCard, type ResourceMoveOption, type ResourceTimerState } from './ResourceCard';
import { TopicPanel } from './TopicPanel';

interface KnowledgeGraphViewProps {
  activeTabId: string;
  activeTabName: string;
  subMode: GraphSubMode;
  onChangeSubMode: (mode: GraphSubMode) => void;
  theme: ThemeMode;
  skills: SkillNodeRecord[];
  subjects: SubjectNodeRecord[];
  resources: ResourceNodeRecord[];
  boardDocs: BoardDocRecord[];
  docLinks: DocumentLinkRecord[];
  docBoardPositions: Record<string, DocBoardPosition>;
  pdfDocs: ResourcePdfIndexRecord[];
  pdfLoading: boolean;
  pdfTextsLoading: boolean;
  onNeedPdfText: () => void;
  pdfUploadProgress: PdfUploadProgress | null;
  pdfError: string | null;
  pdfNotice: string | null;
  hasDockedTimer: boolean;
  hideTimerClock: boolean;
  onToggleHideTimerClock: () => void;
  activeTimer: (ResourceTimerState & { resourceId: string }) | null;
  allResourceOptions: ResourceMoveOption[];
  externalFocusNodeRequest: { nodeId: string; nonce: number } | null;
  topicIndex: TopicIndex;
  learnFirstLinks: LearnFirstLink[];
  learningPath: LearningPathStep[];
  continueNodeId: string | null;
  onAddLearnFirstLink: (firstId: string, thenId: string) => LearnFirstCheck;
  onRemoveLearnFirstLink: (linkId: string) => void;
  onDismissPdfError: () => void;
  onAttachPdf: (target: PdfAttachTarget, file: File) => Promise<unknown>;
  onDeletePdf: (docId: string) => Promise<unknown>;
  onReassignPdf: (
    docId: string,
    target: { resourceId: string; resourceName: string; tabId: string }
  ) => Promise<unknown>;
  onOpenPdfPage: (
    doc: ResourcePdfIndexRecord,
    pageNumber: number,
    keyword?: string,
    matchedPages?: PageKeywordMatch[],
    resourceId?: string
  ) => void;
  onCreateSkill: (input: {
    name: string;
    firstResourceName?: string;
  }) => { focusNodeId: string } | null;
  onLoadSampleMap: () => void;
  onRenameSkill: (skillId: string, name: string) => void;
  onDeleteSkill: (skillId: string) => void;
  onCreateSubjects: (skillId: string, names: string[]) => { nodeIds: string[] } | null;
  onRenameSubject: (subjectId: string, name: string) => void;
  onMoveSubject: (subjectId: string, newSkillId: string) => void;
  onDeleteSubject: (subjectId: string) => void;
  onCreateResources: (parentNodeId: string, names: string[]) => { nodeIds: string[] } | null;
  onRenameResource: (resourceId: string, name: string) => void;
  onMoveResource: (resourceId: string, parentNodeId: string) => void;
  onUpdateResourceNotes: (resourceId: string, notes: string) => void;
  onUpdateResourceSketches: (resourceId: string, sketches: SketchStroke[]) => void;
  onSetResourceDone: (resourceId: string, done: boolean) => void;
  onDeleteResource: (resourceId: string) => void;
  onAddResourceLink: (resourceId: string, title: string, url: string) => boolean;
  onRemoveResourceLink: (resourceId: string, linkId: string) => void;
  onLogResourceTime: (
    resourceId: string,
    durationMinutes: number,
    source: TimeLogSource,
    note?: string,
    options?: { effort?: StudyEffort; timestampIso?: string }
  ) => void;
  onUpdateTimeLogEffort: (resourceId: string, logId: string, effort: StudyEffort) => void;
  onRemoveResourceTimeLog: (resourceId: string, logId: string) => void;
  onAddBoardDoc: (input: {
    title: string;
    url: string;
    kind: ResourceLinkKind;
    resourceId: string | null;
    note?: string;
  }) => void;
  onRemoveBoardDoc: (boardDocId: string) => void;
  onAddDocLink: (fromId: string, toId: string, label?: string) => void;
  onRemoveDocLink: (linkId: string) => void;
  onMoveDocCard: (nodeId: string, pos: DocBoardPosition) => void;
  onTidyDocLayout: (positions: Record<string, DocBoardPosition>) => void;
  onStartTimer: (resourceId: string) => void;
  onStopTimer: () => void;
}

export const KnowledgeGraphView: React.FC<KnowledgeGraphViewProps> = ({
  activeTabId,
  activeTabName,
  subMode,
  onChangeSubMode,
  theme,
  skills,
  subjects,
  resources,
  boardDocs,
  docLinks,
  docBoardPositions,
  pdfDocs,
  pdfLoading,
  pdfTextsLoading,
  onNeedPdfText,
  pdfUploadProgress,
  pdfError,
  pdfNotice,
  hasDockedTimer,
  hideTimerClock,
  onToggleHideTimerClock,
  activeTimer,
  allResourceOptions,
  externalFocusNodeRequest,
  topicIndex,
  learnFirstLinks,
  learningPath,
  continueNodeId,
  onAddLearnFirstLink,
  onRemoveLearnFirstLink,
  onDismissPdfError,
  onAttachPdf,
  onDeletePdf,
  onReassignPdf,
  onOpenPdfPage,
  onCreateSkill,
  onLoadSampleMap,
  onRenameSkill,
  onDeleteSkill,
  onCreateSubjects,
  onRenameSubject,
  onMoveSubject,
  onDeleteSubject,
  onCreateResources,
  onRenameResource,
  onMoveResource,
  onUpdateResourceNotes,
  onUpdateResourceSketches,
  onSetResourceDone,
  onDeleteResource,
  onAddResourceLink,
  onRemoveResourceLink,
  onLogResourceTime,
  onUpdateTimeLogEffort,
  onRemoveResourceTimeLog,
  onAddBoardDoc,
  onRemoveBoardDoc,
  onAddDocLink,
  onRemoveDocLink,
  onMoveDocCard,
  onTidyDocLayout,
  onStartTimer,
  onStopTimer,
}) => {
  const topologyKey = useMemo(
    () =>
      [
        activeTabId,
        skills.map((s) => `${s.id}|${s.tabId}|${s.name}`).join('\n'),
        subjects.map((s) => `${s.id}|${s.tabId}|${s.skillId}|${s.name}`).join('\n'),
        resources
          .map(
            (r) =>
              `${r.id}|${r.tabId}|${r.skillId}|${r.subjectId}|${r.name}|${r.status}|${r.timeSpentMinutes}`
          )
          .join('\n'),
      ].join('\u0000'),
    [skills, subjects, resources, activeTabId]
  );
  const topologyInputsRef = useRef({ skills, subjects, resources, activeTabId });
  topologyInputsRef.current = { skills, subjects, resources, activeTabId };
  const topology = useMemo(() => {
    const inputs = topologyInputsRef.current;
    return buildGraphTopology(inputs.skills, inputs.subjects, inputs.resources, inputs.activeTabId);
  }, [topologyKey]);

  const tabResources = useMemo(
    () => resources.filter((r) => r.tabId === activeTabId),
    [resources, activeTabId]
  );

  const tabPdfDocs = useMemo(() => {
    const nameById = new Map(tabResources.map((r) => [r.id, r.name]));
    return pdfDocs.map((doc) => {
      const currentName = doc.resourceId ? nameById.get(doc.resourceId) : undefined;
      return currentName && currentName !== doc.resource ? { ...doc, resource: currentName } : doc;
    });
  }, [pdfDocs, tabResources]);

  const findResourceForDoc = useCallback(
    (doc: ResourcePdfIndexRecord): ResourceNodeRecord | undefined => {
      if (doc.resourceId) {
        const byId = tabResources.find((r) => r.id === doc.resourceId);
        if (byId) return byId;
      }
      const lower = doc.resource.toLowerCase();
      return tabResources.find((r) => r.name.toLowerCase() === lower);
    },
    [tabResources]
  );

  const weeklyCadence = useMemo(() => computeWeeklyCadence(tabResources), [tabResources]);
  const nodeById = useMemo(() => new Map(topology.nodes.map((n) => [n.id, n])), [topology.nodes]);
  const resourceById = useMemo(() => new Map(resources.map((r) => [r.id, r])), [resources]);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [cameraPreset, setCameraPreset] = useState<{ preset: Camera3DPreset; nonce: number }>({
    preset: 'iso',
    nonce: 0,
  });
  const [focusNodeRequest, setFocusNodeRequest] = useState<{
    nodeId: string;
    nonce: number;
  } | null>(null);
  const [pathOpen, setPathOpen] = useState(false);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (subMode === 'documents' || searchOpen) onNeedPdfText();
  }, [subMode, searchOpen, onNeedPdfText, pdfDocs.length]);

  const [onboardSkill, setOnboardSkill] = useState('');
  const [onboardResource, setOnboardResource] = useState('');

  const firstTabRef = useRef(true);
  useEffect(() => {
    setSelectedNodeId(null);
    setHoveredNodeId(null);
    if (firstTabRef.current) {
      firstTabRef.current = false;
      return;
    }
    setCameraPreset((prev) => ({ preset: prev.preset, nonce: prev.nonce + 1 }));
  }, [activeTabId]);

  useEffect(() => {
    if (selectedNodeId && !nodeById.has(selectedNodeId)) setSelectedNodeId(null);
  }, [nodeById, selectedNodeId]);

  const handledFocusNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!externalFocusNodeRequest) return;
    const { nodeId, nonce } = externalFocusNodeRequest;
    if (handledFocusNonceRef.current === nonce) return;
    handledFocusNonceRef.current = nonce;
    onChangeSubMode('3d');
    setSelectedNodeId(nodeId);
    setFocusNodeRequest({ nodeId, nonce });
  }, [externalFocusNodeRequest, onChangeSubMode]);

  const selectedNode: GraphNode | null = selectedNodeId
    ? (nodeById.get(selectedNodeId) ?? null)
    : null;

  const selectedResourceRecord: ResourceNodeRecord | null =
    selectedNode?.tier === 'resource' && selectedNode.resourceId
      ? (resourceById.get(selectedNode.resourceId) ?? null)
      : null;

  const focusNodeInView = useCallback(
    (nodeId: string) => {
      if (!nodeById.has(nodeId)) return;
      setFocusNodeRequest({ nodeId, nonce: Date.now() });
    },
    [nodeById]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');

      if (
        ((e.key === '/' && !inInput) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) &&
        subMode === '3d'
      ) {
        e.preventDefault();
        setSearchOpen(true);
        window.requestAnimationFrame(() => searchInputRef.current?.focus());
        return;
      }

      if (e.key === 'Escape' && !inInput) {
        if (searchOpen) {
          setSearchOpen(false);
          setSearchQuery('');
        } else if (selectedNodeId) {
          setSelectedNodeId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen, selectedNodeId, subMode]);

  const focusIds = useMemo(() => {
    if (hoveredNodeId) return [hoveredNodeId];
    return selectedNodeId ? [selectedNodeId] : [];
  }, [hoveredNodeId, selectedNodeId]);

  const learnFlow = useMemo(
    () => (focusIds.length > 0 ? computeLearnFlow(topicIndex, learnFirstLinks, focusIds) : null),
    [topicIndex, learnFirstLinks, focusIds]
  );

  const spotlight = useMemo(() => {
    if (focusIds.length === 0) return null;
    const neighborhood = getGraphNeighborhood(topology, focusIds);
    if (learnFlow) for (const id of learnFlow.nodeIds) neighborhood.nodeIds.add(id);
    return neighborhood;
  }, [topology, focusIds, learnFlow]);

  const colorOfNode = useCallback(
    (nodeId: string) => nodeById.get(nodeId)?.color ?? '#64748B',
    [nodeById]
  );

  const openTopic = useCallback(
    (nodeId: string) => {
      onChangeSubMode('3d');
      setSelectedNodeId(nodeId);
      focusNodeInView(nodeId);
    },
    [focusNodeInView, onChangeSubMode]
  );

  const completedResourceCount = useMemo(
    () => tabResources.filter((r) => r.status === 'completed').length,
    [tabResources]
  );

  const tabSkillsList = useMemo(
    () => skills.filter((s) => s.tabId === activeTabId),
    [skills, activeTabId]
  );
  const tabSubjectsList = useMemo(
    () => subjects.filter((s) => s.tabId === activeTabId),
    [subjects, activeTabId]
  );

  const searchResults = useMemo(
    () =>
      runGlobalSearch({
        query: searchQuery,
        topology,
        skills: tabSkillsList,
        subjects: tabSubjectsList,
        resources: tabResources,
        documents: tabPdfDocs,
        boardDocs,
        maxResults: 32,
      }),
    [searchQuery, topology, tabSkillsList, tabSubjectsList, tabResources, tabPdfDocs, boardDocs]
  );

  const handlePickSearchResult = useCallback(
    (result: GlobalSearchResult) => {
      if ((result.kind === 'pdf_doc' || result.kind === 'pdf_page') && result.doc) {
        onOpenPdfPage(
          result.doc,
          result.pageNumber ?? result.doc.lastPageNumber ?? 1,
          result.keyword,
          result.matchedPages,
          result.resourceId ?? findResourceForDoc(result.doc)?.id
        );
      } else if (result.nodeId) {
        setSelectedNodeId(result.nodeId);
        focusNodeInView(result.nodeId);
      } else if (result.kind === 'link') {
        onChangeSubMode('documents');
      }
      setSearchOpen(false);
      setSearchQuery('');
    },
    [onOpenPdfPage, findResourceForDoc, focusNodeInView, onChangeSubMode]
  );

  const selectedResourcePdfs = useMemo(() => {
    if (!selectedResourceRecord) return [];
    return tabPdfDocs.filter(
      (doc) =>
        doc.tabId === activeTabId && findResourceForDoc(doc)?.id === selectedResourceRecord.id
    );
  }, [tabPdfDocs, activeTabId, selectedResourceRecord, findResourceForDoc]);

  const inspectorCadence = useMemo(() => {
    if (!selectedNode) return weeklyCadence;
    if (selectedNode.tier === 'skill') {
      return computeWeeklyCadence(tabResources.filter((r) => r.skillId === selectedNode.skillId));
    }
    if (selectedNode.tier === 'subject' && selectedNode.subjectId) {
      return computeWeeklyCadence(
        tabResources.filter((r) => r.subjectId === selectedNode.subjectId)
      );
    }
    if (selectedResourceRecord) {
      return computeWeeklyCadence([selectedResourceRecord]);
    }
    return weeklyCadence;
  }, [selectedNode, selectedResourceRecord, tabResources, weeklyCadence]);

  const handleBlankOnboardingSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = onCreateSkill({
      name: onboardSkill,
      firstResourceName: onboardResource,
    });
    if (res) {
      setOnboardSkill('');
      setOnboardResource('');
      setSelectedNodeId(res.focusNodeId);
      setCameraPreset((prev) => ({ preset: 'iso', nonce: prev.nonce + 1 }));
    }
  };

  const learnFirstSection = selectedNode ? (
    <LearnFirstSection
      key={selectedNode.id}
      index={topicIndex}
      links={learnFirstLinks}
      nodeId={selectedNode.id}
      colorOf={colorOfNode}
      onAdd={onAddLearnFirstLink}
      onRemove={onRemoveLearnFirstLink}
      onOpenTopic={openTopic}
    />
  ) : null;

  const isBlankMap = topology.nodes.length === 0;
  const dockBottomClass = hasDockedTimer ? 'bottom-[76px]' : 'bottom-4';
  const dockClearancePx = (hasDockedTimer ? 76 : 16) + 38 + 8;

  const docBoardResourceOptions = useMemo(
    () =>
      allResourceOptions.map((opt) => ({
        resourceId: opt.id,
        resourceName: opt.name,
        tabId: opt.tabId,
        breadcrumb: opt.pathLabel,
      })),
    [allResourceOptions]
  );

  return (
    <div
      data-testid="knowledge-graph-view"
      className="relative flex-1 flex overflow-hidden bg-[var(--bg-canvas)] select-none"
    >
      {/* Main Stage: Calendar | Free-Flowing Docs | Blank Start | 3D Doodle Map */}
      {subMode === 'calendar' ? (
        <StudyCalendarView
          skills={skills}
          subjects={subjects}
          resources={resources}
          activeTabId={activeTabId}
          documents={tabPdfDocs}
          hasDockedTimer={hasDockedTimer}
          onUpdateSessionEffort={onUpdateTimeLogEffort}
          onLogSessionForDay={(resourceId, minutes, effort, note, dateKey) => {
            // Noon local ISO for that chosen calendar date
            const [y, m, d] = dateKey.split('-').map(Number);
            const noonLocal = new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
            onLogResourceTime(resourceId, minutes, 'manual', note, {
              effort,
              timestampIso: noonLocal.toISOString(),
            });
          }}
          onOpenPdf={(doc, pageNumber, resourceId) =>
            onOpenPdfPage(doc, pageNumber, undefined, [], resourceId ?? findResourceForDoc(doc)?.id)
          }
          onOpenResourceOnMap={openTopic}
        />
      ) : subMode === 'documents' ? (
        <DocumentGraphCanvas
          resources={tabResources}
          documents={tabPdfDocs}
          boardDocs={boardDocs}
          docLinks={docLinks}
          docBoardPositions={docBoardPositions}
          loading={pdfLoading}
          textsLoading={pdfTextsLoading}
          uploadProgress={pdfUploadProgress}
          uploadError={pdfError}
          uploadNotice={pdfNotice}
          hasDockedTimer={hasDockedTimer}
          onAttachPdf={(resourceId, resourceName, file) =>
            onAttachPdf({ resourceId, resourceName }, file)
          }
          onRemoveDocument={onDeletePdf}
          onAddBoardDoc={onAddBoardDoc}
          onRemoveBoardDoc={onRemoveBoardDoc}
          onAddDocLink={onAddDocLink}
          onRemoveDocLink={onRemoveDocLink}
          onMoveCard={onMoveDocCard}
          onTidyLayout={onTidyDocLayout}
          onClearFeedback={onDismissPdfError}
          onGoToMap={() => onChangeSubMode('3d')}
          onOpenViewer={({ doc, pageNumber, keyword, matchedPages, resourceId }) => {
            onOpenPdfPage(
              doc,
              pageNumber,
              keyword,
              matchedPages,
              resourceId ?? findResourceForDoc(doc)?.id
            );
          }}
          allResourceOptions={docBoardResourceOptions}
          onReassignPdf={(docId, target) => void onReassignPdf(docId, target)}
        />
      ) : isBlankMap ? (
        /* Warm Notebook Blank Start */
        <div
          data-testid="blank-onboarding-view"
          className="flex-1 flex items-center justify-center p-6 overflow-y-auto notebook-paper"
        >
          <div className="w-full max-w-lg ink-card rounded-2xl p-6 sm:p-7 space-y-5">
            <div className="space-y-1.5">
              <div className="text-xs font-bold text-[var(--accent-blue)]">
                {activeTabName}
              </div>
              <h2 className="font-display text-3xl text-[var(--ink-primary)] leading-tight">
                Sketch your first study map
              </h2>
              <p className="text-xs text-[var(--ink-secondary)] leading-relaxed">
                Start with one <strong className="text-[var(--ink-primary)]">Skill</strong> you want to learn and a{' '}
                <strong className="text-[var(--ink-primary)]">Resource</strong> (a lecture, book, or chapter). Everything stays right on your own device — calm, simple, and offline.
              </p>
            </div>

            <form onSubmit={handleBlankOnboardingSubmit} className="space-y-3.5">
              <div>
                <label
                  htmlFor="onboard-skill"
                  className="block text-xs font-bold text-[var(--ink-primary)] mb-1"
                >
                  Skill name <span className="text-[var(--accent-coral)]">*</span>
                </label>
                <input
                  id="onboard-skill"
                  data-testid="onboard-skill-input"
                  type="text"
                  required
                  value={onboardSkill}
                  onChange={(e) => setOnboardSkill(e.target.value)}
                  placeholder="e.g. Organic Chemistry, Linear Algebra, Guitar"
                  className="w-full h-10 px-3 text-sm bg-[var(--bg-surface-soft)] border-[1.5px] border-[var(--border-ink)] rounded-lg text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="onboard-resource"
                  className="block text-xs font-bold text-[var(--ink-secondary)] mb-1"
                >
                  First resource (optional)
                </label>
                <input
                  id="onboard-resource"
                  data-testid="onboard-resource-input"
                  type="text"
                  value={onboardResource}
                  onChange={(e) => setOnboardResource(e.target.value)}
                  placeholder="e.g. Chapter 1 lecture notes"
                  className="w-full h-9 px-3 text-xs bg-[var(--bg-surface-soft)] border-[1.5px] border-[var(--border-ink)]/55 focus:border-[var(--border-ink)] rounded-lg text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-2">
                <button
                  type="submit"
                  data-testid="onboard-start-btn"
                  className="ink-btn-primary inline-flex items-center gap-1.5 h-10 px-4 text-xs font-bold rounded-lg"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Start my map</span>
                </button>
                <button
                  type="button"
                  data-testid="load-sample-map-btn"
                  onClick={onLoadSampleMap}
                  className="ink-btn inline-flex items-center gap-1.5 h-10 px-4 text-xs font-bold rounded-lg"
                >
                  <Sparkles className="w-4 h-4 text-[var(--accent-amber)]" aria-hidden="true" />
                  <span>Try a sample study map</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : (
        /* Active 3D Doodle Knowledge Map */
        <div className="relative flex-1 overflow-hidden">
          <KnowledgeGraph3DCanvas
            topology={topology}
            cadence={weeklyCadence}
            theme={theme}
            selectedNodeId={selectedNodeId}
            hoveredNodeId={hoveredNodeId}
            spotlight={spotlight}
            cameraPreset={cameraPreset}
            focusNodeRequest={focusNodeRequest}
            bottomClearancePx={dockClearancePx}
            learnFirstLinks={learnFirstLinks}
            learnFlow={learnFlow}
            onSelectNode={setSelectedNodeId}
            onHoverNode={setHoveredNodeId}
          />

          {/* Compact Top-Left Path Toggle */}
          <div className="absolute top-3 left-3 z-20">
            <button
              type="button"
              data-testid="path-toggle-btn"
              aria-pressed={pathOpen}
              onClick={() => setPathOpen((open) => !open)}
              title="The order to learn this map's topics in"
              className={`ink-btn inline-flex items-center gap-1.5 h-9 px-3 text-xs font-bold rounded-lg ${
                pathOpen ? 'bg-[var(--accent-amber-soft)] text-[var(--accent-amber)]' : ''
              }`}
            >
              <Route className="w-4 h-4" aria-hidden="true" />
              <span>Study Path</span>
            </button>
          </div>

          {pathOpen && (
            <LearningPathPanel
              steps={learningPath}
              index={topicIndex}
              nextNodeId={continueNodeId}
              doneCount={completedResourceCount}
              totalCount={tabResources.length}
              hasDockedTimer={hasDockedTimer}
              onOpenTopic={openTopic}
              onClose={() => setPathOpen(false)}
            />
          )}

          {/* Compact 7-Day Cadence Strip (Bottom-Left — clicks straight to Calendar!) */}
          <button
            type="button"
            data-testid="weekly-cadence-widget"
            onClick={() => onChangeSubMode('calendar')}
            title="Open Study Calendar"
            className={`hidden sm:flex items-end gap-3 absolute left-3 ${dockBottomClass} z-20 px-3.5 py-2.5 ink-card rounded-xl text-left hover:-translate-y-0.5 transition-transform cursor-pointer`}
          >
            <div>
              <div className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ink-muted)]">
                <CalendarDays className="w-3 h-3 text-[var(--accent-blue)]" aria-hidden="true" />
                <span>This Week</span>
              </div>
              <div className="font-mono tabular-nums text-sm font-bold text-[var(--ink-primary)]">
                {formatDuration(weeklyCadence.thisWeekMinutes)}
              </div>
              <div className="text-[11px] font-semibold text-[var(--ink-secondary)]">
                {weeklyCadence.activeDays}/7 days
              </div>
            </div>
            <div className="flex items-end gap-1 h-9" aria-label="7-day study activity">
              {weeklyCadence.days.map((day) => {
                const ratio =
                  weeklyCadence.maxDayMinutes > 0
                    ? Math.max(0.16, day.minutes / weeklyCadence.maxDayMinutes)
                    : 0.16;
                const heightPx = day.minutes > 0 ? Math.round(ratio * 26) : 4;
                return (
                  <div
                    key={day.dateKey}
                    title={`${day.weekdayLabel} (${day.dateKey}): ${formatDuration(day.minutes)}`}
                    className="flex flex-col items-center gap-0.5"
                  >
                    <div
                      style={{ height: `${heightPx}px` }}
                      className={`w-2.5 rounded-sm border transition-all ${
                        day.minutes > 0
                          ? 'bg-[var(--accent-blue)] border-[var(--border-ink)]'
                          : 'bg-[var(--bg-surface-soft)] border-[var(--border-subtle)]'
                      }`}
                    />
                    <span className="text-[10px] text-[var(--ink-muted)] font-mono font-semibold">
                      {day.weekdayLabel[0]}
                    </span>
                  </div>
                );
              })}
            </div>
          </button>

          <MapDock
            bottomClass={dockBottomClass}
            onFit={() => setCameraPreset((prev) => ({ preset: 'fit', nonce: prev.nonce + 1 }))}
            searchOpen={searchOpen}
            searchQuery={searchQuery}
            searchInputRef={searchInputRef}
            searchResults={searchResults}
            textsLoading={pdfTextsLoading}
            onOpenSearch={() => {
              setSearchOpen(true);
              window.requestAnimationFrame(() => searchInputRef.current?.focus());
            }}
            onCloseSearch={() => {
              setSearchOpen(false);
              setSearchQuery('');
            }}
            onSearchQueryChange={setSearchQuery}
            onPickResult={handlePickSearchResult}
          />
        </div>
      )}

      {/* Side Inspector Panel (shown on 3D map when a node is selected) */}
      {subMode === '3d' && selectedNode && (
        <TopicPanel
          node={selectedNode}
          resource={selectedResourceRecord}
          nodeById={nodeById}
          skills={tabSkillsList}
          subjects={tabSubjectsList}
          weekMinutes={inspectorCadence.thisWeekMinutes}
          learnFirst={learnFirstSection}
          onSelect={setSelectedNodeId}
          onFocus={focusNodeInView}
          onClose={() => setSelectedNodeId(null)}
          onRenameSkill={onRenameSkill}
          onRenameSubject={onRenameSubject}
          onRenameResource={onRenameResource}
          onDeleteSkill={onDeleteSkill}
          onDeleteSubject={onDeleteSubject}
          onDeleteResource={onDeleteResource}
          onMoveSubject={onMoveSubject}
          onMoveResource={onMoveResource}
          onCreateSubjects={onCreateSubjects}
          onCreateResources={onCreateResources}
        >
          {selectedResourceRecord && (
            <ResourceCard
              key={selectedResourceRecord.id}
              resource={selectedResourceRecord}
              weekMinutes={inspectorCadence.thisWeekMinutes}
              shareOfMapPct={selectedNode.shareOfWorkspacePct}
              timer={
                activeTimer && activeTimer.resourceId === selectedResourceRecord.id
                  ? activeTimer
                  : null
              }
              hideTimerClock={hideTimerClock}
              onToggleHideTimerClock={onToggleHideTimerClock}
              pdfs={selectedResourcePdfs}
              allResourceOptions={allResourceOptions}
              pdfUploadProgress={pdfUploadProgress}
              pdfError={pdfError}
              pdfNotice={pdfNotice}
              learnFirst={learnFirstSection}
              onStartTimer={onStartTimer}
              onStopTimer={onStopTimer}
              onSetDone={onSetResourceDone}
              onUpdateNotes={onUpdateResourceNotes}
              onUpdateSketches={onUpdateResourceSketches}
              onAddResourceLink={onAddResourceLink}
              onRemoveResourceLink={onRemoveResourceLink}
              onLogResourceTime={(resId, mins, source) => onLogResourceTime(resId, mins, source)}
              onUpdateTimeLogEffort={onUpdateTimeLogEffort}
              onRemoveResourceTimeLog={onRemoveResourceTimeLog}
              onDismissPdfError={onDismissPdfError}
              onAttachPdf={onAttachPdf}
              onDeletePdf={onDeletePdf}
              onReassignPdf={onReassignPdf}
              onOpenPdfPage={onOpenPdfPage}
            />
          )}
        </TopicPanel>
      )}
    </div>
  );
};
