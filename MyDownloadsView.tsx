import React from 'react';
import { Download, Eye, FileText, Lock } from 'lucide-react';
import {
  formatFileSize,
  type AuthUserSession,
  type StudyNote,
} from '../types/notes.ts';

interface MyDownloadsViewProps {
  user: AuthUserSession | null;
  notes: StudyNote[];
  downloadedNoteIds: string[];
  downloadingId: string | null;
  onOpenAuth: () => void;
  onDownloadNote: (note: StudyNote) => void;
  onPreviewNote: (note: StudyNote) => void;
  onBrowseLibrary: () => void;
}

export function MyDownloadsView({
  user,
  notes,
  downloadedNoteIds,
  downloadingId,
  onOpenAuth,
  onDownloadNote,
  onPreviewNote,
  onBrowseLibrary,
}: MyDownloadsViewProps) {
  const recentNotes = downloadedNoteIds
    .map((id) => notes.find((n) => n.id === id))
    .filter((n): n is StudyNote => Boolean(n));

  if (!user) {
    return (
      <section className="max-w-4xl mx-auto px-6 py-16">
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
          <Lock className="w-8 h-8 text-slate-400 mx-auto mb-4" />
          <h1 className="text-3xl font-semibold text-slate-950">Sign in to view downloads</h1>
          <p className="mt-2 text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
            Sign in with your phone number or Google account to download study notes, exam papers, and syllabus PDFs.
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={onOpenAuth}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
            >
              Sign In Now
            </button>
            <button
              type="button"
              onClick={onBrowseLibrary}
              className="px-5 py-2.5 text-sm font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
            >
              Browse Library
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="max-w-7xl mx-auto px-6 py-8 space-y-8">
      {/* Violet / Plum Themed Header Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-violet-700 via-purple-700 to-indigo-800 text-white p-6 sm:p-7 shadow-sm border border-violet-500/30">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-mono text-violet-200">Student Library Shelf</p>
            <h1 className="text-2xl sm:text-3xl font-semibold text-white mt-1 tracking-tight">
              Downloads
            </h1>
            <p className="text-sm text-violet-100 mt-1.5">
              Signed in as {user.displayName} ({user.email || user.phoneNumber || 'Owner Portal'})
            </p>
          </div>
          <button
            type="button"
            onClick={onBrowseLibrary}
            className="px-4 py-2 text-xs font-semibold text-white bg-white/15 border border-white/25 hover:bg-white/25 rounded-lg transition-colors self-start sm:self-auto cursor-pointer whitespace-nowrap"
          >
            Back to Catalog
          </button>
        </div>
      </div>

      {/* Recently Downloaded in This Session */}
      {recentNotes.length > 0 && (
        <div>
          <h2 className="text-xl font-semibold text-slate-950 mb-4">Recently Downloaded</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {recentNotes.map((note) => (
              <div
                key={`recent-${note.id}`}
                className="bg-white border border-violet-200 rounded-xl p-5 flex items-center justify-between gap-4 shadow-xs"
              >
                <div className="min-w-0">
                  <p className="text-xs text-slate-500">
                    <span className="font-mono text-violet-800">{note.courseCode}</span> · {note.category} ·{' '}
                    {note.pageCount} pages
                  </p>
                  <p className="text-sm font-semibold text-slate-900 mt-1 truncate">{note.title}</p>
                </div>
                <button
                  type="button"
                  disabled={downloadingId === note.id}
                  onClick={() => onDownloadNote(note)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-3.5 h-3.5" />
                  {downloadingId === note.id ? 'Downloading...' : 'Download Again'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* All Available PDFs for Direct Download */}
      <div>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-semibold text-slate-950">All Available Study PDFs</h2>
          <span className="text-xs font-medium text-violet-800 tabular-nums">
            {notes.length} files ready
          </span>
        </div>

        {notes.length === 0 ? (
          <div className="bg-white border border-violet-200/80 rounded-xl p-8 text-center shadow-xs">
            <FileText className="w-7 h-7 text-violet-500 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-900">No study PDFs available yet</p>
          </div>
        ) : (
          <div className="bg-white border border-violet-200/80 rounded-xl overflow-x-auto shadow-xs">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-violet-100 bg-violet-50/70 text-xs font-semibold text-violet-950/70">
                  <th className="py-3.5 px-5">Study Material</th>
                  <th className="py-3.5 px-4">Category</th>
                  <th className="py-3.5 px-4">Size</th>
                  <th className="py-3.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {notes.map((note) => (
                  <tr key={note.id} className="hover:bg-violet-50/40">
                    <td className="py-4 px-5">
                      <p className="font-semibold text-slate-900">{note.title}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        <span className="font-mono text-violet-800">{note.courseCode}</span> · {note.subject} ·{' '}
                        {note.pageCount} pages
                      </p>
                    </td>
                    <td className="py-4 px-4 text-xs text-slate-700 whitespace-nowrap">{note.category}</td>
                    <td className="py-4 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {formatFileSize(note.fileSizeBytes)}
                    </td>
                    <td className="py-4 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onPreviewNote(note)}
                          className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-violet-900 bg-violet-50 border border-violet-200 hover:bg-violet-100 rounded-lg transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Preview
                        </button>
                        <button
                          type="button"
                          disabled={downloadingId === note.id}
                          onClick={() => onDownloadNote(note)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {downloadingId === note.id ? 'Downloading...' : 'Download PDF'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
