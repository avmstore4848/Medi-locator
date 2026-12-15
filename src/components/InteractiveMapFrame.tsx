import React, { useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  Eye,
  EyeOff,
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  Search,
  X,
} from 'lucide-react';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { useLanguage } from '../contexts/LanguageContext';
import { resolveIndianAreaZeroQuota } from '../lib/placesHelpers';

export interface MapSearchLocationResult {
  lat: number;
  lng: number;
  label: string;
  pincode?: string;
  district?: string;
  state?: string;
  query: string;
}

export interface InteractiveMapFrameProps {
  children: React.ReactNode;
  className?: string;
  onSearchLocation?: (result: MapSearchLocationResult) => void | Promise<void>;
  onDetectGps?: () => void | Promise<void>;
  locatingGps?: boolean;
  hasCircle?: boolean;
  showCircle?: boolean;
  onToggleCircle?: () => void;
  pinMode?: boolean;
  onTogglePinMode?: () => void;
  searchPlaceholder?: string;
}

export const InteractiveMapFrame: React.FC<InteractiveMapFrameProps> = ({
  children,
  className = 'rounded-xl border border-slate-200 overflow-hidden bg-slate-100 h-[440px] lg:h-[520px]',
  onSearchLocation,
  onDetectGps,
  locatingGps = false,
  hasCircle = false,
  showCircle = true,
  onToggleCircle,
  pinMode = false,
  onTogglePinMode,
  searchPlaceholder,
}) => {
  const { firebaseUser } = useAuthWorkspace();
  const { lang } = useLanguage();

  const frameRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullscreen(false);
        if (document.fullscreenElement) {
          try {
            void document.exitFullscreen?.();
          } catch {
            // ignore
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    const resizeTimer = window.setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 80);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
      window.clearTimeout(resizeTimer);
      window.setTimeout(() => {
        window.dispatchEvent(new Event('resize'));
      }, 80);
    };
  }, [isFullscreen]);

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        window.dispatchEvent(new Event('resize'));
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleToggleFullscreen = () => {
    const next = !isFullscreen;
    setIsFullscreen(next);
    try {
      if (next && frameRef.current?.requestFullscreen) {
        void frameRef.current.requestFullscreen().catch(() => {
          // CSS fixed fullscreen handles WebViews/APKs/iframes automatically
        });
      } else if (!next && document.fullscreenElement && document.exitFullscreen) {
        void document.exitFullscreen().catch(() => {
          // ignore
        });
      }
    } catch {
      // ignore
    }
  };

  const handleSubmitSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = query.trim();
    if (!clean || !onSearchLocation) return;

    setSearching(true);
    setSearchError(null);
    try {
      const idToken = firebaseUser ? await firebaseUser.getIdToken().catch(() => undefined) : undefined;
      const resolved = await resolveIndianAreaZeroQuota(clean, idToken);
      if (!resolved?.center) {
        setSearchError(
          lang === 'gu'
            ? `"${clean}" મળ્યું નહીં. શહેર, વિસ્તાર અથવા 6-અંકનો પિનકોડ નાખો.`
            : lang === 'hi'
              ? `"${clean}" नहीं मिला। शहर, क्षेत्र या 6-अंक पिनकोड लिखें।`
              : `Could not find "${clean}". Try city, area, or 6-digit PIN.`
        );
        return;
      }

      await onSearchLocation({
        lat: resolved.center.lat,
        lng: resolved.center.lng,
        label: resolved.label || clean,
        pincode: resolved.pincode,
        district: resolved.district,
        state: resolved.state,
        query: clean,
      });
    } catch {
      setSearchError(
        lang === 'gu' ? 'લોકેશન શોધવામાં સમસ્યા આવી.' : 'Unable to resolve location.'
      );
    } finally {
      setSearching(false);
    }
  };

  const placeholderText =
    searchPlaceholder ||
    (lang === 'gu'
      ? 'મેપમાં સ્થળ / પિનકોડ શોધો…'
      : lang === 'hi'
        ? 'मैप में स्थान / पिनकोड खोजें…'
        : 'Search city, area or PIN on map…');

  const circleLabel = showCircle
    ? lang === 'gu'
      ? 'સર્કલ છુપાવો'
      : lang === 'hi'
        ? 'सर्कल छुपाएं'
        : 'Hide Circle'
    : lang === 'gu'
      ? 'સર્કલ બતાવો'
      : lang === 'hi'
        ? 'सर्कल दिखाएं'
        : 'Show Circle';

  const fullscreenLabel = isFullscreen
    ? lang === 'gu'
      ? 'નાનું કરો'
      : lang === 'hi'
        ? 'छोटा करें'
        : 'Exit Full'
    : lang === 'gu'
      ? 'ફુલસ્ક્રીન'
      : lang === 'hi'
        ? 'फुलस्क्रीन'
        : 'Fullscreen';

  return (
    <div
      ref={frameRef}
      className={
        isFullscreen
          ? 'fixed inset-0 z-[9990] h-dvh w-screen rounded-none border-0 bg-slate-100 overflow-hidden'
          : `relative ${className}`
      }
    >
      {children}

      {/* Top Inside-Map Floating Controls: Search + GPS + Hide/Show Circle + Fullscreen */}
      <div className="pointer-events-none absolute top-2.5 left-2.5 right-2.5 z-[460] flex flex-wrap items-start justify-between gap-2">
        {onSearchLocation && (
          <div className="pointer-events-auto flex flex-col gap-1 w-full max-w-[260px] sm:max-w-[320px]">
            <form
              onSubmit={(e) => void handleSubmitSearch(e)}
              className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white/95 backdrop-blur-xs px-2 py-1 shadow-md"
            >
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (searchError) setSearchError(null);
                }}
                placeholder={placeholderText}
                className="min-w-0 flex-1 bg-transparent text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setSearchError(null);
                  }}
                  aria-label="Clear location search"
                  className="rounded p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="submit"
                disabled={searching || !query.trim()}
                className="inline-flex items-center justify-center rounded-lg bg-teal-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-teal-700 disabled:opacity-50 cursor-pointer shrink-0"
              >
                {searching ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <span>Go</span>
                )}
              </button>
              {onDetectGps && (
                <button
                  type="button"
                  onClick={() => void onDetectGps()}
                  disabled={locatingGps}
                  title={lang === 'gu' ? 'મારું GPS લોકેશન' : 'Use My GPS Location'}
                  aria-label="Use My GPS Location"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-teal-50 hover:text-teal-700 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  {locatingGps ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-600" />
                  ) : (
                    <Crosshair className="w-3.5 h-3.5 text-rose-600" />
                  )}
                </button>
              )}
            </form>
            {searchError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50/95 px-2.5 py-1 text-[11px] font-medium text-rose-700 shadow-sm">
                {searchError}
              </div>
            )}
          </div>
        )}

        <div className="pointer-events-auto flex items-center gap-1.5 ml-auto shrink-0 flex-wrap justify-end">
          {onTogglePinMode && (
            <button
              type="button"
              onClick={onTogglePinMode}
              title={
                lang === 'gu'
                  ? 'મેપ પર ગમે ત્યાં પિન મૂકીને તે વિસ્તારના મેડિકલ/એજન્સી ચેક કરો'
                  : 'Drop a pin anywhere on the map to check stores & agencies around it'
              }
              className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold shadow-md backdrop-blur-xs cursor-pointer transition-colors ${
                pinMode
                  ? 'border-rose-600 bg-rose-600 text-white animate-pulse'
                  : 'border-slate-200 bg-white/95 text-slate-700 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200'
              }`}
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>
                {pinMode
                  ? lang === 'gu'
                    ? 'મેપ પર ટેપ કરો…'
                    : lang === 'hi'
                      ? 'मैप पर टैप करें…'
                      : 'Tap Map…'
                  : lang === 'gu'
                    ? 'પિન મૂકો'
                    : lang === 'hi'
                      ? 'पिन लगाएं'
                      : 'Drop Pin'}
              </span>
            </button>
          )}

          {hasCircle && onToggleCircle && (
            <button
              type="button"
              onClick={onToggleCircle}
              title={circleLabel}
              className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold shadow-md backdrop-blur-xs cursor-pointer transition-colors ${
                showCircle
                  ? 'border-slate-200 bg-white/95 text-slate-700 hover:bg-slate-50'
                  : 'border-teal-600 bg-teal-600 text-white hover:bg-teal-700'
              }`}
            >
              {showCircle ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{circleLabel}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleToggleFullscreen}
            title={fullscreenLabel}
            className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold shadow-md backdrop-blur-xs cursor-pointer transition-colors ${
              isFullscreen
                ? 'border-slate-900 bg-slate-900 text-white hover:bg-slate-800'
                : 'border-slate-200 bg-white/95 text-slate-800 hover:bg-white'
            }`}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
            <span>{fullscreenLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
