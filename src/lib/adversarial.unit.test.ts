/*
 * Adversarial Unit Test Suite for Lamca Core Engines & Storage.
 *
 * Heavy stress coverage:
 *   - Malformed/hostile inputs, XSS & unsafe URL schemes, prototype pollution
 *   - Shared Map Pack binary smuggling, invalid base64, Windows reserved filenames
 *   - Study Calendar effort downgrade override, backdated sessions, timezone sorting
 *   - Corrupted PDF text crashes, concurrent binary rewrite races
 *   - In-flight async workspace save drop on window close, backward clock jumps
 *
 * NOTE: Failing tests here are intentional red proofs of confirmed defects in production code.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyResourceTimeLog,
  exportResourceToMarkdown,
  formatClockHMS,
  latestLogTimestamp,
  normalizeExternalUrl,
  validateWorkspaceImport,
} from './masteryEngine.ts';
import { buildMapPack, mapPackFileName, materializeMapPack, readMapPack } from './mapPack.ts';
import { buildCalendarMonth } from './studyCalendar.ts';
import { formatFileSize, MAX_PDF_BYTES, searchResourceDocuments } from './documentSearch.ts';
import {
  flushWorkspaceSave,
  scheduleWorkspaceSave,
} from './workspaceStorage.ts';
import { pauseIfUnseen } from './timer.ts';
import { createBlankWorkspace, createSampleWorkspace } from '../data/seedWorkspace.ts';
import type { ActiveTimerSession, ResourceNodeRecord, ResourcePdfIndexRecord, WorkspaceData } from '../types/lamca.ts';

// ---------------------------------------------------------------------------
// 1. URL Normalization & Hostile Schemes (src/lib/masteryEngine.ts:98-109)
// ---------------------------------------------------------------------------

test('normalizeExternalUrl rejects dangerous non-http(s) URI schemes instead of mutating them to https://', () => {
  const hostile = [
    'javascript:80/alert(1)',
    'file:///etc/passwd',
    'file:///C:/Windows/win.ini',
    'data:80/text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
    'vbscript:80/msgbox(1)',
  ];
  for (const raw of hostile) {
    assert.equal(
      normalizeExternalUrl(raw),
      null,
      `Expected dangerous scheme "${raw}" to be rejected (null), got "${normalizeExternalUrl(raw)}"`
    );
  }
});

test('normalizeExternalUrl rejects bare words without a valid domain', () => {
  assert.equal(
    normalizeExternalUrl('hello'),
    null,
    `Expected bare word "hello" to be rejected, got "${normalizeExternalUrl('hello')}"`
  );
});

// ---------------------------------------------------------------------------
// 2. Prototype Pollution in normalizeDocBoardPositions (src/lib/masteryEngine.ts:1071-1082)
// ---------------------------------------------------------------------------

test('validateWorkspaceImport blocks __proto__, constructor, and prototype keys in docBoardPositions', () => {
  const payload = JSON.parse(
    JSON.stringify(createBlankWorkspace()).replace(
      '"docBoardPositions":{}',
      '"docBoardPositions":{"__proto__":{"x":1,"y":2},"constructor":{"x":3,"y":4},"prototype":{"x":5,"y":6}}'
    )
  );
  const res = validateWorkspaceImport(payload);
  assert.equal(res.ok, true);
  if (res.ok) {
    const keys = Object.keys(res.data.docBoardPositions ?? {});
    assert.equal(
      keys.includes('constructor') || keys.includes('prototype'),
      false,
      `Dangerous keys leaked into docBoardPositions: ${keys.join(', ')}`
    );
    assert.equal(
      Object.prototype.hasOwnProperty.call(res.data.docBoardPositions, '__proto__'),
      false,
      '__proto__ key was processed in docBoardPositions'
    );
  }
});

// ---------------------------------------------------------------------------
// 3. Invalid TimeLog Timestamp Hijacking lastStudiedAt (src/lib/masteryEngine.ts:910, 956)
// ---------------------------------------------------------------------------

test('validateWorkspaceImport rejects or repairs invalid timeLogs[].timestamp so it cannot hijack lastStudiedAt', () => {
  const ws = createSampleWorkspace();
  ws.resources[0].timeLogs.push({
    id: 'bad-ts',
    timestamp: 'not-a-date',
    durationMinutes: 20,
    source: 'manual',
  });
  const res = validateWorkspaceImport(ws);
  assert.equal(res.ok, true);
  if (res.ok) {
    const imported = res.data.resources[0];
    const bad = imported.timeLogs.find((l) => l.id === 'bad-ts');
    assert.ok(!bad || !Number.isNaN(new Date(bad.timestamp).getTime()), `Invalid timestamp survived import: "${bad?.timestamp}"`);
    assert.ok(
      imported.lastStudiedAt === null || !Number.isNaN(new Date(imported.lastStudiedAt).getTime()),
      `lastStudiedAt hijacked by invalid string: "${imported.lastStudiedAt}"`
    );
  }
});

// ---------------------------------------------------------------------------
// 4. Corrupted PDF Text Crashing Search (src/lib/documentSearch.ts:49-51, 129)
// ---------------------------------------------------------------------------

test('searchResourceDocuments handles malformed non-string page.text without throwing TypeError', () => {
  const brokenDoc = {
    id: 'pdf-broken',
    tabId: 't1',
    resourceId: 'r1',
    resource: 'Bio',
    fileName: 'corrupt.pdf',
    sizeBytes: 100,
    pageCount: 2,
    searchablePageCount: 2,
    uploadedAt: '2026-12-14T00:00:00.000Z',
    pages: [
      { pageNumber: 1, text: null as unknown as string },
      { pageNumber: 2, text: 12345 as unknown as string },
    ],
  } satisfies ResourcePdfIndexRecord;

  assert.doesNotThrow(
    () => searchResourceDocuments([brokenDoc], 'cell'),
    'searchResourceDocuments crashed on corrupted non-string page.text'
  );
});

// ---------------------------------------------------------------------------
// 5. Shared Map Pack: Invalid Base64, Non-PDF Binary Smuggling, Forged sizeBytes, Size Cap
// ---------------------------------------------------------------------------

test('readMapPack rejects invalid base64 PDF strings instead of decoding garbage bytes in Node/Electron', () => {
  const pack = {
    format: 'lamca-map-pack',
    formatVersion: 3,
    name: 'Hostile Pack',
    skills: [{ id: 'skill-1', name: 'Bio' }],
    subjects: [],
    resources: [{ id: 'resource-1', skillId: 'skill-1', name: 'Notes' }],
    learnFirst: [],
    pdfs: [
      {
        id: 'pdf-1',
        resourceId: 'resource-1',
        fileName: 'corrupt.pdf',
        pageCount: 1,
        sizeBytes: 10,
        dataBase64: '!!!NOT_VALID_BASE64!!!@@##',
        pages: [],
      },
    ],
  };
  const parsed = readMapPack(pack);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(
      parsed.pack.pdfs.length,
      0,
      `Expected invalid base64 PDF to be rejected, but got ${parsed.pack.pdfs.length} PDF(s) with ${parsed.pack.pdfs[0]?.data.length} bytes`
    );
  }
});

test('readMapPack rejects non-PDF binary payloads (missing %PDF- magic header) and forged sizeBytes', () => {
  const fakeExeOrHtml = Buffer.from('<html><script>alert(1)</script></html>', 'utf8').toString('base64');
  const pack = {
    format: 'lamca-map-pack',
    formatVersion: 3,
    name: 'Smuggled Binary Pack',
    skills: [{ id: 'skill-1', name: 'Bio' }],
    subjects: [],
    resources: [{ id: 'resource-1', skillId: 'skill-1', name: 'Notes' }],
    learnFirst: [],
    pdfs: [
      {
        id: 'pdf-1',
        resourceId: 'resource-1',
        fileName: 'notes.pdf',
        pageCount: 1,
        sizeBytes: 999999999, // forged sizeBytes
        dataBase64: fakeExeOrHtml,
        pages: [],
      },
    ],
  };
  const parsed = readMapPack(pack);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(
      parsed.pack.pdfs.length,
      0,
      `Expected non-PDF payload to be rejected, but readMapPack accepted it with forged sizeBytes=${parsed.pack.pdfs[0]?.sizeBytes}`
    );
  }
});

test('readMapPack enforces MAX_PDF_BYTES (15 MB) limit on bundled PDFs', () => {
  // Build a ~16 MB base64 string starting with %PDF-1.4
  const overLimit = Buffer.alloc(MAX_PDF_BYTES + 1024, 0x41);
  overLimit.write('%PDF-1.4\n', 0, 'ascii');
  const pack = {
    format: 'lamca-map-pack',
    formatVersion: 3,
    name: 'Oversized PDF Pack',
    skills: [{ id: 'skill-1', name: 'Bio' }],
    subjects: [],
    resources: [{ id: 'resource-1', skillId: 'skill-1', name: 'Big Book' }],
    learnFirst: [],
    pdfs: [
      {
        id: 'pdf-1',
        resourceId: 'resource-1',
        fileName: 'huge.pdf',
        pageCount: 1,
        sizeBytes: overLimit.length,
        dataBase64: overLimit.toString('base64'),
        pages: [],
      },
    ],
  };
  const parsed = readMapPack(pack);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(
      parsed.pack.pdfs.length,
      0,
      `Expected >15MB PDF (${overLimit.length} bytes) to be rejected, but readMapPack accepted it`
    );
  }
});

// ---------------------------------------------------------------------------
// 6. Windows Reserved Device Filenames in mapPackFileName (src/lib/mapPack.ts:273-281)
// ---------------------------------------------------------------------------

test('mapPackFileName avoids Windows reserved device names (CON, PRN, AUX, NUL, COM1, LPT1)', () => {
  const reserved = ['CON', 'PRN', 'AUX', 'NUL', 'COM1', 'LPT1'];
  for (const name of reserved) {
    const file = mapPackFileName(name);
    const base = file.split('.')[0].toUpperCase();
    assert.notEqual(
      base,
      name,
      `mapPackFileName("${name}") returned "${file}", which is illegal on Windows!`
    );
  }
});

// ---------------------------------------------------------------------------
// 7. Duplicate link.id inside a Resource misroutes docLinks in materializeMapPack
// ---------------------------------------------------------------------------

test('materializeMapPack preserves distinct docLinks even if two links on a Resource share an id', () => {
  const ws = createBlankWorkspace();
  const tabId = ws.activeTabId;
  ws.skills.push({ id: 'sk1', tabId, name: 'Physics', createdAt: '2026-12-14T00:00:00.000Z' });
  ws.resources.push({
    id: 'r1',
    tabId,
    skillId: 'sk1',
    subjectId: null,
    name: 'Mechanics',
    status: 'not_started',
    timeSpentMinutes: 0,
    timeLogs: [],
    links: [
      { id: 'dup', title: 'Link A', url: 'https://example.com/a', kind: 'article' },
      { id: 'dup', title: 'Link B', url: 'https://example.com/b', kind: 'article' },
    ],
    referenceNotes: '',
    lastStudiedAt: null,
    lastDocId: null,
    createdAt: '2026-12-14T00:00:00.000Z',
  });
  const pack = buildMapPack(ws, tabId);
  const parsed = readMapPack(pack);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    const mat = materializeMapPack(parsed.pack, {
      makeId: (() => {
        let i = 0;
        return (p) => `${p}-${++i}`;
      })(),
      takenMapNames: [],
    });
    const linkIds = mat.resources[0].links.map((l) => l.id);
    assert.equal(new Set(linkIds).size, 2, `Duplicate link IDs were not deduplicated: ${linkIds.join(', ')}`);
  }
});

// ---------------------------------------------------------------------------
// 8. Study Calendar: Explicit 1-Tap Effort Downgrade Ignored on >50m Day
// ---------------------------------------------------------------------------

test('buildCalendarMonth respects explicit Steady effort override on a >50m day instead of forcing Deep', () => {
  const ws = createBlankWorkspace();
  const tabId = ws.activeTabId;
  ws.skills.push({ id: 'sk1', tabId, name: 'Math', createdAt: '2026-12-01T00:00:00.000Z' });
  ws.resources.push({
    id: 'r1',
    tabId,
    skillId: 'sk1',
    subjectId: null,
    name: 'Linear Algebra',
    status: 'in_progress',
    timeSpentMinutes: 75,
    timeLogs: [
      {
        id: 'log-1',
        timestamp: new Date(2026, 11, 10, 14, 0, 0).toISOString(),
        durationMinutes: 75,
        source: 'timer',
        effort: 'steady', // student explicitly tagged this 75m session as Steady
      },
    ],
    links: [],
    referenceNotes: '',
    lastStudiedAt: new Date(2026, 11, 10, 14, 0, 0).toISOString(),
    lastDocId: null,
    createdAt: '2026-12-01T00:00:00.000Z',
  });

  const cells = buildCalendarMonth(ws.skills, ws.subjects, ws.resources, tabId, 2026, 11, new Date(2026, 11, 15));
  const dec10 = cells.find((c) => c.dateKey === '2026-12-10');
  assert.ok(dec10);
  assert.equal(
    dec10.effort,
    'steady',
    `Day tile ignored student's explicit "steady" effort override on 75m session and reported "${dec10.effort}"`
  );
});

// ---------------------------------------------------------------------------
// 9. Backdating a Session Overwrites Newer lastStudiedAt (src/lib/masteryEngine.ts:694)
// ---------------------------------------------------------------------------

test('applyResourceTimeLog with an older backdated timestamp does NOT overwrite a newer lastStudiedAt', () => {
  const todayIso = '2026-12-15T15:00:00.000Z';
  const lastWeekIso = '2026-12-08T12:00:00.000Z';
  const res: ResourceNodeRecord = {
    id: 'r1',
    tabId: 't1',
    skillId: 'sk1',
    subjectId: null,
    name: 'Thermodynamics',
    status: 'in_progress',
    timeSpentMinutes: 30,
    timeLogs: [{ id: 'l1', timestamp: todayIso, durationMinutes: 30, source: 'timer' }],
    links: [],
    referenceNotes: '',
    lastStudiedAt: todayIso,
    lastDocId: null,
    createdAt: '2026-12-01T00:00:00.000Z',
  };

  const [updated] = applyResourceTimeLog([res], 'r1', 25, 'manual', 'Logged forgotten session', lastWeekIso);
  assert.equal(
    updated.lastStudiedAt,
    todayIso,
    `Backdating a session overwrote lastStudiedAt from ${todayIso} to older ${updated.lastStudiedAt}`
  );
});

// ---------------------------------------------------------------------------
// 10. Same-Millisecond logId Collision (src/lib/masteryEngine.ts:670)
// ---------------------------------------------------------------------------

test('applyResourceTimeLog generates unique log IDs even when called twice in the same millisecond', () => {
  const res: ResourceNodeRecord = {
    id: 'r1',
    tabId: 't1',
    skillId: 'sk1',
    subjectId: null,
    name: 'Rapid Log',
    status: 'not_started',
    timeSpentMinutes: 0,
    timeLogs: [],
    links: [],
    referenceNotes: '',
    lastStudiedAt: null,
    lastDocId: null,
    createdAt: '2026-12-01T00:00:00.000Z',
  };
  const origNow = Date.now;
  try {
    Date.now = () => 1765800000000;
    const after1 = applyResourceTimeLog([res], 'r1', 15, 'manual', '', '2026-12-15T10:00:00.000Z');
    const [after2] = applyResourceTimeLog(after1, 'r1', 15, 'manual', '', '2026-12-15T10:00:00.000Z');
    assert.notEqual(
      after2.timeLogs[0].id,
      after2.timeLogs[1].id,
      `Duplicate timeLog IDs generated in same millisecond: "${after2.timeLogs[0].id}"`
    );
  } finally {
    Date.now = origNow;
  }
});

// ---------------------------------------------------------------------------
// 11. Mixed Timezone Offset Sorting (src/lib/masteryEngine.ts:913)
// ---------------------------------------------------------------------------

test('latestLogTimestamp compares actual instants across mixed timezone offsets', () => {
  // 2026-12-15T11:00:00+05:00 === 2026-12-15T06:00:00Z (EARLIER)
  // 2026-12-15T10:00:00Z      === 2026-12-15T10:00:00Z (LATER by 4 hours!)
  const logs = [
    { id: '1', timestamp: '2026-12-15T11:00:00+05:00', durationMinutes: 15, source: 'manual' as const },
    { id: '2', timestamp: '2026-12-15T10:00:00Z', durationMinutes: 15, source: 'manual' as const },
  ];
  assert.equal(
    latestLogTimestamp(logs),
    '2026-12-15T10:00:00Z',
    `Lexicographic comparison picked the earlier instant "${latestLogTimestamp(logs)}"`
  );
});

// ---------------------------------------------------------------------------
// 12. Formatting Edge Cases: NaN, Infinity, Negative Numbers
// ---------------------------------------------------------------------------

test('formatClockHMS handles NaN and Infinity without rendering "NaN:NaN:NaN"', () => {
  assert.equal(formatClockHMS(Number.NaN), '00:00:00', `Got "${formatClockHMS(Number.NaN)}"`);
  assert.equal(formatClockHMS(Number.POSITIVE_INFINITY), '00:00:00', `Got "${formatClockHMS(Number.POSITIVE_INFINITY)}"`);
});

test('formatFileSize handles negative and NaN byte counts safely', () => {
  assert.ok(!formatFileSize(-5).includes('-'), `Got negative size "${formatFileSize(-5)}"`);
  assert.ok(!formatFileSize(Number.NaN).includes('NaN'), `Got NaN size "${formatFileSize(Number.NaN)}"`);
});

// ---------------------------------------------------------------------------
// 13. Markdown Export Table Corruption on Multi-line Notes & Special Link Chars
// ---------------------------------------------------------------------------

test('exportResourceToMarkdown escapes newlines in session notes so Markdown table rows stay intact', () => {
  const res: ResourceNodeRecord = {
    id: 'r1',
    tabId: 't1',
    skillId: 'sk1',
    subjectId: null,
    name: 'History',
    status: 'in_progress',
    timeSpentMinutes: 20,
    timeLogs: [
      {
        id: 'l1',
        timestamp: '2026-12-15T10:00:00.000Z',
        durationMinutes: 20,
        source: 'manual',
        note: 'Line 1\nLine 2 | pipe',
      },
    ],
    links: [{ id: 'k1', title: 'Notes [v1]', url: 'https://example.com/a(1)', kind: 'docs' }],
    referenceNotes: '',
    lastStudiedAt: '2026-12-15T10:00:00.000Z',
    lastDocId: null,
    createdAt: '2026-12-15T00:00:00.000Z',
  };
  const md = exportResourceToMarkdown(res, 'History', null);
  const tableRowLine = md.split('\n').find((line) => line.startsWith('| 2026-12-15'));
  assert.ok(tableRowLine && tableRowLine.endsWith('|'), `Multiline note broke Markdown table row: ${JSON.stringify(tableRowLine)}`);
});

// ---------------------------------------------------------------------------
// 14. Window Close Drops In-Flight Async Workspace Save (src/lib/workspaceStorage.ts:122-183)
// ---------------------------------------------------------------------------

test('flushWorkspaceSave writes synchronously when an async saveWorkspace IPC is still in flight', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let resolveAsync!: () => void;
  let syncCalls = 0;
  let asyncStarted = false;

  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    dispatchEvent: () => true,
    lamca: {
      isDesktop: true,
      loadWorkspace: () => null,
      quarantineWorkspace: () => null,
      saveWorkspace: () => {
        asyncStarted = true;
        return new Promise<void>((res) => {
          resolveAsync = res;
        });
      },
      saveWorkspaceSync: () => {
        syncCalls += 1;
      },
      loadSettings: () => null,
      saveSettingsSync: () => {},
      listPdfs: async () => [],
      savePdf: async () => {},
      readPdf: async () => null,
      readPdfText: async () => [],
      deletePdf: async () => {},
      trashPdf: async () => {},
      restorePdf: async () => {},
      setAsidePdfs: async () => {},
      showDataFolder: async () => {},
      onMenuCommand: () => () => {},
    },
  };

  try {
    const ws: WorkspaceData = createBlankWorkspace();
    scheduleWorkspaceSave(ws);
    t.mock.timers.tick(500);
    assert.equal(asyncStarted, true, 'async saveWorkspace should be in flight');

    // User closes the desktop window BEFORE the async IPC completes!
    flushWorkspaceSave();
    assert.equal(
      syncCalls,
      1,
      'flushWorkspaceSave skipped saveWorkspaceSync even though the latest save was still in-flight asynchronously!'
    );
    resolveAsync();
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});

// ---------------------------------------------------------------------------
// 15. Backward System Clock Jump in Study Timer (src/lib/timer.ts:20-38)
// ---------------------------------------------------------------------------

test('pauseIfUnseen handles backward system clock jumps (nowMs < lastSeenMs) cleanly', () => {
  const futureMs = 1_800_000_000_000;
  const pastMs = futureMs - 600_000; // clock jumped back 10 minutes
  const session: ActiveTimerSession = {
    resourceId: 'r1',
    tabId: 't1',
    mode: 'stopwatch',
    presetMinutes: 25,
    accumulatedSeconds: 120,
    runningSinceMs: futureMs - 60_000,
    scratchpad: '',
    expanded: false,
    notesRevealed: false,
    startedAtIso: new Date(futureMs - 60_000).toISOString(),
    lastSeenMs: futureMs,
  };
  const checked = pauseIfUnseen(session, pastMs);
  // Either runningSinceMs/lastSeenMs should be clamped to pastMs or session paused so timer doesn't freeze for 10 mins
  assert.ok(
    (checked.lastSeenMs ?? 0) <= pastMs && (checked.runningSinceMs === null || checked.runningSinceMs <= pastMs),
    `After backward clock jump, timer kept future timestamps (lastSeenMs=${checked.lastSeenMs}, runningSinceMs=${checked.runningSinceMs} > now=${pastMs})`
  );
});

// ---------------------------------------------------------------------------
// 16. PDF Page Turn Re-Writes Entire Binary & Races Out-of-Order (src/lib/pdfStorage.ts:49-67)
// ---------------------------------------------------------------------------

test('updateResourceDocumentProgress is importable under node --test and avoids out-of-order page overwrite races', async () => {
  const { updateResourceDocumentProgress } = await import('./pdfStorage.ts');
  const savedRecords: ResourcePdfIndexRecord[] = [];
  let savePdfCalls = 0;
  let readPdfCalls = 0;

  const baseDoc: ResourcePdfIndexRecord = {
    id: 'pdf-big',
    tabId: 't1',
    resourceId: 'r1',
    resource: 'Textbook',
    fileName: 'textbook.pdf',
    sizeBytes: 10_000_000,
    pageCount: 50,
    searchablePageCount: 50,
    uploadedAt: '2026-12-14T00:00:00.000Z',
    lastPageNumber: 1,
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  let readCallIndex = 0;
  (globalThis as { window?: unknown }).window = {
    lamca: {
      isDesktop: true,
      readPdf: async () => {
        readPdfCalls += 1;
        const myIndex = ++readCallIndex;
        // Simulate page 2 read finishing SLOWER than page 3 read (classic concurrent race)
        await new Promise((r) => setTimeout(r, myIndex === 1 ? 40 : 5));
        return new Uint8Array([0x25, 0x50, 0x44, 0x46]);
      },
      savePdf: async (rec: ResourcePdfIndexRecord) => {
        savePdfCalls += 1;
        savedRecords.push(rec);
      },
    },
  };

  try {
    // Student rapidly clicks Next Page: p.2 then p.3
    await Promise.all([
      updateResourceDocumentProgress(baseDoc, 2),
      updateResourceDocumentProgress(baseDoc, 3),
    ]);
    const finalRecord = savedRecords[savedRecords.length - 1];
    assert.equal(
      finalRecord?.lastPageNumber,
      3,
      `Concurrent page turns raced out-of-order: final persisted page was ${finalRecord?.lastPageNumber} instead of 3 (readPdfCalls=${readPdfCalls}, savePdfCalls=${savePdfCalls})`
    );
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});
