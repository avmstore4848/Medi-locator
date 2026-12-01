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
      `MEDI LOCATOR (v${APP_VERSION}) — Android WebAPK & Play-Ready APK Packaging Guide`,
      '========================================================================',
      '',
      `Live App URL: ${appUrl}`,
      `Web App Manifest: ${manifestUrl}`,
      '',
      'OPTION 1 (Instant Android App Install — No Computer Needed):',
      '1. Open the Live App URL above in Google Chrome on your Android phone.',
      '2. Tap the 3-dot Chrome menu (⋮) -> "Install app" or "Add to Home screen".',
      '3. Android automatically generates and installs a signed WebAPK directly onto your phone.',
      '',
      'OPTION 2 (Generate Standalone .apk Binary File using Bubblewrap or PWABuilder):',
      'Because this web hosting server runs Node.js without Android Studio SDK, use either free official tool:',
      '  A) PWABuilder (Browser-based, 2 minutes):',
      '     - Visit https://www.pwabuilder.com',
      `     - Enter URL: ${appUrl}`,
      '     - Click Package for Stores -> Android -> Download .apk + .aab package.',
      '  B) Google Bubblewrap CLI (On PC with Node.js):',
      '     - npm i -g @bubblewrap/cli',
      `     - bubblewrap init --manifest ${manifestUrl}`,
      '     - bubblewrap build  (outputs app-release-signed.apk)',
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
                    ? 'આ બટનથી એપ સીધી તમારા ફોન અથવા કમ્પ્યુટરમાં ઇન્સ્ટોલ થાય છે — Play Store વિના જ અસલી એપની જેમ ચાલે છે.'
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
                {lang === 'gu' ? 'બ્રાઉઝરમાં અલગથી ખોલો (Install માટે)' : 'Open Direct App Tab'}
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
                  ? 'નોંધ: પ્રીવ્યૂ વિન્ડોમાં બ્રાઉઝરનું સીધું "Install" બટન બ્લોક હોય છે. ઉપરનું "બ્રાઉઝરમાં અલગથી ખોલો" દબાવી Chrome માં ખોલશો એટલે 1-ક્લિક Install આવી જશે.'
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
                  ? '૧. ઉપરની લિંક Android Chrome માં ખોલો.\n૨. જમણી બાજુ (⋮) મેનુ → "Install app" અથવા "Add to Home screen" દબાવો.'
                  : '1. Open link in Android Chrome.\n2. Tap (⋮) Menu → "Install app" to create a native WebAPK icon.'}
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
                    ? 'અલગ .apk ફાઈલ (Bubblewrap / PWABuilder) માટે:'
                    : 'Need a standalone .apk file for sharing via WhatsApp / Play Store?'}
                </p>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  {lang === 'gu'
                    ? 'આ વેબ સર્વર પર Android SDK ન હોવાથી અહીં સીધી .apk બાયનરી ફાઈલ બનતી નથી, પરંતુ તમે આ જ એપની લાઈવ લિંકને PWABuilder.com અથવા Google Bubblewrap માં નાખીને ૨ મિનિટમાં signed .apk બનાવી શકો છો.'
                    : 'Because this web hosting server does not include the Android SDK compiler, you can wrap this live PWA URL into a signed .apk in 2 minutes via PWABuilder.com or Google Bubblewrap CLI.'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleDownloadApkGuide}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {lang === 'gu' ? 'APK બનાવવાની ગાઈડ ડાઉનલોડ (.txt)' : 'Download APK Build Guide (.txt)'}
              </button>
              <a
                href="https://www.pwabuilder.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open PWABuilder
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
