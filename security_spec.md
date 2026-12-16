# Lamca Community Map Hub — Security Specification

## 1. Data Invariants
1. **Default Deny**: All unmatched Firestore paths deny read and write.
2. **Public Catalog Scoping**: `communityMaps` documents are readable (`get`/`list`) only when `resource.data.visibility == 'public'`, with zero PII fields (no email, phone, or private profile fields).
3. **Verified Publisher Identity**: Creating, editing metadata, or deleting a `communityMaps/{mapId}` entry requires `request.auth != null`, `request.auth.token.email_verified == true`, and `authorUid == request.auth.uid`.
4. **Master Gate on Chunks**: Every `/communityMaps/{mapId}/chunks/{chunkId}` operation verifies the parent `/communityMaps/{mapId}` document via `get()`—public reads require parent `visibility == 'public'`, and writes/deletes require parent `authorUid == request.auth.uid` and matching `mapId`.
5. **Immutable Chunks & Immortal Metadata**: Chunks cannot be updated (`allow update: if false`). Parent `authorUid` and `createdAt` are immutable; `createdAt` / `updatedAt` must equal `request.time`.
6. **Action-Based Updates**: Updates to `communityMaps/{mapId}` are restricted to two explicit actions:
   - Owner metadata update (`title`, `description`, `tags`, `updatedAt`)
   - Verified user download increment (`downloadCount == existing().downloadCount + 1`, `updatedAt`)

## 2. Dirty Dozen Adversarial Payloads (All Must Fail with PERMISSION_DENIED)
1. **Unauthenticated Create**: Creating `/communityMaps/map-1` with `auth == null`.
2. **Unverified Email Create**: Creating `/communityMaps/map-1` with `email_verified == false`.
3. **Identity Spoofing**: Creating `/communityMaps/map-1` where `authorUid != request.auth.uid`.
4. **Shadow Field Injection**: Creating `/communityMaps/map-1` with an extra undeclared field `isFeatured: true`.
5. **Path ID Poisoning**: Creating `/communityMaps/bad..id$with%chars` or ID > 128 chars.
6. **Oversized String DoW**: Creating a map with `title` > 120 chars or `description` > 500 chars.
7. **Unbounded Tag Array**: Creating a map with `tags.size() > 8` or non-string first element.
8. **Fake Initial Download Count**: Creating a map with `downloadCount: 999` instead of `0`.
9. **Client Timestamp Forgery**: Creating/updating with a backdated timestamp (`createdAt != request.time`).
10. **Non-Owner Metadata Tampering**: Non-owner attempting to update `title` or `description`.
11. **Download Count Manipulation**: Attempting to jump `downloadCount` by `+50` or decrement it.
12. **Orphaned / Cross-Owner Chunk Write**: Writing `/communityMaps/{mapId}/chunks/c0` when parent does not exist or belongs to another `authorUid`, or updating an existing chunk.
