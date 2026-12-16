import {
  MAP_PACK_FORMAT,
  MAP_PACK_VERSION,
  readMapPack,
  type MapPackFile,
  type MapPackPdfEntry,
  type ParsedMapPack,
} from './mapPack.ts';

export type CommunityMapChunkKind = 'core' | 'resources' | 'pdf_part';

export interface EncodedMapChunk {
  index: number;
  kind: CommunityMapChunkKind;
  payload: Record<string, unknown>;
}

export const MAX_COMMUNITY_MAP_CHUNKS = 60;
export const MAX_COMMUNITY_MAP_BYTES = 8_500_000; // Strictly under 9 MB Firestore rule cap
const MAX_RESOURCES_PER_CHUNK = 20;
const MAX_RESOURCE_CHUNK_BYTES = 750_000; // Safely under 1 MB Firestore doc limit
const PDF_BASE64_SLICE_CHARS = 560_000; // Safely under 1 MB Firestore doc limit

/** Deeply strips undefined keys and undefined array elements because Firestore rejects undefined values. */
export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

/**
 * Splits a MapPackFile into typed native Firestore Map chunks (`core`, `resources`, `pdf_part`),
 * ensuring every chunk stays well under Firestore's 1 MB document size limit.
 */
export function chunkMapPackForFirestore(pack: MapPackFile): {
  ok: true;
  chunks: EncodedMapChunk[];
  totalBytes: number;
} | {
  ok: false;
  error: string;
} {
  const chunks: EncodedMapChunk[] = [];
  const encoder = new TextEncoder();

  const corePayload = stripUndefinedDeep({
    format: MAP_PACK_FORMAT,
    formatVersion: MAP_PACK_VERSION,
    name: pack.name,
    exportedAt: pack.exportedAt,
    skills: pack.skills,
    subjects: pack.subjects,
    learnFirst: pack.learnFirst,
    boardDocs: pack.boardDocs ?? [],
    docLinks: pack.docLinks ?? [],
    docBoardPositions: pack.docBoardPositions ?? {},
  });

  chunks.push({
    index: chunks.length,
    kind: 'core',
    payload: corePayload,
  });

  // Dynamically pack resources by byte budget so long-note maps stay safely under Firestore's 1 MB doc limit
  const resources = (pack.resources ?? []).filter((r) => r !== undefined);
  let batch: MapPackFile['resources'] = [];
  let batchBytes = 24;
  for (const rawRes of resources) {
    const cleanRes = stripUndefinedDeep(rawRes);
    const resBytes = encoder.encode(JSON.stringify(cleanRes)).length + 2;
    if (
      batch.length > 0 &&
      (batch.length >= MAX_RESOURCES_PER_CHUNK || batchBytes + resBytes > MAX_RESOURCE_CHUNK_BYTES)
    ) {
      chunks.push({
        index: chunks.length,
        kind: 'resources',
        payload: { items: batch },
      });
      batch = [];
      batchBytes = 24;
    }
    batch.push(cleanRes);
    batchBytes += resBytes;
  }
  if (batch.length > 0) {
    chunks.push({
      index: chunks.length,
      kind: 'resources',
      payload: { items: batch },
    });
  }

  // Split each PDF's base64 payload into slices <= 560 KB
  for (const pdf of pack.pdfs ?? []) {
    const b64 = pdf.dataBase64 || '';
    const partCount = Math.max(1, Math.ceil(b64.length / PDF_BASE64_SLICE_CHARS));
    for (let partIndex = 0; partIndex < partCount; partIndex += 1) {
      const slice = b64.slice(
        partIndex * PDF_BASE64_SLICE_CHARS,
        (partIndex + 1) * PDF_BASE64_SLICE_CHARS
      );
      const isFirst = partIndex === 0;
      chunks.push({
        index: chunks.length,
        kind: 'pdf_part',
        payload: stripUndefinedDeep({
          pdfId: pdf.id,
          partIndex,
          partCount,
          slice,
          ...(isFirst
            ? {
                meta: {
                  id: pdf.id,
                  resourceId: pdf.resourceId,
                  fileName: pdf.fileName,
                  sizeBytes: pdf.sizeBytes,
                  pageCount: pdf.pageCount,
                  searchablePageCount: pdf.searchablePageCount,
                  pages: pdf.pages ?? [],
                },
              }
            : {}),
        }),
      });
    }
  }

  if (chunks.length > MAX_COMMUNITY_MAP_CHUNKS) {
    return {
      ok: false,
      error:
        'This map has too many large PDFs for the online hub (max ~8.5 MB). Turn off "Include PDFs" to publish the map structure & notes online, or download a local .lamca-map.json file.',
    };
  }

  let totalBytes = 0;
  for (const chunk of chunks) {
    const chunkBytes = encoder.encode(JSON.stringify(chunk.payload)).length;
    if (chunkBytes > 920_000) {
      return {
        ok: false,
        error:
          'One section of this map exceeds the cloud document size limit. Try publishing without PDFs or export a local .lamca-map.json file.',
      };
    }
    totalBytes += chunkBytes;
  }

  if (totalBytes > MAX_COMMUNITY_MAP_BYTES) {
    return {
      ok: false,
      error:
        'This map exceeds the 8.5 MB online hub limit. Uncheck "Include PDFs" to publish online, or use local .lamca-map.json file export for huge PDF bundles.',
    };
  }

  return {
    ok: true,
    chunks,
    totalBytes: Math.max(1, totalBytes),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Reassembles downloaded Firestore chunks back into a validated ParsedMapPack.
 */
export function reassembleChunksToMapPack(
  chunks: EncodedMapChunk[],
  expectedChunkCount?: number
): { ok: true; pack: ParsedMapPack } | { ok: false; error: string } {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    return { ok: false, error: 'Community map has no downloadable chunks.' };
  }

  if (
    expectedChunkCount !== undefined &&
    (!Number.isInteger(expectedChunkCount) || expectedChunkCount < 1 || chunks.length !== expectedChunkCount)
  ) {
    return {
      ok: false,
      error: `Community map download is incomplete (received ${chunks.length} of ${expectedChunkCount} chunks).`,
    };
  }

  const seenChunkIndices = new Set<number>();
  for (const chunk of chunks) {
    if (!chunk || typeof chunk !== 'object' || !isPlainObject(chunk.payload)) {
      return { ok: false, error: 'Community map contains a corrupted chunk.' };
    }
    if (!Number.isInteger(chunk.index) || chunk.index < 0) {
      return { ok: false, error: 'Community map contains an invalid chunk index.' };
    }
    if (seenChunkIndices.has(chunk.index)) {
      return { ok: false, error: 'Community map contains duplicate chunk indices.' };
    }
    seenChunkIndices.add(chunk.index);
    if (chunk.kind !== 'core' && chunk.kind !== 'resources' && chunk.kind !== 'pdf_part') {
      return { ok: false, error: 'Community map contains an unrecognized chunk type.' };
    }
  }

  const ordered = [...chunks].sort((a, b) => a.index - b.index);
  if (expectedChunkCount !== undefined) {
    for (let i = 0; i < expectedChunkCount; i += 1) {
      if (ordered[i].index !== i) {
        return { ok: false, error: 'Community map is missing one or more required chunks.' };
      }
    }
  }

  const core = ordered.find((c) => c.kind === 'core');
  if (!core || !isPlainObject(core.payload)) {
    return { ok: false, error: 'Community map is missing its core structure.' };
  }

  const resources: MapPackFile['resources'] = [];
  for (const chunk of ordered) {
    if (chunk.kind !== 'resources') continue;
    if (!Array.isArray(chunk.payload.items)) {
      return { ok: false, error: 'Community map contains a malformed resource chunk.' };
    }
    resources.push(...(chunk.payload.items as MapPackFile['resources']));
  }

  const pdfPartsById = new Map<
    string,
    {
      meta?: Omit<MapPackPdfEntry, 'dataBase64'>;
      expectedPartCount: number;
      seenIndices: Set<number>;
      parts: Array<{ partIndex: number; slice: string }>;
    }
  >();

  for (const chunk of ordered) {
    if (chunk.kind !== 'pdf_part') continue;
    const pdfId = typeof chunk.payload.pdfId === 'string' ? chunk.payload.pdfId.trim() : '';
    const partIndex = chunk.payload.partIndex;
    const partCount = chunk.payload.partCount;
    const slice = chunk.payload.slice;
    if (
      !pdfId ||
      typeof partIndex !== 'number' ||
      !Number.isInteger(partIndex) ||
      partIndex < 0 ||
      typeof partCount !== 'number' ||
      !Number.isInteger(partCount) ||
      partCount < 1 ||
      partIndex >= partCount ||
      typeof slice !== 'string'
    ) {
      return { ok: false, error: 'Community map contains a malformed PDF chunk.' };
    }

    const bucket = pdfPartsById.get(pdfId) ?? {
      expectedPartCount: partCount,
      seenIndices: new Set<number>(),
      parts: [],
    };
    if (bucket.expectedPartCount !== partCount) {
      return { ok: false, error: 'Community map PDF chunks report conflicting part counts.' };
    }
    if (bucket.seenIndices.has(partIndex)) {
      return { ok: false, error: 'Community map contains duplicate PDF chunks.' };
    }
    bucket.seenIndices.add(partIndex);

    if (chunk.payload.meta !== undefined) {
      if (!isPlainObject(chunk.payload.meta)) {
        return { ok: false, error: 'Community map contains malformed PDF metadata.' };
      }
      bucket.meta = chunk.payload.meta as unknown as Omit<MapPackPdfEntry, 'dataBase64'>;
    }
    bucket.parts.push({ partIndex, slice });
    pdfPartsById.set(pdfId, bucket);
  }

  const pdfs: MapPackPdfEntry[] = [];
  for (const bucket of pdfPartsById.values()) {
    if (!bucket.meta) {
      return { ok: false, error: 'Community map PDF is missing its header chunk.' };
    }
    if (bucket.parts.length !== bucket.expectedPartCount) {
      return {
        ok: false,
        error: `Community map PDF is incomplete (received ${bucket.parts.length} of ${bucket.expectedPartCount} parts).`,
      };
    }
    bucket.parts.sort((a, b) => a.partIndex - b.partIndex);
    for (let i = 0; i < bucket.expectedPartCount; i += 1) {
      if (bucket.parts[i].partIndex !== i) {
        return { ok: false, error: 'Community map PDF is missing a required chunk.' };
      }
    }
    const dataBase64 = bucket.parts.map((p) => p.slice).join('');
    pdfs.push({
      ...bucket.meta,
      dataBase64,
    });
  }

  const reconstructed: MapPackFile = {
    format: MAP_PACK_FORMAT,
    formatVersion: Number(core.payload.formatVersion ?? MAP_PACK_VERSION),
    name: String(core.payload.name ?? 'Shared Map'),
    exportedAt: String(core.payload.exportedAt ?? new Date().toISOString()),
    skills: Array.isArray(core.payload.skills)
      ? (core.payload.skills as MapPackFile['skills'])
      : [],
    subjects: Array.isArray(core.payload.subjects)
      ? (core.payload.subjects as MapPackFile['subjects'])
      : [],
    resources,
    learnFirst: Array.isArray(core.payload.learnFirst)
      ? (core.payload.learnFirst as MapPackFile['learnFirst'])
      : [],
    boardDocs: Array.isArray(core.payload.boardDocs)
      ? (core.payload.boardDocs as MapPackFile['boardDocs'])
      : [],
    docLinks: Array.isArray(core.payload.docLinks)
      ? (core.payload.docLinks as MapPackFile['docLinks'])
      : [],
    docBoardPositions: isPlainObject(core.payload.docBoardPositions)
      ? (core.payload.docBoardPositions as MapPackFile['docBoardPositions'])
      : {},
    pdfs,
  };

  const parsed = readMapPack(reconstructed);
  if (!parsed.ok) {
    return { ok: false, error: parsed.error };
  }
  return { ok: true, pack: parsed.pack };
}
