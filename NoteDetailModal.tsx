import React from 'react';
import { X, Download, FileText, BookMarked } from 'lucide-react';
import { formatFileSize, type StudyNote } from '../types/notes.ts';

interface NoteDetailModalProps {
  note: StudyNote | null;
  isDownloading: boolean;
  onClose: () => void;
  onDownload: (note: StudyNote) => void;
}

export function NoteDetailModal({
  note,
  isDownloading,
  onClose,
  onDownload,
}: NoteDetailModalProps) {
  if (!note) return null;
  const previewUrl = `/api/pdfs/${encodeURIComponent(note.pdfFileId)}/preview#toolbar=0&navpanes=0`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="note-detail-title"
    >
      <div className="bg-white border border-slate-200 rounded-2xl max-w-5xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Top bar */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs text-slate-500 min-w-0">
            <span className="font-mono font-semibold text-blue-800 shrink-0">{note.courseCode}</span>
            <span aria-hidden="true">·</span>
            <span className="shrink-0">{note.category}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{note.subject}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close document preview"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Two-column body: Left Sample PDF Preview, Right Details & Direct Download */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12">
          <div className="lg:col-span-7 bg-slate-100 border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col min-h-[380px]">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <FileText className="w-3.5 h-3.5 text-blue-700" />
                Sample Preview (Page 1 of {note.pageCount})
              </span>
              <span className="font-mono text-slate-500 truncate max-w-[200px]">{note.fileName}</span>
            </div>
            <iframe
              src={previewUrl}
              title={`Sample preview of ${note.title}`}
              className="w-full flex-1 min-h-[420px] bg-white"
            />
          </div>

          <div className="lg:col-span-5 p-6 flex flex-col justify-between gap-6">
            <div>
              <h2 id="note-detail-title" className="text-2xl font-semibold text-slate-950 leading-snug">
                {note.title}
              </h2>
              <p className="mt-2 text-xs text-slate-500">
                Prepared by {note.authorName} · {note.semester} · {note.academicYear}
              </p>

              <p className="mt-4 text-sm text-slate-700 leading-relaxed">{note.summary}</p>

              <div className="mt-6">
                <h3 className="font-sans text-xs font-semibold text-slate-900 tracking-wide mb-3 flex items-center gap-1.5">
                  <BookMarked className="w-4 h-4 text-blue-700" />
                  Included Topics &amp; Sections
                </h3>
                <ol className="space-y-2">
                  {note.topics.map((topic, index) => (
                    <li
                      key={`${topic}-${index}`}
                      className="flex items-start gap-2.5 text-sm text-slate-700"
                    >
                      <span className="font-mono text-xs text-slate-400 pt-0.5 tabular-nums">
                        {String(index + 1).padStart(2, '0')}.
                      </span>
                      <span>{topic}</span>
                    </li>
                  ))}
                </ol>
              </div>
            </div>

            {/* Direct Download Module */}
            <div className="pt-5 border-t border-slate-200 space-y-4">
              <div className="flex items-center justify-between text-xs text-slate-600 tabular-nums">
                <span className="font-medium text-slate-900">Full PDF Document</span>
                <span>
                  {note.pageCount} pages · {formatFileSize(note.fileSizeBytes)}
                </span>
              </div>

              <button
                type="button"
                disabled={isDownloading}
                onClick={() => onDownload(note)}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-60 bg-blue-700 text-white hover:bg-blue-800"
              >
                <Download className="w-4 h-4" />
                {isDownloading ? 'Preparing PDF Download...' : 'Download Full PDF'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
