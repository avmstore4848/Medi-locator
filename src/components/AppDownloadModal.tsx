import React, { useState } from 'react';
import { Check, Copy, Download, ExternalLink, Info, Laptop, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useLanguage } from '../contexts/LanguageContext';
import { APP_VERSION } from '../lib/version';

interface AppDownloadModalProps {
  onClose: () => void;
}

export const AppDownloadModal: React.FC<AppDownloadModalProps> = ({ onClose }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const { lang } = useLanguage();
  const [copied, setCopied] = useState(false);
  const [installing, setInstalling] = useState(false);

  const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const isIframe = typeof window !== 'undefined' && window.self !== window.top;
  const isAiStudioHost =
    typeof window !== 'undefined' &&
    (window.location.hostname.startsWith('ais-dev-') || window.location.hostname.startsWith('ais-pre-'));

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleDownloadApkGuide = () => {
    const manifestUrl = `${appUrl}/manifest.webmanifest`;
    const content = [
      `MEDI LOCATOR (v${APP_VERSION}) — Android App & APK Packaging Guide`,
      '========================================================================',
      '',
      `Current URL: ${appUrl}`,
      `Web App Manifest: ${manifestUrl}`,
      '',
      'METHOD 1 (Direct Android App Install — Works Now Without Computer):',
      '1. Copy the Shared App URL (https://ais-pre-...) and open it in Google Chrome on your Android phone.',
      '2. Sign in once if prompted, wait 3 seconds, then tap Chrome 3-dot menu (⋮) -> "Install app" (or "Add to Home screen").',
      '3. Android installs it on your phone as a standalone fullscreen WebAPK app.',
      '',
      'WHY PWABUILDER SHOWS "Missing Name / Manifest" ON AI STUDIO LINKS:',
      'AI Studio preview/share URLs (ais-dev-* / ais-pre-*) place a Google security cookie redirect',
      'in front of bots and external servers, so PWABuilder.com cannot read index.html or manifest.webmanifest.',
      '',
      'METHOD 2 (Standalone .apk Binary File — Public Host or Capacitor/Bubblewrap):',
      '1. Host/deploy this codebase on your own public Vercel, Firebase Hosting, or Cloud Run URL (without cookie gate).',
      '2. Open https://www.pwabuilder.com with that public URL -> Package for Stores -> Android -> Download .apk.',
      '   OR build locally on PC with Bubblewrap CLI:',
      '   npm i -g @bubblewrap/cli',
      '   bubblewrap init --manifest https://<your-public-domain>/manifest.webmanifest',
      '   bubblewrap build',
    ].join('\n');

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'MEDI_LOCATOR_Android_APK_Guide.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
          <div className="flex items-center gap-3">
            <img src="/pwa-192x192.png" alt="Medi Locator" className="w-9 h-9 rounded-xl border border-slate-200" />
            <div>
              <h3 className="text-base font-bold text-slate-900">
                {lang === 'gu'
                  ? 'Android / iPhone / Windows એપ ડાઉનલોડ સેન્ટર'
                  : lang === 'hi'
                    ? 'Android / iPhone / Windows ऐप डाउनलोड सेंटर'
                    : 'Android, iPhone & Windows App Install Center'}
              </h3>
              <p className="text-xs text-slate-500">MEDI LOCATOR · v{APP_VERSION} · Installable PWA / WebAPK</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 text-xs text-slate-700">
          {/* Primary Direct Install Action */}
          <div className="rounded-xl border border-teal-200 bg-teal-50 p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-teal-950">
                  {lang === 'gu'
                    ? '૧-ક્લિક Android / Desktop એપ ઇન્સ્ટોલ (WebAPK)'
                    : lang === 'hi'
                      ? '1-क्लिक Android / Desktop ऐप इंस्टॉल (WebAPK)'
                      : '1-Click Direct App Install (Android WebAPK / Desktop)'}
                </p>
                <p className="text-xs text-teal-800 mt-1 leading-relaxed">
                  {lang === 'gu'
                    ? 'તમારા Android ફોનના Chrome બ્રાઉઝરમાં Shared Link ખોલીને સીધી એપ ઇન્સ્ટોલ કરો — Play Store કે અલગ APK વગર જ અસલી એપ તરીકે ચાલશે.'
                    : lang === 'hi'
                      ? 'यह सीधे आपके Android फोन या PC पर ऐप आइकन इंस्टॉल करता है।'
                      : 'Installs MEDI LOCATOR directly onto your Android home screen or PC as a standalone offline-ready app.'}
                </p>
              </div>
              <Smartphone className="w-7 h-7 text-teal-700 shrink-0" />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isInstalled ? (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white">
                  <Check className="w-4 h-4" />
                  {lang === 'gu' ? 'એપ પહેલાથી ઇન્સ્ટોલ છે' : 'Already Installed'}
                </span>
              ) : isInstallable ? (
                <button
                  type="button"
                  disabled={installing}
                  onClick={async () => {
                    setInstalling(true);
                    try {
                      await install();
                    } finally {
                      setInstalling(false);
                    }
                  }}
                  className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-teal-800 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  {installing ? 'Installing…' : lang === 'gu' ? 'હમણાં એપ ઇન્સ્ટોલ કરો' : 'Install App Now'}
                </button>
              ) : null}

              <a
                href={appUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-white px-3.5 py-2 text-xs font-semibold text-teal-900 hover:bg-teal-100"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {lang === 'gu' ? 'Chrome માં અલગથી ખોલો (Install માટે)' : 'Open Direct App Tab'}
              </a>

              <button
                type="button"
                onClick={() => void handleCopyUrl()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied!' : lang === 'gu' ? 'એપ લિંક કોપી કરો' : 'Copy App Link'}
              </button>
            </div>

            {isIframe && (
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                {lang === 'gu'
                  ? 'નોંધ: પ્રીવ્યૂ વિન્ડોમાં બ્રાઉઝરનું સીધું "Install" બટન બ્લોક હોય છે. ઉપરનું "Chrome માં અલગથી ખોલો" દબાવી અથવા Shared Link ફોનના Chrome માં ખોલીને (⋮) → "Install app" દબાવો.'
                  : 'Note: Embedded preview iframes hide browser install prompts. Click "Open Direct App Tab" above in Chrome/Safari to trigger 1-click installation.'}
              </p>
            )}
          </div>

          {/* Device-wise Clear Steps */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-slate-200 p-3.5 space-y-1.5">
              <div className="flex items-center gap-1.5 font-bold text-slate-900">
                <Smartphone className="w-4 h-4 text-teal-600" /> Android Chrome
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                {lang === 'gu'
                  ? '૧. Shared Link ફોનના Chrome માં ખોલો.\n૨. જમણી બાજુ (⋮) મેનુ → "Install app" અથવા "Add to Home screen" દબાવો.'
                  : '1. Open Shared Link in Android Chrome.\n2. Tap (⋮) Menu → "Install app" to create a native WebAPK icon.'}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 p-3.5 space-y-1.5">
              <div className="flex items-center gap-1.5 font-bold text-slate-900">
                <Share className="w-4 h-4 text-teal-600" /> iPhone / iPad {isIOS ? '(Current)' : ''}
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                {lang === 'gu'
                  ? '૧. Safari બ્રાઉઝરમાં ખોલો.\n૨. નીચે Share આઇકોન દબાવી "Add to Home Screen" પસંદ કરો.'
                  : '1. Open in Safari.\n2. Tap Share → "Add to Home Screen" → Add.'}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 p-3.5 space-y-1.5">
              <div className="flex items-center gap-1.5 font-bold text-slate-900">
                <Laptop className="w-4 h-4 text-teal-600" /> Windows / Mac PC
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                {lang === 'gu'
                  ? '૧. Chrome / Edge માં ખોલો.\n૨. ઉપરના એડ્રેસ બારમાં "Install" આઇકોન દબાવો.'
                  : '1. Open in Chrome or Edge.\n2. Click the Install icon in the address bar.'}
              </p>
            </div>
          </div>

          {/* Standalone APK Packaging Transparency */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5">
            <div className="flex items-start gap-2">
              <Info className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold text-slate-900">
                  {lang === 'gu'
                    ? 'અલગ .apk ફાઈલ અને PWABuilder વિશે ખાસ સૂચના:'
                    : 'Why PWABuilder cannot scan AI Studio preview links & how to build an .apk'}
                </p>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  {lang === 'gu'
                    ? 'AI Studio ની ais-dev / ais-pre લિંક પર Google લોગિન/કૂકી ગેટ હોવાથી PWABuilder.com ને "Missing Name / Manifest" દેખાય છે. Standalone .apk બનાવવા માટે પહેલા એપને તમારા પોતાના પબ્લિક Vercel, Firebase Hosting અથવા Cloud Run ડોમેન પર Deploy કરો અને પછી તે પબ્લિક URL PWABuilder માં નાખો — ત્યાં સુધી ઉપરની રીતે Android Chrome માંથી સીધી WebAPK ઇન્સ્ટોલ કરો.'
                    : 'AI Studio preview/share URLs (ais-dev / ais-pre) enforce a security cookie redirect that blocks external crawlers like PWABuilder ("Missing Name / Manifest"). To package a standalone .apk with PWABuilder or Bubblewrap, deploy this app to your own public Vercel / Firebase Hosting / Cloud Run URL first — or install directly via Android Chrome (⋮ → Install app) right now.'}
                </p>
                {isAiStudioHost && (
                  <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5 mt-1">
                    {lang === 'gu'
                      ? 'હાલ તમે AI Studio લિંક પર છો — PWABuilder આ લિંકને સ્કેન નહીં કરી શકે. ફોનમાં સીધું Chrome → (⋮) → Install app વાપરો.'
                      : 'You are currently on an AI Studio preview host — PWABuilder cannot crawl this host directly. Use Android Chrome → (⋮) → Install app directly.'}
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleDownloadApkGuide}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {lang === 'gu' ? 'APK ગાઈડ ડાઉનલોડ (.txt)' : 'Download APK Guide (.txt)'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
