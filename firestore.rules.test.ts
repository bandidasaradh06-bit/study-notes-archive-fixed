/**
 * Executable Security & Readiness Verification Suite for StudyNotes.
 *
 * Covers:
 *  1. Firestore Security Rules ("Dirty Dozen" adversarial controls & schema sync)
 *  2. Express Backend API Security Integration Tests (Owner setup, PDF auth/drafts, OTP login, Activity auth)
 *  3. Live Firebase Connectivity & Deployed Rules Verification
 *
 * Run via:
 *   npm run test:security
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';

export interface AdversarialTestCase {
  id: number;
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  actor: { uid?: string; email?: string; email_verified?: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_TESTS: AdversarialTestCase[] = [
  {
    id: 1,
    name: 'Student attempts to create a study note',
    collection: 'notes/hacked-note',
    operation: 'create',
    actor: { uid: 'student_1', email: 'student@example.com', email_verified: true },
    payload: { title: 'Injected Note', ownerId: 'student_1', isPublished: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Student attempts to read unpublished draft note',
    collection: 'notes/draft-note',
    operation: 'get',
    actor: { uid: 'student_1', email: 'student@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Shadow ghost field injected into StudyNote create',
    collection: 'notes/shadow-note',
    operation: 'create',
    actor: { uid: 'owner_1', email: 'bandidasaradh31@gmail.com', email_verified: true },
    payload: { title: 'Valid Title', isVerifiedBypass: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Email spoofing admin bypass with email_verified = false',
    collection: 'notes/spoofed-note',
    operation: 'create',
    actor: { uid: 'attacker_1', email: 'bandidasaradh31@gmail.com', email_verified: false },
    payload: { title: 'Spoofed Admin Write', ownerId: 'attacker_1' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Cross-user PII profile read',
    collection: 'users/student_2',
    operation: 'get',
    actor: { uid: 'student_1', email: 'student1@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Self-assigned admin role during profile creation',
    collection: 'users/student_1',
    operation: 'create',
    actor: { uid: 'student_1', email: 'student1@example.com', email_verified: true },
    payload: { displayName: 'Attacker', role: 'admin' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Student attempts to mutate immutable role field',
    collection: 'users/student_1',
    operation: 'update',
    actor: { uid: 'student_1', email: 'student1@example.com', email_verified: true },
    payload: { role: 'admin' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Purchase owner UID spoofing',
    collection: 'purchases/pur_spoof',
    operation: 'create',
    actor: { uid: 'student_1', email: 'student1@example.com', email_verified: true },
    payload: { userId: 'student_2', noteId: 'note-cs301-algorithms', amountCents: 499 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Orphaned purchase referencing non-existent noteId',
    collection: 'purchases/pur_orphan',
    operation: 'create',
    actor: { uid: 'student_1', email: 'student1@example.com', email_verified: true },
    payload: { userId: 'student_1', noteId: 'does-not-exist', status: 'completed' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Terminal completed purchase mutation by student',
    collection: 'purchases/pur_completed',
    operation: 'update',
    actor: { uid: 'student_1', email: 'student1@example.com', email_verified: true },
    payload: { amountCents: 0 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'ID poisoning with invalid characters / >128 char path segment',
    collection: `notes/${'a'.repeat(160)}`,
    operation: 'create',
    actor: { uid: 'owner_1', email: 'bandidasaradh31@gmail.com', email_verified: true },
    payload: { title: 'Poisoned ID' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Client-forged timestamp on purchase creation',
    collection: 'purchases/pur_forged_time',
    operation: 'create',
    actor: { uid: 'student_1', email: 'student1@example.com', email_verified: true },
    payload: { userId: 'student_1', createdAt: '2020-01-01T00:00:00.000Z' },
    expected: 'PERMISSION_DENIED',
  },
];

interface TestResult {
  suite: string;
  name: string;
  passed: boolean;
  error?: string;
}

async function runCase(
  results: TestResult[],
  suite: string,
  name: string,
  fn: () => Promise<void> | void,
): Promise<void> {
  try {
    await fn();
    results.push({ suite, name, passed: true });
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    results.push({ suite, name, passed: false, error: message });
    console.error(`  [FAIL] ${name}\n         ${message}`);
  }
}

export async function runSecurityTests(): Promise<void> {
  const rootDir = process.cwd();
  const results: TestResult[] = [];

  // =========================================================================
  // SUITE 1: Firestore Rules & Blueprint Specification Verification
  // =========================================================================
  console.log('\nSuite 1: Firestore Security Rules & Blueprint Invariants');

  const rulesText = fs.readFileSync(path.resolve(rootDir, 'firestore.rules'), 'utf8');
  const blueprint = JSON.parse(
    fs.readFileSync(path.resolve(rootDir, 'firebase-blueprint.json'), 'utf8'),
  ) as {
    entities?: Record<string, { properties?: Record<string, unknown>; required?: string[] }>;
  };

  await runCase(results, 'Firestore Rules', 'Global default-deny catch-all rule is present', () => {
    assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
  });

  await runCase(results, 'Firestore Rules', 'Dirty Dozen #1 & #4: Admin gate requires email_verified == true', () => {
    assert.match(
      rulesText,
      /request\.auth\.token\.email\s*==\s*'bandidasaradh31@gmail\.com'\s*&&\s*request\.auth\.token\.email_verified\s*==\s*true/,
    );
    assert.match(rulesText, /match \/notes\/\{noteId\}[\s\S]*allow create:[\s\S]*isAdmin\(\)/);
  });

  await runCase(results, 'Firestore Rules', 'Dirty Dozen #2: Unpublished draft notes blocked from public get/list', () => {
    assert.match(rulesText, /allow get: if isValidId\(noteId\) && \(existing\(\)\.isPublished == true \|\| isAdmin\(\)\);/);
    assert.match(rulesText, /allow list: if existing\(\)\.isPublished == true \|\| isAdmin\(\);/);
  });

  await runCase(results, 'Firestore Rules', 'Dirty Dozen #3: Strict hasAll/hasOnly field allowlists on notes, users, purchases, admins', () => {
    const hasOnlyMatches = rulesText.match(/incoming\(\)\.keys\(\)\.hasOnly\(/g) ?? [];
    assert.ok(hasOnlyMatches.length >= 4, `Expected >=4 hasOnly() allowlists, found ${hasOnlyMatches.length}`);
  });

  await runCase(results, 'Firestore Rules', 'Dirty Dozen #5, #6, #7: Strict PII isolation & immutable student role on /users/{userId}', () => {
    assert.match(rulesText, /match \/users\/\{userId\}[\s\S]*allow get: if isSignedIn\(\) && isValidId\(userId\) && \(isOwner\(userId\) \|\| isAdmin\(\)\);/);
    assert.match(rulesText, /incoming\(\)\.role == 'student'/);
    assert.match(rulesText, /incoming\(\)\.role == existing\(\)\.role/);
  });

  await runCase(results, 'Firestore Rules', 'Dirty Dozen #8, #9, #10, #12: Purchase UID binding, exists() FK check, terminal lock, request.time', () => {
    assert.match(rulesText, /incoming\(\)\.userId == request\.auth\.uid/);
    assert.match(rulesText, /exists\(\/databases\/\$\(database\)\/documents\/notes\/\$\(incoming\(\)\.noteId\)\)/);
    assert.match(rulesText, /existing\(\)\.status != 'completed' \|\| isAdmin\(\)/);
    assert.match(rulesText, /incoming\(\)\.createdAt == request\.time/);
  });

  await runCase(results, 'Firestore Rules', 'Dirty Dozen #11: Path ID validation enforces safe charset and <=128 char limit', () => {
    assert.match(rulesText, /id\.size\(\) <= 128 && id\.matches\('\^\[a-zA-Z0-9_\\\\-\]\+\$'\)/);
    assert.equal(DIRTY_DOZEN_TESTS.length, 12);
  });

  await runCase(results, 'Firestore Rules', 'Blueprint entities synchronized with rules collections', () => {
    assert.ok(blueprint.entities?.StudyNote, 'StudyNote entity missing in firebase-blueprint.json');
    assert.ok(blueprint.entities?.UserProfile, 'UserProfile entity missing in firebase-blueprint.json');
    assert.ok(blueprint.entities?.PurchaseRecord, 'PurchaseRecord entity missing in firebase-blueprint.json');
    assert.ok(blueprint.entities?.AdminMember, 'AdminMember entity missing in firebase-blueprint.json');
  });

  // =========================================================================
  // SUITE 2: Express Backend API Security Integration Tests
  // =========================================================================
  console.log('\nSuite 2: Express API Security Integration Tests');

  process.env.SECURITY_TEST_MODE = 'true';
  const { createApp, signToken, loadOrCreateSessionSecret, resolveServerPort, resolveStoragePaths } =
    await import('./server.ts');

  const activityFile = path.resolve(rootDir, 'data', 'activity-log.json');
  const hadActivityFile = fs.existsSync(activityFile);
  const originalActivityRaw = hadActivityFile ? fs.readFileSync(activityFile, 'utf8') : null;
  const authStateFile = path.resolve(rootDir, 'data', 'auth-state.json');
  const hadAuthStateFile = fs.existsSync(authStateFile);
  const originalAuthStateRaw = hadAuthStateFile ? fs.readFileSync(authStateFile, 'utf8') : null;

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const ownerToken = signToken({
    role: 'owner',
    iat: Date.now(),
    exp: Date.now() + 60 * 60 * 1000,
  });
  const verifiedStudentToken = signToken({
    role: 'student',
    verified: true,
    uid: 'phone_test_student_001',
    phone: '+919876543210',
    displayName: 'Test Student',
    exp: Date.now() + 60 * 60 * 1000,
  });
  const unverifiedStudentToken = signToken({
    role: 'student',
    verified: false,
    uid: 'phone_unverified_001',
    exp: Date.now() + 60 * 60 * 1000,
  });

  const tempDraftNoteId = `test-draft-${Date.now()}`;
  const tempDraftPdfId = `pdf_test_draft_${Date.now()}`;

  try {
    await runCase(results, 'Express API', 'Session secret persists across restarts & PORT env var resolves cleanly', async () => {
      const first = loadOrCreateSessionSecret();
      const second = loadOrCreateSessionSecret();
      assert.equal(first.secret, second.secret);
      assert.ok(first.secret.length >= 32, 'Expected >=32-char signing secret');
      assert.equal(resolveServerPort('8080'), 8080);
      assert.equal(resolveServerPort(''), 3000);
      assert.equal(resolveServerPort('invalid'), 3000);

      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers.get('x-powered-by'), null, 'Must disable X-Powered-By header');
      assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.equal(healthRes.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
      const healthBody = (await healthRes.json()) as Record<string, unknown>;
      assert.equal(healthBody.status, 'ok');
      assert.equal(healthBody.firebaseConfigured, true);
      assert.equal(healthBody.storageWritable, true);
      assert.equal(healthBody.authStatePersisted, true);
      assert.ok(
        healthBody.sessionSecretSource === 'env' || healthBody.sessionSecretSource === 'persisted',
        'Expected env or persisted session secret source',
      );
      assert.equal('secret' in healthBody, false, 'Health endpoint must never expose secrets');
    });

    await runCase(
      results,
      'Express API',
      'Cross-origin browser API mutations are rejected (403) and auth endpoints disable caching',
      async () => {
        const crossOriginRes = await fetch(`${baseUrl}/api/owner/verify`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://evil-attacker.example.com',
          },
          body: JSON.stringify({ password: 'test' }),
        });
        assert.equal(crossOriginRes.status, 403);
        assert.equal(crossOriginRes.headers.get('cache-control'), 'no-store');
      },
    );

    await runCase(
      results,
      'Express API',
      'Persistent PDF storage (STORAGE_DIR) stores uploaded PDFs in configured disk path and reports custom-persistent mode',
      async () => {
        const tmpStorageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'studynotes-storage-'));
        const customPaths = resolveStoragePaths({ STORAGE_DIR: tmpStorageRoot }, rootDir);
        assert.equal(customPaths.mode, 'custom-persistent');
        assert.equal(customPaths.dataDir, path.resolve(tmpStorageRoot, 'data'));
        assert.equal(customPaths.pdfUploadDir, path.resolve(tmpStorageRoot, 'uploads', 'pdfs'));

        const storageApp = createApp({ storagePaths: customPaths });
        const storageServer = http.createServer(storageApp);
        await new Promise<void>((resolve) => storageServer.listen(0, '127.0.0.1', resolve));
        const storagePort = (storageServer.address() as AddressInfo).port;
        const storageUrl = `http://127.0.0.1:${storagePort}`;

        try {
          const healthRes = await fetch(`${storageUrl}/api/health`);
          assert.equal(healthRes.status, 200);
          const health = (await healthRes.json()) as {
            storageMode?: string;
            storageWritable?: boolean;
          };
          assert.equal(health.storageMode, 'custom-persistent');
          assert.equal(health.storageWritable, true);

          const pdfDoc = await PDFDocument.create();
          pdfDoc.addPage([200, 200]);
          const pdfBytes = await pdfDoc.save();
          const form = new FormData();
          form.append('file', new Blob([Buffer.from(pdfBytes)], { type: 'application/pdf' }), 'persistent-test.pdf');

          const uploadRes = await fetch(`${storageUrl}/api/pdfs/upload`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${ownerToken}` },
            body: form,
          });
          assert.equal(uploadRes.status, 201);
          const uploaded = (await uploadRes.json()) as { pdfFileId?: string };
          assert.ok(uploaded.pdfFileId?.startsWith('pdf_'));
          const savedPath = path.resolve(customPaths.pdfUploadDir, `${uploaded.pdfFileId}.pdf`);
          assert.equal(fs.existsSync(savedPath), true, 'Uploaded PDF must be persisted in custom STORAGE_DIR');
        } finally {
          await new Promise<void>((resolve) => storageServer.close(() => resolve()));
          fs.rmSync(tmpStorageRoot, { recursive: true, force: true });
        }
      },
    );

    await runCase(results, 'Express API', 'Unauthenticated POST /api/owner/setup is rejected (401)', async () => {
      const res = await fetch(`${baseUrl}/api/owner/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'AttackerPassword123!' }),
      });
      assert.equal(res.status, 401);
    });

    await runCase(results, 'Express API', 'Forged Bearer token on POST /api/owner/setup is rejected (401)', async () => {
      const res = await fetch(`${baseUrl}/api/owner/setup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer forged.jwt.token',
        },
        body: JSON.stringify({ password: 'AttackerPassword123!' }),
      });
      assert.equal(res.status, 401);
    });

    await runCase(results, 'Express API', 'Wrong password on POST /api/owner/verify is rejected', async () => {
      const res = await fetch(`${baseUrl}/api/owner/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'definitely-wrong-password-999' }),
      });
      assert.ok(res.status === 401 || res.status === 400, `Expected 401/400, got ${res.status}`);
    });

    await runCase(results, 'Express API', 'Unauthenticated POST /api/pdfs/download-token is rejected (401)', async () => {
      const res = await fetch(`${baseUrl}/api/pdfs/download-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ noteId: 'note-cs301-algorithms', buyerId: 'spoofed-user' }),
      });
      assert.equal(res.status, 401);
    });

    await runCase(results, 'Express API', 'Forged & unverified tokens on POST /api/pdfs/download-token are rejected (401)', async () => {
      const forgedRes = await fetch(`${baseUrl}/api/pdfs/download-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer invalid.token.signature',
        },
        body: JSON.stringify({ noteId: 'note-cs301-algorithms' }),
      });
      assert.equal(forgedRes.status, 401);

      const unverifiedRes = await fetch(`${baseUrl}/api/pdfs/download-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${unverifiedStudentToken}`,
        },
        body: JSON.stringify({ noteId: 'note-cs301-algorithms' }),
      });
      assert.equal(unverifiedRes.status, 401);
    });

    await runCase(
      results,
      'Express API',
      'Unpublished draft note blocks student download-token & preview (403) while allowing owner (200)',
      async () => {
        const createRes = await fetch(`${baseUrl}/api/catalog/notes`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({
            noteId: tempDraftNoteId,
            pdfFileId: tempDraftPdfId,
            title: 'Confidential Draft Exam Paper',
            subject: 'Computer Science',
            courseCode: 'CS-999',
            category: 'Exam Papers',
            semester: 'Semester 8',
            academicYear: '2026-27',
            summary: 'Internal unpublished draft used strictly for automated security verification.',
            topics: ['Draft Module'],
            authorName: 'Faculty Archive',
            pageCount: 4,
            fileName: 'draft-exam.pdf',
            isPublished: false,
          }),
        });
        assert.equal(createRes.status, 201);

        // Student cannot mint a download token for an unpublished note
        const studentDraftTokenRes = await fetch(`${baseUrl}/api/pdfs/download-token`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${verifiedStudentToken}`,
          },
          body: JSON.stringify({ noteId: tempDraftNoteId }),
        });
        assert.equal(studentDraftTokenRes.status, 403);

        // Unauthenticated and student callers cannot preview an unpublished draft
        const anonPreviewRes = await fetch(`${baseUrl}/api/pdfs/${tempDraftPdfId}/preview`);
        assert.equal(anonPreviewRes.status, 403);

        const studentPreviewRes = await fetch(`${baseUrl}/api/pdfs/${tempDraftPdfId}/preview`, {
          headers: { Authorization: `Bearer ${verifiedStudentToken}` },
        });
        assert.equal(studentPreviewRes.status, 403);

        // Owner CAN mint a download token and preview their own unpublished draft
        const ownerDraftTokenRes = await fetch(`${baseUrl}/api/pdfs/download-token`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({ noteId: tempDraftNoteId }),
        });
        assert.equal(ownerDraftTokenRes.status, 200);

        const ownerPreviewRes = await fetch(`${baseUrl}/api/pdfs/${tempDraftPdfId}/preview`, {
          headers: { Authorization: `Bearer ${ownerToken}` },
        });
        assert.equal(ownerPreviewRes.status, 200);
      },
    );

    await runCase(
      results,
      'Express API',
      'Verified student can mint token and download a published PDF; forged/path-traversal downloads rejected',
      async () => {
        const catalogRes = await fetch(`${baseUrl}/api/catalog/notes`);
        assert.equal(catalogRes.status, 200);
        const catalogBody = (await catalogRes.json()) as {
          notes?: Array<{ id: string; pdfFileId: string; isPublished: boolean }>;
        };
        const publishedNote = catalogBody.notes?.find((n) => n.isPublished !== false);
        assert.ok(publishedNote, 'Expected at least one published note in catalog');

        const tokenRes = await fetch(`${baseUrl}/api/pdfs/download-token`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${verifiedStudentToken}`,
          },
          body: JSON.stringify({ noteId: publishedNote.id }),
        });
        assert.equal(tokenRes.status, 200);
        const tokenBody = (await tokenRes.json()) as { downloadToken?: string };
        assert.ok(tokenBody.downloadToken, 'Expected signed downloadToken');

        const pdfRes = await fetch(
          `${baseUrl}/api/pdfs/${encodeURIComponent(publishedNote.pdfFileId)}/download?token=${encodeURIComponent(tokenBody.downloadToken)}`,
        );
        assert.equal(pdfRes.status, 200);
        assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
        const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
        assert.equal(pdfBytes.subarray(0, 5).toString('ascii'), '%PDF-');

        const forgedDownloadRes = await fetch(
          `${baseUrl}/api/pdfs/${encodeURIComponent(publishedNote.pdfFileId)}/download?token=forged.sig`,
        );
        assert.equal(forgedDownloadRes.status, 403);

        const traversalRes = await fetch(`${baseUrl}/api/pdfs/..%2F..%2Fpackage.json/download?token=abc`);
        assert.equal(traversalRes.status, 400);
      },
    );

    await runCase(
      results,
      'Express API',
      'Unverified POST /api/auth/phone-login is removed (404) and OTP verify rejects unissued/invalid codes',
      async () => {
        const legacyRes = await fetch(`${baseUrl}/api/auth/phone-login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: '+919876543210' }),
        });
        assert.equal(legacyRes.status, 404);

        const statusRes = await fetch(`${baseUrl}/api/auth/phone/status`);
        assert.equal(statusRes.status, 200);

        const badOtpRes = await fetch(`${baseUrl}/api/auth/phone/verify-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: '+919876543210', otp: '123456' }),
        });
        assert.equal(badOtpRes.status, 401);

        const malformedOtpRes = await fetch(`${baseUrl}/api/auth/phone/verify-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: '+919876543210', otp: 'abc' }),
        });
        assert.equal(malformedOtpRes.status, 400);
      },
    );

    await runCase(
      results,
      'Express API',
      'Unauthenticated /api/activity/log and owner management routes are rejected (401)',
      async () => {
        const actRes = await fetch(`${baseUrl}/api/activity/log`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            eventType: 'login',
            userId: 'spoof-owner',
            userName: 'Fake Admin',
            role: 'owner',
            method: 'Owner Password',
          }),
        });
        assert.equal(actRes.status, 401);

        const ownerActRes = await fetch(`${baseUrl}/api/owner/activity`);
        assert.equal(ownerActRes.status, 401);

        const createNoteRes = await fetch(`${baseUrl}/api/catalog/notes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ noteId: 'unauth-note', pdfFileId: 'unauth-pdf' }),
        });
        assert.equal(createNoteRes.status, 401);

        const delNoteRes = await fetch(`${baseUrl}/api/catalog/notes/note-cs301-algorithms`, {
          method: 'DELETE',
        });
        assert.equal(delNoteRes.status, 401);
      },
    );
  } finally {
    // Clean up temporary draft note
    await fetch(`${baseUrl}/api/catalog/notes/${encodeURIComponent(tempDraftNoteId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${ownerToken}` },
    }).catch(() => {});

    await new Promise<void>((resolve) => server.close(() => resolve()));

    // Restore original activity log and auth-state files so tests leave zero residual records
    if (hadActivityFile && originalActivityRaw !== null) {
      fs.writeFileSync(activityFile, originalActivityRaw, 'utf8');
    } else if (!hadActivityFile && fs.existsSync(activityFile)) {
      fs.unlinkSync(activityFile);
    }
    if (hadAuthStateFile && originalAuthStateRaw !== null) {
      fs.writeFileSync(authStateFile, originalAuthStateRaw, 'utf8');
    } else if (!hadAuthStateFile && fs.existsSync(authStateFile)) {
      fs.unlinkSync(authStateFile);
    }
  }

  // =========================================================================
  // SUITE 3: Live Firebase Connectivity & Deployed Rules Verification
  // =========================================================================
  console.log('\nSuite 3: Live Firebase Connectivity & Deployed Rules Verification');

  const fbConfig = JSON.parse(
    fs.readFileSync(path.resolve(rootDir, 'firebase-applet-config.json'), 'utf8'),
  ) as { projectId?: string; apiKey?: string; firestoreDatabaseId?: string };

  const projectId = fbConfig.projectId || '';
  const dbId = fbConfig.firestoreDatabaseId || '(default)';
  const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${dbId}/documents`;

  await runCase(results, 'Live Firebase', 'firebase-applet-config.json has valid project & database identifiers', () => {
    assert.ok(projectId.length > 0, 'Missing projectId');
    assert.ok(Boolean(fbConfig.apiKey), 'Missing apiKey');
    assert.ok(dbId.length > 0, 'Missing firestoreDatabaseId');
  });

  await runCase(results, 'Live Firebase', 'Live Firestore enforces default-deny on /test/connection (403)', async () => {
    const res = await fetch(`${firestoreBase}/test/connection`);
    assert.equal(res.status, 403);
  });

  await runCase(results, 'Live Firebase', 'Live Firestore blocks unfiltered /notes scraping (403)', async () => {
    const res = await fetch(`${firestoreBase}/notes?pageSize=1`);
    assert.equal(res.status, 403);
  });

  await runCase(results, 'Live Firebase', 'Live Firestore allows published notes query (200)', async () => {
    const res = await fetch(`${firestoreBase}:runQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'notes' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'isPublished' },
              op: 'EQUAL',
              value: { booleanValue: true },
            },
          },
          limit: 1,
        },
      }),
    });
    assert.equal(res.status, 200);
  });

  await runCase(results, 'Live Firebase', 'Firebase Auth X.509 JWKS public keys reachable for server token verification (200)', async () => {
    const res = await fetch(
      'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
    );
    assert.equal(res.status, 200);
    const certs = (await res.json()) as Record<string, string>;
    assert.ok(Object.keys(certs).length > 0, 'Expected >=1 Firebase X.509 certificate');
  });

  // =========================================================================
  // SUITE 4: Production Startup Verification (`node dist/server.mjs`, NODE_ENV=production)
  // =========================================================================
  console.log('\nSuite 4: Production Startup Verification (node dist/server.mjs)');

  await runCase(
    results,
    'Production Startup',
    'compiled dist/server.mjs boots in NODE_ENV=production with PORT=0 & STORAGE_DIR, serves /api/health, JSON 404, SPA dist/, and shuts down gracefully on SIGTERM',
    async () => {
      const tmpProdStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'studynotes-prod-'));
      const compiledServerPath = path.resolve(rootDir, 'dist', 'server.mjs');
      assert.ok(fs.existsSync(compiledServerPath), 'Expected compiled server bundle at dist/server.mjs; run npm run build first');
      const child = spawn(process.execPath, [compiledServerPath], {
        cwd: rootDir,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          PORT: '0',
          STORAGE_DIR: tmpProdStorage,
          SECURITY_TEST_MODE: 'false',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stdoutBuf = '';
      let stderrBuf = '';

      try {
        const listenedPort = await new Promise<number>((resolve, reject) => {
          const timer = setTimeout(() => {
            reject(new Error(`Timed out waiting for production server startup. stderr: ${stderrBuf}`));
          }, 6000);
          timer.unref();

          child.stdout.on('data', (chunk: Buffer) => {
            stdoutBuf += chunk.toString('utf8');
            const match = stdoutBuf.match(/listening on http:\/\/0\.0\.0\.0:(\d+)/);
            if (match) {
              clearTimeout(timer);
              resolve(Number.parseInt(match[1], 10));
            }
          });
          child.stderr.on('data', (chunk: Buffer) => {
            stderrBuf += chunk.toString('utf8');
          });
          child.on('exit', (code) => {
            clearTimeout(timer);
            reject(new Error(`Production server exited prematurely with code ${code}. stderr: ${stderrBuf}`));
          });
        });

        assert.ok(listenedPort > 0, `Expected ephemeral port > 0, got ${listenedPort}`);
        const prodUrl = `http://127.0.0.1:${listenedPort}`;

        const healthRes = await fetch(`${prodUrl}/api/health`);
        assert.equal(healthRes.status, 200);
        const health = (await healthRes.json()) as {
          status?: string;
          nodeEnv?: string;
          storageMode?: string;
          storageWritable?: boolean;
        };
        assert.equal(health.status, 'ok');
        assert.equal(health.nodeEnv, 'production');
        assert.equal(health.storageMode, 'custom-persistent');
        assert.equal(health.storageWritable, true);

        const missingApiRes = await fetch(`${prodUrl}/api/non-existent-route`);
        assert.equal(missingApiRes.status, 404);
        assert.match(missingApiRes.headers.get('content-type') || '', /application\/json/);

        const distIndex = path.resolve(rootDir, 'dist', 'index.html');
        if (fs.existsSync(distIndex)) {
          const spaRes = await fetch(`${prodUrl}/`);
          assert.equal(spaRes.status, 200);
          assert.match(spaRes.headers.get('content-type') || '', /text\/html/);
        }

        const exitCode = await new Promise<number | null>((resolve) => {
          const killTimer = setTimeout(() => {
            try {
              child.kill('SIGKILL');
            } catch {
              // Ignore
            }
            resolve(null);
          }, 3000);
          killTimer.unref();
          child.once('exit', (code) => {
            clearTimeout(killTimer);
            resolve(code);
          });
          child.kill('SIGTERM');
        });
        assert.equal(exitCode, 0, `Expected graceful exit code 0 on SIGTERM, got ${exitCode}`);
      } finally {
        if (child.exitCode === null && !child.killed) {
          child.kill('SIGKILL');
        }
        fs.rmSync(tmpProdStorage, { recursive: true, force: true });
      }
    },
  );

  // =========================================================================
  // SUITE 5: End-to-End SMS OTP Lifecycle Verification
  // =========================================================================
  console.log('\nSuite 5: End-to-End SMS OTP Verification');

  const deliveredOtps = new Map<string, string>();
  const otpApp = createApp({
    smsSender: async (phone, code) => {
      deliveredOtps.set(phone, code);
    },
  });
  const otpServer = http.createServer(otpApp);
  await new Promise<void>((resolve) => otpServer.listen(0, '127.0.0.1', resolve));
  const otpPort = (otpServer.address() as AddressInfo).port;
  const otpBaseUrl = `http://127.0.0.1:${otpPort}`;

  const expiryApp = createApp({
    smsSender: async (phone, code) => {
      deliveredOtps.set(phone, code);
    },
    otpTtlMs: 40,
  });
  const expiryServer = http.createServer(expiryApp);
  await new Promise<void>((resolve) => expiryServer.listen(0, '127.0.0.1', resolve));
  const expiryPort = (expiryServer.address() as AddressInfo).port;
  const expiryBaseUrl = `http://127.0.0.1:${expiryPort}`;

  const hadActivityBeforeOtp = fs.existsSync(activityFile);
  const activityBeforeOtp = hadActivityBeforeOtp ? fs.readFileSync(activityFile, 'utf8') : null;
  const studentAccountsFile = path.resolve(rootDir, 'data', 'student-accounts.json');
  const hadStudentAccountsBefore = fs.existsSync(studentAccountsFile);
  const studentAccountsBefore = hadStudentAccountsBefore ? fs.readFileSync(studentAccountsFile, 'utf8') : null;
  const hadAuthStateBeforeOtp = fs.existsSync(authStateFile);
  const authStateBeforeOtp = hadAuthStateBeforeOtp ? fs.readFileSync(authStateFile, 'utf8') : null;

  try {
    await runCase(
      results,
      'SMS OTP',
      'OTP send dispatches 6-digit SMS without leaking code in HTTP response, verifies once, blocks replay, and authorizes downloads',
      async () => {
        const phone = '+919000000101';
        const sendRes = await fetch(`${otpBaseUrl}/api/auth/phone/send-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, displayName: 'OTP Test Student' }),
        });
        assert.equal(sendRes.status, 200);
        const sendRawText = await sendRes.text();
        const deliveredCode = deliveredOtps.get(phone) || '';
        assert.match(deliveredCode, /^[0-9]{6}$/, 'Expected 6-digit OTP delivered to SMS transport');
        assert.equal(
          sendRawText.includes(deliveredCode),
          false,
          'OTP code must NEVER appear in the HTTP response body',
        );

        const wrongCode = deliveredCode === '000000' ? '111111' : '000000';
        const wrongRes = await fetch(`${otpBaseUrl}/api/auth/phone/verify-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, otp: wrongCode }),
        });
        assert.equal(wrongRes.status, 401);

        const verifyRes = await fetch(`${otpBaseUrl}/api/auth/phone/verify-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, otp: deliveredCode, displayName: 'OTP Test Student' }),
        });
        assert.equal(verifyRes.status, 200);
        const verifiedBody = (await verifyRes.json()) as {
          uid?: string;
          studentToken?: string;
          phoneNumber?: string;
        };
        assert.ok(verifiedBody.uid?.startsWith('phone_'));
        assert.equal(verifiedBody.phoneNumber, phone);
        assert.ok(verifiedBody.studentToken, 'Expected signed studentToken after OTP verification');

        // Replaying the same OTP immediately fails (one-time use)
        const replayRes = await fetch(`${otpBaseUrl}/api/auth/phone/verify-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, otp: deliveredCode }),
        });
        assert.equal(replayRes.status, 401);

        // Verified OTP studentToken authorizes published PDF download-token & activity log
        const catalogRes = await fetch(`${otpBaseUrl}/api/catalog/notes`);
        const catalogData = (await catalogRes.json()) as { notes?: Array<{ id: string; isPublished: boolean }> };
        const published = catalogData.notes?.find((n) => n.isPublished !== false);
        assert.ok(published, 'Expected a published study note');

        const dlTokenRes = await fetch(`${otpBaseUrl}/api/pdfs/download-token`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${verifiedBody.studentToken}`,
          },
          body: JSON.stringify({ noteId: published.id }),
        });
        assert.equal(dlTokenRes.status, 200);

        const actLogRes = await fetch(`${otpBaseUrl}/api/activity/log`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${verifiedBody.studentToken}`,
          },
          body: JSON.stringify({ eventType: 'logout', userName: 'OTP Test Student' }),
        });
        assert.equal(actLogRes.status, 201);
      },
    );

    await runCase(
      results,
      'SMS OTP',
      'Five consecutive wrong OTP attempts lock out and invalidate the active OTP challenge (429)',
      async () => {
        const phone = '+919000000102';
        const sendRes = await fetch(`${otpBaseUrl}/api/auth/phone/send-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone }),
        });
        assert.equal(sendRes.status, 200);
        const realCode = deliveredOtps.get(phone) || '';
        const wrongCode = realCode === '999999' ? '888888' : '999999';

        for (let i = 0; i < 5; i += 1) {
          const attemptRes = await fetch(`${otpBaseUrl}/api/auth/phone/verify-otp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone, otp: wrongCode }),
          });
          assert.equal(attemptRes.status, 401);
        }

        const lockedRes = await fetch(`${otpBaseUrl}/api/auth/phone/verify-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, otp: realCode }),
        });
        assert.equal(lockedRes.status, 429);
      },
    );

    await runCase(results, 'SMS OTP', 'Expired OTP challenge is rejected with HTTP 410', async () => {
      const phone = '+919000000103';
      const sendRes = await fetch(`${expiryBaseUrl}/api/auth/phone/send-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone }),
      });
      assert.equal(sendRes.status, 200);
      const realCode = deliveredOtps.get(phone) || '';

      await new Promise((resolve) => setTimeout(resolve, 75));

      const expiredRes = await fetch(`${expiryBaseUrl}/api/auth/phone/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, otp: realCode }),
      });
      assert.equal(expiredRes.status, 410);
    });

    await runCase(
      results,
      'SMS OTP',
      'SMS provider rejection returns proxy-safe HTTP 422 JSON error (never 502 gateway HTML)',
      async () => {
        const failingApp = createApp({
          smsSender: async () => {
            throw new Error('Twilio authentication failed.');
          },
        });
        const failingServer = http.createServer(failingApp);
        await new Promise<void>((resolve) => failingServer.listen(0, '127.0.0.1', resolve));
        const failingPort = (failingServer.address() as AddressInfo).port;
        try {
          const res = await fetch(`http://127.0.0.1:${failingPort}/api/auth/phone/send-otp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone: '+919000000104' }),
          });
          assert.equal(res.status, 422);
          assert.match(res.headers.get('content-type') || '', /application\/json/);
          const body = (await res.json()) as { error?: string; code?: string };
          assert.equal(body.code, 'SMS_DELIVERY_FAILED');
          assert.match(body.error || '', /Twilio authentication failed/);
        } finally {
          await new Promise<void>((resolve) => failingServer.close(() => resolve()));
        }
      },
    );

    await runCase(
      results,
      'Phone Password Auth',
      'Phone + Password register enforces min length, blocks duplicates (409), rejects wrong password (401), and authorizes downloads (200)',
      async () => {
        const phone = '+919000000199';

        const shortPwRes = await fetch(`${otpBaseUrl}/api/auth/phone/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, password: '123', displayName: 'Short Pass' }),
        });
        assert.equal(shortPwRes.status, 400);

        const regRes = await fetch(`${otpBaseUrl}/api/auth/phone/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, password: 'StudyPassword!2026', displayName: 'Password Student' }),
        });
        assert.equal(regRes.status, 201);
        const regBody = (await regRes.json()) as {
          uid?: string;
          studentToken?: string;
          phoneNumber?: string;
          passwordHash?: string;
        };
        assert.ok(regBody.uid?.startsWith('phone_'));
        assert.equal(regBody.phoneNumber, phone);
        assert.ok(regBody.studentToken, 'Expected signed studentToken on register');
        assert.equal(regBody.passwordHash, undefined, 'Must never expose password hash');

        const dupRes = await fetch(`${otpBaseUrl}/api/auth/phone/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, password: 'AnotherPassword!2026', displayName: 'Duplicate' }),
        });
        assert.equal(dupRes.status, 409);

        const wrongPwRes = await fetch(`${otpBaseUrl}/api/auth/phone/login-password`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, password: 'WrongPassword!2026' }),
        });
        assert.equal(wrongPwRes.status, 401);

        const loginRes = await fetch(`${otpBaseUrl}/api/auth/phone/login-password`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, password: 'StudyPassword!2026' }),
        });
        assert.equal(loginRes.status, 200);
        const loginBody = (await loginRes.json()) as { studentToken?: string; uid?: string };
        assert.equal(loginBody.uid, regBody.uid);
        assert.ok(loginBody.studentToken, 'Expected signed studentToken on login');

        const catalogRes = await fetch(`${otpBaseUrl}/api/catalog/notes`);
        const catalogData = (await catalogRes.json()) as { notes?: Array<{ id: string; isPublished: boolean }> };
        const published = catalogData.notes?.find((n) => n.isPublished !== false);
        assert.ok(published, 'Expected a published study note');

        const dlTokenRes = await fetch(`${otpBaseUrl}/api/pdfs/download-token`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${loginBody.studentToken}`,
          },
          body: JSON.stringify({ noteId: published.id }),
        });
        assert.equal(dlTokenRes.status, 200);

        // Session check succeeds before logout, then /api/auth/logout revokes the token immediately
        const sessionOkRes = await fetch(`${otpBaseUrl}/api/auth/session`, {
          headers: { Authorization: `Bearer ${loginBody.studentToken}` },
        });
        assert.equal(sessionOkRes.status, 200);

        const logoutRes = await fetch(`${otpBaseUrl}/api/auth/logout`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${loginBody.studentToken}`,
          },
          body: JSON.stringify({}),
        });
        assert.equal(logoutRes.status, 200);
        const logoutBody = (await logoutRes.json()) as { loggedOut?: boolean; revokedCount?: number };
        assert.equal(logoutBody.loggedOut, true);
        assert.equal(logoutBody.revokedCount, 1);

        const sessionRevokedRes = await fetch(`${otpBaseUrl}/api/auth/session`, {
          headers: { Authorization: `Bearer ${loginBody.studentToken}` },
        });
        assert.equal(sessionRevokedRes.status, 401);

        const dlAfterLogoutRes = await fetch(`${otpBaseUrl}/api/pdfs/download-token`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${loginBody.studentToken}`,
          },
          body: JSON.stringify({ noteId: published.id }),
        });
        assert.equal(dlAfterLogoutRes.status, 401);
      },
    );

    await runCase(
      results,
      'SMS OTP',
      'Immediate OTP resend for the same phone is throttled by cooldown (429 with Retry-After)',
      async () => {
        const phone = '+919000000188';
        const firstRes = await fetch(`${otpBaseUrl}/api/auth/phone/send-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone }),
        });
        assert.equal(firstRes.status, 200);

        const secondRes = await fetch(`${otpBaseUrl}/api/auth/phone/send-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone }),
        });
        assert.equal(secondRes.status, 429);
        assert.ok(secondRes.headers.get('retry-after'), 'Expected Retry-After header during OTP cooldown');
      },
    );

    await runCase(
      results,
      'Persistent Auth State',
      'OTP challenges, attempt counts, resend cooldowns, rate limits, and revoked sessions survive server restarts',
      async () => {
        const tmpRestartRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'studynotes-restart-'));
        const restartPaths = resolveStoragePaths({ STORAGE_DIR: tmpRestartRoot }, rootDir);
        const restartOtps = new Map<string, string>();
        const smsSender = async (phone: string, code: string) => {
          restartOtps.set(phone, code);
        };

        const phone = '+919000000777';
        const appBeforeRestart = createApp({ storagePaths: restartPaths, smsSender });
        const serverBefore = http.createServer(appBeforeRestart);
        await new Promise<void>((resolve) => serverBefore.listen(0, '127.0.0.1', resolve));
        const urlBefore = `http://127.0.0.1:${(serverBefore.address() as AddressInfo).port}`;

        let revokedToken = '';
        let issuedCode = '';
        try {
          // 1. Issue OTP and record 1 wrong attempt before restart
          const sendRes = await fetch(`${urlBefore}/api/auth/phone/send-otp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone, displayName: 'Restart Resilient Student' }),
          });
          assert.equal(sendRes.status, 200);
          issuedCode = restartOtps.get(phone) || '';
          assert.match(issuedCode, /^[0-9]{6}$/);

          const wrongCode = issuedCode === '123456' ? '654321' : '123456';
          const wrongRes = await fetch(`${urlBefore}/api/auth/phone/verify-otp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone, otp: wrongCode }),
          });
          assert.equal(wrongRes.status, 401);
          const wrongBody = (await wrongRes.json()) as { attemptsRemaining?: number };
          assert.equal(wrongBody.attemptsRemaining, 4);

          // 2. Exhaust owner verify rate limit (12 requests) before restart
          for (let i = 0; i < 12; i += 1) {
            const res = await fetch(`${urlBefore}/api/owner/verify`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ password: 'wrong-password-for-limit-test' }),
            });
            assert.ok(res.status === 401 || res.status === 400);
          }

          // 3. Revoke a signed session token via /api/auth/logout before restart
          revokedToken = signToken({
            role: 'student',
            verified: true,
            uid: 'phone_restart_revoked',
            phone: '+919000000778',
            displayName: 'Revoked User',
            exp: Date.now() + 60 * 60 * 1000,
          });
          const logoutRes = await fetch(`${urlBefore}/api/auth/logout`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${revokedToken}`,
            },
            body: JSON.stringify({}),
          });
          assert.equal(logoutRes.status, 200);
          assert.equal(fs.existsSync(restartPaths.authStateFile), true, 'auth-state.json must exist on disk');
        } finally {
          await new Promise<void>((resolve) => serverBefore.close(() => resolve()));
        }

        // Simulate full server restart: instantiate a brand-new Express app pointing to the same storagePaths
        const appAfterRestart = createApp({ storagePaths: restartPaths, smsSender });
        const serverAfter = http.createServer(appAfterRestart);
        await new Promise<void>((resolve) => serverAfter.listen(0, '127.0.0.1', resolve));
        const urlAfter = `http://127.0.0.1:${(serverAfter.address() as AddressInfo).port}`;

        try {
          // Persisted rate limit must still block the 13th owner verify attempt after restart
          const blockedOwnerRes = await fetch(`${urlAfter}/api/owner/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: 'wrong-password-after-restart' }),
          });
          assert.equal(blockedOwnerRes.status, 429, 'Owner rate limit must persist across restarts');

          // Persisted OTP cooldown must still block immediate resend after restart
          const cooldownRes = await fetch(`${urlAfter}/api/auth/phone/send-otp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone }),
          });
          assert.equal(cooldownRes.status, 429, 'OTP resend cooldown must persist across restarts');

          // Persisted OTP attempt count must continue from 1/5 -> 2/5 (3 remaining) after restart
          const wrongCode = issuedCode === '123456' ? '654321' : '123456';
          const secondWrongRes = await fetch(`${urlAfter}/api/auth/phone/verify-otp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone, otp: wrongCode }),
          });
          assert.equal(secondWrongRes.status, 401);
          const secondWrongBody = (await secondWrongRes.json()) as { attemptsRemaining?: number };
          assert.equal(
            secondWrongBody.attemptsRemaining,
            3,
            'OTP failed attempt counter must persist across restarts',
          );

          // Valid OTP issued before restart must still verify cleanly after restart
          const verifyAfterRestartRes = await fetch(`${urlAfter}/api/auth/phone/verify-otp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone, otp: issuedCode }),
          });
          assert.equal(verifyAfterRestartRes.status, 200, 'Active OTP challenge must survive restart');

          // Revoked token from before restart must remain rejected after restart
          const revokedCheckRes = await fetch(`${urlAfter}/api/auth/session`, {
            headers: { Authorization: `Bearer ${revokedToken}` },
          });
          assert.equal(revokedCheckRes.status, 401, 'Revoked session token must remain blocked after restart');
        } finally {
          await new Promise<void>((resolve) => serverAfter.close(() => resolve()));
          fs.rmSync(tmpRestartRoot, { recursive: true, force: true });
        }
      },
    );
  } finally {
    await new Promise<void>((resolve) => otpServer.close(() => resolve()));
    await new Promise<void>((resolve) => expiryServer.close(() => resolve()));
    if (hadActivityBeforeOtp && activityBeforeOtp !== null) {
      fs.writeFileSync(activityFile, activityBeforeOtp, 'utf8');
    } else if (!hadActivityBeforeOtp && fs.existsSync(activityFile)) {
      fs.unlinkSync(activityFile);
    }
    if (hadStudentAccountsBefore && studentAccountsBefore !== null) {
      fs.writeFileSync(studentAccountsFile, studentAccountsBefore, 'utf8');
    } else if (!hadStudentAccountsBefore && fs.existsSync(studentAccountsFile)) {
      fs.unlinkSync(studentAccountsFile);
    }
    if (hadAuthStateBeforeOtp && authStateBeforeOtp !== null) {
      fs.writeFileSync(authStateFile, authStateBeforeOtp, 'utf8');
    } else if (!hadAuthStateBeforeOtp && fs.existsSync(authStateFile)) {
      fs.unlinkSync(authStateFile);
    }
  }

  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;
  console.log(`\nSecurity Verification Summary: ${passedCount}/${results.length} passed, ${failedCount} failed.\n`);

  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(currentFile)) {
  runSecurityTests().catch((err) => {
    console.error('Unhandled error in security test suite:', err);
    process.exit(1);
  });
}
