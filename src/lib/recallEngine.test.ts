import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ResourceNodeRecord, ResourcePdfIndexRecord, WorkspaceData } from '../types/lamca';
import {
  buildRecallMergedNotes,
  getDueRecallTopics,
  getEarlyPracticeRecallTopics,
  isResourceDueForRecall,
  RECALL_INTERVAL_MS,
} from './recallEngine.ts';

function makeResource(overrides: Partial<ResourceNodeRecord>): ResourceNodeRecord {
  return {
    id: 'res-1',
    tabId: 'tab-1',
    skillId: 'skill-1',
    subjectId: 'sub-1',
    name: 'ATP Synthesis',
    status: 'in_progress',
    timeSpentMinutes: 25,
    lastStudiedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    timeLogs: [],
    referenceNotes: 'Proton gradient drives ATP synthase.',
    links: [],
    ...overrides,
  };
}

function makeWorkspace(resources: ResourceNodeRecord[]): WorkspaceData {
  return {
    schemaVersion: 5,
    activeTabId: 'tab-1',
    tabs: [{ id: 'tab-1', name: 'Biology', createdAt: '2026-01-01T00:00:00.000Z' }],
    skills: [{ id: 'skill-1', tabId: 'tab-1', name: 'Cell Biology', createdAt: '2026-01-01T00:00:00.000Z' }],
    subjects: [
      {
        id: 'sub-1',
        tabId: 'tab-1',
        skillId: 'skill-1',
        name: 'Bioenergetics',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    resources,
    learnFirstLinks: [],
    docLinks: [],
    boardDocs: [],
    docBoardPositions: {},
  };
}

describe('recallEngine', () => {
  const now = Date.parse('2026-03-10T12:00:00.000Z');
  const thirtyHoursAgo = new Date(now - 30 * 60 * 60 * 1000).toISOString();
  const fiftyHoursAgo = new Date(now - 50 * 60 * 60 * 1000).toISOString();
  const fiveHoursAgo = new Date(now - 5 * 60 * 60 * 1000).toISOString();

  it('flags topics studied >= 24h ago that have never been recalled', () => {
    const res = makeResource({ lastStudiedAt: thirtyHoursAgo });
    assert.equal(isResourceDueForRecall(res, now, RECALL_INTERVAL_MS), true);
  });

  it('does not flag topics studied < 24h ago or never studied', () => {
    const recent = makeResource({ lastStudiedAt: fiveHoursAgo });
    const untouched = makeResource({ lastStudiedAt: null });
    assert.equal(isResourceDueForRecall(recent, now), false);
    assert.equal(isResourceDueForRecall(untouched, now), false);
  });

  it('clears a topic once recalled after lastStudiedAt, and re-triggers if restudied later', () => {
    const recalled = makeResource({
      lastStudiedAt: fiftyHoursAgo,
      lastRecalledAt: thirtyHoursAgo,
    });
    assert.equal(isResourceDueForRecall(recalled, now), false);

    const restudied = makeResource({
      lastStudiedAt: thirtyHoursAgo,
      lastRecalledAt: fiftyHoursAgo,
    });
    assert.equal(isResourceDueForRecall(restudied, now), true);
  });

  it('orders due topics oldest-first and attaches multiple PDFs per topic', () => {
    const rOld = makeResource({ id: 'r-old', name: 'Glycolysis', lastStudiedAt: fiftyHoursAgo });
    const rNew = makeResource({ id: 'r-new', name: 'Krebs Cycle', lastStudiedAt: thirtyHoursAgo });
    const rFresh = makeResource({ id: 'r-fresh', name: 'Mitosis', lastStudiedAt: fiveHoursAgo });
    const ws = makeWorkspace([rNew, rFresh, rOld]);

    const pdfs: ResourcePdfIndexRecord[] = [
      {
        id: 'pdf-2',
        tabId: 'tab-1',
        resourceId: 'r-old',
        resource: 'Glycolysis',
        fileName: 'glycolysis-diagrams.pdf',
        sizeBytes: 2048,
        pageCount: 4,
        searchablePageCount: 4,
        uploadedAt: fiftyHoursAgo,
      },
      {
        id: 'pdf-1',
        tabId: 'tab-1',
        resourceId: 'r-old',
        resource: 'Glycolysis',
        fileName: 'chapter-2.pdf',
        sizeBytes: 1024,
        pageCount: 2,
        searchablePageCount: 2,
        uploadedAt: fiftyHoursAgo,
      },
    ];

    const due = getDueRecallTopics(ws, 'tab-1', pdfs, now);
    assert.equal(due.length, 2);
    assert.equal(due[0].resource.id, 'r-old');
    assert.equal(due[0].pdfs.length, 2);
    assert.equal(due[0].pdfs[0].fileName, 'chapter-2.pdf');
    assert.equal(due[1].resource.id, 'r-new');

    const early = getEarlyPracticeRecallTopics(ws, 'tab-1', pdfs, now);
    assert.equal(early.length, 3);
  });

  it('merges recall notes cleanly onto existing Notebook Notes', () => {
    const merged = buildRecallMergedNotes(
      'Initial note',
      'Chemiosmosis drives F0F1 synthase.',
      '2026-03-10T12:00:00.000Z'
    );
    assert.match(merged, /^Initial note\n\n\[24h Recall · 2026-03-10\]\nChemiosmosis/);
  });
});
