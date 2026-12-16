/**
 * The three levels of a map, each one layer of the 3D map, top to bottom:
 * skill, subject, resource.
 */
export type TaxonomyTier = 'skill' | 'subject' | 'resource';

export type ResourceStatus = 'not_started' | 'in_progress' | 'completed';

export type TimeLogSource = 'timer' | 'stopwatch' | 'manual';

export type ResourceLinkKind = 'video' | 'docs' | 'course' | 'repo' | 'article' | 'other';

export type ThemeMode = 'paper' | 'sketchbook';

/** Effort level for a study session or day: auto-derived from duration, or set in 1 tap. */
export type StudyEffort = 'light' | 'steady' | 'deep';

export interface ResourceLink {
  id: string;
  title: string;
  url: string;
  kind: ResourceLinkKind;
}

/** Where the student left off during a study session so Calendar can reopen the exact doc/page. */
export interface TimeLogDocContext {
  docId?: string;
  docTitle?: string;
  pageNumber?: number;
  externalUrl?: string;
}

export interface TimeLogEntry {
  id: string;
  timestamp: string;
  durationMinutes: number;
  source: TimeLogSource;
  note?: string;
  /** Optional explicit 1-tap effort tag; when omitted, auto-inferred from durationMinutes. */
  effort?: StudyEffort;
  /** Optional document/page studied during this session, for resuming from the Calendar. */
  docContext?: TimeLogDocContext;
}

export interface SkillNodeRecord {
  id: string;
  tabId: string;
  name: string;
  createdAt: string;
}

export interface SubjectNodeRecord {
  id: string;
  tabId: string;
  skillId: string;
  name: string;
  createdAt: string;
}

export type SketchTool = 'pen' | 'highlighter';

export interface SketchPoint {
  /** Normalized X coordinate (0..1) relative to canvas width. */
  x: number;
  /** Normalized Y coordinate (0..1) relative to canvas height. */
  y: number;
}

export interface SketchStroke {
  id: string;
  tool: SketchTool;
  /** Theme-semantic or hex ink color key. */
  color: string;
  /** Relative stroke width in CSS px at default 600px canvas width. */
  width: number;
  points: SketchPoint[];
}

export type RecallSelfCheckRating = 'solid' | 'partial' | 'needs_review';

export interface RecallLogEntry {
  id: string;
  timestamp: string;
  rating: RecallSelfCheckRating;
  notesPreview?: string;
}

export interface ResourceNodeRecord {
  id: string;
  tabId: string;
  /** The Skill it belongs to, directly or through its Subject. */
  skillId: string;
  /** The Subject it sits in, or null when it sits directly under its Skill. */
  subjectId: string | null;
  name: string;
  status: ResourceStatus;
  timeSpentMinutes: number;
  timeLogs: TimeLogEntry[];
  links: ResourceLink[];
  referenceNotes: string;
  /** Optional inline hand-drawn sketch strokes saved right under typed Notebook Notes. */
  referenceSketches?: SketchStroke[];
  lastStudiedAt: string | null;
  /** Timestamp of the most recent completed 24-hour active recall check. */
  lastRecalledAt?: string | null;
  /** History of completed 24-hour recall checks. */
  recallHistory?: RecallLogEntry[];
  /** Most recently opened PDF id (or external link id) for this Resource. */
  lastDocId?: string | null;
  createdAt: string;
}

export interface WorkspaceTab {
  id: string;
  name: string;
  createdAt: string;
}

/**
 * A "learn this first" link: learn the topic `firstId` before the topic `thenId`.
 * Both are node ids (skill:<id>, subject:<id> or resource:<id>) in the same map. A link on a
 * Skill or Subject covers everything inside it.
 */
export interface LearnFirstLink {
  id: string;
  tabId: string;
  firstId: string;
  thenId: string;
  createdAt: string;
}

/**
 * A student-created link between any two documents on the Documents board.
 * Endpoints are doc node ids: `pdf:<docId>`, `ext:<resourceId>:<linkId>`, or `doc:<boardDocId>`.
 */
export interface DocumentLinkRecord {
  id: string;
  tabId: string;
  fromId: string;
  toId: string;
  label?: string;
  createdAt: string;
}

/**
 * An external document card added directly on the free-flowing Documents board
 * (optionally linked to a Resource, or standalone on the map).
 */
export interface BoardDocRecord {
  id: string;
  tabId: string;
  resourceId: string | null;
  title: string;
  url: string;
  kind: ResourceLinkKind;
  note?: string;
  createdAt: string;
}

export interface DocBoardPosition {
  x: number;
  y: number;
}

export interface WorkspaceData {
  schemaVersion: 5;
  exportedAt?: string;
  tabs: WorkspaceTab[];
  activeTabId: string;
  skills: SkillNodeRecord[];
  subjects: SubjectNodeRecord[];
  resources: ResourceNodeRecord[];
  learnFirstLinks: LearnFirstLink[];
  docLinks: DocumentLinkRecord[];
  boardDocs: BoardDocRecord[];
  docBoardPositions: Record<string, DocBoardPosition>;
}

export type TimerMode = 'countdown' | 'stopwatch';

export interface ActiveTimerSession {
  resourceId: string;
  tabId: string;
  mode: TimerMode;
  presetMinutes: number; // 25, 45, 60, 90 (ignored for stopwatch target)
  accumulatedSeconds: number;
  runningSinceMs: number | null; // null when paused
  scratchpad: string;
  expanded: boolean;
  notesRevealed: boolean;
  startedAtIso: string;
  /** Last moment the running timer was seen ticking, to notice when Lamca was closed or asleep. */
  lastSeenMs?: number;
  /** Set when the timer was paused because Lamca was closed or the computer slept. */
  pausedAfterGapMinutes?: number;
}

export interface DailyCadenceBucket {
  dateKey: string; // YYYY-MM-DD
  weekdayLabel: string; // Mon, Tue...
  minutes: number;
}

export interface WeeklyCadenceSummary {
  thisWeekMinutes: number;
  activeDays: number;
  maxDayMinutes: number;
  days: DailyCadenceBucket[];
}

export interface ContinueLearningRecommendation {
  resource: ResourceNodeRecord;
  /** Null when the Resource sits directly under its Skill. */
  subject: SubjectNodeRecord | null;
  skill: SkillNodeRecord;
  nodeId: string;
  /**
   * resume: carry on with the Resource studied most recently.
   * first: learn this before the Resource studied most recently (`forName`), which needs it.
   * next: the next Resource whose learn-first topics are all done.
   * review: nothing is left to start, so look back at the most recent one.
   */
  reason: 'resume' | 'first' | 'next' | 'review';
  /** For reason "first": the name of the Resource this one comes before. */
  forName?: string;
}

/** One Resource on the suggested path through a map. */
export interface LearningPathStep {
  nodeId: string;
  resource: ResourceNodeRecord;
  /** Null when the Resource sits directly under its Skill. */
  subjectName: string | null;
  skillName: string;
  /** ready: everything it needs first is done. waiting: something it needs is not done yet. */
  state: 'ready' | 'waiting';
  /** For "waiting": the topics (node ids) it needs that are not done yet. */
  waitingOn: string[];
}

/** What to highlight on the map for the selected topic: what it needs and what builds on it. */
export interface LearnFlowHighlight {
  needsLinkIds: Set<string>;
  buildsOnLinkIds: Set<string>;
  nodeIds: Set<string>;
}

export interface GraphNode {
  id: string; // skill:<id> | subject:<id> | resource:<id>
  entityId: string;
  tier: TaxonomyTier;
  label: string;
  parentId: string | null;
  childIds: string[];
  skillId: string;
  skillName: string;
  subjectId?: string;
  subjectName?: string;
  resourceId?: string;
  resourceName?: string;
  color: string; // Deterministic auto-assigned unique color per node
  totalMinutes: number; // Exact rollup: Resource -> Subject -> Skill
  status: ResourceStatus;
  completedResources: number;
  totalResources: number;
  shareOfParentPct: number; // 0-100
  shareOfWorkspacePct: number; // 0-100
  /** Where it sits around the map, in radians. */
  angle: number;
  // Position on the 3D map
  x3d: number;
  y3d: number;
  z3d: number;
  radius3d: number;
}

export interface GraphHierarchyLink {
  id: string;
  sourceId: string;
  targetId: string;
  color: string;
}

export interface GraphTopology {
  center: {
    x3d: number;
    y3d: number;
    z3d: number;
    totalMinutes: number;
    skillCount: number;
    subjectCount: number;
    resourceCount: number;
    completedResources: number;
  };
  strata3d: {
    hubY: number;
    skillY: number;
    subjectY: number;
    resourceY: number;
    skillRadius: number;
    subjectRadius: number;
    resourceRadius: number;
  };
  nodes: GraphNode[];
  hierarchyLinks: GraphHierarchyLink[];
}

export type GraphSubMode = '3d' | 'documents' | 'calendar';

/** Where the map camera goes: the starting view (iso), or the whole map from where it looks now. */
export type Camera3DPreset = 'iso' | 'fit';

export interface PdfPageText {
  pageNumber: number;
  text: string;
}

export interface ResourcePdfIndexRecord {
  id: string;
  tabId: string;
  /** Id of the Resource this PDF is attached to. Older records only have the name. */
  resourceId?: string;
  /** Resource name, kept as a readable fallback for older records. */
  resource: string;
  fileName: string;
  sizeBytes: number;
  pageCount: number;
  searchablePageCount: number;
  uploadedAt: string;
  /** Last page the student viewed so opening from anywhere resumes there. */
  lastPageNumber?: number;
  lastOpenedAt?: string;
  /**
   * Searchable text, page by page. Loaded only when needed (search), so it is missing from
   * the list Lamca reads at startup.
   */
  pages?: PdfPageText[];
}

export interface ResourcePdfStoredRecord extends ResourcePdfIndexRecord {
  pages: PdfPageText[];
  pdfData: ArrayBuffer;
}

export interface HighlightSegment {
  text: string;
  match: boolean;
}

export interface PageKeywordMatch {
  docId: string;
  resource: string;
  fileName: string;
  pageNumber: number;
  hitCount: number;
  preview: string;
  segments: HighlightSegment[];
}

export interface DocumentKeywordMatch {
  doc: ResourcePdfIndexRecord;
  totalHits: number;
  wholeWordHits: number;
  pageMatches: PageKeywordMatch[];
}

export interface DocumentKeywordSearchResult {
  keyword: string;
  totalHits: number;
  totalMatchedPages: number;
  matchedResources: string[];
  docMatches: DocumentKeywordMatch[];
}

export interface GraphNeighborhood {
  nodeIds: Set<string>;
  hierarchyLinkIds: Set<string>;
}

export interface GraphSearchResult {
  id: string;
  nodeId: string;
  label: string;
  detail: string;
  tier: TaxonomyTier;
  color: string;
}

export interface HistoryNotice {
  id: string;
  message: string;
  /** Which button the notice offers: undo the change it describes, or redo it. */
  action: 'undo' | 'redo';
}
