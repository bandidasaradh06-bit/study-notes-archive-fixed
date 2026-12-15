import React, { useState, useEffect, useRef } from 'react';
import {
  Shield,
  Lock,
  Unlock,
  Upload,
  Trash2,
  Edit3,
  Eye,
  EyeOff,
  CheckCircle2,
  Loader2,
  FileText,
  ArrowLeft,
  Users,
  LogIn,
  LogOut,
  Clock,
  RefreshCw,
} from 'lucide-react';
import {
  NOTE_CATEGORIES,
  SUBJECT_LIST,
  formatFileSize,
  type AuthUserSession,
  type NoteCategory,
  type OwnerActivitySummary,
  type StudyNote,
} from '../types/notes.ts';
import {
  createNoteDocument,
  deleteNoteDocument,
  subscribeAllNotesForAdmin,
  toggleNotePublished,
  updateNoteDocument,
} from '../lib/firestoreService.ts';
import { parseJsonResponse } from '../lib/safeJson.ts';
import { auth } from '../lib/firebase.ts';
import { inferCoverVariant, sanitizeNoteForm } from '../lib/validation.ts';

export type AdminTab = 'catalog' | 'upload' | 'activity';

interface AdminDashboardProps {
  user: AuthUserSession | null;
  ownerToken: string | null;
  initialTab?: AdminTab;
  onOwnerTokenChange: (token: string | null) => void;
  onCatalogMutated: () => void;
  onOpenOwnerLogin: () => void;
  onBackToLibrary: () => void;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
}

interface OwnerPasswordStatus {
  configured: boolean;
  source: 'env' | 'claimed' | 'unset';
}

const EMPTY_FORM = {
  title: '',
  subject: 'Computer Science',
  courseCode: '',
  category: 'Subject Notes' as NoteCategory,
  semester: 'Semester 4',
  academicYear: '2026-27',
  summary: '',
  topicsText: '',
  authorName: '',
  isPublished: true,
  pdfFileId: '',
  fileName: '',
  fileSizeBytes: 0,
  pageCount: 12,
};

export function AdminDashboard({
  user,
  ownerToken,
  initialTab = 'catalog',
  onOwnerTokenChange,
  onCatalogMutated,
  onOpenOwnerLogin,
  onBackToLibrary,
  onNotify,
}: AdminDashboardProps) {
  const [passwordStatus, setPasswordStatus] = useState<OwnerPasswordStatus | null>(null);
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  const [serverNotes, setServerNotes] = useState<StudyNote[]>([]);
  const [firestoreNotes, setFirestoreNotes] = useState<StudyNote[]>([]);
  const [activitySummary, setActivitySummary] = useState<OwnerActivitySummary>({
    totalLogins: 0,
    totalLogouts: 0,
    uniqueUsers: 0,
    currentlyActive: 0,
    history: [],
  });
  const [activityFilter, setActivityFilter] = useState<'all' | 'login' | 'logout'>('all');
  const [refreshingActivity, setRefreshingActivity] = useState(false);
  const [loadingNotes, setLoadingNotes] = useState(true);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const hasFirebaseAdmin = Boolean(user?.isAdmin && auth.currentUser && user.provider === 'google');

  async function refreshActivityData(activeToken: string | null) {
    if (!activeToken) return;
    setRefreshingActivity(true);
    try {
      const res = await fetch('/api/owner/activity', {
        headers: { Authorization: `Bearer ${activeToken}` },
      });
      const data = await parseJsonResponse<Partial<OwnerActivitySummary>>(res).catch(
        () => ({}) as Partial<OwnerActivitySummary>,
      );
      if (res.ok && Array.isArray(data.history)) {
        setActivitySummary({
          totalLogins: Number(data.totalLogins) || 0,
          totalLogouts: Number(data.totalLogouts) || 0,
          uniqueUsers: Number(data.uniqueUsers) || 0,
          currentlyActive: Number(data.currentlyActive) || 0,
          history: data.history,
        });
      }
    } finally {
      setRefreshingActivity(false);
    }
  }

  async function refreshServerAdminData(activeToken: string | null) {
    try {
      const headers: Record<string, string> = activeToken
        ? { Authorization: `Bearer ${activeToken}` }
        : {};
      const notesRes = await fetch('/api/catalog/notes', { headers });
      const notesData = await parseJsonResponse<{ notes?: StudyNote[] }>(notesRes).catch(() => ({
        notes: undefined,
      }));
      if (notesRes.ok && Array.isArray(notesData.notes)) {
        setServerNotes(notesData.notes);
      }

      if (activeToken) {
        await refreshActivityData(activeToken);
      }
    } finally {
      setLoadingNotes(false);
    }
  }

  useEffect(() => {
    fetch('/api/owner/status')
      .then((res) => parseJsonResponse<OwnerPasswordStatus>(res))
      .then((data) => setPasswordStatus(data))
      .catch(() => setPasswordStatus({ configured: false, source: 'unset' }));
  }, []);

  useEffect(() => {
    if (!user?.isAdmin) {
      setLoadingNotes(false);
      return;
    }

    setLoadingNotes(true);
    void refreshServerAdminData(ownerToken);

    if (hasFirebaseAdmin) {
      const unsub = subscribeAllNotesForAdmin(
        (items) => setFirestoreNotes(items),
        () => {},
      );
      return unsub;
    }
  }, [user?.isAdmin, ownerToken, hasFirebaseAdmin]);

  // Combine server + Firestore catalog cleanly (preferring latest by id)
  const adminNotes = React.useMemo(() => {
    const map = new Map<string, StudyNote>();
    for (const item of serverNotes) map.set(item.id, item);
    for (const item of firestoreNotes) map.set(item.id, item);
    return Array.from(map.values()).sort((a, b) =>
      String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')),
    );
  }, [serverNotes, firestoreNotes]);

  async function handleSetupOwnerPassword(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    if (passwordInput.trim().length < 8) {
      setAuthError('Password must be at least 8 characters.');
      return;
    }
    if (passwordInput !== confirmPasswordInput) {
      setAuthError('Passwords do not match.');
      return;
    }
    setAuthLoading(true);
    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : null;
      if (!idToken) {
        throw new Error('Sign in with your verified Owner Google Account to initialize the owner password.');
      }
      const res = await fetch('/api/owner/setup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ password: passwordInput.trim() }),
      });
      const data = await parseJsonResponse<{ token?: string; error?: string }>(
        res,
        'Could not save owner password. Please refresh the page and try again.',
      );
      if (!res.ok || !data.token) throw new Error(data.error || 'Could not save password.');
      onOwnerTokenChange(data.token);
      setPasswordStatus({ configured: true, source: 'claimed' });
      setPasswordInput('');
      setConfirmPasswordInput('');
      onNotify('Owner password configured and unlocked.', 'success');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to save password.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleVerifyOwnerPassword(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    if (!passwordInput.trim()) return;
    setAuthLoading(true);
    try {
      const res = await fetch('/api/owner/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: passwordInput.trim() }),
      });
      const data = await parseJsonResponse<{ token?: string; error?: string }>(
        res,
        'Could not verify owner password. Please refresh the page and try again.',
      );
      if (!res.ok || !data.token) throw new Error(data.error || 'Incorrect owner password.');
      onOwnerTokenChange(data.token);
      setPasswordInput('');
      onNotify('Upload access unlocked.', 'success');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handlePdfFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !ownerToken) return;
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setFormError('Only PDF files (.pdf) are supported.');
      return;
    }

    setFormError(null);
    setUploadingPdf(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/pdfs/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: fd,
      });
      const data = await parseJsonResponse<{
        pdfFileId?: string;
        fileName?: string;
        fileSizeBytes?: number;
        pageCount?: number;
        error?: string;
      }>(res, 'PDF upload failed. Please refresh the page and try again.');
      if (!res.ok || !data.pdfFileId) throw new Error(data.error || 'PDF upload failed.');

      setForm((prev) => ({
        ...prev,
        pdfFileId: data.pdfFileId || '',
        fileName: data.fileName || file.name,
        fileSizeBytes: data.fileSizeBytes ?? file.size,
        pageCount: data.pageCount ?? 1,
      }));
      onNotify(`Uploaded ${data.fileName || file.name} (${data.pageCount ?? 1} pages).`, 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'PDF upload failed.');
    } finally {
      setUploadingPdf(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleSaveNote(e: React.FormEvent) {
    e.preventDefault();
    if (!user?.isAdmin || !ownerToken) {
      setFormError('Unlock with your Owner Password first.');
      return;
    }

    setFormError(null);
    const priceCents = 0;
    const topics = form.topicsText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    const pdfFileId =
      form.pdfFileId || `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const fileName =
      form.fileName ||
      `${(form.courseCode || 'STUDY').replace(/\s+/g, '-')}-${form.category.replace(/\s+/g, '-')}.pdf`;

    const result = sanitizeNoteForm({
      title: form.title,
      subject: form.subject,
      courseCode: form.courseCode,
      category: form.category,
      semester: form.semester,
      academicYear: form.academicYear,
      summary: form.summary,
      topics,
      priceCents,
      pageCount: form.pageCount || 12,
      pdfFileId,
      fileName,
      fileSizeBytes: form.fileSizeBytes || 850_000,
      coverVariant: inferCoverVariant(form.category),
      authorName: form.authorName || user.displayName,
      isPublished: form.isPublished,
    });

    if (!result.valid || !result.sanitized) {
      setFormError(result.error || 'Please check the form fields.');
      return;
    }

    setSavingNote(true);
    try {
      const noteId =
        editingNoteId || `note_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

      // Save authoritatively to server catalog
      const res = await fetch('/api/catalog/notes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ noteId, ...result.sanitized }),
      });
      const data = await parseJsonResponse<{ error?: string }>(
        res,
        'Could not save study material. Please refresh the page and try again.',
      );
      if (!res.ok) throw new Error(data.error || 'Failed to save material.');

      // Also sync to Firestore if signed in with Owner Google account
      if (hasFirebaseAdmin) {
        if (editingNoteId) {
          await updateNoteDocument(noteId, result.sanitized).catch(() =>
            createNoteDocument(noteId, result.sanitized!, user.uid),
          );
        } else {
          await createNoteDocument(noteId, result.sanitized, user.uid);
        }
      }

      await refreshServerAdminData(ownerToken);
      onCatalogMutated();
      onNotify(editingNoteId ? 'Material updated.' : 'Study material published.', 'success');
      setForm(EMPTY_FORM);
      setEditingNoteId(null);
      setActiveTab('catalog');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save study material.');
    } finally {
      setSavingNote(false);
    }
  }

  function handleStartEdit(note: StudyNote) {
    setEditingNoteId(note.id);
    setForm({
      title: note.title,
      subject: note.subject,
      courseCode: note.courseCode,
      category: note.category,
      semester: note.semester,
      academicYear: note.academicYear,
      summary: note.summary,
      topicsText: note.topics.join('\n'),
      authorName: note.authorName,
      isPublished: note.isPublished,
      pdfFileId: note.pdfFileId,
      fileName: note.fileName,
      fileSizeBytes: note.fileSizeBytes,
      pageCount: note.pageCount,
    });
    setFormError(null);
    setActiveTab('upload');
  }

  async function handleToggleVisibility(note: StudyNote) {
    if (!ownerToken) {
      onNotify('Verify your owner password first.', 'error');
      return;
    }
    try {
      await fetch(`/api/catalog/notes/${encodeURIComponent(note.id)}/publish`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ isPublished: !note.isPublished }),
      });
      if (hasFirebaseAdmin && firestoreNotes.some((n) => n.id === note.id)) {
        await toggleNotePublished(note.id, !note.isPublished);
      }
      await refreshServerAdminData(ownerToken);
      onCatalogMutated();
    } catch {
      onNotify('Could not update visibility.', 'error');
    }
  }

  async function handleDeleteNote(note: StudyNote) {
    if (!ownerToken) {
      onNotify('Verify your owner password first.', 'error');
      return;
    }
    try {
      await fetch(`/api/catalog/notes/${encodeURIComponent(note.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      if (hasFirebaseAdmin && firestoreNotes.some((n) => n.id === note.id)) {
        await deleteNoteDocument(note.id);
      }
      setConfirmDeleteId(null);
      await refreshServerAdminData(ownerToken);
      onCatalogMutated();
      onNotify(`Deleted "${note.title}".`, 'success');
    } catch {
      onNotify('Could not delete material.', 'error');
    }
  }

  if (!user?.isAdmin) {
    return (
      <section className="max-w-xl mx-auto px-6 py-16">
        <div className="bg-white border border-slate-200 rounded-2xl p-8">
          <div className="flex items-center gap-2.5 text-slate-900 mb-2">
            <Shield className="w-5 h-5 text-blue-700" />
            <h1 className="text-2xl font-semibold">Owner Access Required</h1>
          </div>
          <p className="text-sm text-slate-600">
            Sign in with Owner Super Login to upload PDFs and manage notes.
          </p>
          <div className="mt-6 flex items-center gap-3">
            <button
              type="button"
              onClick={onOpenOwnerLogin}
              className="px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              Owner Super Login
            </button>
            <button
              type="button"
              onClick={onBackToLibrary}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Notes
            </button>
          </div>
        </div>
      </section>
    );
  }

  const publishedCount = adminNotes.filter((n) => n.isPublished).length;
  const filteredHistory = activitySummary.history.filter((entry) =>
    activityFilter === 'all' ? true : entry.eventType === activityFilter,
  );

  return (
    <section className="max-w-7xl mx-auto px-6 py-8 space-y-6">
      {/* Executive Navy-Indigo Owner Header Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-slate-900 via-indigo-950 to-blue-950 text-white p-6 sm:p-7 shadow-sm border border-indigo-500/20">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-mono text-cyan-300">Owner Control Center</p>
            <h1 className="text-2xl sm:text-3xl font-semibold text-white mt-1 tracking-tight">
              Owner Dashboard
            </h1>
            <p className="text-xs sm:text-sm text-indigo-200 mt-1.5 tabular-nums">
              {user.displayName} · {publishedCount} published · {activitySummary.totalLogins} logins ·{' '}
              {activitySummary.totalLogouts} logouts
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {ownerToken ? (
              <button
                type="button"
                onClick={() => {
                  onOwnerTokenChange(null);
                  onNotify('Upload session locked.', 'success');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-950 bg-emerald-300 hover:bg-emerald-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Unlock className="w-3.5 h-3.5" />
                Unlocked · Lock
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-950 bg-amber-300 rounded-lg whitespace-nowrap">
                <Lock className="w-3.5 h-3.5" />
                Password Locked
              </span>
            )}
            <button
              type="button"
              onClick={onBackToLibrary}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-white/10 border border-white/20 hover:bg-white/20 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              Student View
            </button>
          </div>
        </div>
      </div>

      {/* Password Gate (only shown if signed in via Google Admin without unlocking upload password yet) */}
      {!ownerToken && passwordStatus && (
        <div className="bg-white border border-indigo-200 rounded-xl p-5 max-w-lg shadow-xs">
          <h2 className="text-base font-semibold text-slate-950 mb-2">
            {passwordStatus.configured ? 'Enter Owner Upload Password' : 'Set Owner Upload Password'}
          </h2>
          {authError && (
            <div className="mb-3 p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              {authError}
            </div>
          )}
          {passwordStatus.configured ? (
            <form onSubmit={handleVerifyOwnerPassword} className="flex gap-2.5">
              <input
                type="password"
                required
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Owner password"
                className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700"
              />
              <button
                type="submit"
                disabled={authLoading}
                className="px-4 py-2 text-sm font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {authLoading ? 'Verifying...' : 'Unlock'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleSetupOwnerPassword} className="space-y-2.5">
              <input
                type="password"
                required
                minLength={8}
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Create password (min 8 chars)"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700"
              />
              <input
                type="password"
                required
                minLength={8}
                value={confirmPasswordInput}
                onChange={(e) => setConfirmPasswordInput(e.target.value)}
                placeholder="Confirm password"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700"
              />
              <button
                type="submit"
                disabled={authLoading}
                className="px-4 py-2 text-sm font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg cursor-pointer disabled:opacity-60"
              >
                {authLoading ? 'Saving...' : 'Save & Unlock'}
              </button>
            </form>
          )}
        </div>
      )}

      {/* Workspace Tabs + Add Button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-indigo-100/80 rounded-lg">
          {(
            [
              { id: 'catalog', label: `Catalog (${adminNotes.length})` },
              { id: 'upload', label: editingNoteId ? 'Edit Note' : 'Upload PDF' },
              { id: 'activity', label: `Login History (${activitySummary.history.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                if (tab.id !== 'upload') setEditingNoteId(null);
                setActiveTab(tab.id);
                if (tab.id === 'activity' && ownerToken) {
                  void refreshActivityData(ownerToken);
                }
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-indigo-800 text-white shadow-xs'
                  : 'text-indigo-950/75 hover:text-indigo-950'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            setEditingNoteId(null);
            setForm(EMPTY_FORM);
            setActiveTab('upload');
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shadow-xs"
        >
          <Upload className="w-3.5 h-3.5" />
          Upload Notes / PDF
        </button>
      </div>

      {/* Catalog Table */}
      {activeTab === 'catalog' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          {loadingNotes ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading catalog...</div>
          ) : adminNotes.length === 0 ? (
            <div className="p-10 text-center">
              <FileText className="w-7 h-7 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-900">No study materials yet</p>
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-5">Material</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {adminNotes.map((note) => (
                  <tr key={note.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-5">
                      <p className="font-semibold text-slate-900">{note.title}</p>
                      <p className="text-xs text-slate-500">
                        <span className="font-mono text-blue-800">{note.courseCode}</span> · {note.subject} ·{' '}
                        {note.pageCount} pages
                      </p>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-700 whitespace-nowrap">{note.category}</td>
                    <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                      <span className={note.isPublished ? 'text-emerald-700 font-medium' : 'text-slate-500'}>
                        {note.isPublished ? 'Published' : 'Hidden'}
                      </span>
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggleVisibility(note)}
                          title={note.isPublished ? 'Hide' : 'Publish'}
                          className="p-2 text-slate-600 hover:text-slate-950 hover:bg-slate-100 rounded-lg cursor-pointer"
                        >
                          {note.isPublished ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStartEdit(note)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:text-blue-700 hover:bg-blue-50 rounded-lg cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Edit
                        </button>
                        {confirmDeleteId === note.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteNote(note)}
                              className="px-2.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(note.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-lg cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Upload & Add Material Form */}
      {activeTab === 'upload' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-3xl">
          <h2 className="text-xl font-semibold text-slate-950">
            {editingNoteId ? 'Edit Study Material' : 'Upload PDF & Add Material'}
          </h2>

          {formError && (
            <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              {formError}
            </div>
          )}

          <form onSubmit={handleSaveNote} className="mt-5 space-y-5">
            <div className="p-4 rounded-xl bg-slate-50 border border-dashed border-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Upload className="w-5 h-5 text-blue-700 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    {form.fileName || 'Attach PDF File (max 15 MB)'}
                  </p>
                  {form.fileName && (
                    <p className="text-xs text-slate-500">
                      {form.pageCount} pages · {formatFileSize(form.fileSizeBytes)}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={handlePdfFileSelect}
                  className="hidden"
                  id="owner-pdf-input"
                />
                <label
                  htmlFor="owner-pdf-input"
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border whitespace-nowrap ${
                    ownerToken
                      ? 'bg-white text-slate-900 border-slate-300 hover:bg-slate-100 cursor-pointer'
                      : 'bg-slate-100 text-slate-400 border-slate-200 pointer-events-none'
                  }`}
                >
                  {uploadingPdf ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Uploading...
                    </>
                  ) : (
                    <>
                      <Upload className="w-3.5 h-3.5" />
                      {form.fileName ? 'Replace PDF' : 'Upload PDF'}
                    </>
                  )}
                </label>
                {form.fileName && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (ownerToken && form.pdfFileId.startsWith('pdf_')) {
                        await fetch(`/api/pdfs/${encodeURIComponent(form.pdfFileId)}`, {
                          method: 'DELETE',
                          headers: { Authorization: `Bearer ${ownerToken}` },
                        }).catch(() => {});
                      }
                      setForm((prev) => ({
                        ...prev,
                        pdfFileId: '',
                        fileName: '',
                        fileSizeBytes: 0,
                      }));
                      onNotify('Attached PDF removed.', 'success');
                    }}
                    className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete PDF
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Title</label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                  placeholder="e.g. Operating Systems Complete Notes"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                <select
                  value={form.category}
                  onChange={(e) => setForm((p) => ({ ...p, category: e.target.value as NoteCategory }))}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                >
                  {NOTE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Subject</label>
                <input
                  type="text"
                  list="foliodesk-subjects"
                  required
                  value={form.subject}
                  onChange={(e) => setForm((p) => ({ ...p, subject: e.target.value }))}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
                <datalist id="foliodesk-subjects">
                  {SUBJECT_LIST.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Course Code</label>
                <input
                  type="text"
                  required
                  value={form.courseCode}
                  onChange={(e) => setForm((p) => ({ ...p, courseCode: e.target.value }))}
                  placeholder="CS-304"
                  className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Academic Year</label>
                <input
                  type="text"
                  required
                  value={form.academicYear}
                  onChange={(e) => setForm((p) => ({ ...p, academicYear: e.target.value }))}
                  placeholder="2026-27"
                  className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Semester</label>
                <input
                  type="text"
                  required
                  value={form.semester}
                  onChange={(e) => setForm((p) => ({ ...p, semester: e.target.value }))}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Author</label>
                <input
                  type="text"
                  required
                  value={form.authorName}
                  onChange={(e) => setForm((p) => ({ ...p, authorName: e.target.value }))}
                  placeholder="Faculty or Owner name"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Summary</label>
                <textarea
                  rows={2}
                  required
                  value={form.summary}
                  onChange={(e) => setForm((p) => ({ ...p, summary: e.target.value }))}
                  placeholder="Brief overview of what this PDF covers..."
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Topics (one per line)
                </label>
                <textarea
                  rows={3}
                  required
                  value={form.topicsText}
                  onChange={(e) => setForm((p) => ({ ...p, topicsText: e.target.value }))}
                  placeholder={'Unit 1: Core Concepts\nUnit 2: Solved Exam Questions'}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isPublished}
                onChange={(e) => setForm((p) => ({ ...p, isPublished: e.target.checked }))}
                className="w-4 h-4 rounded border-slate-300 text-blue-700"
              />
              Publish immediately
            </label>

            <div className="pt-3 border-t border-slate-200 flex items-center gap-3">
              <button
                type="submit"
                disabled={savingNote || !ownerToken}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60"
              >
                {savingNote ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                {editingNoteId ? 'Save Changes' : 'Publish Material'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingNoteId(null);
                  setForm(EMPTY_FORM);
                  setActiveTab('catalog');
                }}
                className="px-4 py-2.5 text-sm font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Login & Logout History Tab (Owner Only) */}
      {activeTab === 'activity' && (
        <div className="space-y-5">
          {!ownerToken ? (
            <div className="bg-white border border-indigo-200 rounded-xl p-8 text-center">
              <Lock className="w-7 h-7 text-indigo-600 mx-auto mb-2.5" />
              <p className="text-sm font-semibold text-slate-950">Unlock with Owner Password to view Login History</p>
              <p className="text-xs text-slate-500 mt-1">
                Student and owner login/logout timestamps are private to the verified owner session.
              </p>
            </div>
          ) : (
            <>
              {/* 4 Colorful Summary Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-gradient-to-br from-emerald-50 to-teal-50 border border-emerald-200 rounded-xl p-5">
                  <div className="flex items-center justify-between text-emerald-800">
                    <span className="text-xs font-semibold">Currently Logged In</span>
                    <Users className="w-4 h-4 text-emerald-700" />
                  </div>
                  <p className="mt-2 text-3xl font-bold text-emerald-950 tabular-nums">
                    {activitySummary.currentlyActive}
                  </p>
                  <p className="mt-1 text-xs text-emerald-800/80">Active sessions right now</p>
                </div>

                <div className="bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-200 rounded-xl p-5">
                  <div className="flex items-center justify-between text-blue-800">
                    <span className="text-xs font-semibold">Total Logins</span>
                    <LogIn className="w-4 h-4 text-blue-700" />
                  </div>
                  <p className="mt-2 text-3xl font-bold text-blue-950 tabular-nums">
                    {activitySummary.totalLogins}
                  </p>
                  <p className="mt-1 text-xs text-blue-800/80">Recorded sign-in events</p>
                </div>

                <div className="bg-gradient-to-br from-rose-50 to-orange-50 border border-rose-200 rounded-xl p-5">
                  <div className="flex items-center justify-between text-rose-800">
                    <span className="text-xs font-semibold">Total Logouts</span>
                    <LogOut className="w-4 h-4 text-rose-700" />
                  </div>
                  <p className="mt-2 text-3xl font-bold text-rose-950 tabular-nums">
                    {activitySummary.totalLogouts}
                  </p>
                  <p className="mt-1 text-xs text-rose-800/80">Recorded sign-out events</p>
                </div>

                <div className="bg-gradient-to-br from-violet-50 to-purple-50 border border-violet-200 rounded-xl p-5">
                  <div className="flex items-center justify-between text-violet-800">
                    <span className="text-xs font-semibold">Unique People</span>
                    <Clock className="w-4 h-4 text-violet-700" />
                  </div>
                  <p className="mt-2 text-3xl font-bold text-violet-950 tabular-nums">
                    {activitySummary.uniqueUsers}
                  </p>
                  <p className="mt-1 text-xs text-violet-800/80">Distinct accounts seen</p>
                </div>
              </div>

              {/* Filter & Refresh Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-1 p-1 bg-white border border-indigo-200/80 rounded-lg">
                  {(
                    [
                      { id: 'all', label: `All Events (${activitySummary.history.length})` },
                      { id: 'login', label: `Logins (${activitySummary.totalLogins})` },
                      { id: 'logout', label: `Logouts (${activitySummary.totalLogouts})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setActivityFilter(f.id)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        activityFilter === f.id
                          ? 'bg-indigo-700 text-white'
                          : 'text-slate-600 hover:text-slate-950'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={refreshingActivity}
                  onClick={() => void refreshActivityData(ownerToken)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-800 bg-white border border-indigo-200 hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshingActivity ? 'animate-spin' : ''}`} />
                  Refresh History
                </button>
              </div>

              {/* Chronological History Table */}
              <div className="bg-white border border-indigo-200/70 rounded-xl overflow-x-auto shadow-xs">
                {filteredHistory.length === 0 ? (
                  <div className="p-10 text-center">
                    <Clock className="w-7 h-7 text-slate-400 mx-auto mb-2" />
                    <p className="text-sm font-medium text-slate-900">No login or logout events recorded yet</p>
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-indigo-100 bg-indigo-50/70 text-xs font-semibold text-indigo-950/70">
                        <th className="py-3 px-5">User</th>
                        <th className="py-3 px-4">Role</th>
                        <th className="py-3 px-4">Event</th>
                        <th className="py-3 px-4">Method</th>
                        <th className="py-3 px-4">Date</th>
                        <th className="py-3 px-5 text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {filteredHistory.map((entry) => {
                        const dt = new Date(entry.timestamp);
                        const isLogin = entry.eventType === 'login';
                        return (
                          <tr key={entry.id} className="hover:bg-indigo-50/30">
                            <td className="py-3.5 px-5">
                              <p className="font-semibold text-slate-900">{entry.userName}</p>
                              <p className="text-xs text-slate-500">{entry.contact}</p>
                            </td>
                            <td className="py-3.5 px-4 text-xs font-medium text-slate-700 capitalize whitespace-nowrap">
                              {entry.role}
                            </td>
                            <td className="py-3.5 px-4 text-xs font-semibold whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1.5 ${
                                  isLogin ? 'text-emerald-700' : 'text-rose-700'
                                }`}
                              >
                                {isLogin ? (
                                  <LogIn className="w-3.5 h-3.5" />
                                ) : (
                                  <LogOut className="w-3.5 h-3.5" />
                                )}
                                {isLogin ? 'Login' : 'Logout'}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                              {entry.method}
                            </td>
                            <td className="py-3.5 px-4 text-xs text-slate-700 tabular-nums whitespace-nowrap">
                              {dt.toLocaleDateString(undefined, {
                                year: 'numeric',
                                month: 'short',
                                day: 'numeric',
                              })}
                            </td>
                            <td className="py-3.5 px-5 text-right font-mono text-xs text-slate-800 tabular-nums whitespace-nowrap">
                              {dt.toLocaleTimeString(undefined, {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              })}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}
        </div>
      )}

    </section>
  );
}
