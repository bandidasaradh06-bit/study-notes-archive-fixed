import React, { useState } from 'react';
import { BookOpen, Download, Eye, Trash2 } from 'lucide-react';
import { COVER_IMAGES } from '../lib/mediaAssets.ts';
import { formatFileSize, type StudyNote } from '../types/notes.ts';

interface NoteCardProps {
  note: StudyNote;
  isDownloading?: boolean;
  canDelete?: boolean;
  onPreview: (note: StudyNote) => void;
  onDownload: (note: StudyNote) => void;
  onDelete?: (note: StudyNote) => void;
}

export function NoteCard({
  note,
  isDownloading = false,
  canDelete = false,
  onPreview,
  onDownload,
  onDelete,
}: NoteCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const coverSrc = COVER_IMAGES[note.coverVariant] || COVER_IMAGES.notes;

  return (
    <article className="group bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col transition-transform duration-200 hover:-translate-y-0.5 hover:border-slate-300">
      <button
        type="button"
        onClick={() => onPreview(note)}
        className="relative aspect-[16/10] w-full bg-slate-100 overflow-hidden text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-700"
      >
        {!imgFailed ? (
          <img
            src={coverSrc}
            alt={`${note.title} — ${note.category}`}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="w-full h-full bg-slate-100 flex flex-col items-center justify-center p-4 text-slate-600">
            <BookOpen className="w-7 h-7 mb-1.5 text-slate-400" />
            <span className="font-mono text-xs text-slate-500">{note.courseCode}</span>
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-slate-950/75 via-slate-950/20 to-transparent" />
        <div className="absolute bottom-2.5 left-4 right-4 flex items-center justify-between text-xs text-white/95">
          <span className="font-mono font-medium">{note.courseCode}</span>
          <span className="font-mono tabular-nums">{note.pageCount} pages</span>
        </div>
      </button>

      <div className="p-5 flex-1 flex flex-col">
        <div className="flex items-center gap-2 text-xs text-slate-500 truncate">
          <span className="font-medium text-blue-800">{note.category}</span>
          <span aria-hidden="true">·</span>
          <span className="truncate">{note.subject}</span>
          <span aria-hidden="true">·</span>
          <span className="shrink-0">{note.semester}</span>
        </div>

        <h3 className="mt-1.5 text-base font-semibold text-slate-950 leading-snug line-clamp-2 flex-1">
          <button
            type="button"
            onClick={() => onPreview(note)}
            className="text-left hover:text-blue-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:underline"
          >
            {note.title}
          </button>
        </h3>

        <div className="mt-4 pt-3.5 border-t border-slate-100 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-700 truncate">{note.authorName}</p>
            <p className="text-xs text-slate-500 tabular-nums mt-0.5">
              PDF · {formatFileSize(note.fileSizeBytes)}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onPreview(note)}
              aria-label={`Preview ${note.title}`}
              className="p-2 text-slate-700 border border-slate-200 hover:bg-slate-50 hover:border-slate-300 rounded-lg transition-colors cursor-pointer"
              title="Preview PDF"
            >
              <Eye className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={isDownloading}
              onClick={() => onDownload(note)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-60"
            >
              <Download className="w-3.5 h-3.5" />
              {isDownloading ? 'Downloading...' : 'Download'}
            </button>
          </div>
        </div>

        {canDelete && onDelete && (
          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
            {confirmingDelete ? (
              <>
                <span className="text-xs text-red-700 font-medium">Delete this material?</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmingDelete(false);
                      onDelete(note);
                    }}
                    className="px-2.5 py-1 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    Confirm Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(false)}
                    className="px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 hover:text-red-800 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Note
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
