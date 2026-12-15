import React, { useState } from 'react';
import { LogIn, LogOut, Menu, X } from 'lucide-react';
import type { AuthUserSession } from '../types/notes.ts';
import { SECTION_THEMES } from '../lib/pageThemes.ts';

export type ActiveNavSection = 'library' | 'exams' | 'syllabus' | 'downloads' | 'admin';

interface TopBarProps {
  activeSection: ActiveNavSection;
  onSelectSection: (section: ActiveNavSection) => void;
  user: AuthUserSession | null;
  onOpenAuth: (tab?: 'phone' | 'google' | 'owner') => void;
  onSignOut: () => void;
}

export function TopBar({
  activeSection,
  onSelectSection,
  user,
  onOpenAuth,
  onSignOut,
}: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const activeTheme = SECTION_THEMES[activeSection];

  const navItems: { id: ActiveNavSection; label: string }[] = [
    { id: 'library', label: 'Notes' },
    { id: 'exams', label: 'Exam Papers' },
    { id: 'syllabus', label: 'Syllabus' },
    { id: 'downloads', label: 'Downloads' },
    { id: 'admin', label: user?.isAdmin ? 'Owner Dashboard' : 'Owner Login' },
  ];

  function handleNavClick(id: ActiveNavSection) {
    if (id === 'admin' && !user?.isAdmin) {
      onOpenAuth('owner');
      return;
    }
    onSelectSection(id);
  }

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200/90 shadow-2xs">
      {/* Dynamic Colorful Top Theme Accent Bar */}
      <div className={`h-1 w-full transition-colors duration-300 ${activeTheme.topAccentBar}`} />

      <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-element brand wordmark */}
        <button
          type="button"
          onClick={() => onSelectSection('library')}
          className="font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 rounded"
        >
          StudyNotes
        </button>

        {/* Zone 2: 5 concise single-line navigation links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
        >
          {navItems.map((item) => {
            const isActive = activeSection === item.id;
            const itemTheme = SECTION_THEMES[item.id];
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`relative py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 rounded ${
                  isActive
                    ? itemTheme.navActiveText
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    className={`absolute left-0 right-0 -bottom-[21px] h-[3px] rounded-t-full ${itemTheme.navIndicator}`}
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Direct Login / Logout Action */}
        <div className="flex items-center gap-3 shrink-0">
          {!user ? (
            <button
              type="button"
              onClick={() => onOpenAuth('google')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${activeTheme.primaryButton}`}
            >
              <LogIn className="w-4 h-4 shrink-0" />
              Login
            </button>
          ) : (
            <div className="flex items-center gap-3 shrink-0">
              <span className="hidden lg:inline text-xs font-medium text-slate-600 max-w-[140px] truncate">
                {user.displayName}
              </span>
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                Logout
              </button>
            </div>
          )}

          <button
            type="button"
            aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setMenuOpen((prev) => !prev)}
            className="md:hidden p-2 text-slate-700 hover:text-slate-950 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
          >
            {menuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {menuOpen && (
        <div className="md:hidden border-t border-slate-200 bg-white px-6 py-4 space-y-2">
          {navItems.map((item) => {
            const itemTheme = SECTION_THEMES[item.id];
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  handleNavClick(item.id);
                  setMenuOpen(false);
                }}
                className={`block w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                  activeSection === item.id
                    ? itemTheme.mobileActive
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                {item.label}
              </button>
            );
          })}
          <div className="pt-2 border-t border-slate-100">
            {user ? (
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onSignOut();
                }}
                className="w-full flex items-center gap-2 px-3 py-2.5 text-sm font-medium text-red-700 hover:bg-red-50 rounded-lg cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Logout ({user.displayName})
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenAuth('google');
                }}
                className="w-full flex items-center gap-2 px-3 py-2.5 text-sm font-medium text-blue-700 hover:bg-blue-50 rounded-lg cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                Login
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
