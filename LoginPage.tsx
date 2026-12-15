import React, { useState, useEffect } from 'react';
import { signInWithPopup } from 'firebase/auth';
import {
  Phone,
  ArrowRight,
  ShieldCheck,
  Loader2,
  Lock,
  User,
  Shield,
  AlertCircle,
  KeyRound,
} from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase.ts';
import { parseJsonResponse } from '../lib/safeJson.ts';
import type { AuthUserSession } from '../types/notes.ts';

interface LoginPageProps {
  onPhoneLoginSuccess: (session: AuthUserSession) => void;
  onOwnerSuperLoginSuccess: (ownerToken: string) => void;
}

interface OwnerPasswordStatus {
  configured: boolean;
  source: 'env' | 'claimed' | 'unset';
}

interface PhoneAuthStatus {
  smsConfigured: boolean;
  provider: 'twilio' | 'fast2sms' | 'custom' | 'password';
  phonePasswordEnabled?: boolean;
}

const COUNTRY_CODES = [
  { code: '+91', label: 'IN +91' },
  { code: '+1', label: 'US +1' },
  { code: '+44', label: 'UK +44' },
  { code: '+61', label: 'AU +61' },
  { code: '+971', label: 'AE +971' },
] as const;

export function LoginPage({
  onPhoneLoginSuccess,
  onOwnerSuperLoginSuccess,
}: LoginPageProps) {
  // Student Login state (Google, Phone + Password, or SMS OTP)
  const [studentMethod, setStudentMethod] = useState<'phone' | 'google'>('google');
  const [phoneStatus, setPhoneStatus] = useState<PhoneAuthStatus>({
    smsConfigured: false,
    provider: 'password',
    phonePasswordEnabled: true,
  });
  const [preferPhonePassword, setPreferPhonePassword] = useState(false);
  const [studentName, setStudentName] = useState('');
  const [countryCode, setCountryCode] = useState('+91');
  const [phoneDigits, setPhoneDigits] = useState('');
  const [studentPassword, setStudentPassword] = useState('');
  const [phonePasswordMode, setPhonePasswordMode] = useState<'login' | 'register'>('login');
  const [otpStep, setOtpStep] = useState<'phone' | 'otp'>('phone');
  const [otpCode, setOtpCode] = useState('');
  const [maskedPhone, setMaskedPhone] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [studentLoading, setStudentLoading] = useState(false);
  const [studentError, setStudentError] = useState<string | null>(null);

  // Separate Owner Super Login state
  const [ownerStatus, setOwnerStatus] = useState<OwnerPasswordStatus | null>(null);
  const [ownerPassword, setOwnerPassword] = useState('');
  const [ownerLoading, setOwnerLoading] = useState(false);
  const [ownerError, setOwnerError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/owner/status')
      .then((res) => parseJsonResponse<OwnerPasswordStatus>(res))
      .then((data) => setOwnerStatus(data))
      .catch(() => setOwnerStatus({ configured: false, source: 'unset' }));

    fetch('/api/auth/phone/status')
      .then((res) => parseJsonResponse<PhoneAuthStatus>(res))
      .then((data) => setPhoneStatus(data))
      .catch(() => setPhoneStatus({ smsConfigured: false, provider: 'password', phonePasswordEnabled: true }));
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  function buildFullPhoneNumber(): string | null {
    const raw = phoneDigits.trim();
    if (raw.startsWith('+')) {
      const cleaned = raw.replace(/[\s\-()]/g, '');
      return /^\+[0-9]{10,15}$/.test(cleaned) ? cleaned : null;
    }
    const digitsOnly = raw.replace(/[^0-9]/g, '');
    if (digitsOnly.length < 7 || digitsOnly.length > 14) return null;
    const combined = `${countryCode}${digitsOnly}`;
    return /^\+[0-9]{10,15}$/.test(combined) ? combined : null;
  }

  async function handlePhonePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStudentError(null);

    const fullPhone = buildFullPhoneNumber();
    if (!fullPhone) {
      setStudentError('Enter a valid phone number (e.g. 9876543210).');
      return;
    }
    if (phonePasswordMode === 'register' && studentName.trim().length < 2) {
      setStudentError('Enter your name or student ID (at least 2 characters).');
      return;
    }
    if (studentPassword.length < 8) {
      setStudentError('Password must be at least 8 characters.');
      return;
    }

    setStudentLoading(true);
    try {
      const endpoint =
        phonePasswordMode === 'register' ? '/api/auth/phone/register' : '/api/auth/phone/login-password';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: fullPhone,
          password: studentPassword,
          displayName: studentName.trim(),
        }),
      });
      const data = await parseJsonResponse<{
        uid?: string;
        displayName?: string;
        phoneNumber?: string;
        studentToken?: string;
        error?: string;
      }>(res, 'Could not complete phone sign-in. Please refresh the page and try again.');
      if (!res.ok || !data.uid || !data.studentToken) {
        throw new Error(data.error || 'Phone sign-in failed.');
      }

      setStudentPassword('');
      onPhoneLoginSuccess({
        uid: data.uid,
        displayName: data.displayName || studentName.trim() || 'Student',
        email: null,
        phoneNumber: data.phoneNumber || fullPhone,
        photoURL: null,
        provider: 'otp-phone',
        isAdmin: false,
        emailVerified: false,
        studentToken: data.studentToken,
      });
    } catch (err) {
      setStudentError(err instanceof Error ? err.message : 'Phone sign-in failed.');
    } finally {
      setStudentLoading(false);
    }
  }

  async function requestServerOtp(fullPhone: string) {
    setStudentError(null);
    setStudentLoading(true);
    try {
      const res = await fetch('/api/auth/phone/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: fullPhone,
          displayName: studentName.trim(),
        }),
      });
      const data = await parseJsonResponse<{
        maskedPhone?: string;
        resendCooldownSeconds?: number;
        retryAfterSeconds?: number;
        code?: string;
        error?: string;
      }>(res, 'Could not reach the OTP service. Please use Phone & Password or Google Login.');

      if (!res.ok) {
        if (typeof data.retryAfterSeconds === 'number' && data.retryAfterSeconds > 0) {
          setResendCooldown(data.retryAfterSeconds);
        }
        if (data.code === 'SMS_NOT_CONFIGURED') {
          setPhoneStatus({ smsConfigured: false, provider: 'password', phonePasswordEnabled: true });
          setPreferPhonePassword(true);
          setOtpStep('phone');
        }
        throw new Error(data.error || 'Could not send verification OTP.');
      }

      setMaskedPhone(data.maskedPhone || fullPhone);
      setResendCooldown(
        typeof data.resendCooldownSeconds === 'number' && data.resendCooldownSeconds > 0
          ? data.resendCooldownSeconds
          : 30,
      );
      setOtpStep('otp');
    } catch (err) {
      setStudentError(err instanceof Error ? err.message : 'Could not send SMS OTP.');
    } finally {
      setStudentLoading(false);
    }
  }

  async function handleSendOtp(e: React.FormEvent) {
    e.preventDefault();
    const fullPhone = buildFullPhoneNumber();
    if (!fullPhone) {
      setStudentError('Enter a valid phone number (e.g. 9876543210).');
      return;
    }
    await requestServerOtp(fullPhone);
  }

  async function handleResendOtp() {
    if (resendCooldown > 0 || studentLoading) return;
    const fullPhone = buildFullPhoneNumber();
    if (!fullPhone) {
      setOtpStep('phone');
      return;
    }
    await requestServerOtp(fullPhone);
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setStudentError(null);

    const code = otpCode.trim();
    if (!/^[0-9]{6}$/.test(code)) {
      setStudentError('Enter the 6-digit verification code sent to your phone.');
      return;
    }

    const fullPhone = buildFullPhoneNumber();
    if (!fullPhone) {
      setStudentError('Invalid phone number.');
      return;
    }

    setStudentLoading(true);
    try {
      const res = await fetch('/api/auth/phone/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: fullPhone,
          otp: code,
          displayName: studentName.trim(),
        }),
      });
      const data = await parseJsonResponse<{
        uid?: string;
        displayName?: string;
        phoneNumber?: string;
        studentToken?: string;
        error?: string;
      }>(res, 'Could not verify OTP right now. Please refresh the page and try again.');
      if (!res.ok || !data.uid || !data.studentToken) {
        throw new Error(data.error || 'Invalid or expired OTP.');
      }

      onPhoneLoginSuccess({
        uid: data.uid,
        displayName: data.displayName || 'Student',
        email: null,
        phoneNumber: data.phoneNumber || fullPhone,
        photoURL: null,
        provider: 'otp-phone',
        isAdmin: false,
        emailVerified: false,
        studentToken: data.studentToken,
      });
    } catch (err) {
      setStudentError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setStudentLoading(false);
    }
  }

  async function handleGoogleSignIn(target: 'student' | 'owner') {
    if (target === 'student') {
      setStudentError(null);
      setStudentLoading(true);
    } else {
      setOwnerError(null);
      setOwnerLoading(true);
    }

    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      const clean = msg.includes('popup-closed-by-user') ? 'Sign-in window was closed.' : msg;
      if (target === 'student') setStudentError(clean);
      else setOwnerError(clean);
    } finally {
      if (target === 'student') setStudentLoading(false);
      else setOwnerLoading(false);
    }
  }

  async function handleOwnerSuperLogin(e: React.FormEvent) {
    e.preventDefault();
    setOwnerError(null);

    if (!ownerStatus?.configured) {
      setOwnerError('Sign in with your verified Owner Google Account to initialize the owner password.');
      return;
    }

    if (!ownerPassword.trim()) {
      setOwnerError('Enter your Owner Super Password.');
      return;
    }

    setOwnerLoading(true);
    try {
      const res = await fetch('/api/owner/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: ownerPassword.trim() }),
      });
      const data = await parseJsonResponse<{ token?: string; error?: string }>(
        res,
        'Could not verify owner password right now. Please refresh the page and try again.',
      );
      if (!res.ok || !data.token) {
        setOwnerPassword('');
        throw new Error(data.error || 'Wrong password. Please enter the correct owner password.');
      }

      setOwnerPassword('');
      onOwnerSuperLoginSuccess(data.token);
    } catch (err) {
      setOwnerError(err instanceof Error ? err.message : 'Owner login failed.');
    } finally {
      setOwnerLoading(false);
    }
  }

  const showSmsOtpFlow = phoneStatus.smsConfigured && !preferPhonePassword;

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 via-indigo-50/60 to-violet-50/50 flex flex-col">
      {/* Minimal Top Bar with Colorful Accent Strip */}
      <header className="bg-white/95 backdrop-blur border-b border-indigo-200/70">
        <div className="h-1 w-full bg-gradient-to-r from-blue-600 via-indigo-600 to-violet-600" />
        <div className="max-w-5xl mx-auto px-6 h-16 flex items-center justify-between gap-6">
          <span className="font-display text-xl font-bold tracking-tight text-slate-950 whitespace-nowrap">
            StudyNotes
          </span>
          <span className="text-xs font-medium text-indigo-800/80 whitespace-nowrap">
            Student Notes · Exam Papers · Syllabus
          </span>
        </div>
      </header>

      {/* Main Separate Login Panels: User Login | Owner Super Login */}
      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="max-w-4xl w-full space-y-8">
          <div className="text-center">
            <h1 className="text-3xl sm:text-4xl font-semibold text-slate-950 tracking-tight">
              Sign in to StudyNotes
            </h1>
            <p className="mt-2 text-sm text-slate-600">
              Choose Student Login to view and download PDFs, or Owner Login to upload and manage notes.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
            {/* Panel 1: Student / User Login (Google | Phone) */}
            <section className="bg-white border border-blue-200/80 rounded-2xl overflow-hidden shadow-sm flex flex-col justify-between">
              <div>
                <div className="bg-gradient-to-r from-blue-700 via-indigo-700 to-blue-800 px-7 py-5 text-white">
                  <div className="flex items-center gap-2.5">
                    <User className="w-5 h-5 text-blue-200 shrink-0" />
                    <h2 className="text-xl font-semibold text-white">User / Student Login</h2>
                  </div>
                  <p className="text-xs text-blue-100 mt-1">
                    {showSmsOtpFlow
                      ? 'Sign in with Google or verify your mobile number via SMS OTP to access study PDFs.'
                      : 'Sign in with Google or your mobile number and password to access study PDFs.'}
                  </p>
                </div>

                <div className="px-7 pt-5">
                  <div className="grid grid-cols-2 gap-1 p-1 bg-blue-50 border border-blue-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => {
                        setStudentMethod('google');
                        setStudentError(null);
                      }}
                      className={`py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        studentMethod === 'google'
                          ? 'bg-blue-700 text-white shadow-xs'
                          : 'text-slate-700 hover:text-slate-950'
                      }`}
                    >
                      Google Login
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setStudentMethod('phone');
                        setStudentError(null);
                      }}
                      className={`py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        studentMethod === 'phone'
                          ? 'bg-blue-700 text-white shadow-xs'
                          : 'text-slate-700 hover:text-slate-950'
                      }`}
                    >
                      {phoneStatus.smsConfigured ? 'Phone OTP' : 'Phone Login'}
                    </button>
                  </div>

                  {studentError && (
                    <div
                      role="alert"
                      className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-800 flex items-start gap-2"
                    >
                      <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                      <span className="leading-relaxed">{studentError}</span>
                    </div>
                  )}

                  {studentMethod === 'google' ? (
                    <div className="mt-6">
                      <button
                        type="button"
                        disabled={studentLoading}
                        onClick={() => handleGoogleSignIn('student')}
                        className="w-full flex items-center justify-center gap-3 px-4 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
                      >
                        {studentLoading ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <svg className="w-4 h-4 bg-white rounded-full p-0.5" viewBox="0 0 24 24" aria-hidden="true">
                            <path
                              fill="#4285F4"
                              d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                            />
                            <path
                              fill="#34A853"
                              d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
                            />
                            <path
                              fill="#FBBC05"
                              d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
                            />
                            <path
                              fill="#EA4335"
                              d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                            />
                          </svg>
                        )}
                        Continue with Google
                      </button>
                    </div>
                  ) : !showSmsOtpFlow ? (
                    <form onSubmit={handlePhonePasswordSubmit} className="mt-5 space-y-3.5">
                      <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-lg p-1">
                        <button
                          type="button"
                          onClick={() => {
                            setPhonePasswordMode('login');
                            setStudentError(null);
                          }}
                          className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                            phonePasswordMode === 'login'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Sign In
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPhonePasswordMode('register');
                            setStudentError(null);
                          }}
                          className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                            phonePasswordMode === 'register'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Create Account
                        </button>
                      </div>

                      {phonePasswordMode === 'register' && (
                        <div>
                          <label htmlFor="login-student-name" className="block text-xs font-medium text-slate-700 mb-1">
                            Student Name / User ID
                          </label>
                          <input
                            id="login-student-name"
                            type="text"
                            required
                            value={studentName}
                            onChange={(e) => setStudentName(e.target.value)}
                            placeholder="e.g. Rahul or STU-2026"
                            className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                          />
                        </div>
                      )}

                      <div>
                        <label htmlFor="login-student-phone" className="block text-xs font-medium text-slate-700 mb-1">
                          Phone Number
                        </label>
                        <div className="flex gap-2">
                          <select
                            aria-label="Country code"
                            value={countryCode}
                            onChange={(e) => setCountryCode(e.target.value)}
                            className="px-2.5 py-2.5 text-xs font-mono font-semibold text-slate-800 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 shrink-0"
                          >
                            {COUNTRY_CODES.map((c) => (
                              <option key={c.code} value={c.code}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                          <div className="relative flex-1">
                            <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                            <input
                              id="login-student-phone"
                              type="tel"
                              required
                              value={phoneDigits}
                              onChange={(e) => setPhoneDigits(e.target.value)}
                              placeholder="9876543210"
                              className="w-full pl-9 pr-3 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                            />
                          </div>
                        </div>
                      </div>

                      <div>
                        <label htmlFor="login-student-password" className="block text-xs font-medium text-slate-700 mb-1">
                          Password {phonePasswordMode === 'register' ? '(min. 8 characters)' : ''}
                        </label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            id="login-student-password"
                            type="password"
                            required
                            minLength={8}
                            value={studentPassword}
                            onChange={(e) => setStudentPassword(e.target.value)}
                            placeholder="Enter your password"
                            className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                          />
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={studentLoading}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
                      >
                        {studentLoading ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <>
                            {phonePasswordMode === 'register' ? 'Create Account & Sign In' : 'Sign In with Phone'}
                            <ArrowRight className="w-4 h-4" />
                          </>
                        )}
                      </button>

                      {phoneStatus.smsConfigured && (
                        <button
                          type="button"
                          onClick={() => {
                            setPreferPhonePassword(false);
                            setStudentError(null);
                          }}
                          className="w-full py-1 text-xs font-medium text-blue-700 hover:text-blue-900 cursor-pointer"
                        >
                          Use SMS OTP instead
                        </button>
                      )}
                    </form>
                  ) : otpStep === 'phone' ? (
                    <form onSubmit={handleSendOtp} className="mt-5 space-y-3.5">
                      <div>
                        <label htmlFor="login-student-name" className="block text-xs font-medium text-slate-700 mb-1">
                          Student Name / User ID
                        </label>
                        <input
                          id="login-student-name"
                          type="text"
                          required
                          value={studentName}
                          onChange={(e) => setStudentName(e.target.value)}
                          placeholder="e.g. Rahul or STU-2026"
                          className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                        />
                      </div>

                      <div>
                        <label htmlFor="login-student-phone" className="block text-xs font-medium text-slate-700 mb-1">
                          Phone Number (SMS OTP Required)
                        </label>
                        <div className="flex gap-2">
                          <select
                            aria-label="Country code"
                            value={countryCode}
                            onChange={(e) => setCountryCode(e.target.value)}
                            className="px-2.5 py-2.5 text-xs font-mono font-semibold text-slate-800 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 shrink-0"
                          >
                            {COUNTRY_CODES.map((c) => (
                              <option key={c.code} value={c.code}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                          <div className="relative flex-1">
                            <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                            <input
                              id="login-student-phone"
                              type="tel"
                              required
                              value={phoneDigits}
                              onChange={(e) => setPhoneDigits(e.target.value)}
                              placeholder="9876543210"
                              className="w-full pl-9 pr-3 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                            />
                          </div>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={studentLoading}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
                      >
                        {studentLoading ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <>
                            Send Verification OTP
                            <ArrowRight className="w-4 h-4" />
                          </>
                        )}
                      </button>

                      {studentError && (
                        <div className="pt-1 flex flex-col items-center gap-1.5 text-center">
                          <button
                            type="button"
                            onClick={() => {
                              setPreferPhonePassword(true);
                              setStudentError(null);
                            }}
                            disabled={studentLoading}
                            className="text-xs font-semibold text-blue-700 hover:text-blue-900 underline cursor-pointer disabled:opacity-60"
                          >
                            Use Phone &amp; Password instead
                          </button>
                          <button
                            type="button"
                            onClick={() => handleGoogleSignIn('student')}
                            disabled={studentLoading}
                            className="text-xs font-medium text-slate-600 hover:text-slate-900 underline cursor-pointer disabled:opacity-60"
                          >
                            Or continue with Google Login
                          </button>
                        </div>
                      )}
                    </form>
                  ) : (
                    <form onSubmit={handleVerifyOtp} className="mt-5 space-y-3.5">
                      <p className="text-xs text-slate-600">
                        Enter the 6-digit SMS code sent to{' '}
                        <span className="font-mono font-semibold text-slate-900">{maskedPhone}</span>. Code expires
                        in 5 minutes.
                      </p>
                      <div>
                        <label htmlFor="login-otp-code" className="block text-xs font-medium text-slate-700 mb-1">
                          6-Digit OTP Code
                        </label>
                        <div className="relative">
                          <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            id="login-otp-code"
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]{6}"
                            maxLength={6}
                            required
                            value={otpCode}
                            onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9]/g, ''))}
                            placeholder="123456"
                            className="w-full pl-9 pr-3 py-2.5 text-sm font-mono tracking-widest border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                          />
                        </div>
                      </div>
                      <button
                        type="submit"
                        disabled={studentLoading}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
                      >
                        {studentLoading ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <>
                            Verify OTP &amp; Login
                            <ArrowRight className="w-4 h-4" />
                          </>
                        )}
                      </button>
                      <div className="flex items-center justify-between pt-1">
                        <button
                          type="button"
                          disabled={resendCooldown > 0 || studentLoading}
                          onClick={handleResendOtp}
                          className="text-xs font-semibold text-blue-700 hover:text-blue-900 disabled:text-slate-400 cursor-pointer disabled:cursor-not-allowed"
                        >
                          {resendCooldown > 0 ? `Resend OTP in ${resendCooldown}s` : 'Resend OTP'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOtpStep('phone');
                            setOtpCode('');
                            setStudentError(null);
                          }}
                          className="text-xs font-medium text-slate-600 hover:text-slate-950 cursor-pointer"
                        >
                          Change Phone Number
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </div>

              <p className="mt-6 mx-7 mb-6 pt-4 border-t border-slate-100 text-xs text-slate-500">
                Student accounts require verified authentication and have read-only access to published materials.
              </p>
            </section>

            {/* Panel 2: Separate Owner Login */}
            <section className="bg-white border border-indigo-200/80 rounded-2xl overflow-hidden shadow-sm flex flex-col justify-between">
              <div>
                <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-blue-950 px-7 py-5 text-white">
                  <div className="flex items-center gap-2.5">
                    <Shield className="w-5 h-5 text-cyan-300 shrink-0" />
                    <h2 className="text-xl font-semibold text-white">Owner Super Login</h2>
                  </div>
                  <p className="text-xs text-indigo-200 mt-1">
                    Separate administrator login to upload PDFs, publish notes, and view login history.
                  </p>
                </div>

                <div className="px-7 pt-5">
                  {ownerError && (
                    <div
                      role="alert"
                      className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-800 flex items-center gap-2"
                    >
                      <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
                      <span>{ownerError}</span>
                    </div>
                  )}

                  {ownerStatus && !ownerStatus.configured ? (
                    <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-2 leading-relaxed">
                      <p className="font-semibold">Owner password not yet configured</p>
                      <p>
                        To prevent unauthorized setup, only the verified Owner Google Account can initialize the
                        owner password in the Owner Dashboard (or configure{' '}
                        <code className="font-mono">OWNER_UPLOAD_PASSWORD</code> in server secrets).
                      </p>
                    </div>
                  ) : (
                    <form onSubmit={handleOwnerSuperLogin} className="space-y-3.5">
                      <div>
                        <label htmlFor="owner-page-pass" className="block text-xs font-medium text-slate-700 mb-1">
                          Owner Password
                        </label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                          <input
                            id="owner-page-pass"
                            type="password"
                            required
                            value={ownerPassword}
                            onChange={(e) => setOwnerPassword(e.target.value)}
                            placeholder="Enter owner password"
                            className="w-full pl-10 pr-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                          />
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={ownerLoading || !ownerStatus}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
                      >
                        {ownerLoading ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <>
                            <ShieldCheck className="w-4 h-4" />
                            Owner Login
                          </>
                        )}
                      </button>
                    </form>
                  )}

                  <div className="mt-4 pt-4 border-t border-slate-100">
                    <button
                      type="button"
                      disabled={ownerLoading}
                      onClick={() => handleGoogleSignIn('owner')}
                      className="w-full px-4 py-2.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
                    >
                      Sign in with Owner Google Account
                    </button>
                  </div>
                </div>
              </div>

              <p className="mt-6 mx-7 mb-6 pt-4 border-t border-slate-100 text-xs text-slate-500">
                Protected by server-verified owner credentials.
              </p>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
