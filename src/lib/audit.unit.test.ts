import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import type {
  ActiveTimerSession,
  ResourceNodeRecord,
  ResourcePdfIndexRecord,
  WorkspaceData,
} from '../types/lamca.ts';
import {
  chunkMapPackForFirestore,
  reassembleChunksToMapPack,
  type EncodedMapChunk,
} from './communityMapCodec.ts';
import {
  getDueRecallTopics,
  getEarlyPracticeRecallTopics,
  isResourceDueForRecall,
} from './recallEngine.ts';
import { runGlobalSearch } from './globalSearch.ts';
import { searchResourceDocuments } from './documentSearch.ts';
import { pauseIfUnseen } from './timer.ts';
import {
  buildCalendarMonth,
  collectSessionsByDate,
  formatCalendarDayHeading,
} from './studyCalendar.ts';
import { createHistory, recordEntry } from './history.ts';
import {
  applyResourceTimeLog,
  buildGraphTopology,
  validateWorkspaceImport,
} from './masteryEngine.ts';
import {
  buildMapPack,
  MAP_PACK_FORMAT,
  MAP_PACK_VERSION,
  readMapPack,
  uniqueMapName,
  type MapPackFile,
} from './mapPack.ts';

const ROOT = path.resolve(process.cwd());

function makeResource(overrides: Partial<ResourceNodeRecord> = {}): ResourceNodeRecord {
  return {
    id: 'res-1',
    tabId: 'tab-1',
    skillId: 'sk-1',
    subjectId: null,
    name: 'Cell Respiration',
    status: 'in_progress',
    timeSpentMinutes: 30,
    timeLogs: [],
    links: [],
    referenceNotes: '',
    referenceSketches: [],
    lastStudiedAt: '2026-12-10T10:00:00.000Z',
    lastRecalledAt: null,
    recallHistory: [],
    lastDocId: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function makeWorkspace(overrides: Partial<WorkspaceData> = {}): WorkspaceData {
  return {
    schemaVersion: 5,
    activeTabId: 'tab-1',
    tabs: [{ id: 'tab-1', name: 'Biology', createdAt: '2026-12-01T10:00:00.000Z' }],
    skills: [{ id: 'sk-1', tabId: 'tab-1', name: 'Biochemistry', createdAt: '2026-12-01T10:00:00.000Z' }],
    subjects: [],
    resources: [makeResource()],
    learnFirstLinks: [],
    docLinks: [],
    boardDocs: [],
    docBoardPositions: {},
    ...overrides,
  };
}

function makePdf(overrides: Partial<ResourcePdfIndexRecord> = {}): ResourcePdfIndexRecord {
  return {
    id: 'pdf-1',
    tabId: 'tab-1',
    resourceId: 'res-1',
    resource: 'Cell Respiration',
    fileName: 'notes.pdf',
    pageCount: 2,
    searchablePageCount: 2,
    sizeBytes: 1024,
    uploadedAt: '2026-12-01T10:00:00.000Z',
    pages: [
      { pageNumber: 1, text: 'Glycolysis converts glucose into pyruvate.' },
      { pageNumber: 2, text: 'C++ and .env and Ελλάδα and 東京 notes.' },
    ],
    ...overrides,
  };
}

function makeMinimalPack(overrides: Partial<MapPackFile> = {}): MapPackFile {
  return {
    format: MAP_PACK_FORMAT,
    formatVersion: MAP_PACK_VERSION,
    exportedAt: '2026-12-14T10:00:00.000Z',
    name: 'Shared Bio',
    skills: [{ id: 'sk-1', name: 'Biochemistry' }],
    subjects: [],
    resources: [
      {
        id: 'res-1',
        skillId: 'sk-1',
        name: 'Cell Respiration',
        links: [],
        notes: 'Key pathway notes',
        sketches: [],
      },
    ],
    learnFirst: [],
    docLinks: [],
    boardDocs: [],
    docBoardPositions: {},
    pdfs: [],
    ...overrides,
  };
}

describe('Adversarial Audit — Unit Tests (Expected Correct Behavior)', () => {
  it('[AUDIT-U01] Community Map codec rejects missing PDF chunks instead of silently corrupting PDF bytes', () => {
    // 620 KB base64 payload forces 2 PDF parts (PDF_BASE64_SLICE_CHARS = 560_000)
    const bigBase64 = 'A'.repeat(620_000);
    const pack = makeMinimalPack({
      pdfs: [
        {
          id: 'pdf-1',
          resourceId: 'res-1',
          fileName: 'big.pdf',
          pageCount: 2,
          searchablePageCount: 2,
          sizeBytes: 465_000,
          pages: [
            { pageNumber: 1, text: 'Page 1' },
            { pageNumber: 2, text: 'Page 2' },
          ],
          dataBase64: bigBase64,
        },
      ],
    });
    const encoded = chunkMapPackForFirestore(pack);
    assert.equal(encoded.ok, true);
    if (!encoded.ok) return;
    assert.ok(encoded.chunks.length >= 4, 'Expected core + resources + at least 2 PDF chunks');

    // Drop the final PDF chunk to simulate partial write / interrupted publish
    const truncated = encoded.chunks.slice(0, -1);
    const reassembled = reassembleChunksToMapPack(truncated);
    assert.equal(
      reassembled.ok,
      false,
      'Must reject truncated chunk list instead of returning a corrupted partial PDF'
    );
  });

  it('[AUDIT-U02] Community Map codec rejects duplicate PDF partIndex chunks instead of concatenating them', () => {
    const bigBase64 = 'B'.repeat(620_000);
    const pack = makeMinimalPack({
      pdfs: [
        {
          id: 'pdf-1',
          resourceId: 'res-1',
          fileName: 'dup.pdf',
          pageCount: 1,
          searchablePageCount: 1,
          sizeBytes: 465_000,
          pages: [{ pageNumber: 1, text: 'Page 1' }],
          dataBase64: bigBase64,
        },
      ],
    });
    const encoded = chunkMapPackForFirestore(pack);
    assert.equal(encoded.ok, true);
    if (!encoded.ok) return;

    const pdfPart0 = encoded.chunks.find((c) => c.kind === 'pdf_part');
    assert.ok(pdfPart0);
    const duplicated: EncodedMapChunk[] = [
      ...encoded.chunks,
      { ...pdfPart0, index: encoded.chunks.length },
    ];
    const result = reassembleChunksToMapPack(duplicated);
    assert.equal(
      result.ok,
      false,
      'Duplicate PDF partIndex must fail validation instead of corrupting base64 output'
    );
  });

  it('[AUDIT-U03] Community Map codec handles null chunk payload gracefully without throwing TypeError', () => {
    const encoded = chunkMapPackForFirestore(makeMinimalPack());
    assert.equal(encoded.ok, true);
    if (!encoded.ok) return;

    const corrupt: EncodedMapChunk[] = [
      ...encoded.chunks,
      { index: encoded.chunks.length, kind: 'resources', payload: null as unknown as Record<string, unknown> },
    ];

    let result: ReturnType<typeof reassembleChunksToMapPack> | undefined;
    assert.doesNotThrow(() => {
      result = reassembleChunksToMapPack(corrupt);
    }, 'Malformed chunk with null payload must return { ok: false }, not throw TypeError');
    assert.equal(result?.ok, false);
  });

  it('[AUDIT-U04] Community Map codec fails loudly when PDF part 0 is missing instead of silently dropping PDF', () => {
    const bigBase64 = 'C'.repeat(620_000);
    const pack = makeMinimalPack({
      pdfs: [
        {
          id: 'pdf-1',
          resourceId: 'res-1',
          fileName: 'missing-head.pdf',
          pageCount: 1,
          searchablePageCount: 1,
          sizeBytes: 465_000,
          pages: [{ pageNumber: 1, text: 'Page 1' }],
          dataBase64: bigBase64,
        },
      ],
    });
    const encoded = chunkMapPackForFirestore(pack);
    assert.equal(encoded.ok, true);
    if (!encoded.ok) return;

    const withoutPart0 = encoded.chunks.filter(
      (c) => !(c.kind === 'pdf_part' && (c.payload as { partIndex?: number }).partIndex === 0)
    );
    const result = reassembleChunksToMapPack(withoutPart0);
    assert.equal(
      result.ok,
      false,
      'Missing PDF part 0 must return an error instead of silently succeeding with 0 PDFs'
    );
  });

  it('[AUDIT-U05] Community Map codec strips undefined inside arrays and splits long-note resources safely under 800 KB', () => {
    const packWithUndefinedInArray = makeMinimalPack({
      resources: [
        {
          id: 'res-1',
          skillId: 'sk-1',
          name: 'Notes',
          links: [undefined as unknown as { title: string; url: string }],
          notes: 'x',
        },
      ],
    });
    const encodedUndefined = chunkMapPackForFirestore(packWithUndefinedInArray);
    assert.equal(encodedUndefined.ok, true);
    if (!encodedUndefined.ok) return;
    const resChunk = encodedUndefined.chunks.find((c) => c.kind === 'resources');
    const serializedResources = (resChunk?.payload as { items: Array<{ links: unknown[] }> }).items;
    assert.equal(
      serializedResources[0].links.some((item) => item === undefined),
      false,
      'Firestore rejects arrays containing undefined elements'
    );

    // 20 resources x 55 KB notes = 1.1 MB total (well under 8.5 MB hub cap), should dynamically chunk under 1 MB doc cap
    const heavyNotesPack = makeMinimalPack({
      resources: Array.from({ length: 20 }, (_, i) => ({
        id: `res-${i}`,
        skillId: 'sk-1',
        name: `Topic ${i}`,
        links: [],
        notes: 'N'.repeat(55_000),
      })),
    });
    const encodedHeavy = chunkMapPackForFirestore(heavyNotesPack);
    assert.equal(encodedHeavy.ok, true);
    if (encodedHeavy.ok) {
      const oversized = encodedHeavy.chunks.find(
        (c) => JSON.stringify(c.payload).length > 900_000
      );
      assert.equal(
        oversized,
        undefined,
        'Fixed 20-resource chunk exceeded Firestore 1 MB document limit for a valid 1.1 MB map'
      );
    }
  });

  it('[AUDIT-U06] Recall engine rejects NaN nowMs, respects custom <24h interval, and includes sketch-only topics', () => {
    const res = makeResource({ lastStudiedAt: '2026-12-14T10:00:00.000Z', lastRecalledAt: null });
    assert.equal(
      isResourceDueForRecall(res, Number.NaN),
      false,
      'NaN nowMs must NOT mark every resource as due for recall'
    );

    const ws = makeWorkspace({
      resources: [
        res,
        makeResource({
          id: 'res-sketch',
          name: 'Diagram Only',
          lastStudiedAt: null,
          referenceNotes: '',
          referenceSketches: [
            { id: 'st-1', tool: 'pen', color: 'ink', width: 3, points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.5 }] },
          ],
        }),
      ],
    });

    // Custom 2-hour interval tested 3 hours after studying
    const threeHoursLater = Date.parse('2026-12-14T13:00:00.000Z');
    const dueCustom = getDueRecallTopics(ws, 'tab-1', [], threeHoursLater, 2 * 60 * 60 * 1000);
    assert.equal(
      dueCustom[0]?.hoursSinceStudied,
      3,
      'hoursSinceStudied should reflect actual elapsed hours (3), not clamp to 24'
    );

    // Early practice should include sketch-only topics
    const early = getEarlyPracticeRecallTopics(ws, 'tab-1', [], threeHoursLater);
    assert.ok(
      early.some((item) => item.resource.id === 'res-sketch'),
      'Sketch-only resources should be eligible for early practice recall'
    );
  });

  it('[AUDIT-U07] Global search handles multi-space queries, non-positive maxResults, and enforces maxResults on empty query', () => {
    const ws = makeWorkspace({
      resources: [
        makeResource({ id: 'r1', name: 'Topic 1', referenceNotes: 'citric   acid\tcycle' }),
        makeResource({ id: 'r2', name: 'Topic 2', referenceNotes: 'beta' }),
        makeResource({ id: 'r3', name: 'Topic 3', referenceNotes: 'gamma' }),
      ],
    });
    const topology = buildGraphTopology(ws.skills, ws.subjects, ws.resources, 'tab-1');

    const multiSpace = runGlobalSearch({
      query: 'citric   acid',
      topology,
      skills: ws.skills,
      subjects: ws.subjects,
      resources: ws.resources,
      documents: [],
      boardDocs: [],
    });
    assert.ok(
      multiSpace.some((r) => r.kind === 'note'),
      'Multi-space query should match whitespace-normalized notes'
    );

    const negMax = runGlobalSearch({
      query: 'Topic',
      topology,
      skills: ws.skills,
      subjects: ws.subjects,
      resources: ws.resources,
      documents: [],
      boardDocs: [],
      maxResults: -1,
    });
    assert.equal(negMax.length, 0, 'maxResults <= 0 must return 0 results, not slice(0, -1)');

    const emptyLimited = runGlobalSearch({
      query: '',
      topology,
      skills: ws.skills,
      subjects: ws.subjects,
      resources: ws.resources,
      documents: [],
      boardDocs: [],
      maxResults: 2,
    });
    assert.ok(
      emptyLimited.length <= 2,
      `Empty query must respect maxResults=2, got ${emptyLimited.length}`
    );
  });

  it('[AUDIT-U08] PDF document search matches punctuation tokens (C++, .env) and non-Latin Unicode whole words accurately', () => {
    const pdf = makePdf();
    const cpp = searchResourceDocuments([pdf], 'C++');
    const cppWhole = cpp?.docMatches[0]?.pageMatches[0];
    assert.ok(cpp && cpp.totalHits >= 1, 'Search for "C++" must match page 2');

    // Verify wholeWord matching works for non-Latin Greek/CJK (not downgraded to non-whole-word substring)
    const greekPdf = makePdf({
      pages: [
        { pageNumber: 1, text: 'prefixΕλλάδαsuffix' },
        { pageNumber: 2, text: 'Visit Ελλάδα today' },
      ],
    });
    const greek = searchResourceDocuments([greekPdf], 'Ελλάδα');
    assert.equal(
      greek?.docMatches[0]?.pageMatches[0]?.pageNumber,
      2,
      `ASCII \\b failed to rank whole-word Greek match on page 2 ahead of substring on page 1 (got page ${greek?.docMatches[0]?.pageMatches[0]?.pageNumber}, cppWhole=${cppWhole?.pageNumber})`
    );
  });

  it('[AUDIT-U09] Timer pauseIfUnseen guards against NaN lastSeenMs and negative presetMinutes', () => {
    const session: ActiveTimerSession = {
      resourceId: 'res-1',
      tabId: 'tab-1',
      mode: 'countdown',
      presetMinutes: -10,
      startedAtIso: '2026-12-14T10:00:00.000Z',
      runningSinceMs: 1_700_000_000_000,
      lastSeenMs: Number.NaN,
      accumulatedSeconds: 300,
      expanded: false,
      scratchpad: '',
      notesRevealed: false,
    };
    const paused = pauseIfUnseen(session, 1_700_001_000_000);
    assert.equal(
      paused.runningSinceMs === null && Number.isFinite(paused.accumulatedSeconds),
      true,
      'NaN lastSeenMs caused pauseIfUnseen to skip gap check and leave timer running with corrupt state'
    );

    const negPresetSession: ActiveTimerSession = {
      ...session,
      lastSeenMs: 1_700_000_010_000,
      presetMinutes: -10,
    };
    const clamped = pauseIfUnseen(negPresetSession, 1_700_001_000_000);
    assert.equal(
      clamped.accumulatedSeconds >= 0,
      true,
      `Negative presetMinutes clamped accumulatedSeconds to negative value: ${clamped.accumulatedSeconds}`
    );
  });

  it('[AUDIT-U10] Study calendar ignores 0-minute logs, rejects invalid calendar dates, and normalizes month overflow', () => {
    const ws = makeWorkspace({
      resources: [
        makeResource({
          timeLogs: [
            {
              id: 'log-zero',
              timestamp: '2026-12-14T10:00:00.000Z',
              durationMinutes: 0,
              source: 'manual',
            },
          ],
        }),
      ],
    });
    const byDate = collectSessionsByDate(ws.skills, ws.subjects, ws.resources, 'tab-1');
    assert.equal(byDate.size, 0, '0-minute time logs should not appear as study sessions');

    const invalidDateHeading = formatCalendarDayHeading('2026-02-31');
    assert.equal(
      /Mar\s*3/i.test(invalidDateHeading),
      false,
      `Invalid date 2026-02-31 must not silently roll over to "${invalidDateHeading}"`
    );

    const overflowMonth = buildCalendarMonth(ws.skills, ws.subjects, ws.resources, 'tab-1', 2026, 12);
    const currentMonthCount = overflowMonth.filter((c) => c.isCurrentMonth).length;
    assert.ok(
      currentMonthCount >= 28,
      `buildCalendarMonth(2026, 12) should normalize to Jan 2027, got ${currentMonthCount} currentMonth cells`
    );
  });

  it('[AUDIT-U11] Undo history does not merge unrelated edits across backward system clock jumps', () => {
    const h0 = createHistory<{ value: number }>();
    const h1 = recordEntry(h0, {
      kind: 'snapshot',
      label: 'Edit notes',
      before: { value: 0 },
      after: { value: 1 },
      mergeKey: 'notes:r1',
      at: 100_000,
    });
    const h2 = recordEntry(h1, {
      kind: 'snapshot',
      label: 'Edit notes',
      before: { value: 1 },
      after: { value: 2 },
      mergeKey: 'notes:r1',
      at: 10_000,
    });
    assert.equal(
      h2.past.length,
      2,
      'Backward clock jump (delta < 0) should start a new undo step instead of merging'
    );
  });

  it('[AUDIT-U12] Workspace import validation sanitizes invalid ISO timestamps, duplicate/empty link IDs, and cross-tab boardDocs', () => {
    const raw = {
      schemaVersion: 5,
      activeTabId: 'tab-1',
      tabs: [
        { id: 'tab-1', name: 'Tab 1', createdAt: '2026-12-01T10:00:00.000Z' },
        { id: 'tab-2', name: 'Tab 2', createdAt: '2026-12-01T10:00:00.000Z' },
      ],
      skills: [
        { id: 'sk-1', tabId: 'tab-1', name: 'Bio', createdAt: '2026-12-01T10:00:00.000Z' },
        { id: 'sk-2', tabId: 'tab-2', name: 'Chem', createdAt: '2026-12-01T10:00:00.000Z' },
      ],
      subjects: [],
      resources: [
        {
          id: 'res-1',
          tabId: 'tab-1',
          skillId: 'sk-1',
          subjectId: null,
          name: 'ATP',
          status: 'in_progress',
          timeSpentMinutes: 10,
          timeLogs: [],
          links: [
            { id: '', title: 'Empty ID', url: 'https://example.com/1' },
            { id: 'dup', title: 'Dup 1', url: 'https://example.com/2' },
            { id: 'dup', title: 'Dup 2', url: 'https://example.com/3' },
          ],
          referenceNotes: '',
          lastStudiedAt: 'not-a-valid-date',
          lastRecalledAt: 'also-invalid',
          recallHistory: [{ id: 'rh-1', timestamp: 'bad-ts', notesLength: 5, pdfCount: 0 }],
          lastDocId: null,
          createdAt: '2026-12-01T10:00:00.000Z',
        },
        {
          id: 'res-2',
          tabId: 'tab-2',
          skillId: 'sk-2',
          subjectId: null,
          name: 'Bonds',
          status: 'not_started',
          timeSpentMinutes: 0,
          timeLogs: [],
          links: [],
          referenceNotes: '',
          lastStudiedAt: null,
          lastDocId: null,
          createdAt: '2026-12-01T10:00:00.000Z',
        },
      ],
      learnFirstLinks: [],
      docLinks: [],
      boardDocs: [
        {
          id: 'bd-1',
          tabId: 'tab-1',
          title: 'Cross Tab Ref',
          url: 'https://example.com/doc',
          kind: 'web',
          resourceId: 'res-2',
          createdAt: '2026-12-01T10:00:00.000Z',
        },
      ],
      docBoardPositions: {},
    };

    const validated = validateWorkspaceImport(raw);
    assert.equal(validated.ok, true);
    if (!validated.ok) return;
    const r1 = validated.data.resources.find((r) => r.id === 'res-1')!;
    assert.equal(r1.lastStudiedAt, null, 'Invalid lastStudiedAt ISO must be sanitized to null');
    assert.equal(r1.lastRecalledAt, null, 'Invalid lastRecalledAt ISO must be sanitized to null');
    assert.equal(
      r1.links.every((l) => l.id.length > 0) && new Set(r1.links.map((l) => l.id)).size === r1.links.length,
      true,
      'Resource links must have non-empty unique IDs'
    );
    const bd = validated.data.boardDocs?.[0];
    assert.equal(
      bd?.resourceId ?? null,
      null,
      'boardDoc.resourceId referencing a resource in a different tab must be cleared'
    );
  });

  it('[AUDIT-U13] applyResourceTimeLog rejects invalid nowIso instead of poisoning lastStudiedAt', () => {
    const res = makeResource({ lastStudiedAt: '2026-12-10T10:00:00.000Z' });
    const nextList = applyResourceTimeLog([res], res.id, 15, 'manual', undefined, 'not-an-iso-date');
    const next = nextList[0];
    assert.equal(
      Number.isNaN(Date.parse(next.lastStudiedAt ?? '')),
      false,
      `applyResourceTimeLog poisoned lastStudiedAt with "${next.lastStudiedAt}"`
    );
  });

  it('[AUDIT-U14] MapPack preserves legacy PDFs on export, caps imported PDF pages, and deduplicates whitespace-padded map names', () => {
    const ws = makeWorkspace();
    const legacyPdf = makePdf({ resourceId: undefined });
    const pack = buildMapPack(ws, 'tab-1', {
      pdfs: [{ record: legacyPdf, data: new Uint8Array([37, 80, 68, 70]), pages: legacyPdf.pages ?? [] }],
    });
    assert.equal(pack.pdfs?.length ?? 0, 1, 'Legacy PDF matched by resource name should not be silently dropped on export');

    const paddedCollision = uniqueMapName('Biology', ['  Biology  ']);
    assert.notEqual(
      paddedCollision.trim().toLowerCase(),
      'biology',
      'uniqueMapName should detect collision with whitespace-padded existing tab name'
    );

    const hugePagesPack = makeMinimalPack({
      pdfs: [
        {
          id: 'p1',
          resourceId: 'res-1',
          fileName: 'huge.pdf',
          pageCount: 5000,
          searchablePageCount: 5000,
          sizeBytes: 100,
          pages: Array.from({ length: 5000 }, (_, i) => ({ pageNumber: i + 1, text: 'x' })),
          dataBase64: 'JVBERi0xLjQ=',
        },
      ],
    });
    const parsed = readMapPack(hugePagesPack);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.ok(
        parsed.pack.pdfs[0].pages.length <= 2000,
        `readMapPack should cap PDF pages to prevent memory DoS, got ${parsed.pack.pdfs[0].pages.length}`
      );
    }
  });

  it('[AUDIT-U15] Static security & architectural contracts (Firestore rules, Hub query ordering, Firebase PII, 3D topologyKey, package.json)', () => {
    const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
    const communityMapsSrc = fs.readFileSync(path.join(ROOT, 'src/lib/communityMaps.ts'), 'utf8');
    const mapPackModalSrc = fs.readFileSync(path.join(ROOT, 'src/components/MapPackModal.tsx'), 'utf8');
    const kgViewSrc = fs.readFileSync(path.join(ROOT, 'src/components/KnowledgeGraphView.tsx'), 'utf8');
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };

    assert.equal(
      /tags\[0\]/.test(rules) && !/tags\[1\]/.test(rules),
      false,
      'firestore.rules only validates tags[0] and leaves tags[1..7] unvalidated'
    );

    assert.equal(
      /orderBy\(\s*['"]createdAt['"]/.test(communityMapsSrc),
      true,
      'listCommunityMaps must orderBy("createdAt", "desc") so newer maps are not cut off past 40 documents'
    );

    assert.equal(
      /export function formatCommunityHubError/.test(communityMapsSrc) &&
        /formatCommunityHubError\(/.test(mapPackModalSrc),
      true,
      'Community Hub UI must sanitize Firestore/Auth errors via formatCommunityHubError so raw JSON/PII is never rendered to users'
    );

    const topoMatch = kgViewSrc.match(/const topologyKey = useMemo\([\s\S]*?\);/);
    assert.ok(topoMatch && /r\.skillId/.test(topoMatch[0]), 'KnowledgeGraphView topologyKey must include r.skillId so moving direct resources updates the 3D graph');

    assert.equal(
      Boolean(pkg.dependencies?.eslint || pkg.dependencies?.['@firebase/eslint-plugin-security-rules']),
      false,
      'Dev-only eslint packages must not be listed in runtime dependencies in package.json'
    );
  });
});
