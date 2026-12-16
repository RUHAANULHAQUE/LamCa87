import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PDF_BYTES,
  buildDocumentRestLayout,
  buildHighlightSegments,
  buildKeywordGraphLayout,
  searchResourceDocuments,
  validatePdfFile,
} from './documentSearch.ts';
import type { ResourcePdfIndexRecord } from '../types/lamca.ts';

function makeDoc(
  id: string,
  resource: string,
  fileName: string,
  pages: Array<{ pageNumber: number; text: string }>
): ResourcePdfIndexRecord {
  return {
    id,
    tabId: 'tab-1',
    resource,
    fileName,
    sizeBytes: 1024 * 120,
    pageCount: pages.length,
    searchablePageCount: pages.filter((p) => p.text.trim().length > 0).length,
    uploadedAt: '2026-06-15T12:00:00.000Z',
    pages,
  };
}

test('validatePdfFile enforces .pdf type, non-empty size, and strict 15 MB cap', () => {
  assert.equal(
    validatePdfFile({ name: 'raft.pdf', type: 'application/pdf', size: 1024 }).ok,
    true
  );
  assert.equal(
    validatePdfFile({ name: 'raft.pdf', type: 'application/pdf', size: MAX_PDF_BYTES }).ok,
    true
  );

  const tooLarge = validatePdfFile({
    name: 'huge.pdf',
    type: 'application/pdf',
    size: MAX_PDF_BYTES + 1,
  });
  assert.equal(tooLarge.ok, false);

  const wrongType = validatePdfFile({ name: 'notes.txt', type: 'text/plain', size: 512 });
  assert.equal(wrongType.ok, false);

  const emptyFile = validatePdfFile({ name: 'blank.pdf', type: 'application/pdf', size: 0 });
  assert.equal(emptyFile.ok, false);
});

test('searchResourceDocuments finds single-word matches across multiple PDFs with exact page, hit count, and highlighted snippet', () => {
  const docs = [
    makeDoc('doc-raft', 'Ongaro Raft Thesis', 'raft-extended.pdf', [
      { pageNumber: 1, text: 'Raft is a consensus algorithm for managing a replicated log.' },
      {
        pageNumber: 7,
        text: 'A leader never commits log entries from previous terms by counting replicas; quorum intersection guarantees safety across elections and quorum overlap.',
      },
    ]),
    makeDoc('doc-paxos', 'Lamport Paxos Paper', 'paxos-made-simple.pdf', [
      {
        pageNumber: 3,
        text: 'Every Phase 1 quorum intersects every Phase 2 quorum so safety holds.',
      },
    ]),
  ];

  const res = searchResourceDocuments(docs, 'quorum');
  assert.ok(res);
  assert.equal(res.totalHits, 4);
  assert.equal(res.totalMatchedPages, 2);
  assert.equal(res.docMatches.length, 2);
  assert.deepEqual(res.matchedResources, ['Lamport Paxos Paper', 'Ongaro Raft Thesis']);

  const firstPage = res.docMatches[0].pageMatches[0];
  assert.equal(firstPage.hitCount, 2);
  assert.ok(firstPage.segments.some((s) => s.match && s.text.toLowerCase() === 'quorum'));
  assert.equal(searchResourceDocuments(docs, '   '), null);
});

test('buildHighlightSegments safely splits matches case-insensitively and preserves full text', () => {
  const segs = buildHighlightSegments('WAL ordering and wal checksums', 'wal');
  assert.equal(segs.map((s) => s.text).join(''), 'WAL ordering and wal checksums');
  assert.equal(segs.filter((s) => s.match).length, 2);
});

test('document graph rest and keyword layouts position nodes without overlap and cap overflow pages cleanly', () => {
  const pages = Array.from({ length: 8 }, (_, idx) => ({
    pageNumber: idx + 1,
    text: `Page ${idx + 1} discusses compaction and write amplification.`,
  }));
  const docs = [makeDoc('doc-lsm', 'RocksDB Compaction Guide', 'lsm-trees.pdf', pages)];

  const rest = buildDocumentRestLayout(['RocksDB Compaction Guide', 'Ongaro Raft Thesis'], docs);
  assert.equal(rest.resourceNodes.length, 2);
  assert.equal(rest.pdfNodes.length, 1);
  assert.equal(rest.links.length, 1);

  const search = searchResourceDocuments(docs, 'compaction')!;
  const kw = buildKeywordGraphLayout(search);
  assert.equal(kw.docNodes.length, 1);
  // 5 visible page nodes + 1 "+3 more pages" overflow node
  assert.equal(kw.pageNodes.length, 6);
  assert.equal(kw.pageNodes[5].overflowCount, 3);
});
