import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import type { ResourcePdfIndexRecord, WorkspaceData } from '../types/lamca.ts';
import type { LamcaDesktopApi } from './desktop.ts';
import {
  reassignResourceDocument,
  updateResourceDocumentProgress,
} from './pdfStorage.ts';
import {
  flushWorkspaceSave,
  onSaveProblemChange,
  readStoredWorkspaceStatus,
  scheduleWorkspaceSave,
} from './workspaceStorage.ts';
import { getSettings } from './settings.ts';
import { buildMapPack, materializeMapPack, readMapPack } from './mapPack.ts';
import { chunkMapPackForFirestore, reassembleChunksToMapPack } from './communityMapCodec.ts';

const ROOT = path.resolve(process.cwd());

const originalWindow = (globalThis as { window?: unknown }).window;
const originalLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
let unsubscribeSaveProblem: (() => void) | null = null;

afterEach(() => {
  unsubscribeSaveProblem?.();
  unsubscribeSaveProblem = null;
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
  if (originalLocalStorage === undefined) {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  } else {
    (globalThis as { localStorage?: unknown }).localStorage = originalLocalStorage;
  }
});

function installMockDesktopBridge(overrides: Partial<LamcaDesktopApi>): void {
  const base: LamcaDesktopApi = {
    isDesktop: true,
    loadWorkspace: () => null,
    saveWorkspace: async () => {},
    saveWorkspaceSync: () => {},
    quarantineWorkspace: () => null,
    loadSettings: () => null,
    saveSettingsSync: () => {},
    listPdfs: async () => [],
    savePdf: async () => {},
    updatePdfMeta: async () => {},
    readPdf: async () => null,
    readPdfText: async () => [],
    deletePdf: async () => {},
    trashPdf: async () => {},
    restorePdf: async () => {},
    setAsidePdfs: async () => {},
    showDataFolder: async () => {},
    onMenuCommand: () => () => {},
    ...overrides,
  };
  (globalThis as { window?: unknown }).window = {
    lamca: base,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };
}

function makePdfIndex(overrides: Partial<ResourcePdfIndexRecord> = {}): ResourcePdfIndexRecord {
  return {
    id: 'pdf-race-1',
    tabId: 'tab-1',
    resourceId: 'res-old',
    resource: 'Old Topic',
    fileName: 'lecture.pdf',
    pageCount: 20,
    searchablePageCount: 20,
    sizeBytes: 2048,
    uploadedAt: '2026-12-01T10:00:00.000Z',
    lastPageNumber: 1,
    ...overrides,
  };
}

function makeMinimalWorkspace(): WorkspaceData {
  return {
    schemaVersion: 5,
    activeTabId: 'tab-1',
    tabs: [{ id: 'tab-1', name: 'Biology', createdAt: '2026-12-01T10:00:00.000Z' }],
    skills: [{ id: 'sk-1', tabId: 'tab-1', name: 'Cell Bio', createdAt: '2026-12-01T10:00:00.000Z' }],
    subjects: [],
    resources: [
      {
        id: 'res-1',
        tabId: 'tab-1',
        skillId: 'sk-1',
        subjectId: null,
        name: 'Mitosis',
        status: 'in_progress',
        timeSpentMinutes: 25,
        timeLogs: [],
        links: [],
        referenceNotes: 'Prophase, metaphase, anaphase, telophase',
        referenceSketches: [
          {
            id: 'st-1',
            tool: 'pen',
            color: 'blue',
            width: 4,
            points: [
              { x: 0.1, y: 0.2 },
              { x: 0.8, y: 0.7 },
            ],
          },
        ],
        lastStudiedAt: '2026-12-10T10:00:00.000Z',
        lastDocId: null,
        createdAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    learnFirstLinks: [],
    docLinks: [],
    boardDocs: [],
    docBoardPositions: {},
  };
}

describe('Adversarial Audit — Web Cross-Layer Integration Tests', () => {
  it('[AUDIT-I01] pdfStorage preserves reassigned resourceId when a queued page-progress update finishes after reassign', async () => {
    const persisted = new Map<string, ResourcePdfIndexRecord>();
    const initial = makePdfIndex();
    persisted.set(initial.id, initial);

    installMockDesktopBridge({
      listPdfs: async () => [...persisted.values()],
      updatePdfMeta: async (record: ResourcePdfIndexRecord) => {
        persisted.set(record.id, { ...record });
      },
    });

    const reassignPromise = reassignResourceDocument(initial, {
      resourceId: 'res-new',
      resourceName: 'New Topic',
      tabId: 'tab-2',
    });
    const staleProgressPromise = updateResourceDocumentProgress(initial, 9);

    await Promise.all([reassignPromise, staleProgressPromise]);
    const finalStored = persisted.get(initial.id)!;

    assert.equal(
      finalStored.resourceId,
      'res-new',
      `Stale page progress overwrote reassigned resourceId back to "${finalStored.resourceId}"`
    );
    assert.equal(
      finalStored.tabId,
      'tab-2',
      `Stale page progress overwrote reassigned tabId back to "${finalStored.tabId}"`
    );
    assert.equal(finalStored.lastPageNumber, 9);
  });

  it('[AUDIT-I02] pdfStorage does not resurrect a trashed/deleted PDF when a delayed page-progress write runs', async () => {
    const binaries = new Map<string, Uint8Array>();
    const metas = new Map<string, ResourcePdfIndexRecord>();
    const initial = makePdfIndex({ id: 'pdf-zombie' });
    binaries.set(initial.id, new Uint8Array([37, 80, 68, 70]));
    metas.set(initial.id, initial);

    installMockDesktopBridge({
      listPdfs: async () => [...metas.values()],
      readPdf: async (id: string) => binaries.get(id) ?? null,
      updatePdfMeta: async (record: ResourcePdfIndexRecord) => {
        metas.set(record.id, { ...record });
      },
      trashPdf: async (id: string) => {
        binaries.delete(id);
        metas.delete(id);
      },
    });

    binaries.delete(initial.id);
    metas.delete(initial.id);
    await updateResourceDocumentProgress(initial, 5);

    assert.equal(
      metas.has(initial.id),
      false,
      'updateResourceDocumentProgress resurrected a zombie metadata record for a deleted PDF'
    );
  });

  it('[AUDIT-I03] workspaceStorage reports synchronous flush failures and distinguishes localStorage SecurityError from missing', () => {
    const reportedProblems: Array<string | null> = [];
    unsubscribeSaveProblem = onSaveProblemChange((problem) => reportedProblems.push(problem));

    installMockDesktopBridge({
      saveWorkspaceSync: () => {
        throw new Error('QuotaExceededError: storage full');
      },
    });

    scheduleWorkspaceSave(makeMinimalWorkspace());
    flushWorkspaceSave();

    assert.equal(
      reportedProblems.some((p) => typeof p === 'string' && p.length > 0),
      true,
      'flushWorkspaceSave swallowed synchronous save failure without notifying save-problem listener'
    );

    // Browser mode with blocked localStorage (Safari Private / sandboxed iframe SecurityError)
    const throwingStorage = {
      getItem: () => {
        throw new DOMException('Blocked', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('Blocked', 'SecurityError');
      },
      removeItem: () => {
        throw new DOMException('Blocked', 'SecurityError');
      },
    };
    (globalThis as { localStorage?: unknown }).localStorage = throwingStorage;
    (globalThis as { window?: unknown }).window = { localStorage: throwingStorage };

    const status = readStoredWorkspaceStatus();
    assert.equal(
      status.kind,
      'locked',
      `Blocked localStorage SecurityError was misclassified as "${status.kind}" instead of "locked"`
    );
  });

  it('[AUDIT-I04] settings migration preserves legacy localStorage keys if writing consolidated settings fails', () => {
    const store = new Map<string, string>([
      ['lamca.theme.v1', 'sketchbook'],
      ['lamca.hideTimerClock.v1', '1'],
    ]);
    const quotaStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (k === 'lamca.settings.v1') {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    (globalThis as { localStorage?: unknown }).localStorage = quotaStorage;
    (globalThis as { window?: unknown }).window = { localStorage: quotaStorage };

    getSettings();

    assert.equal(
      store.get('lamca.theme.v1'),
      'sketchbook',
      'Legacy setting key was deleted even though consolidated settings write failed!'
    );
  });

  it('[AUDIT-I05] Cross-layer MapPack -> CommunityMapCodec -> materializeMapPack preserves sketches & fails on chunk drop', () => {
    const ws = makeMinimalWorkspace();
    const pack = buildMapPack(ws, 'tab-1', {
      pdfs: [
        {
          record: makePdfIndex({
            id: 'pdf-1',
            resourceId: 'res-1',
            resource: 'Mitosis',
            pageCount: 2,
          }),
          data: new Uint8Array(465_000).fill(65),
          pages: [
            { pageNumber: 1, text: 'Prophase' },
            { pageNumber: 2, text: 'Telophase' },
          ],
        },
      ],
    });

    const encoded = chunkMapPackForFirestore(pack);
    assert.equal(encoded.ok, true);
    if (!encoded.ok) return;

    const full = reassembleChunksToMapPack(encoded.chunks);
    assert.equal(full.ok, true);
    if (full.ok) {
      let n = 0;
      const materialized = materializeMapPack(full.pack, {
        makeId: (prefix: string) => `${prefix}-${(n += 1)}`,
        takenMapNames: [],
      });
      assert.equal(materialized.resources[0].referenceSketches?.length, 1);
    }

    // Drop one PDF chunk in transit: must reject instead of silently importing a truncated PDF
    const dropped = reassembleChunksToMapPack(encoded.chunks.slice(0, -1));
    assert.equal(
      dropped.ok,
      false,
      'Incomplete Community Hub download must fail instead of importing a truncated PDF'
    );
  });

  it('[AUDIT-I06] Cross-component workflow contracts (boardDoc kind, PDF delete undo, stopwatch->countdown)', () => {
    const storeSrc = fs.readFileSync(path.join(ROOT, 'src/hooks/useWorkspaceStore.ts'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    const timerHookSrc = fs.readFileSync(path.join(ROOT, 'src/hooks/useStudyTimer.ts'), 'utf8');

    const addBoardDocBlock = storeSrc.match(/const addBoardDoc = useCallback\([\s\S]*?return doc;\s*\},\s*\[commit\]\s*\);/);
    assert.ok(addBoardDocBlock, 'Expected addBoardDoc implementation');
    assert.equal(
      /kind:\s*input\.kind\s*\?\?\s*inferLinkKind/.test(addBoardDocBlock[0]),
      true,
      'addBoardDoc ignores user-selected kind dropdown and overwrites it with inferLinkKind(url)'
    );

    const deletePdfBlock = appSrc.match(/const handleDeletePdf = useCallback\([\s\S]*?\n  \);/);
    assert.ok(deletePdfBlock, 'Expected handleDeletePdf implementation');
    assert.equal(
      /store\.cleanupPdfReferences\([\s\S]*?undo:\s*\(\)\s*=>\s*untrashDocument/.test(deletePdfBlock[0]),
      true,
      'handleDeletePdf must bundle PDF undo/redo effects with store.cleanupPdfReferences in a single undo entry'
    );

    const setModeBlock = timerHookSrc.match(/const setModeAndPreset = useCallback\([\s\S]*?\},\s*\[\]\s*\);/);
    assert.ok(setModeBlock, 'Expected setModeAndPreset implementation');
    assert.equal(
      /mode === 'countdown' && nextElapsed >= nextPreset \* 60/.test(setModeBlock[0]),
      true,
      'useStudyTimer.setModeAndPreset must block switching a >25m stopwatch to 25m countdown so studied time is preserved'
    );
  });
});
