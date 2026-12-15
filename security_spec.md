# FolioDesk Firestore Security Specification

## 1. Data Invariants
1. **Catalog Write Exclusivity**: Only authenticated, email-verified admins (`isAdmin()`) may create, update, or delete `/notes/{noteId}`. Regular students have strictly read-only access to published materials (`isPublished == true`).
2. **Draft Confidentiality**: Unpublished notes (`isPublished == false`) cannot be fetched or listed by non-admin users.
3. **PII Isolation**: `/users/{userId}` documents contain student email/phone PII and may only be read or updated by the owning UID (`isOwner(userId)`) or an admin. Listing `/users` is admin-only.
4. **Privilege Escalation Prevention**: Users cannot assign themselves an `admin` role or modify `role` on `/users/{userId}`, nor write to `/admins/{adminId}`.
5. **Purchase Integrity & Referential Existence**: A `/purchases/{purchaseId}` record must bind `userId == request.auth.uid`, reference an existing `/notes/{noteId}` document via `exists()`, use server `request.time`, and remain immutable after terminal `'completed'` status except by an admin.
6. **Temporal & Volumetric Bounds**: All strings enforce exact min/max lengths from `firebase-blueprint.json`, arrays (`topics`) are capped at 10 items, and all document IDs match `^[a-zA-Z0-9_\-]+$` (max 128 chars).

## 2. The Dirty Dozen Adversarial Payloads
1. **Student Note Injection**: Authenticated student attempts `create` on `/notes/hacked-note` -> `PERMISSION_DENIED`.
2. **Draft Note Scraping**: Unauthenticated or student user queries `/notes` without `isPublished == true` -> `PERMISSION_DENIED`.
3. **Shadow Field Injection on Note**: Admin attempts `create` on `/notes/note-1` with extra ghost field `isFeatured: true` -> `PERMISSION_DENIED`.
4. **Email Spoofing Admin Bypass**: User with `email == 'bandidasaradh31@gmail.com'` and `email_verified == false` attempts to write `/notes/spoof` -> `PERMISSION_DENIED`.
5. **Cross-User PII Read**: Student A attempts `get` on `/users/student-B` -> `PERMISSION_DENIED`.
6. **Self-Assigned Admin Role**: Student attempts `create` on `/users/student-A` with `role: 'admin'` -> `PERMISSION_DENIED`.
7. **Immutable Role Tampering**: Student updates `/users/student-A` changing `role` from `'student'` to `'admin'` -> `PERMISSION_DENIED`.
8. **Purchase Owner Spoofing**: Student A creates `/purchases/pur-1` with `userId: 'student-B'` -> `PERMISSION_DENIED`.
9. **Orphaned Purchase Creation**: Student creates `/purchases/pur-2` referencing non-existent `noteId: 'missing-note'` -> `PERMISSION_DENIED`.
10. **Terminal Purchase Mutation**: Student attempts `update` on completed `/purchases/pur-1` to alter `amountCents: 0` -> `PERMISSION_DENIED`.
11. **ID Poisoning / Oversized Payload**: Attempt to write `/notes/` with 200-char ID or 5000-char `title` -> `PERMISSION_DENIED`.
12. **Client Timestamp Forgery**: Attempt to create `/purchases/pur-3` with backdated client timestamp instead of `request.time` -> `PERMISSION_DENIED`.
