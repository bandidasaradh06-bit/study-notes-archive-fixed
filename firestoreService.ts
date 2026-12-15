import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase.ts';
import { BLUEPRINT_LIMITS, type NoteFormPayload } from './validation.ts';
import { STARTER_STUDY_NOTES } from '../data/seedNotes.ts';
import type { PurchaseRecord, StudyNote } from '../types/notes.ts';

function toIsoString(val: unknown): string {
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as Timestamp).toDate === 'function') {
    return (val as Timestamp).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export function subscribePublishedNotes(
  onData: (notes: StudyNote[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'notes';
  const q = query(
    collection(db, path),
    where('isPublished', '==', true),
    limit(60),
  );

  return onSnapshot(
    q,
    (snap) => {
      const items: StudyNote[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          title: String(data.title || ''),
          subject: String(data.subject || ''),
          courseCode: String(data.courseCode || ''),
          category: data.category,
          semester: String(data.semester || ''),
          academicYear: String(data.academicYear || ''),
          summary: String(data.summary || ''),
          topics: Array.isArray(data.topics) ? data.topics.map(String) : [],
          priceCents: Number(data.priceCents || 0),
          pageCount: Number(data.pageCount || 1),
          pdfFileId: String(data.pdfFileId || ''),
          fileName: String(data.fileName || ''),
          fileSizeBytes: Number(data.fileSizeBytes || 0),
          coverVariant: data.coverVariant || 'notes',
          authorName: String(data.authorName || ''),
          ownerId: String(data.ownerId || ''),
          isPublished: Boolean(data.isPublished),
          downloadsCount: Number(data.downloadsCount || 0),
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };
      });

      items.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    },
  );
}

export function subscribeAllNotesForAdmin(
  onData: (notes: StudyNote[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'notes';
  const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(80));
  return onSnapshot(
    q,
    (snap) => {
      const items: StudyNote[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          title: String(data.title || ''),
          subject: String(data.subject || ''),
          courseCode: String(data.courseCode || ''),
          category: data.category,
          semester: String(data.semester || ''),
          academicYear: String(data.academicYear || ''),
          summary: String(data.summary || ''),
          topics: Array.isArray(data.topics) ? data.topics.map(String) : [],
          priceCents: Number(data.priceCents || 0),
          pageCount: Number(data.pageCount || 1),
          pdfFileId: String(data.pdfFileId || ''),
          fileName: String(data.fileName || ''),
          fileSizeBytes: Number(data.fileSizeBytes || 0),
          coverVariant: data.coverVariant || 'notes',
          authorName: String(data.authorName || ''),
          ownerId: String(data.ownerId || ''),
          isPublished: Boolean(data.isPublished),
          downloadsCount: Number(data.downloadsCount || 0),
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    },
  );
}

export async function createNoteDocument(
  noteId: string,
  payload: NoteFormPayload,
  ownerId: string,
): Promise<void> {
  const path = `notes/${noteId}`;
  try {
    await setDoc(doc(db, 'notes', noteId), {
      title: payload.title,
      subject: payload.subject,
      courseCode: payload.courseCode,
      category: payload.category,
      semester: payload.semester,
      academicYear: payload.academicYear,
      summary: payload.summary,
      topics: payload.topics,
      priceCents: payload.priceCents,
      pageCount: payload.pageCount,
      pdfFileId: payload.pdfFileId,
      fileName: payload.fileName,
      fileSizeBytes: payload.fileSizeBytes,
      coverVariant: payload.coverVariant,
      authorName: payload.authorName,
      ownerId,
      isPublished: payload.isPublished,
      downloadsCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateNoteDocument(
  noteId: string,
  payload: NoteFormPayload,
): Promise<void> {
  const path = `notes/${noteId}`;
  try {
    await updateDoc(doc(db, 'notes', noteId), {
      title: payload.title,
      subject: payload.subject,
      courseCode: payload.courseCode,
      category: payload.category,
      semester: payload.semester,
      academicYear: payload.academicYear,
      summary: payload.summary,
      topics: payload.topics,
      priceCents: payload.priceCents,
      pageCount: payload.pageCount,
      pdfFileId: payload.pdfFileId,
      fileName: payload.fileName,
      fileSizeBytes: payload.fileSizeBytes,
      coverVariant: payload.coverVariant,
      authorName: payload.authorName,
      isPublished: payload.isPublished,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleNotePublished(noteId: string, isPublished: boolean): Promise<void> {
  const path = `notes/${noteId}`;
  try {
    await updateDoc(doc(db, 'notes', noteId), {
      isPublished,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteNoteDocument(noteId: string): Promise<void> {
  const path = `notes/${noteId}`;
  try {
    await deleteDoc(doc(db, 'notes', noteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function seedStarterCatalogToFirestore(ownerId: string): Promise<number> {
  let imported = 0;
  for (const seed of STARTER_STUDY_NOTES) {
    const ref = doc(db, 'notes', seed.id);
    try {
      const existing = await getDoc(ref);
      if (!existing.exists()) {
        await setDoc(ref, {
          title: seed.title,
          subject: seed.subject,
          courseCode: seed.courseCode,
          category: seed.category,
          semester: seed.semester,
          academicYear: seed.academicYear,
          summary: seed.summary,
          topics: seed.topics,
          priceCents: seed.priceCents,
          pageCount: seed.pageCount,
          pdfFileId: seed.pdfFileId,
          fileName: seed.fileName,
          fileSizeBytes: seed.fileSizeBytes,
          coverVariant: seed.coverVariant,
          authorName: seed.authorName,
          ownerId,
          isPublished: true,
          downloadsCount: seed.downloadsCount,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        imported += 1;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `notes/${seed.id}`);
    }
  }
  return imported;
}

export async function upsertUserProfile(
  uid: string,
  displayName: string,
  email: string | null,
  phoneNumber: string | null,
): Promise<void> {
  const path = `users/${uid}`;
  const safeName = (displayName || 'Student').trim().slice(0, BLUEPRINT_LIMITS.displayNameMax) || 'Student';
  const safeEmail = email ? email.trim().slice(0, BLUEPRINT_LIMITS.emailMax) : '';
  const safePhone = phoneNumber ? phoneNumber.trim().slice(0, BLUEPRINT_LIMITS.phoneMax) : '';

  try {
    const ref = doc(db, 'users', uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        displayName: safeName,
        email: safeEmail,
        phoneNumber: safePhone,
        role: 'student',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName: safeName,
        email: safeEmail,
        phoneNumber: safePhone,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function checkIsAdminRecord(uid: string): Promise<boolean> {
  const path = `admins/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function fetchUserPurchases(uid: string): Promise<PurchaseRecord[]> {
  const path = 'purchases';
  try {
    const q = query(collection(db, path), where('userId', '==', uid), limit(60));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          userId: String(data.userId || ''),
          noteId: String(data.noteId || ''),
          noteTitle: String(data.noteTitle || ''),
          pdfFileId: String(data.pdfFileId || ''),
          amountCents: Number(data.amountCents || 0),
          paymentMethod: data.paymentMethod,
          transactionRef: String(data.transactionRef || ''),
          status: 'completed' as const,
          createdAt: toIsoString(data.createdAt),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllPurchasesForAdmin(): Promise<PurchaseRecord[]> {
  const path = 'purchases';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(80));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        userId: String(data.userId || ''),
        noteId: String(data.noteId || ''),
        noteTitle: String(data.noteTitle || ''),
        pdfFileId: String(data.pdfFileId || ''),
        amountCents: Number(data.amountCents || 0),
        paymentMethod: data.paymentMethod,
        transactionRef: String(data.transactionRef || ''),
        status: 'completed' as const,
        createdAt: toIsoString(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function recordPurchaseInFirestore(record: PurchaseRecord): Promise<void> {
  const path = `purchases/${record.id}`;
  try {
    const noteSnap = await getDoc(doc(db, 'notes', record.noteId));
    if (!noteSnap.exists()) {
      // Starter note not yet seeded into Firestore; server entitlements already saved it
      return;
    }

    await setDoc(doc(db, 'purchases', record.id), {
      userId: record.userId,
      noteId: record.noteId,
      noteTitle: record.noteTitle.slice(0, BLUEPRINT_LIMITS.titleMax),
      pdfFileId: record.pdfFileId,
      amountCents: record.amountCents,
      paymentMethod: record.paymentMethod,
      transactionRef: record.transactionRef.slice(0, BLUEPRINT_LIMITS.transactionRefMax),
      status: 'completed',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
