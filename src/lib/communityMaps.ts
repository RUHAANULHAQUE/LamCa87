import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import type { MapPackFile, ParsedMapPack } from './mapPack';
import {
  chunkMapPackForFirestore,
  reassembleChunksToMapPack,
  type CommunityMapChunkKind,
  type EncodedMapChunk,
} from './communityMapCodec';

export interface CommunityMapListing {
  id: string;
  title: string;
  description: string;
  tags: string[];
  authorUid: string;
  authorName: string;
  tabName: string;
  visibility: 'public';
  skillCount: number;
  subjectCount: number;
  resourceCount: number;
  pdfCount: number;
  hasPdfs: boolean;
  chunkCount: number;
  totalBytes: number;
  downloadCount: number;
  createdAtMs: number;
}

function sanitizeAuthorName(user: User): string {
  const raw = (user.displayName || '').trim();
  if (raw && !raw.includes('@')) {
    return raw.slice(0, 80);
  }
  if (user.email) {
    const handle = user.email.split('@')[0]?.trim();
    if (handle) return handle.slice(0, 80);
  }
  return 'Lamca Student';
}

function parseTags(rawTags: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawTags) {
    const cleaned = raw.trim().replace(/^#/, '').slice(0, 40);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= 8) break;
  }
  return out;
}

function timestampToMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: unknown }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

/** Formats Firestore / Auth errors into clean user-facing text without exposing raw JSON, emails, or UIDs. */
export function formatCommunityHubError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as { error?: unknown; operationType?: unknown };
    if (parsed && typeof parsed === 'object' && typeof parsed.error === 'string') {
      const inner = parsed.error;
      if (/permission|insufficient/i.test(inner)) {
        return 'Permission denied. Please sign in with a verified Google account and try again.';
      }
      if (/offline|network|unavailable/i.test(inner)) {
        return 'Could not reach the Community Maps Hub. Check your connection and try again.';
      }
      if (/quota/i.test(inner)) {
        return 'The Community Maps Hub reached its daily quota limit. Please try again later.';
      }
      return fallback;
    }
  } catch {
    // Plain non-JSON error message
  }
  if (/popup-closed-by-user/i.test(raw)) {
    return 'Google sign-in was cancelled.';
  }
  if (/popup-blocked/i.test(raw)) {
    return 'Your browser blocked the Google sign-in popup. Please allow popups and try again.';
  }
  if (/offline|network|unavailable/i.test(raw)) {
    return 'Could not reach the Community Maps Hub. Check your connection and try again.';
  }
  // Never leak raw email addresses or JSON blobs in alerts
  if (raw.includes('@') || (raw.startsWith('{') && raw.endsWith('}'))) {
    return fallback;
  }
  return raw;
}

/** Lists public community maps from Firestore (newest first). */
export async function listCommunityMaps(maxItems: number = 40): Promise<CommunityMapListing[]> {
  const path = 'communityMaps';
  const safeLimit = Math.max(1, Math.min(100, maxItems));
  try {
    let snap;
    try {
      const orderedQuery = query(
        collection(db, 'communityMaps'),
        where('visibility', '==', 'public'),
        orderBy('createdAt', 'desc'),
        limit(safeLimit)
      );
      snap = await getDocs(orderedQuery);
    } catch (orderedErr) {
      const msg = orderedErr instanceof Error ? orderedErr.message : String(orderedErr);
      if (/index|failed-precondition/i.test(msg)) {
        const fallbackQuery = query(
          collection(db, 'communityMaps'),
          where('visibility', '==', 'public'),
          limit(safeLimit)
        );
        snap = await getDocs(fallbackQuery);
      } else {
        throw orderedErr;
      }
    }
    const items: CommunityMapListing[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: String(data.title ?? 'Untitled Map'),
        description: String(data.description ?? ''),
        tags: Array.isArray(data.tags) ? data.tags.map((t) => String(t)) : [],
        authorUid: String(data.authorUid ?? ''),
        authorName: String(data.authorName ?? 'Student'),
        tabName: String(data.tabName ?? data.title ?? 'Study Map'),
        visibility: 'public',
        skillCount: Number(data.skillCount ?? 0),
        subjectCount: Number(data.subjectCount ?? 0),
        resourceCount: Number(data.resourceCount ?? 0),
        pdfCount: Number(data.pdfCount ?? 0),
        hasPdfs: Boolean(data.hasPdfs),
        chunkCount: Number(data.chunkCount ?? 1),
        totalBytes: Number(data.totalBytes ?? 0),
        downloadCount: Number(data.downloadCount ?? 0),
        createdAtMs: timestampToMs(data.createdAt),
      };
    });

    items.sort((a, b) => b.createdAtMs - a.createdAtMs || b.downloadCount - a.downloadCount);
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

/** Publishes a full study map (and optional embedded PDFs) to the online Community Map Hub. */
export async function publishCommunityMap(input: {
  pack: MapPackFile;
  title: string;
  description: string;
  tags: string[];
  user: User;
}): Promise<CommunityMapListing> {
  if (!input.user.emailVerified) {
    throw new Error('Please sign in with a verified Google account to publish maps.');
  }

  const cleanTitle = input.title.trim().slice(0, 120);
  if (!cleanTitle) {
    throw new Error('Please enter a title for your shared map.');
  }
  const cleanDescription = input.description.trim().slice(0, 500);
  const cleanTags = parseTags(input.tags);
  const cleanTabName = (input.pack.name || cleanTitle).trim().slice(0, 80) || cleanTitle.slice(0, 80);

  const encoded = chunkMapPackForFirestore({
    ...input.pack,
    name: cleanTabName,
  });
  if (!encoded.ok) {
    throw new Error(encoded.error);
  }

  const randomPart = Math.random().toString(36).slice(2, 9).replace(/[^a-z0-9]/g, '');
  const mapId = `map-${Date.now()}-${randomPart || 'abc'}`;
  const mapPath = `communityMaps/${mapId}`;
  const mapRef = doc(db, 'communityMaps', mapId);

  const pdfCount = input.pack.pdfs?.length ?? 0;
  const authorName = sanitizeAuthorName(input.user);

  const listingPayload = {
    title: cleanTitle,
    description: cleanDescription,
    tags: cleanTags,
    authorUid: input.user.uid,
    authorName,
    tabName: cleanTabName,
    visibility: 'public' as const,
    skillCount: input.pack.skills.length,
    subjectCount: input.pack.subjects.length,
    resourceCount: input.pack.resources.length,
    pdfCount,
    hasPdfs: pdfCount > 0,
    chunkCount: encoded.chunks.length,
    totalBytes: encoded.totalBytes,
    downloadCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  // Step 1: Create parent listing document first (required by chunk security rules)
  try {
    await setDoc(mapRef, listingPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, mapPath);
  }

  // Step 2: Upload all chunks sequentially/in small batches, rolling back on failure
  const writtenChunkIds: string[] = [];
  try {
    for (const chunk of encoded.chunks) {
      const chunkId = `chunk-${chunk.index}`;
      const chunkRef = doc(db, 'communityMaps', mapId, 'chunks', chunkId);
      await setDoc(chunkRef, {
        mapId,
        authorUid: input.user.uid,
        visibility: 'public' as const,
        index: chunk.index,
        kind: chunk.kind,
        payload: chunk.payload,
        createdAt: serverTimestamp(),
      });
      writtenChunkIds.push(chunkId);
    }
  } catch (err) {
    // Best-effort cleanup of partially written chunks & parent listing
    for (const chunkId of writtenChunkIds) {
      try {
        await deleteDoc(doc(db, 'communityMaps', mapId, 'chunks', chunkId));
      } catch {
        // ignore cleanup error
      }
    }
    try {
      await deleteDoc(mapRef);
    } catch {
      // ignore cleanup error
    }
    handleFirestoreError(err, OperationType.CREATE, `${mapPath}/chunks`);
  }

  return {
    id: mapId,
    title: cleanTitle,
    description: cleanDescription,
    tags: cleanTags,
    authorUid: input.user.uid,
    authorName,
    tabName: cleanTabName,
    visibility: 'public',
    skillCount: input.pack.skills.length,
    subjectCount: input.pack.subjects.length,
    resourceCount: input.pack.resources.length,
    pdfCount,
    hasPdfs: pdfCount > 0,
    chunkCount: encoded.chunks.length,
    totalBytes: encoded.totalBytes,
    downloadCount: 0,
    createdAtMs: Date.now(),
  };
}

/** Downloads all chunks for a community map and reassembles them into an importable ParsedMapPack. */
export async function downloadCommunityMap(
  listing: CommunityMapListing,
  currentUser: User | null
): Promise<ParsedMapPack> {
  const chunksPath = `communityMaps/${listing.id}/chunks`;
  let chunks: EncodedMapChunk[] = [];
  try {
    const q = query(
      collection(db, 'communityMaps', listing.id, 'chunks'),
      where('visibility', '==', 'public')
    );
    const snap = await getDocs(q);
    chunks = snap.docs.map((d) => {
      const data = d.data();
      return {
        index: Number(data.index ?? 0),
        kind: String(data.kind ?? 'core') as CommunityMapChunkKind,
        payload: (data.payload ?? {}) as Record<string, unknown>,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, chunksPath);
  }

  const reassembled = reassembleChunksToMapPack(chunks, listing.chunkCount);
  if (!reassembled.ok) {
    throw new Error(reassembled.error);
  }

  // Best-effort atomic download counter increment when signed in with verified account
  if (currentUser?.emailVerified) {
    try {
      await updateDoc(doc(db, 'communityMaps', listing.id), {
        downloadCount: increment(1),
      });
    } catch {
      // Never block map download if counter update races or fails
    }
  }

  return reassembled.pack;
}

/** Deletes a community map owned by the current signed-in user (chunks first, then parent). */
export async function deleteCommunityMap(mapId: string): Promise<void> {
  const chunksPath = `communityMaps/${mapId}/chunks`;
  try {
    const q = query(
      collection(db, 'communityMaps', mapId, 'chunks'),
      where('visibility', '==', 'public')
    );
    const snap = await getDocs(q);
    for (const chunkDoc of snap.docs) {
      await deleteDoc(chunkDoc.ref);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, chunksPath);
  }

  const mapPath = `communityMaps/${mapId}`;
  try {
    await deleteDoc(doc(db, 'communityMaps', mapId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, mapPath);
  }
}
