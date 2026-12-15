import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import {
  Search,
  X,
  SlidersHorizontal,
  CheckCircle2,
  AlertCircle,
  BookOpen,
  Shield,
  LogIn,
  Upload,
  Loader2,
  Clock,
} from 'lucide-react';
import { auth, BOOTSTRAPPED_ADMIN_EMAIL } from './lib/firebase.ts';
import {
  checkIsAdminRecord,
  deleteNoteDocument,
  subscribePublishedNotes,
  upsertUserProfile,
} from './lib/firestoreService.ts';
import { STARTER_STUDY_NOTES } from './data/seedNotes.ts';
import {
  NOTE_CATEGORIES,
  type ActivityAuthMethod,
  type ActivityEventType,
  type AuthUserSession,
  type NoteCategory,
  type StudyNote,
} from './types/notes.ts';
import { TopBar, type ActiveNavSection } from './components/TopBar.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { LoginPage } from './components/LoginPage.tsx';
import { NoteCard } from './components/NoteCard.tsx';
import { NoteDetailModal } from './components/NoteDetailModal.tsx';
import { MyDownloadsView } from './components/MyDownloadsView.tsx';
import { AdminDashboard, type AdminTab } from './components/AdminDashboard.tsx';
import { SECTION_THEMES } from './lib/pageThemes.ts';
import { parseJsonResponse } from './lib/safeJson.ts';

type CategoryFilter = 'All' | NoteCategory;

export default function App() {
  const [activeSection, setActiveSection] = useState<ActiveNavSection>('library');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('All');
  const [subjectFilter, setSubjectFilter] = useState<string>('All Subjects');
  const [searchQuery, setSearchQuery] = useState('');

  // Authentication state (Phone Number, Firebase Google, or Owner Super Login)
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<AuthUserSession | null>(null);
  const [ownerToken, setOwnerToken] = useState<string | null>(null);
  const [adminInitialTab, setAdminInitialTab] = useState<AdminTab>('catalog');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialTab, setAuthInitialTab] = useState<'phone' | 'google' | 'owner'>('phone');
  const [authHint, setAuthHint] = useState<string | undefined>(undefined);
  const [pendingActionNote, setPendingActionNote] = useState<StudyNote | null>(null);

  // Catalog & Downloads
  const [serverNotes, setServerNotes] = useState<StudyNote[]>([]);
  const [firestoreNotes, setFirestoreNotes] = useState<StudyNote[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [downloadedNoteIds, setDownloadedNoteIds] = useState<string[]>([]);
  const [downloadTokens, setDownloadTokens] = useState<Record<string, string>>({});

  // Interactive modals & feedback
  const [previewNote, setPreviewNote] = useState<StudyNote | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: 'success' | 'error' } | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const loggedFirebaseUidRef = useRef<string | null>(null);

  const getAuthBearerToken = useCallback(
    async (session: AuthUserSession | null, activeOwnerToken: string | null): Promise<string | null> => {
      if (!session) return activeOwnerToken;
      if (session.provider === 'owner-super') return session.ownerToken || activeOwnerToken;
      if (session.provider === 'otp-phone' || session.provider === 'phone') {
        return session.studentToken || null;
      }
      if (auth.currentUser) {
        try {
          return await auth.currentUser.getIdToken();
        } catch {
          return activeOwnerToken;
        }
      }
      return activeOwnerToken;
    },
    [],
  );

  const recordActivityEvent = useCallback(
    async (
      eventType: ActivityEventType,
      session: AuthUserSession,
      activeOwnerToken: string | null = null,
    ) => {
      const token = await getAuthBearerToken(session, activeOwnerToken);
      if (!token) return;
      const method: ActivityAuthMethod =
        session.provider === 'owner-super'
          ? 'Owner Password'
          : session.provider === 'google'
            ? 'Google'
            : 'Phone OTP';
      try {
        await fetch('/api/activity/log', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            eventType,
            userName: session.displayName,
            method,
          }),
        });
      } catch {
        // Non-blocking audit log
      }
    },
    [getAuthBearerToken],
  );

  function showToast(message: string, tone: 'success' | 'error' = 'success') {
    setToast({ message, tone });
  }

  function openAuth(tab: 'phone' | 'google' | 'owner' = 'google', hint?: string) {
    setAuthInitialTab(tab);
    setAuthHint(hint);
    setAuthModalOpen(true);
  }

  const loadServerCatalog = useCallback(async () => {
    try {
      const res = await fetch('/api/catalog/notes');
      const data = await parseJsonResponse<{ notes?: StudyNote[] }>(res).catch(() => ({
        notes: undefined,
      }));
      if (res.ok && Array.isArray(data.notes)) {
        setServerNotes(data.notes);
      }
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  useEffect(() => {
    void loadServerCatalog();
  }, [loadServerCatalog]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Press '/' to focus real-time search bar
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA' &&
        document.activeElement?.tagName !== 'SELECT'
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Subscribe to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        const isBootstrappedOwner =
          fbUser.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase() &&
          fbUser.emailVerified;
        const isDbAdmin = isBootstrappedOwner ? true : await checkIsAdminRecord(fbUser.uid);

        const session: AuthUserSession = {
          uid: fbUser.uid,
          displayName: fbUser.displayName || fbUser.phoneNumber || 'Student',
          email: fbUser.email,
          phoneNumber: fbUser.phoneNumber,
          photoURL: fbUser.photoURL,
          provider: fbUser.phoneNumber && !fbUser.email ? 'firebase-phone' : 'google',
          isAdmin: isDbAdmin,
          emailVerified: fbUser.emailVerified,
        };
        setUser(session);
        if (loggedFirebaseUidRef.current !== session.uid) {
          loggedFirebaseUidRef.current = session.uid;
          void recordActivityEvent('login', session);
        }
        if (isDbAdmin) {
          setActiveSection('admin');
        } else {
          setActiveSection('library');
        }

        try {
          await upsertUserProfile(
            session.uid,
            session.displayName,
            session.email,
            session.phoneNumber,
          );
        } catch {
          // Handled cleanly
        }
      } else {
        loggedFirebaseUidRef.current = null;
        setUser((prev) =>
          prev?.provider === 'phone' || prev?.provider === 'otp-phone' || prev?.provider === 'owner-super'
            ? prev
            : null,
        );
      }
      setAuthReady(true);
    });
    return unsub;
  }, [recordActivityEvent]);

  // Subscribe to published notes from Firestore
  useEffect(() => {
    const unsub = subscribePublishedNotes(
      (items) => setFirestoreNotes(items),
      () => {},
    );
    return unsub;
  }, []);

  // Resume pending download after sign-in completes
  useEffect(() => {
    if (user && pendingActionNote) {
      const target = pendingActionNote;
      setPendingActionNote(null);
      void executeDownload(target, user);
    }
  }, [user, pendingActionNote]);

  // Unified published catalog (server-persisted notes + Firestore notes, fallback to starter notes)
  const catalogNotes = useMemo(() => {
    const map = new Map<string, StudyNote>();
    const base = serverNotes.length > 0 ? serverNotes : STARTER_STUDY_NOTES;
    for (const item of base) {
      if (item.isPublished !== false) map.set(item.id, item);
    }
    for (const item of firestoreNotes) {
      if (item.isPublished) map.set(item.id, item);
    }
    return Array.from(map.values()).sort((a, b) =>
      String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')),
    );
  }, [serverNotes, firestoreNotes]);

  const availableSubjects = useMemo(() => {
    const unique = Array.from(new Set(catalogNotes.map((n) => n.subject))).sort();
    return ['All Subjects', ...unique];
  }, [catalogNotes]);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return catalogNotes.filter((note) => {
      if (categoryFilter !== 'All' && note.category !== categoryFilter) return false;
      if (subjectFilter !== 'All Subjects' && note.subject !== subjectFilter) return false;

      if (!q) return true;
      const haystack = [
        note.title,
        note.subject,
        note.courseCode,
        note.category,
        note.semester,
        note.authorName,
        note.summary,
        ...note.topics,
      ]
        .join(' ')
        .toLowerCase();

      return haystack.includes(q);
    });
  }, [catalogNotes, categoryFilter, subjectFilter, searchQuery]);

  function handleNavSelect(section: ActiveNavSection) {
    setActiveSection(section);
    if (section === 'exams') {
      setCategoryFilter('Exam Papers');
    } else if (section === 'syllabus') {
      setCategoryFilter('Syllabus');
    } else if (section === 'library') {
      setCategoryFilter('All');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleSignOut() {
    const departingUser = user;
    const departingOwnerToken = ownerToken;
    if (departingUser) {
      const bearer = await getAuthBearerToken(departingUser, departingOwnerToken);
      if (bearer) {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bearer}`,
          },
          body: JSON.stringify({
            ownerToken: departingOwnerToken || undefined,
          }),
        }).catch(() => {});
      }
    }
    loggedFirebaseUidRef.current = null;
    if (auth.currentUser) {
      await signOut(auth);
    }
    setUser(null);
    setOwnerToken(null);
    setDownloadedNoteIds([]);
    setDownloadTokens({});
    if (activeSection === 'admin' || activeSection === 'downloads') {
      setActiveSection('library');
    }
    showToast('Signed out.', 'success');
  }

  function handlePhoneLoginSuccess(session: AuthUserSession) {
    setUser(session);
    setActiveSection('library');
    showToast(`Signed in as ${session.displayName}.`, 'success');
  }

  function handleOwnerSuperLoginSuccess(token: string) {
    setOwnerToken(token);
    setUser((prev) => {
      if (prev && prev.provider === 'google' && prev.isAdmin) {
        return { ...prev, ownerToken: token };
      }
      return {
        uid: 'owner-super',
        displayName: 'Owner Super Admin',
        email: null,
        phoneNumber: null,
        photoURL: null,
        provider: 'owner-super',
        isAdmin: true,
        emailVerified: true,
        ownerToken: token,
      };
    });
    setActiveSection('admin');
    showToast('Owner Super Login verified.', 'success');
  }

  async function handleQuickDeleteNote(note: StudyNote) {
    if (!user?.isAdmin) return;
    if (!ownerToken) {
      openAuth('owner', 'Verify your Owner Super Password to delete study materials.');
      return;
    }
    try {
      const res = await fetch(`/api/catalog/notes/${encodeURIComponent(note.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      if (!res.ok) {
        const data = await parseJsonResponse<{ error?: string }>(res).catch(() => ({
          error: 'Delete failed.',
        }));
        throw new Error(data.error || 'Delete failed.');
      }
      if (auth.currentUser && user.provider === 'google' && firestoreNotes.some((n) => n.id === note.id)) {
        await deleteNoteDocument(note.id).catch(() => {});
      }
      await loadServerCatalog();
      showToast(`Deleted "${note.title}".`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete material.', 'error');
    }
  }

  async function triggerPdfBlobDownload(note: StudyNote, token: string) {
    setDownloadingId(note.id);
    try {
      const url = `/api/pdfs/${encodeURIComponent(note.pdfFileId)}/download?token=${encodeURIComponent(token)}`;
      const res = await fetch(url);
      if (!res.ok) {
        const errBody = await parseJsonResponse<{ error?: string }>(res).catch(() => ({
          error: 'Download failed.',
        }));
        throw new Error(errBody.error || 'Download failed.');
      }
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = note.fileName || `${note.courseCode}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
      setDownloadedNoteIds((prev) => [note.id, ...prev.filter((id) => id !== note.id)]);
      showToast(`Downloaded ${note.fileName}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PDF download failed.', 'error');
    } finally {
      setDownloadingId(null);
    }
  }

  async function requestDownloadToken(noteId: string, currentUser: AuthUserSession): Promise<string> {
    const bearer = await getAuthBearerToken(currentUser, ownerToken);
    if (!bearer) {
      throw new Error('Please sign in again to download this PDF.');
    }
    const res = await fetch('/api/pdfs/download-token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({ noteId }),
    });
    const data = await parseJsonResponse<{ downloadToken?: string; error?: string }>(
      res,
      'Could not reach the download server. Please refresh the page and try again.',
    );
    if (!res.ok || !data.downloadToken) {
      throw new Error(data.error || 'Could not authorize PDF download.');
    }
    return data.downloadToken;
  }

  async function executeDownload(note: StudyNote, currentUser: AuthUserSession) {
    try {
      const cached = downloadTokens[note.id];
      const token = cached || (await requestDownloadToken(note.id, currentUser));
      setDownloadTokens((prev) => ({ ...prev, [note.id]: token }));
      await triggerPdfBlobDownload(note, token);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not download PDF.', 'error');
    }
  }

  function handleNoteDownload(note: StudyNote) {
    if (!user) {
      setPendingActionNote(note);
      openAuth('google', `Sign in to download "${note.title}".`);
      return;
    }
    void executeDownload(note, user);
  }

  const showCatalogWorkspace =
    activeSection === 'library' || activeSection === 'exams' || activeSection === 'syllabus';
  const activeTheme = SECTION_THEMES[activeSection];

  if (!authReady) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 via-indigo-50 to-violet-50 flex items-center justify-center">
        <div className="inline-flex items-center gap-2.5 text-sm text-slate-600">
          <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
          Loading StudyNotes...
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        onPhoneLoginSuccess={handlePhoneLoginSuccess}
        onOwnerSuperLoginSuccess={handleOwnerSuperLoginSuccess}
      />
    );
  }

  return (
    <div className={`min-h-screen flex flex-col text-slate-900 transition-colors duration-300 ${activeTheme.pageBg}`}>
      <TopBar
        activeSection={activeSection}
        onSelectSection={handleNavSelect}
        user={user}
        onOpenAuth={(tab) => openAuth(tab || 'google')}
        onSignOut={handleSignOut}
      />

      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-xl border shadow-lg flex items-center gap-2.5 text-sm ${
            toast.tone === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-slate-900 border-slate-800 text-white'
          }`}
        >
          {toast.tone === 'error' ? (
            <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          )}
          <span className="leading-snug">{toast.message}</span>
        </div>
      )}

      <main className="flex-1">
        {activeSection === 'downloads' && (
          <MyDownloadsView
            user={user}
            notes={catalogNotes}
            downloadedNoteIds={downloadedNoteIds}
            downloadingId={downloadingId}
            onOpenAuth={() => openAuth('google', 'Sign in to download study PDFs.')}
            onDownloadNote={handleNoteDownload}
            onPreviewNote={(selected) => setPreviewNote(selected)}
            onBrowseLibrary={() => handleNavSelect('library')}
          />
        )}

        {activeSection === 'admin' && (
          <AdminDashboard
            user={user}
            ownerToken={ownerToken}
            initialTab={adminInitialTab}
            onOwnerTokenChange={setOwnerToken}
            onCatalogMutated={() => void loadServerCatalog()}
            onOpenOwnerLogin={() => openAuth('owner')}
            onBackToLibrary={() => {
              setAdminInitialTab('catalog');
              handleNavSelect('library');
            }}
            onNotify={showToast}
          />
        )}

        {showCatalogWorkspace && (
          <section
            className="max-w-7xl mx-auto px-6 py-8 space-y-6"
            aria-label="Study material catalog"
          >
            {/* Full-Color Section Theme Banner */}
            <div
              className={`rounded-2xl p-6 sm:p-7 text-white shadow-sm border transition-colors duration-300 ${activeTheme.bannerBg} ${activeTheme.bannerBorder}`}
            >
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <h1 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                    {activeTheme.title}
                  </h1>
                  <p className={`text-sm mt-1.5 ${activeTheme.bannerSubtext}`}>
                    {activeTheme.subtitle}
                  </p>
                </div>

                {!user ? (
                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => openAuth('google')}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-950 bg-white hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      Student Login (Phone / Google)
                    </button>
                    <button
                      type="button"
                      onClick={() => openAuth('owner')}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-white/15 border border-white/25 hover:bg-white/25 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Shield className="w-3.5 h-3.5" />
                      Owner Super Login
                    </button>
                  </div>
                ) : user.isAdmin ? (
                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setAdminInitialTab('upload');
                        setActiveSection('admin');
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-950 bg-white hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Upload Notes / PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAdminInitialTab('activity');
                        setActiveSection('admin');
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-white/15 border border-white/25 hover:bg-white/25 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      Login History
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAdminInitialTab('catalog');
                        setActiveSection('admin');
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-white/15 border border-white/25 hover:bg-white/25 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Manage / Delete
                    </button>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Real-Time Search & Essential Filters */}
            <div className={`bg-white/85 backdrop-blur border rounded-xl p-4 sm:p-5 space-y-4 shadow-2xs ${activeTheme.surfaceBorder}`}>
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-2xl">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search course code, subject, notes, exam paper, or syllabus..."
                    aria-label="Search study notes in real time"
                    className={`w-full pl-10 pr-10 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 ${activeTheme.inputFocus}`}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search query"
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-800 rounded cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="inline-flex items-center gap-2 text-xs text-slate-500">
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <select
                      aria-label="Filter by subject"
                      value={subjectFilter}
                      onChange={(e) => setSubjectFilter(e.target.value)}
                      className={`px-3 py-2 text-sm text-slate-800 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 ${activeTheme.inputFocus}`}
                    >
                      {availableSubjects.map((sub) => (
                        <option key={sub} value={sub}>
                          {sub}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div
                  role="tablist"
                  aria-label="Study material categories"
                  className={`inline-flex flex-wrap items-center gap-1 p-1 rounded-lg self-start ${activeTheme.tabContainer}`}
                >
                  {(['All', ...NOTE_CATEGORIES] as CategoryFilter[]).map((cat) => {
                    const active = categoryFilter === cat;
                    return (
                      <button
                        key={cat}
                        role="tab"
                        aria-selected={active}
                        type="button"
                        onClick={() => {
                          setCategoryFilter(cat);
                          if (cat === 'Exam Papers') setActiveSection('exams');
                          else if (cat === 'Syllabus') setActiveSection('syllabus');
                          else setActiveSection('library');
                        }}
                        className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? activeTheme.tabActive
                            : 'text-slate-700 hover:text-slate-950'
                        }`}
                      >
                        {cat === 'All' ? 'All' : cat}
                      </button>
                    );
                  })}
                </div>

                <p className="text-xs font-medium text-slate-600 tabular-nums">
                  {filteredNotes.length} of {catalogNotes.length} materials
                </p>
              </div>
            </div>

            {/* Study Material Grid */}
            {loadingCatalog && catalogNotes.length === 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="h-80 bg-white border border-slate-200 rounded-xl animate-pulse"
                  />
                ))}
              </div>
            ) : filteredNotes.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
                <BookOpen className="w-7 h-7 text-slate-400 mx-auto mb-2.5" />
                <p className="text-base font-semibold text-slate-950">No matching materials</p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCategoryFilter('All');
                    setSubjectFilter('All Subjects');
                  }}
                  className="mt-4 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {filteredNotes.map((note) => (
                  <NoteCard
                    key={note.id}
                    note={note}
                    isDownloading={downloadingId === note.id}
                    canDelete={Boolean(user?.isAdmin)}
                    onPreview={(selected) => setPreviewNote(selected)}
                    onDownload={handleNoteDownload}
                    onDelete={handleQuickDeleteNote}
                  />
                ))}
              </div>
            )}
          </section>
        )}
      </main>

      <footer className="bg-white border-t border-slate-200 mt-12">
        <div className="max-w-7xl mx-auto px-6 py-5 flex items-center justify-between gap-4 text-xs text-slate-500">
          <span className="font-display font-semibold text-slate-900">StudyNotes</span>
          <span>Student Notes · Exam Papers · Syllabus</span>
        </div>
      </footer>

      <AuthModal
        isOpen={authModalOpen}
        initialTab={authInitialTab}
        onClose={() => {
          setAuthModalOpen(false);
          setPendingActionNote(null);
        }}
        onPhoneLoginSuccess={handlePhoneLoginSuccess}
        onOwnerSuperLoginSuccess={handleOwnerSuperLoginSuccess}
        contextHint={authHint}
      />

      <NoteDetailModal
        note={previewNote}
        isDownloading={previewNote ? downloadingId === previewNote.id : false}
        onClose={() => setPreviewNote(null)}
        onDownload={handleNoteDownload}
      />
    </div>
  );
}
