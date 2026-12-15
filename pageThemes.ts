import type { ActiveNavSection } from '../components/TopBar.tsx';

export interface SectionTheme {
  id: ActiveNavSection;
  title: string;
  subtitle: string;
  pageBg: string;
  topAccentBar: string;
  bannerBg: string;
  bannerBorder: string;
  bannerSubtext: string;
  navActiveText: string;
  navIndicator: string;
  mobileActive: string;
  tabContainer: string;
  tabActive: string;
  inputFocus: string;
  primaryButton: string;
  accentText: string;
  surfaceBorder: string;
}

export const SECTION_THEMES: Record<ActiveNavSection, SectionTheme> = {
  library: {
    id: 'library',
    title: 'Student Notes Library',
    subtitle: 'Search courses in real time, preview pages, and download verified subject PDFs.',
    pageBg: 'bg-gradient-to-br from-blue-50/90 via-indigo-50/50 to-sky-50/40',
    topAccentBar: 'bg-gradient-to-r from-blue-600 via-indigo-600 to-sky-500',
    bannerBg: 'bg-gradient-to-r from-blue-700 via-indigo-700 to-blue-800',
    bannerBorder: 'border-blue-600/30',
    bannerSubtext: 'text-blue-100',
    navActiveText: 'text-blue-700 font-semibold',
    navIndicator: 'bg-blue-600',
    mobileActive: 'bg-blue-50 text-blue-800 font-semibold',
    tabContainer: 'bg-blue-100/80',
    tabActive: 'bg-blue-700 text-white shadow-xs',
    inputFocus: 'focus:ring-blue-600 focus:border-blue-600',
    primaryButton: 'bg-blue-700 hover:bg-blue-800 text-white',
    accentText: 'text-blue-700',
    surfaceBorder: 'border-blue-200/70',
  },
  exams: {
    id: 'exams',
    title: 'Past Exam Papers Archive',
    subtitle: 'Solved midterms, end-semester papers, and marking schemes for exam practice.',
    pageBg: 'bg-gradient-to-br from-amber-50/95 via-orange-50/55 to-rose-50/40',
    topAccentBar: 'bg-gradient-to-r from-amber-500 via-orange-600 to-rose-600',
    bannerBg: 'bg-gradient-to-r from-amber-700 via-orange-700 to-rose-700',
    bannerBorder: 'border-orange-600/30',
    bannerSubtext: 'text-amber-100',
    navActiveText: 'text-orange-700 font-semibold',
    navIndicator: 'bg-orange-600',
    mobileActive: 'bg-orange-50 text-orange-800 font-semibold',
    tabContainer: 'bg-orange-100/80',
    tabActive: 'bg-orange-700 text-white shadow-xs',
    inputFocus: 'focus:ring-orange-600 focus:border-orange-600',
    primaryButton: 'bg-orange-700 hover:bg-orange-800 text-white',
    accentText: 'text-orange-700',
    surfaceBorder: 'border-orange-200/70',
  },
  syllabus: {
    id: 'syllabus',
    title: 'Official Course Syllabus',
    subtitle: 'Unit-by-unit academic syllabus, credit distributions, and reference textbooks.',
    pageBg: 'bg-gradient-to-br from-emerald-50/95 via-teal-50/55 to-cyan-50/40',
    topAccentBar: 'bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600',
    bannerBg: 'bg-gradient-to-r from-emerald-700 via-teal-700 to-emerald-800',
    bannerBorder: 'border-emerald-600/30',
    bannerSubtext: 'text-emerald-100',
    navActiveText: 'text-emerald-700 font-semibold',
    navIndicator: 'bg-emerald-600',
    mobileActive: 'bg-emerald-50 text-emerald-800 font-semibold',
    tabContainer: 'bg-emerald-100/80',
    tabActive: 'bg-emerald-700 text-white shadow-xs',
    inputFocus: 'focus:ring-emerald-600 focus:border-emerald-600',
    primaryButton: 'bg-emerald-700 hover:bg-emerald-800 text-white',
    accentText: 'text-emerald-700',
    surfaceBorder: 'border-emerald-200/70',
  },
  downloads: {
    id: 'downloads',
    title: 'Downloads',
    subtitle: 'Download study notes, past exam papers, and course syllabus PDFs directly.',
    pageBg: 'bg-gradient-to-br from-violet-50/95 via-purple-50/55 to-fuchsia-50/40',
    topAccentBar: 'bg-gradient-to-r from-violet-600 via-purple-600 to-indigo-600',
    bannerBg: 'bg-gradient-to-r from-violet-700 via-purple-700 to-indigo-800',
    bannerBorder: 'border-violet-600/30',
    bannerSubtext: 'text-violet-100',
    navActiveText: 'text-violet-700 font-semibold',
    navIndicator: 'bg-violet-600',
    mobileActive: 'bg-violet-50 text-violet-800 font-semibold',
    tabContainer: 'bg-violet-100/80',
    tabActive: 'bg-violet-700 text-white shadow-xs',
    inputFocus: 'focus:ring-violet-600 focus:border-violet-600',
    primaryButton: 'bg-violet-700 hover:bg-violet-800 text-white',
    accentText: 'text-violet-700',
    surfaceBorder: 'border-violet-200/70',
  },
  admin: {
    id: 'admin',
    title: 'Owner Dashboard',
    subtitle: 'Upload and manage PDFs and monitor student login & logout history.',
    pageBg: 'bg-gradient-to-br from-slate-100 via-indigo-50/60 to-cyan-50/50',
    topAccentBar: 'bg-gradient-to-r from-slate-900 via-indigo-700 to-cyan-600',
    bannerBg: 'bg-gradient-to-r from-slate-900 via-indigo-950 to-blue-950',
    bannerBorder: 'border-indigo-500/30',
    bannerSubtext: 'text-indigo-200',
    navActiveText: 'text-indigo-800 font-semibold',
    navIndicator: 'bg-indigo-700',
    mobileActive: 'bg-indigo-50 text-indigo-900 font-semibold',
    tabContainer: 'bg-indigo-100/80',
    tabActive: 'bg-indigo-800 text-white shadow-xs',
    inputFocus: 'focus:ring-indigo-700 focus:border-indigo-700',
    primaryButton: 'bg-indigo-700 hover:bg-indigo-800 text-white',
    accentText: 'text-indigo-700',
    surfaceBorder: 'border-indigo-200/70',
  },
};
