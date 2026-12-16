import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMapPack,
  mapPackFileName,
  materializeMapPack,
  MAP_PACK_FORMAT,
  readMapPack,
  uniqueMapName,
} from './mapPack.ts';
import type { WorkspaceData } from '../types/lamca.ts';

function sampleWorkspace(): WorkspaceData {
  const base = {
    timeSpentMinutes: 0,
    timeLogs: [],
    lastStudiedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  return {
    schemaVersion: 5,
    tabs: [
      { id: 't1', name: 'Physics basics', createdAt: '' },
      { id: 't2', name: 'Other map', createdAt: '' },
    ],
    activeTabId: 't1',
    skills: [
      { id: 'sk-phys', tabId: 't1', name: 'Physics', createdAt: '' },
      { id: 'sk-math', tabId: 't1', name: 'Math', createdAt: '' },
      { id: 'sk-other', tabId: 't2', name: 'Elsewhere', createdAt: '' },
    ],
    subjects: [
      { id: 'sub-alg', tabId: 't1', skillId: 'sk-math', name: 'Algebra', createdAt: '' },
      { id: 'sub-mech', tabId: 't1', skillId: 'sk-phys', name: 'Mechanics', createdAt: '' },
      { id: 'sub-x', tabId: 't2', skillId: 'sk-other', name: 'Hidden', createdAt: '' },
    ],
    resources: [
      {
        ...base,
        id: 'res-alg',
        tabId: 't1',
        skillId: 'sk-math',
        subjectId: 'sub-alg',
        name: 'Algebra book',
        status: 'completed',
        timeSpentMinutes: 540,
        timeLogs: [
          { id: 'l1', timestamp: '2026-12-01T10:00:00.000Z', durationMinutes: 540, source: 'timer', effort: 'deep' },
        ],
        lastStudiedAt: '2026-12-01T10:00:00.000Z',
        links: [{ id: 'k1', title: 'Course', url: 'https://example.com/algebra', kind: 'other' }],
        referenceNotes: 'Key algebra notes',
      },
      {
        ...base,
        id: 'res-mech',
        tabId: 't1',
        skillId: 'sk-phys',
        subjectId: 'sub-mech',
        name: 'Mechanics lectures',
        status: 'in_progress',
        links: [],
        referenceNotes: '',
      },
      {
        ...base,
        id: 'res-x',
        tabId: 't2',
        skillId: 'sk-other',
        subjectId: 'sub-x',
        name: 'Not in the pack',
        status: 'not_started',
        links: [],
        referenceNotes: '',
      },
    ],
    learnFirstLinks: [
      { id: 'lf1', tabId: 't1', firstId: 'subject:sub-alg', thenId: 'skill:sk-phys', createdAt: '' },
    ],
    boardDocs: [
      {
        id: 'bd1',
        tabId: 't1',
        resourceId: null,
        title: 'Formula Sheet',
        url: 'https://example.com/formulas',
        kind: 'docs',
        createdAt: '',
      },
    ],
    docLinks: [
      {
        id: 'dl1',
        tabId: 't1',
        fromId: 'doc:bd1',
        toId: 'ext:res-alg:k1',
        label: 'chapter 1',
        createdAt: '',
      },
    ],
    docBoardPositions: {
      'doc:bd1': { x: 100, y: 120 },
    },
  };
}

function idMaker() {
  let n = 0;
  return (prefix: string) => `${prefix}-new-${(n += 1)}`;
}

test('a shared map packs topics, notes, doc links, and embedded PDFs, but never study history', () => {
  const sampleBytes = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52]); // %PDF-1.4
  const pack = buildMapPack(
    sampleWorkspace(),
    't1',
    {
      pdfs: [
        {
          record: {
            id: 'pdf-orig',
            tabId: 't1',
            resourceId: 'res-alg',
            resource: 'Algebra book',
            fileName: 'algebra.pdf',
            sizeBytes: sampleBytes.length,
            pageCount: 2,
            searchablePageCount: 2,
            uploadedAt: '2026-12-01T00:00:00.000Z',
            lastPageNumber: 2,
          },
          data: sampleBytes,
          pages: [{ pageNumber: 1, text: 'Linear equations' }],
        },
      ],
    },
    '2026-12-14T00:00:00.000Z'
  );

  assert.equal(pack.format, MAP_PACK_FORMAT);
  assert.equal(pack.formatVersion, 3);
  assert.equal(pack.name, 'Physics basics');
  assert.deepEqual(pack.skills, [
    { id: 'skill-1', name: 'Math' },
    { id: 'skill-2', name: 'Physics' },
  ]);
  assert.equal(pack.resources[0].notes, 'Key algebra notes');
  assert.equal(pack.boardDocs?.length, 1);
  assert.equal(pack.docLinks?.length, 1);
  assert.equal(pack.pdfs?.length, 1);
  assert.equal(pack.pdfs?.[0].fileName, 'algebra.pdf');

  const text = JSON.stringify(pack);
  for (const privateBit of ['540', 'completed', 'in_progress', 'timeLogs', '2026-12-01', 'Not in the pack', 'lastPageNumber']) {
    assert.equal(text.includes(privateBit), false, `shared map must not contain ${privateBit}`);
  }
});

test('importing a shared map restores notes, doc links, positions, and PDFs cleanly with zero progress', () => {
  const sampleBytes = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52]);
  const pack = JSON.parse(
    JSON.stringify(
      buildMapPack(sampleWorkspace(), 't1', {
        pdfs: [
          {
            record: {
              id: 'pdf-orig',
              tabId: 't1',
              resourceId: 'res-alg',
              resource: 'Algebra book',
              fileName: 'algebra.pdf',
              sizeBytes: sampleBytes.length,
              pageCount: 1,
              searchablePageCount: 1,
              uploadedAt: '2026-12-01T00:00:00.000Z',
            },
            data: sampleBytes,
            pages: [{ pageNumber: 1, text: 'Matrices' }],
          },
        ],
      })
    )
  );
  const read = readMapPack(pack);
  assert.ok(read.ok);
  if (!read.ok) return;
  assert.equal(read.skipped, 0);

  const made = materializeMapPack(read.pack, {
    makeId: idMaker(),
    takenMapNames: ['Physics basics'],
    nowIso: '2026-12-14T00:00:00.000Z',
  });
  assert.equal(made.tab.name, 'Physics basics (2)');
  const book = made.resources.find((r) => r.name === 'Algebra book')!;
  assert.equal(book.status, 'not_started');
  assert.equal(book.timeSpentMinutes, 0);
  assert.equal(book.referenceNotes, 'Key algebra notes');
  assert.equal(made.boardDocs.length, 1);
  assert.equal(made.docLinks.length, 1);
  assert.equal(made.docLinks[0].label, 'chapter 1');
  assert.equal(made.pdfsToRestore.length, 1);
  assert.equal(made.pdfsToRestore[0].resourceId, book.id);
  assert.equal(made.pdfsToRestore[0].pdfData.byteLength, sampleBytes.length);
  assert.equal(Object.keys(made.docBoardPositions).length, 1);
});

test('a shared map from someone else is validated before import and opens legacy v1 packs too', () => {
  assert.equal(readMapPack({ hello: 'world' }).ok, false);
  assert.equal(readMapPack(null).ok, false);
  const newer = readMapPack({ format: MAP_PACK_FORMAT, formatVersion: 9, skills: [], subjects: [], resources: [] });
  assert.match(!newer.ok ? newer.error : '', /newer version/);
  const empty = readMapPack({ format: MAP_PACK_FORMAT, formatVersion: 1, skills: [], subjects: [], resources: [] });
  assert.match(!empty.ok ? empty.error : '', /no Skills/);

  const read = readMapPack({
    format: MAP_PACK_FORMAT,
    formatVersion: 1,
    name: '  A   shared\nmap  ',
    skills: [{ id: 's', name: 'Skill' }, { id: 's', name: 'Same id' }, { name: 'No id' }],
    subjects: [
      { id: 'u', skillId: 's', name: 'Subject' },
      { id: 'orphan', skillId: 'missing', name: 'Orphan' },
    ],
    resources: [
      {
        id: 'r',
        subjectId: 'u',
        name: 'Resource',
        links: [
          { title: 'Fine', url: 'https://example.com' },
          { title: 'Script', url: 'javascript:alert(1)' },
          { title: 'File', url: 'file:///etc/passwd' },
        ],
        checklist: ['Ignored legacy item'],
        status: 'completed',
        timeSpentMinutes: 999,
      },
      { id: 'r2', subjectId: 'orphan', name: 'Under the orphan' },
    ],
    learnFirst: [
      { first: 'r', then: 'missing' },
      { first: 'u', then: 's' },
    ],
  });
  assert.ok(read.ok);
  if (!read.ok) return;
  assert.equal(read.pack.name, 'A shared map');
  assert.equal(read.pack.resources.length, 1);
  assert.equal(read.pack.resources[0].links.length, 1);
  assert.equal(read.pack.resources[0].links[0].url, 'https://example.com/');

  const made = materializeMapPack(read.pack, { makeId: idMaker(), takenMapNames: [] });
  assert.equal(made.resources[0].status, 'not_started');
  assert.equal(made.resources[0].timeSpentMinutes, 0);
  assert.equal(made.learnFirstLinks.length, 0);
  assert.equal(made.droppedLinks, 1);
});

test('shared map file names and duplicate names are tidy', () => {
  assert.equal(mapPackFileName('Physics: the basics!'), 'physics-the-basics.lamca-map.json');
  assert.equal(mapPackFileName('///'), 'study-map.lamca-map.json');
  assert.equal(mapPackFileName('Café Ünïcode'), 'café-ünïcode.lamca-map.json');
  assert.equal(uniqueMapName('Physics', ['physics', 'Physics (2)']), 'Physics (3)');
  assert.equal(uniqueMapName('New', ['Old']), 'New');
});
