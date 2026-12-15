import { NOTE_CATEGORIES, type CoverVariant, type NoteCategory, type PaymentMethod } from '../types/notes.ts';

// Synchronized verbatim with firebase-blueprint.json & firestore.rules
export const BLUEPRINT_LIMITS = {
  idPattern: /^[a-zA-Z0-9_-]+$/,
  courseCodePattern: /^[A-Za-z0-9\-\s]+$/,
  titleMin: 3,
  titleMax: 160,
  subjectMin: 2,
  subjectMax: 80,
  courseCodeMin: 2,
  courseCodeMax: 24,
  semesterMin: 2,
  semesterMax: 40,
  academicYearMin: 4,
  academicYearMax: 16,
  summaryMin: 10,
  summaryMax: 1200,
  topicsMax: 10,
  topicItemMax: 120,
  authorMin: 2,
  authorMax: 80,
  fileNameMin: 5,
  fileNameMax: 180,
  maxPriceCents: 100000,
  maxPageCount: 2000,
  displayNameMax: 100,
  emailMax: 180,
  phoneMax: 32,
  transactionRefMax: 64,
} as const;

export const ALLOWED_COVER_VARIANTS: CoverVariant[] = ['notes', 'exam', 'syllabus', 'guide'];
export const ALLOWED_PAYMENT_METHODS: PaymentMethod[] = ['UPI', 'Card', 'Campus Wallet', 'Free'];

export interface NoteFormPayload {
  title: string;
  subject: string;
  courseCode: string;
  category: NoteCategory;
  semester: string;
  academicYear: string;
  summary: string;
  topics: string[];
  priceCents: number;
  pageCount: number;
  pdfFileId: string;
  fileName: string;
  fileSizeBytes: number;
  coverVariant: CoverVariant;
  authorName: string;
  isPublished: boolean;
}

export function sanitizeNoteForm(input: NoteFormPayload): {
  valid: boolean;
  error?: string;
  sanitized?: NoteFormPayload;
} {
  const title = input.title.trim().slice(0, BLUEPRINT_LIMITS.titleMax);
  const subject = input.subject.trim().slice(0, BLUEPRINT_LIMITS.subjectMax);
  const courseCode = input.courseCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\-\s]/g, '')
    .slice(0, BLUEPRINT_LIMITS.courseCodeMax);
  const semester = input.semester.trim().slice(0, BLUEPRINT_LIMITS.semesterMax);
  const academicYear = input.academicYear.trim().slice(0, BLUEPRINT_LIMITS.academicYearMax);
  const summary = input.summary.trim().slice(0, BLUEPRINT_LIMITS.summaryMax);
  const authorName = input.authorName.trim().slice(0, BLUEPRINT_LIMITS.authorMax);
  const pdfFileId = input.pdfFileId.trim().slice(0, 128);
  const fileName = input.fileName.trim().slice(0, BLUEPRINT_LIMITS.fileNameMax);

  const topics = input.topics
    .map((t) => t.trim().slice(0, BLUEPRINT_LIMITS.topicItemMax))
    .filter((t) => t.length > 0)
    .slice(0, BLUEPRINT_LIMITS.topicsMax);

  if (title.length < BLUEPRINT_LIMITS.titleMin) {
    return { valid: false, error: 'Title must be at least 3 characters.' };
  }
  if (subject.length < BLUEPRINT_LIMITS.subjectMin) {
    return { valid: false, error: 'Subject name must be at least 2 characters.' };
  }
  if (courseCode.length < BLUEPRINT_LIMITS.courseCodeMin || !BLUEPRINT_LIMITS.courseCodePattern.test(courseCode)) {
    return { valid: false, error: 'Course code must contain letters, numbers, or hyphens (e.g. CS-301).' };
  }
  if (!NOTE_CATEGORIES.includes(input.category)) {
    return { valid: false, error: 'Select a valid material category.' };
  }
  if (semester.length < BLUEPRINT_LIMITS.semesterMin) {
    return { valid: false, error: 'Enter a valid semester label.' };
  }
  if (academicYear.length < BLUEPRINT_LIMITS.academicYearMin) {
    return { valid: false, error: 'Enter a valid academic year (e.g. 2026-27).' };
  }
  if (summary.length < BLUEPRINT_LIMITS.summaryMin) {
    return { valid: false, error: 'Summary must be at least 10 characters.' };
  }
  if (topics.length === 0) {
    return { valid: false, error: 'Add at least one chapter or syllabus topic.' };
  }
  if (authorName.length < BLUEPRINT_LIMITS.authorMin) {
    return { valid: false, error: 'Enter an author or faculty name.' };
  }
  if (!BLUEPRINT_LIMITS.idPattern.test(pdfFileId) || pdfFileId.length < 3) {
    return { valid: false, error: 'Upload a PDF file or assign a valid PDF identifier.' };
  }
  if (fileName.length < BLUEPRINT_LIMITS.fileNameMin) {
    return { valid: false, error: 'Provide a valid PDF filename.' };
  }

  const priceCents = Math.max(0, Math.min(BLUEPRINT_LIMITS.maxPriceCents, Math.round(input.priceCents)));
  const pageCount = Math.max(1, Math.min(BLUEPRINT_LIMITS.maxPageCount, Math.round(input.pageCount)));
  const fileSizeBytes = Math.max(1024, Math.min(20_000_000, Math.round(input.fileSizeBytes)));
  const coverVariant = ALLOWED_COVER_VARIANTS.includes(input.coverVariant) ? input.coverVariant : 'notes';

  return {
    valid: true,
    sanitized: {
      title,
      subject,
      courseCode,
      category: input.category,
      semester,
      academicYear,
      summary,
      topics,
      priceCents,
      pageCount,
      pdfFileId,
      fileName,
      fileSizeBytes,
      coverVariant,
      authorName,
      isPublished: Boolean(input.isPublished),
    },
  };
}

export function inferCoverVariant(category: NoteCategory): CoverVariant {
  switch (category) {
    case 'Subject Notes':
      return 'notes';
    case 'Exam Papers':
      return 'exam';
    case 'Syllabus':
      return 'syllabus';
    case 'Study Guides':
      return 'guide';
  }
}
