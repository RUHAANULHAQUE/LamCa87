import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  BoardDocRecord,
  ResourceNodeRecord,
  ResourcePdfIndexRecord,
  SkillNodeRecord,
  SubjectNodeRecord,
} from '../types/lamca';
import { buildGraphTopology } from './masteryEngine.ts';
import { runGlobalSearch } from './globalSearch.ts';

describe('globalSearch', () => {
  const skills: SkillNodeRecord[] = [
    { id: 'sk-1', tabId: 'tab-1', name: 'Cell Biology', createdAt: '2026-01-01T00:00:00.000Z' },
  ];
  const subjects: SubjectNodeRecord[] = [
    {
      id: 'sub-1',
      tabId: 'tab-1',
      skillId: 'sk-1',
      name: 'Membranes',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ];
  const resources: ResourceNodeRecord[] = [
    {
      id: 'res-1',
      tabId: 'tab-1',
      skillId: 'sk-1',
      subjectId: 'sub-1',
      name: 'Lipid Bilayer',
      status: 'in_progress',
      timeSpentMinutes: 20,
      lastStudiedAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      timeLogs: [],
      referenceNotes: 'Amphipathic phospholipids spontaneously assemble into micelles and bilayers.',
      links: [
        {
          id: 'lnk-1',
          title: 'Khan Academy Membrane Video',
          url: 'https://www.khanacademy.org/science/biology',
          kind: 'video',
        },
      ],
    },
  ];
  const documents: ResourcePdfIndexRecord[] = [
    {
      id: 'pdf-1',
      tabId: 'tab-1',
      resourceId: 'res-1',
      resource: 'Lipid Bilayer',
      fileName: 'biology-lecture-notes.pdf',
      sizeBytes: 4096,
      pageCount: 2,
      searchablePageCount: 2,
      uploadedAt: '2026-01-01T00:00:00.000Z',
      pages: [
        { pageNumber: 1, text: 'Introduction to eukaryotic cells and organelles.' },
        { pageNumber: 2, text: 'Cholesterol regulates fluidity inside the amphipathic membrane.' },
      ],
    },
  ];
  const boardDocs: BoardDocRecord[] = [
    {
      id: 'bd-1',
      tabId: 'tab-1',
      resourceId: null,
      title: 'Fluid Mosaic Reference Sheet',
      url: 'https://example.org/fluid-mosaic',
      kind: 'article',
      note: 'Cholesterol diagram',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ];

  const topology = buildGraphTopology(skills, subjects, resources, 'tab-1');

  it('finds matching notebook notes and PDF page text simultaneously with snippets', () => {
    const results = runGlobalSearch({
      query: 'amphipathic',
      topology,
      skills,
      subjects,
      resources,
      documents,
      boardDocs,
    });

    const noteHit = results.find((r) => r.kind === 'note');
    const pdfPageHit = results.find((r) => r.kind === 'pdf_page');

    assert.ok(noteHit, 'Expected a notebook note hit');
    assert.equal(noteHit.resourceId, 'res-1');
    assert.ok(noteHit.segments?.some((s) => s.match && s.text.toLowerCase() === 'amphipathic'));

    assert.ok(pdfPageHit, 'Expected a PDF page full-text hit');
    assert.equal(pdfPageHit.pageNumber, 2);
    assert.equal(pdfPageHit.doc?.id, 'pdf-1');
  });

  it('finds map topics, PDF filenames, resource links, and board docs', () => {
    const topicHits = runGlobalSearch({
      query: 'Lipid',
      topology,
      skills,
      subjects,
      resources,
      documents,
      boardDocs,
    });
    assert.ok(topicHits.some((r) => r.kind === 'topic' && r.title === 'Lipid Bilayer'));

    const pdfNameHits = runGlobalSearch({
      query: 'lecture-notes',
      topology,
      skills,
      subjects,
      resources,
      documents,
      boardDocs,
    });
    assert.ok(pdfNameHits.some((r) => r.kind === 'pdf_doc' && r.doc?.id === 'pdf-1'));

    const linkHits = runGlobalSearch({
      query: 'Khan',
      topology,
      skills,
      subjects,
      resources,
      documents,
      boardDocs,
    });
    assert.ok(linkHits.some((r) => r.kind === 'link' && r.title.includes('Khan')));

    const boardHits = runGlobalSearch({
      query: 'Mosaic',
      topology,
      skills,
      subjects,
      resources,
      documents,
      boardDocs,
    });
    assert.ok(boardHits.some((r) => r.kind === 'link' && r.title.includes('Mosaic')));
  });
});
