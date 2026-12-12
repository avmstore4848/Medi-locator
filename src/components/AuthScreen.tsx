import React, { useEffect, useState } from 'react';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getRedirectResult,
  isSignInWithEmailLink,
  sendEmailVerification,
  sendPasswordResetEmail,
  sendSignInLinkToEmail,
  signInWithEmailAndPassword,
  signInWithEmailLink,
  signInWithPopup,
  signInWithRedirect,
  updateProfile,
} from 'firebase/auth';
import {
  AlertCircle,
  BookOpen,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Globe2,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  ShieldCheck,
  Smartphone,
  UserPlus,
  X,
} from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth } from '../lib/firebase';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { useLanguage } from '../contexts/LanguageContext';
import { AppLanguage, LANGUAGE_LABELS } from '../data/translations';
import { INDIA_STATES_AND_DISTRICTS } from '../data/indiaLocations';
import { GUJARAT_DISTRICTS_HIERARCHY } from '../data/indiaGeoHierarchy';
import { AppDownloadModal } from './AppDownloadModal';
import { AppUpdateButton } from './AppUpdateButton';
import { SopContent } from './SopContent';
import { APP_VERSION } from '../lib/version';

export const AuthScreen: React.FC = () => {
  const {
    setPendingSetup,
    needsEmailVerification,
    firebaseUser,
    resendVerification,
    refreshVerification,
    logout,
    authModalOpen,
    closeAuthModal,
  } = useAuthWorkspace();
  const { lang, setLang, t } = useLanguage();

  const isAndroidWebView =
    typeof navigator !== 'undefined' && /\bwv\b|; wv\)/i.test(navigator.userAgent);

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [showEmailForm, setShowEmailForm] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showForgotBox, setShowForgotBox] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [resolvingRedirect, setResolvingRedirect] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [showEmailProviderGuide, setShowEmailProviderGuide] = useState(false);
  const [unauthorizedDomain, setUnauthorizedDomain] = useState<string | null>(null);
  const [webViewDetected, setWebViewDetected] = useState(false);
  const [copiedDomain, setCopiedDomain] = useState(false);
  const [emailLinkEmail, setEmailLinkEmail] = useState('');
  const [pendingEmailLinkConfirm, setPendingEmailLinkConfirm] = useState(false);

  const [downloadModalOpen, setDownloadModalOpen] = useState(false);
  const [sopModalOpen, setSopModalOpen] = useState(false);

  const totalDistricts = INDIA_STATES_AND_DISTRICTS.reduce((sum, s) => sum + s.districts.length, 0);
  const gujaratDistricts = GUJARAT_DISTRICTS_HIERARCHY.length;
  const gujaratTalukas = GUJARAT_DISTRICTS_HIERARCHY.reduce((sum, d) => sum + d.talukas.length, 0);

  const chromeIntentUrl =
    typeof window !== 'undefined'
      ? `intent://${window.location.host}${window.location.pathname}${window.location.search}#Intent;scheme=${window.location.protocol.replace(':', '')};package=com.android.chrome;end`
      : '#';

  const formatFriendlyAuthError = (err: any): string | null => {
    const code = String(err?.code || '');
    const rawMsg = String(err?.message || '');
    const withCode = (msg: string) => (code ? `${msg} (${code})` : msg);

    if (
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/user-cancelled'
    ) {
      return null;
    }
    if (code === 'auth/unauthorized-domain' || rawMsg.includes('unauthorized-domain')) {
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      setUnauthorizedDomain(host);
      return lang === 'gu'
        ? `આ ડોમેન (${host}) Firebase Authorized Domains માં હજુ ઉમેરાયેલ નથી. નીચે આપેલા "Copy" અને "Open Firebase Settings" બટનથી ૧૦ સેકન્ડમાં ઉમેરો. (${code})`
        : `This app domain (${host}) needs to be added once to Firebase Authorized Domains. Use the Copy & Open Firebase Settings buttons below. (${code})`;
    }
    if (code === 'auth/network-request-failed') {
      return withCode(
        lang === 'gu'
          ? 'ઇન્ટરનેટ કનેક્શન નથી અથવા નબળું છે. નેટવર્ક ચેક કરીને ફરી ક્લિક કરો.'
          : 'Network error while contacting Firebase Auth. Please check your internet connection and tap again.'
      );
    }
    if (code === 'auth/web-storage-unsupported' || code === 'auth/missing-or-invalid-nonce') {
      return withCode(
        lang === 'gu'
          ? 'આ બ્રાઉઝર/WebView માં Cookies અથવા Storage બંધ છે. કૃપા કરીને Google Chrome માં ખોલીને અથવા Email Link થી લોગિન કરો.'
          : 'Browser cookies/storage are blocked in this WebView. Tap "Open in Chrome" or use Passwordless Email Link below.'
      );
    }
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      return withCode(
        lang === 'gu'
          ? 'ઈમેઈલ અથવા પાસવર્ડ ખોટો છે. Google થી લોગિન કરો અથવા Email Link / Reset Password વાપરો.'
          : 'Incorrect email or password. Use Google Sign-In, Passwordless Email Link, or Set/Reset Password below.'
      );
    }
    if (code === 'auth/email-already-in-use') {
      return withCode(
        lang === 'gu'
          ? 'આ ઈમેઈલ પહેલેથી રજિસ્ટર છે. ઉપર "Continue with Google" અથવા નીચે Passwordless Email Link થી સીધું લોગિન કરો.'
          : 'This email is already registered. Tap "Continue with Google" or use Passwordless Email Link.'
      );
    }
    if (code === 'auth/too-many-requests') {
      return withCode(
        lang === 'gu'
          ? 'ઘણા પ્રયાસો થયા છે. થોડી સેકન્ડ પછી ફરી પ્રયાસ કરો.'
          : 'Too many attempts. Please wait a moment and try again.'
      );
    }
    if (code === 'auth/operation-not-allowed') {
      setShowEmailProviderGuide(true);
      return withCode(
        'Email/Password or Email Link sign-in is disabled in Firebase Console. Enable it under Authentication -> Sign-in method -> Email/Password, or use Continue with Google.'
      );
    }
    if (code === 'auth/invalid-email' || code === 'auth/missing-email') {
      return withCode(
        lang === 'gu'
          ? 'માન્ય Gmail / ઈમેઈલ એડ્રેસ નાખો (જેમ કે avmstore4848@gmail.com).'
          : lang === 'hi'
            ? 'कृपया सही Gmail / ईमेल पता दर्ज करें।'
            : 'Please enter a valid Gmail / email address.'
      );
    }
    if (code === 'auth/internal-error') {
      return withCode('Sign-in window could not complete in this container. Open in Chrome or use Passwordless Email Link.');
    }
    return withCode(rawMsg || 'Sign-in could not be completed. Please try again.');
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  useEffect(() => {
    let active = true;
    const finishPendingAuth = async () => {
      try {
        if (typeof window !== 'undefined' && isSignInWithEmailLink(auth, window.location.href)) {
          const savedEmail = window.localStorage.getItem('medi_locator_email_link_pending') || '';
          if (savedEmail) {
            await signInWithEmailLink(auth, savedEmail, window.location.href);
            window.localStorage.removeItem('medi_locator_email_link_pending');
            window.history.replaceState({}, document.title, window.location.pathname);
            return;
          } else if (active) {
            setPendingEmailLinkConfirm(true);
            setInfo('Tap your email address below to finish signing in with your Gmail link.');
          }
        }
        await getRedirectResult(auth);
      } catch (err) {
        if (!active) return;
        const msg = formatFriendlyAuthError(err);
        if (msg) setError(msg);
      } finally {
        if (active) setResolvingRedirect(false);
      }
    };
    void finishPendingAuth();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setError(null);
    setInfo(null);
    setUnauthorizedDomain(null);
    setWebViewDetected(false);

    if (isAndroidWebView) {
      setWebViewDetected(true);
      setBusy(false);
      setError(
        'Google blocks "Continue with Google" inside embedded Android WebView APKs (disallowed_useragent). Tap "Open in Chrome to Sign In" below, or use Passwordless Gmail Link / Email Sign-In inside the APK.'
      );
      return;
    }

    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    const isStandaloneApp =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(display-mode: standalone)').matches ||
        (window.navigator as { standalone?: boolean }).standalone === true);

    let redirecting = false;
    try {
      await signInWithPopup(auth, provider);
    } catch (err: any) {
      const code = String(err?.code || '');
      const shouldFallbackToRedirect =
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment' ||
        code === 'auth/web-storage-unsupported' ||
        (isStandaloneApp && (code === 'auth/popup-closed-by-user' || code === 'auth/internal-error'));

      if (shouldFallbackToRedirect) {
        try {
          redirecting = true;
          await signInWithRedirect(auth, provider);
          return;
        } catch (redirErr: any) {
          redirecting = false;
          const msg = formatFriendlyAuthError(redirErr);
          if (msg) setError(msg);
        }
      } else {
        const msg = formatFriendlyAuthError(err);
        if (msg) setError(msg);
      }
    } finally {
      if (!redirecting) {
        setBusy(false);
      }
    }
  };

  const handleSendPasswordlessLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEmail = emailLinkEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      setError('Enter a valid Gmail / email address to receive your passwordless login link.');
      return;
    }
    setBusy(true);
    setError(null);
    setInfo(null);
    setShowEmailProviderGuide(false);
    setUnauthorizedDomain(null);
    try {
      if (pendingEmailLinkConfirm && typeof window !== 'undefined' && isSignInWithEmailLink(auth, window.location.href)) {
        await signInWithEmailLink(auth, targetEmail, window.location.href);
        window.localStorage.removeItem('medi_locator_email_link_pending');
        window.history.replaceState({}, document.title, window.location.pathname);
        setPendingEmailLinkConfirm(false);
        return;
      }

      const redirectUrl = typeof window !== 'undefined' ? window.location.origin : `https://${firebaseConfig.authDomain}`;
      await sendSignInLinkToEmail(auth, targetEmail, {
        url: redirectUrl,
        handleCodeInApp: true,
      });
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('medi_locator_email_link_pending', targetEmail);
      }
      setInfo(
        `1-Tap passwordless login link sent to ${targetEmail}. Open your Gmail inbox and tap the link to sign in without a password.`
      );
    } catch (err: any) {
      const msg = formatFriendlyAuthError(err);
      if (msg) setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleSendPasswordReset = async (explicitEmail?: string) => {
    const targetEmail = (explicitEmail ?? forgotEmail ?? email ?? emailLinkEmail).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      setShowEmailForm(true);
      setMode('login');
      setShowForgotBox(true);
      setError(
        lang === 'gu'
          ? 'પાસવર્ડ રીસેટ કરવા માટે નીચે તમારો Gmail / ઈમેઈલ એડ્રેસ નાખો.'
          : 'Enter your Gmail / email address below to receive your password reset link.'
      );
      return;
    }
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await sendPasswordResetEmail(auth, targetEmail);
      setEmail(targetEmail);
      setShowForgotBox(false);
      setInfo(
        lang === 'gu'
          ? `${targetEmail} પર પાસવર્ડ સેટ / રીસેટ લિંક મોકલી છે (Gmail માં Inbox અને Spam ફોલ્ડર ચેક કરો). લિંક ખોલીને નવો પાસવર્ડ બનાવો, પછી APK માં સીધું લોગિન થઈ જશે.`
          : `Password setup/reset email sent to ${targetEmail} (check Gmail Inbox and Spam). Open the link to create a new password, then sign in directly inside any Android APK.`
      );
    } catch (err: any) {
      const msg = formatFriendlyAuthError(err);
      if (msg) setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfo(null);
    setShowEmailProviderGuide(false);
    setUnauthorizedDomain(null);

    try {
      if (mode === 'register') {
        if (!displayName.trim() || !businessName.trim()) {
          setError('Please enter your full name and business or store directory name.');
          setBusy(false);
          return;
        }
        if (password.length < 6) {
          setError('Password must be at least 6 characters.');
          setBusy(false);
          return;
        }
        setPendingSetup({
          displayName: displayName.trim(),
          businessName: businessName.trim(),
          phone: phone.trim(),
        });
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await updateProfile(cred.user, { displayName: displayName.trim() });
        await sendEmailVerification(cred.user);
        setInfo('Verification email sent. Please verify your email address to activate your 7-day trial workspace.');
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    } catch (err: any) {
      const msg = formatFriendlyAuthError(err);
      if (msg) setError(msg);
    } finally {
      setBusy(false);
    }
  };

  if (needsEmailVerification && firebaseUser) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
              <Mail className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900">Verify Your Email</h1>
              <p className="text-xs text-slate-500">MEDI LOCATOR · Private Workspace Setup</p>
            </div>
          </div>

          <p className="mt-4 text-sm text-slate-600 leading-relaxed">
            A verification link has been sent to <strong className="text-slate-900">{firebaseUser.email}</strong>.
            Open the link in your inbox, then click <strong>Check Verification</strong> to launch your isolated 7-day trial workspace.
          </p>

          {info && (
            <div className="mt-4 rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs text-teal-800">
              {info}
            </div>
          )}
          {error && (
            <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
              {error}
            </div>
          )}

          <div className="mt-6 flex flex-col gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  const ok = await refreshVerification();
                  if (!ok) setInfo('Email is still unverified. Please click the link sent to your inbox first.');
                } catch (err: any) {
                  setError(err?.message || 'Could not verify status.');
                } finally {
                  setBusy(false);
                }
              }}
              className="w-full rounded-lg bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50 cursor-pointer"
            >
              Check Verification Status
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await resendVerification();
                  setInfo('A new verification email has been sent.');
                } catch (err: any) {
                  setError(err?.message || 'Unable to resend verification email.');
                } finally {
                  setBusy(false);
                }
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Resend Verification Email
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="w-full py-2 text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Sign Out &amp; Use Another Account
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col">
      {/* Executive Top Portal Bar */}
      <header className="border-b border-slate-200 bg-white px-4 md:px-8 py-3.5 flex flex-wrap items-center justify-between gap-3 sticky top-0 z-20">
        <div className="flex items-center gap-3">
          <img src="/pwa-192x192.png" alt="Medi Locator" className="w-9 h-9 rounded-xl border border-slate-200" />
          <div>
            <div className="text-base font-bold tracking-tight text-slate-900 leading-tight">{t('appTitle')}</div>
            <div className="text-[11px] text-slate-500">
              {t('appSubtitle')} · <span className="font-mono">v{APP_VERSION}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {authModalOpen && !needsEmailVerification && (
            <button
              type="button"
              onClick={() => closeAuthModal()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-teal-700 cursor-pointer"
            >
              ← Use App Directly (No Login)
            </button>
          )}

          {/* Language Switcher */}
          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            {(['en', 'gu', 'hi'] as AppLanguage[]).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setLang(code)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                  lang === code ? 'bg-teal-600 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {LANGUAGE_LABELS[code]}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setSopModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5 text-teal-600" />
            <span>{t('appSopBtn')}</span>
          </button>

          <AppUpdateButton compact />

          <button
            type="button"
            onClick={() => setDownloadModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-teal-400" />
            <span>{t('installAppBtn')}</span>
          </button>
        </div>
      </header>

      {/* Main Executive Dashboard Portal */}
      <main className="flex-1 flex items-center justify-center p-4 md:p-8">
        <div className="w-full max-w-6xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left Executive Overview + APK Download + Territory Metrics */}
          <div className="order-last lg:order-first lg:col-span-7 flex flex-col justify-between gap-5 rounded-2xl border border-slate-200 bg-white p-6 md:p-8 shadow-xs">
            <div className="space-y-5">
              <div>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-teal-700 uppercase">
                  <MapPin className="w-3.5 h-3.5" />
                  {t('heroKicker')}
                </span>
                <h1 className="mt-2 text-2xl md:text-3xl font-bold tracking-tight text-slate-900 text-balance">
                  {t('heroTitle')}
                </h1>
                <p className="mt-3 text-xs md:text-sm text-slate-600 leading-relaxed">{t('heroDesc')}</p>
              </div>

              {/* Coverage KPI Dashboard Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div className="text-xl font-bold font-mono text-slate-900 tabular-nums">
                    {INDIA_STATES_AND_DISTRICTS.length}
                  </div>
                  <div className="text-[11px] font-medium text-slate-600 mt-0.5">{t('statStates')}</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div className="text-xl font-bold font-mono text-slate-900 tabular-nums">{totalDistricts}+</div>
                  <div className="text-[11px] font-medium text-slate-600 mt-0.5">{t('statDistricts')}</div>
                </div>
                <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-3.5">
                  <div className="text-xl font-bold font-mono text-teal-900 tabular-nums">
                    {gujaratDistricts} / {gujaratTalukas}
                  </div>
                  <div className="text-[11px] font-medium text-teal-800 mt-0.5">{t('statGujarat')}</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div className="text-xl font-bold font-mono text-slate-900 tabular-nums">7</div>
                  <div className="text-[11px] font-medium text-slate-600 mt-0.5">{t('statTrial')}</div>
                </div>
              </div>

              {/* Android / Mobile App Download Card */}
              <div className="rounded-xl border border-slate-900 bg-slate-900 text-white p-4 md:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-500/20 text-teal-400 shrink-0">
                    <Smartphone className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-white">{t('downloadCardTitle')}</h2>
                    <p className="text-xs text-slate-300 mt-0.5 leading-relaxed">{t('downloadCardDesc')}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDownloadModalOpen(true)}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-teal-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-teal-400 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-4 h-4" />
                  {t('openInstallGuide')}
                </button>
              </div>

              {/* Core Platform Pillars */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div className="rounded-xl border border-slate-200 p-3.5 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    <ShieldCheck className="w-4 h-4 text-teal-600" />
                    {lang === 'gu' ? 'અલગ સુરક્ષિત ડેટા' : lang === 'hi' ? 'अलग सुरक्षित डेटा' : 'Strict Tenant Isolation'}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {lang === 'gu'
                      ? 'દરેક યુઝરનું વર્કસ્પેસ, સ્ટાફ અને બેકઅપ ૧૦૦% પ્રાઈવેટ રહે છે.'
                      : lang === 'hi'
                        ? 'प्रत्येक यूज़र का डेटाबेस और स्टाफ पूरी तरह अलग रहता है।'
                        : 'Each user owns a separate database, staff list, and cloud backups.'}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 p-3.5 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    <Globe2 className="w-4 h-4 text-teal-600" />
                    {lang === 'gu' ? 'તાલુકા-ગામ-પિનકોડ' : lang === 'hi' ? 'तालुका-गांव-पिनकोड' : 'State → Taluka → Pincode'}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {lang === 'gu'
                      ? 'રાજ્ય, જિલ્લો, તાલુકો, ગામ અને પિનકોડ મુજબ મેપ અને મેડિકલ લિસ્ટ.'
                      : lang === 'hi'
                        ? 'राज्य, जिला, तालुका, गांव और पिनकोड अनुसार लाइव मैप लिस्ट।'
                        : 'Drill down by district, taluka, village, and 6-digit pincode on map.'}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 p-3.5 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    <Building2 className="w-4 h-4 text-teal-600" />
                    {lang === 'gu' ? 'વિઝિટ અને ૨૪ક. બેકઅપ' : lang === 'hi' ? 'विज़िट और 24h बैकअप' : 'Visits & 24h Backup'}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {lang === 'gu'
                      ? 'રોજિંદી વિઝિટ, ફોલો-અપ અને ઓટોમેટિક ક્લાઉડ રિસ્ટોર સુવિધા.'
                      : lang === 'hi'
                        ? 'फ़ॉलो-अप विज़िट ट्रैकिंग और ऑटोमैटिक क्लाउड बैकअप।'
                        : 'Field visit tracking, Recycle Bin safety, and automated snapshots.'}
                  </p>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span>Windows PC · Laptop · Android · iPhone · iPad · <span className="font-mono">v{APP_VERSION}</span></span>
              <button
                type="button"
                onClick={() => setSopModalOpen(true)}
                className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:text-teal-800 cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5" />
                {lang === 'gu' ? 'આખી એપની SOP ગુજરાતીમાં વાંચો →' : `${t('appSopBtn')} →`}
              </button>
            </div>
          </div>

          {/* Right Sign-In Card — Primary 1-Tap Gmail Login */}
          <div className="order-first lg:order-last lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 md:p-8 flex flex-col justify-center shadow-xs">
            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-teal-700">
                <ShieldCheck className="w-3.5 h-3.5" />
                {lang === 'gu'
                  ? '૧-ક્લિક Gmail લોગિન'
                  : lang === 'hi'
                    ? '1-क्लिक Gmail लॉगिन'
                    : '1-Tap Instant Access'}
              </span>
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                {lang === 'gu'
                  ? 'તમારા Gmail થી સીધા એપમાં પ્રવેશો'
                  : lang === 'hi'
                    ? 'अपने Gmail से सीधे ऐप में प्रवेश करें'
                    : 'Enter Directly with Your Gmail'}
              </h2>
              <p className="text-xs text-slate-500 leading-relaxed">
                {lang === 'gu'
                  ? 'કોઈ અલગ પાસવર્ડ કે રજિસ્ટ્રેશન ફોર્મની જરૂર નથી — ફક્ત તમારા Google / Gmail પર ટિક કરો અને એપ તરત ચાલુ થશે.'
                  : lang === 'hi'
                    ? 'किसी पासवर्ड या रजिस्ट्रेशन फॉर्म की ज़रूरत नहीं — बस अपना Gmail चुनें और ऐप तुरंत शुरू हो जाएगी।'
                    : 'No password or setup form needed — tap your Google / Gmail account below to launch your private workspace immediately.'}
              </p>
            </div>

            <button
              type="button"
              disabled={busy || resolvingRedirect}
              onClick={() => void handleGoogleSignIn()}
              className="mt-5 w-full inline-flex items-center justify-center gap-3 rounded-xl bg-slate-900 px-5 py-3.5 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer shadow-xs"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white shrink-0">
                <svg className="w-4 h-4" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                  />
                </svg>
              </span>
              <span>
                {resolvingRedirect
                  ? 'Checking sign-in session…'
                  : busy
                    ? 'Connecting to Google…'
                    : t('continueGoogle')}
              </span>
            </button>

            {error && (
              <div className="mt-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {(isAndroidWebView || webViewDetected) && (
              <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-950 space-y-2">
                <p className="font-semibold">Android App Browser Notice</p>
                <p className="text-[11px] text-sky-900 leading-relaxed">
                  Google blocks sign-in inside embedded Android WebViews. If Google Sign-In does not open, tap below to open directly in Google Chrome (or install via Chrome → Install App).
                </p>
                <a
                  href={chromeIntentUrl}
                  className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-800"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open in Chrome to Sign In
                </a>
              </div>
            )}

            {unauthorizedDomain && (
              <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 space-y-2">
                <p className="font-semibold">
                  {lang === 'gu'
                    ? 'Firebase ડોમેન પરમિશન (૧ વખતનું સેટઅપ):'
                    : 'One-Time Firebase Domain Authorization:'}
                </p>
                <p className="text-[11px] text-amber-900 leading-relaxed">
                  {lang === 'gu'
                    ? `તમારું આ Vercel / App ડોમેન (${unauthorizedDomain}) Firebase Authentication → Settings → Authorized domains માં Add કરો, પછી તરત જ અહીં સીધું લોગિન થઈ જશે.`
                    : `Google requires custom/Vercel domains ("${unauthorizedDomain}") to be listed once in Firebase Console → Authentication → Settings → Authorized domains.`}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(unauthorizedDomain);
                        setCopiedDomain(true);
                        setTimeout(() => setCopiedDomain(false), 2000);
                      } catch {
                        // ignore clipboard fail
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100 cursor-pointer"
                  >
                    {copiedDomain ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    {copiedDomain ? 'Copied!' : `Copy: ${unauthorizedDomain}`}
                  </button>
                  <a
                    href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-md bg-amber-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-800"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Open Firebase Settings
                  </a>
                </div>
              </div>
            )}

            {info && (
              <div className="mt-3 rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs text-teal-800">
                {info}
              </div>
            )}

            <div className="mt-4 rounded-lg border border-slate-100 bg-slate-50 px-3.5 py-2.5 flex items-center gap-2 text-[11px] text-slate-600">
              <CheckCircle2 className="w-4 h-4 text-teal-600 shrink-0" />
              <span>
                {lang === 'gu'
                  ? 'દરેક Gmail એકાઉન્ટને ૭ દિવસની ફ્રી ટ્રાયલ અને પ્રાઈવેટ ક્લાઉડ બેકઅપ તરત મળે છે.'
                  : lang === 'hi'
                    ? 'प्रत्येक Gmail खाते को 7 दिन का फ्री ट्रायल और प्राइवेट क्लाउड बैकअप तुरंत मिलता है।'
                    : 'Every Gmail account gets instant workspace access & private cloud backups.'}
              </span>
            </div>

            {/* Passwordless Gmail Link Sign-In (Works without remembering a password) */}
            <form onSubmit={handleSendPasswordlessLink} className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900">
                  {pendingEmailLinkConfirm
                    ? 'Confirm Email to Finish Link Login'
                    : 'Passwordless Gmail Login Link (No Password)'}
                </span>
                <Mail className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={emailLinkEmail}
                  onChange={(e) => setEmailLinkEmail(e.target.value)}
                  placeholder="Enter your Gmail (e.g. name@gmail.com)"
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  {pendingEmailLinkConfirm ? 'Complete Sign-In' : 'Send Login Link'}
                </button>
              </div>
            </form>

            {/* Staff / Master Email-Password Section */}
            <div className="mt-4 pt-4 border-t border-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowEmailForm((prev) => !prev);
                    setError(null);
                    setInfo(null);
                  }}
                  className="text-xs font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
                >
                  {showEmailForm
                    ? 'Master / Staff Email & Password Sign-In (APK Direct) ▲'
                    : 'Master / Staff Email & Password Sign-In (APK Direct) ▼'}
                </button>
                {!showEmailForm && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowEmailForm(true);
                      setMode('login');
                      setShowForgotBox(true);
                      setForgotEmail((prev) => prev || email || emailLinkEmail);
                      setError(null);
                      setInfo(null);
                    }}
                    className="text-xs font-semibold text-teal-700 hover:text-teal-800 hover:underline cursor-pointer"
                  >
                    {lang === 'gu'
                      ? 'પાસવર્ડ ભૂલી ગયા? રીસેટ કરો'
                      : lang === 'hi'
                        ? 'पासवर्ड भूल गए? रीसेट करें'
                        : 'Forgot / Reset Password?'}
                  </button>
                )}
              </div>

              {showEmailForm && (
                <div className="mt-4">
                  <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                    <button
                      type="button"
                      onClick={() => {
                        setMode('login');
                        setError(null);
                        setInfo(null);
                      }}
                      className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        mode === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {t('signIn')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('register');
                        setError(null);
                        setInfo(null);
                      }}
                      className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        mode === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {t('registerTrial')}
                    </button>
                  </div>

                  <form onSubmit={handleEmailAuth} className="mt-3.5 space-y-3">
                    {mode === 'register' && (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-medium text-slate-700 mb-1">{t('fullName')}</label>
                            <input
                              type="text"
                              required
                              autoComplete="name"
                              value={displayName}
                              onChange={(e) => setDisplayName(e.target.value)}
                              placeholder="e.g. Rajesh Patel"
                              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700 mb-1">{t('phoneOptional')}</label>
                            <input
                              type="tel"
                              autoComplete="tel"
                              value={phone}
                              onChange={(e) => setPhone(e.target.value)}
                              placeholder="+91 98765 43210"
                              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">{t('businessName')}</label>
                          <input
                            type="text"
                            required
                            autoComplete="organization"
                            value={businessName}
                            onChange={(e) => setBusinessName(e.target.value)}
                            placeholder="e.g. Patel Pharma Distribution"
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                          />
                        </div>
                      </>
                    )}

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">{t('emailAddress')}</label>
                      <input
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="name@company.in"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="block text-xs font-medium text-slate-700">{t('password')}</label>
                        {mode === 'login' && (
                          <button
                            type="button"
                            onClick={() => {
                              setShowForgotBox((prev) => !prev);
                              setForgotEmail((prev) => prev || email || emailLinkEmail);
                              setError(null);
                            }}
                            className="text-[11px] font-semibold text-teal-700 hover:text-teal-800 hover:underline cursor-pointer"
                          >
                            {lang === 'gu'
                              ? 'પાસવર્ડ ભૂલી ગયા? રીસેટ કરો'
                              : lang === 'hi'
                                ? 'पासवर्ड भूल गए? रीसेट करें'
                                : 'Forgot / Reset Password?'}
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Minimum 6 characters"
                          className="w-full rounded-lg border border-slate-200 bg-white pl-3 pr-16 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          <span>{showPassword ? 'Hide' : 'Show'}</span>
                        </button>
                      </div>
                    </div>

                    {showEmailProviderGuide && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
                        <p className="font-semibold">Firebase Console Setup Note:</p>
                        <p>
                          Email/Password requires enabling the Email/Password provider in Firebase Console → Authentication → Sign-in method. Otherwise simply tap <strong>Continue with Google</strong> or use <strong>Passwordless Gmail Login Link</strong> above.
                        </p>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      {mode === 'register' ? <UserPlus className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                      {busy ? 'Please wait...' : mode === 'register' ? t('createWorkspaceBtn') : t('signInBtn')}
                    </button>

                    {mode === 'login' && (
                      <div className="space-y-2 pt-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (email.trim() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
                              void handleSendPasswordReset(email.trim());
                            } else {
                              setShowForgotBox(true);
                              setForgotEmail((prev) => prev || email || emailLinkEmail);
                            }
                          }}
                          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          {lang === 'gu'
                            ? 'પાસવર્ડ ભૂલી ગયા? Gmail થી નવો પાસવર્ડ બનાવો / રીસેટ કરો'
                            : lang === 'hi'
                              ? 'पासवर्ड भूल गए? Gmail से नया पासवर्ड बनाएं / रीसेट करें'
                              : 'Forgot Password? Send Reset / Setup Link via Gmail'}
                        </button>

                        {showForgotBox && (
                          <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-3 space-y-2">
                            <div className="text-[11px] font-semibold text-slate-800">
                              {lang === 'gu'
                                ? 'તમારો Gmail / ઈમેઈલ નાખો — પાસવર્ડ રીસેટ લિંક આવશે:'
                                : lang === 'hi'
                                  ? 'अपना Gmail / ईमेल डालें — पासवर्ड रीसेट लिंक आएगा:'
                                  : 'Enter your Gmail / Email to send a password reset or setup link:'}
                            </div>
                            <div className="flex flex-col sm:flex-row gap-2">
                              <input
                                type="email"
                                value={forgotEmail}
                                onChange={(e) => setForgotEmail(e.target.value)}
                                placeholder="e.g. avmstore4848@gmail.com"
                                className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleSendPasswordReset(forgotEmail)}
                                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                              >
                                {busy ? 'Sending…' : 'Send Reset Link'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </form>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      {downloadModalOpen && <AppDownloadModal onClose={() => setDownloadModalOpen(false)} />}

      {sopModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 md:p-6">
          <div className="w-full max-w-5xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-slate-50 p-4 md:p-6 shadow-2xl relative">
            <button
              type="button"
              onClick={() => setSopModalOpen(false)}
              className="sticky top-2 float-right z-20 rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-100 cursor-pointer"
              aria-label="Close SOP"
            >
              <X className="w-4 h-4" />
            </button>
            <SopContent />
          </div>
        </div>
      )}
    </div>
  );
};
