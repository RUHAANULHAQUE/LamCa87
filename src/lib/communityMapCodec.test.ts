import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  bytesToBase64,
  MAP_PACK_FORMAT,
  MAP_PACK_VERSION,
  type MapPackFile,
} from './mapPack.ts';
import {
  chunkMapPackForFirestore,
  reassembleChunksToMapPack,
  stripUndefinedDeep,
} from './communityMapCodec.ts';

describe('communityMapCodec', () => {
  it('strips undefined values deeply for Firestore safety', () => {
    const cleaned = stripUndefinedDeep({
      a: 1,
      b: undefined,
      nested: { c: 'ok', d: undefined },
      list: [{ x: 1, y: undefined }],
    });
    assert.deepEqual(cleaned, {
      a: 1,
      nested: { c: 'ok' },
      list: [{ x: 1 }],
    });
  });

  it('chunks and reassembles a full MapPack with sketches and multi-part PDFs', () => {
    // Build a ~600 KB valid PDF byte buffer starting with %PDF-1.4 so base64 (~800 KB) spans 2 chunks
    const pdfBytes = new Uint8Array(600_000);
    const header = new TextEncoder().encode('%PDF-1.4\n%LamcaTest\n');
    pdfBytes.set(header, 0);
    pdfBytes.fill(0x41, header.length);
    const largeBase64 = bytesToBase64(pdfBytes);

    const pack: MapPackFile = {
      format: MAP_PACK_FORMAT,
      formatVersion: MAP_PACK_VERSION,
      name: 'Cell Biology Full Pack',
      exportedAt: '2026-03-10T10:00:00.000Z',
      skills: [{ id: 'sk-1', name: 'Cell Biology' }],
      subjects: [{ id: 'sub-1', skillId: 'sk-1', name: 'Metabolism' }],
      resources: [
        {
          id: 'res-1',
          skillId: 'sk-1',
          subjectId: 'sub-1',
          name: 'ATP Synthase',
          notes: 'Proton motive force across inner mitochondrial membrane.',
          sketches: [
            {
              id: 's1',
              tool: 'pen',
              color: 'blue',
              width: 3,
              points: [
                { x: 0.1, y: 0.2 },
                { x: 0.5, y: 0.6 },
              ],
            },
          ],
          links: [{ id: 'l1', title: 'Overview', url: 'https://example.org/atp' }],
        },
      ],
      learnFirst: [],
      boardDocs: [],
      docLinks: [],
      docBoardPositions: {},
      pdfs: [
        {
          id: 'pdf-1',
          resourceId: 'res-1',
          fileName: 'bio-notes.pdf',
          sizeBytes: pdfBytes.length,
          pageCount: 2,
          searchablePageCount: 2,
          dataBase64: largeBase64,
          pages: [
            { pageNumber: 1, text: 'Page one text' },
            { pageNumber: 2, text: 'Page two text' },
          ],
        },
      ],
    };

    const chunked = chunkMapPackForFirestore(pack);
    assert.equal(chunked.ok, true);
    if (!chunked.ok) return;

    const pdfParts = chunked.chunks.filter((c) => c.kind === 'pdf_part');
    assert.ok(pdfParts.length >= 2, 'Expected large base64 PDF to split into multiple chunks');

    // Shuffle chunks to verify index-order reassembly
    const shuffled = [...chunked.chunks].reverse();
    const reassembled = reassembleChunksToMapPack(shuffled);
    assert.equal(reassembled.ok, true);
    if (!reassembled.ok) return;

    assert.equal(reassembled.pack.name, 'Cell Biology Full Pack');
    assert.equal(reassembled.pack.resources.length, 1);
    assert.equal(reassembled.pack.resources[0].sketches?.length, 1);
    assert.equal(reassembled.pack.pdfs.length, 1);
    assert.equal(reassembled.pack.pdfs[0].fileName, 'bio-notes.pdf');
    assert.equal(reassembled.pack.pdfs[0].data.byteLength, pdfBytes.length);
    assert.equal(reassembled.pack.pdfs[0].pages.length, 2);
  });
});
