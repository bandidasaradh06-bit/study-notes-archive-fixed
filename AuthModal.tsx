import React, { useState, useEffect } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { X, Phone, ArrowRight, ShieldCheck, Loader2, Lock, KeyRound } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase.ts';
import { parseJsonResponse } from '../lib/safeJson.ts';
import type { AuthUserSession } from '../types/notes.ts';

interface AuthModalProps {
  isOpen: boolean;
  initialTab?: 'phone' | 'google' | 'owner';
  onClose: () => void;
  onPhoneLoginSuccess: (session: AuthUserSession) => void;
  onOwnerSuperLoginSuccess: (ownerToken: string) => void;
  contextHint?: string;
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

export function AuthModal({
  isOpen,
  initialTab = 'google',
  onClose,
  onPhoneLoginSuccess,
  onOwnerSuperLoginSuccess,
  contextHint,
}: AuthModalProps) {
  const [authTab, setAuthTab] = useState<'phone' | 'google' | 'owner'>(initialTab);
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

  // Owner Super Login state
  const [ownerStatus, setOwnerStatus] = useState<OwnerPasswordStatus | null>(null);
  const [ownerPassword, setOwnerPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setAuthTab(initialTab);
      setError(null);
      setLoading(false);
      setOtpStep('phone');
      setOtpCode('');
      setResendCooldown(0);
      setPreferPhonePassword(false);
      fetch('/api/owner/status')
        .then((res) => parseJsonResponse<OwnerPasswordStatus>(res))
        .then((data) => setOwnerStatus(data))
        .catch(() => setOwnerStatus({ configured: false, source: 'unset' }));
      fetch('/api/auth/phone/status')
        .then((res) => parseJsonResponse<PhoneAuthStatus>(res))
        .then((data) => setPhoneStatus(data))
        .catch(() => setPhoneStatus({ smsConfigured: false, provider: 'password', phonePasswordEnabled: true }));
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen || resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, resendCooldown]);

  if (!isOpen) return null;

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
    setError(null);

    const fullPhone = buildFullPhoneNumber();
    if (!fullPhone) {
      setError('Enter a valid phone number (e.g. 9876543210).');
      return;
    }
    if (phonePasswordMode === 'register' && studentName.trim().length < 2) {
      setError('Enter your name or student ID (at least 2 characters).');
      return;
    }
    if (studentPassword.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    setLoading(true);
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
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Phone sign-in failed.');
    } finally {
      setLoading(false);
    }
  }

  async function requestServerOtp(fullPhone: string) {
    setError(null);
    setLoading(true);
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
      setError(err instanceof Error ? err.message : 'Could not send SMS OTP.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSendOtp(e: React.FormEvent) {
    e.preventDefault();
    const fullPhone = buildFullPhoneNumber();
    if (!fullPhone) {
      setError('Enter a valid phone number (e.g. 9876543210).');
      return;
    }
    await requestServerOtp(fullPhone);
  }

  async function handleResendOtp() {
    if (resendCooldown > 0 || loading) return;
    const fullPhone = buildFullPhoneNumber();
    if (!fullPhone) {
      setOtpStep('phone');
      return;
    }
    await requestServerOtp(fullPhone);
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const code = otpCode.trim();
    if (!/^[0-9]{6}$/.test(code)) {
      setError('Enter the 6-digit verification code sent to your phone.');
      return;
    }

    const fullPhone = buildFullPhoneNumber();
    if (!fullPhone) {
      setError('Invalid phone number.');
      return;
    }

    setLoading(true);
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
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleLogin() {
    setError(null);
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in was cancelled.';
      setError(msg.includes('popup-closed-by-user') ? 'Sign-in window was closed.' : msg);
    } finally {
      setLoading(false);
    }
  }

  async function handleOwnerSuperLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!ownerStatus?.configured) {
      setError('Sign in with your verified Owner Google Account to initialize the owner password.');
      return;
    }
    if (!ownerPassword.trim()) {
      setError('Enter your Owner Super Password.');
      return;
    }

    setLoading(true);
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
        throw new Error(data.error || 'Wrong password. Please enter the correct owner password.');
      }

      setOwnerPassword('');
      onOwnerSuperLoginSuccess(data.token);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Owner login failed.');
    } finally {
      setLoading(false);
    }
  }

  const showSmsOtpFlow = phoneStatus.smsConfigured && !preferPhonePassword;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-7 shadow-xl relative">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign in dialog"
          className="absolute top-5 right-5 p-2 text-slate-400 hover:text-slate-800 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        <h2 id="auth-modal-title" className="text-2xl font-semibold text-slate-950 pr-8">
          {authTab === 'owner' ? 'Owner Super Login' : 'Sign In'}
        </h2>
        {contextHint && (
          <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{contextHint}</p>
        )}

        {/* 3-Tab Auth Mode Selector: Google | Phone OTP | Owner Super */}
        <div className="mt-5 grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
          {(
            [
              { id: 'google', label: 'Google' },
              { id: 'phone', label: phoneStatus.smsConfigured ? 'Phone OTP' : 'Phone' },
              { id: 'owner', label: 'Owner Super' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setAuthTab(tab.id);
                setError(null);
              }}
              className={`py-2 px-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                authTab === tab.id
                  ? 'bg-white text-slate-950 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 leading-relaxed">
            {error}
          </div>
        )}

        {authTab === 'phone' &&
          (!showSmsOtpFlow ? (
            <form onSubmit={handlePhonePasswordSubmit} className="mt-5 space-y-3.5">
              <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-lg p-1">
                <button
                  type="button"
                  onClick={() => {
                    setPhonePasswordMode('login');
                    setError(null);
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
                    setError(null);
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
                  <label htmlFor="modal-student-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Student Name / User ID
                  </label>
                  <input
                    id="modal-student-name"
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
                <label htmlFor="modal-student-phone" className="block text-xs font-medium text-slate-700 mb-1">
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
                      id="modal-student-phone"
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
                <label htmlFor="modal-student-password" className="block text-xs font-medium text-slate-700 mb-1">
                  Password {phonePasswordMode === 'register' ? '(min. 8 characters)' : ''}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="modal-student-password"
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
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                {loading ? (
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
                    setError(null);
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
                <label htmlFor="modal-student-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Student Name / User ID
                </label>
                <input
                  id="modal-student-name"
                  type="text"
                  required
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  placeholder="e.g. Rahul or STU-2026"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
              </div>

              <div>
                <label htmlFor="modal-student-phone" className="block text-xs font-medium text-slate-700 mb-1">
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
                      id="modal-student-phone"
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
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    Send Verification OTP
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              {error && (
                <div className="pt-1 flex flex-col items-center gap-1.5 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setPreferPhonePassword(true);
                      setError(null);
                    }}
                    disabled={loading}
                    className="text-xs font-semibold text-blue-700 hover:text-blue-900 underline cursor-pointer disabled:opacity-60"
                  >
                    Use Phone &amp; Password instead
                  </button>
                  <button
                    type="button"
                    onClick={handleGoogleLogin}
                    disabled={loading}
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
                <span className="font-mono font-semibold text-slate-900">{maskedPhone}</span>. Code expires in 5
                minutes.
              </p>
              <div>
                <label htmlFor="modal-otp-code" className="block text-xs font-medium text-slate-700 mb-1">
                  6-Digit OTP Code
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="modal-otp-code"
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
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                {loading ? (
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
                  disabled={resendCooldown > 0 || loading}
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
                    setError(null);
                  }}
                  className="text-xs font-medium text-slate-600 hover:text-slate-950 cursor-pointer"
                >
                  Change Phone Number
                </button>
              </div>
            </form>
          ))}

        {authTab === 'google' && (
          <div className="mt-5">
            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleLogin}
              className="w-full flex items-center justify-center gap-3 px-4 py-3 text-sm font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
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
        )}

        {authTab === 'owner' &&
          (ownerStatus && !ownerStatus.configured ? (
            <div className="mt-5 space-y-3">
              <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950 leading-relaxed">
                Owner password is not configured yet. Sign in with your verified Owner Google Account to set it
                inside the Owner Dashboard, or configure{' '}
                <code className="font-mono">OWNER_UPLOAD_PASSWORD</code> in server secrets.
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={handleGoogleLogin}
                className="w-full px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                Sign in with Owner Google Account
              </button>
            </div>
          ) : (
            <form onSubmit={handleOwnerSuperLogin} className="mt-5 space-y-3.5">
              <p className="text-xs text-slate-600">
                Sign in directly with your Owner Super Password to upload PDFs and manage notes.
              </p>

              <div>
                <label htmlFor="owner-super-pass" className="block text-xs font-medium text-slate-700 mb-1">
                  Owner Super Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="owner-super-pass"
                    type="password"
                    required
                    value={ownerPassword}
                    onChange={(e) => setOwnerPassword(e.target.value)}
                    placeholder="Enter owner password"
                    className="w-full pl-10 pr-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || !ownerStatus}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    Login as Owner Super Admin
                  </>
                )}
              </button>
            </form>
          ))}
      </div>
    </div>
  );
}
