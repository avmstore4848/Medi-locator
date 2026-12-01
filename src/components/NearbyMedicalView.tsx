import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  CheckCircle2,
  Compass,
  Crosshair,
  Download,
  List,
  Map as MapIcon,
  MapPin,
  Navigation,
  Phone,
  Plus,
  Search,
  Sparkles,
  Star,
} from 'lucide-react';
import { BusinessCategory, DiscoveredPharmacy, MedicalStore } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  buildGoogleMapsDirectionsUrl,
  calculateDistanceKm,
  downloadDiscoveredExcelCsv,
  downloadMedicalsExcelCsv,
  findDuplicateMedical,
  formatTelLink,
} from '../lib/geo';
import {
  deepScanNearbyMedicals,
  filterRetailMedicalsOnly,
  resolveIndianAreaZeroQuota,
  scanAreaPharmaciesDeep,
  ScanProgressInfo,
  triggerQuotaEventIfNeeded,
} from '../lib/placesHelpers';
import { formatFirestoreErrorMessage } from '../lib/firebase';
import { MapCircle } from './MapCircle';

const RADIUS_OPTIONS = [1, 3, 5, 10, 25, 50, 100];

const QUICK_AREAS: Array<{ label: string; lat: number; lng: number }> = [
  { label: 'Ahmedabad', lat: 23.0225, lng: 72.5714 },
  { label: 'Surat', lat: 21.1702, lng: 72.8311 },
  { label: 'Vadodara', lat: 22.3072, lng: 73.1812 },
  { label: 'Rajkot', lat: 22.3039, lng: 70.8022 },
  { label: 'Bhavnagar', lat: 21.7645, lng: 72.1519 },
  { label: 'Jamnagar', lat: 22.4707, lng: 70.0577 },
  { label: 'Junagadh', lat: 21.5222, lng: 70.4579 },
  { label: 'Gandhinagar', lat: 23.2156, lng: 72.6369 },
];

type SelectedPin =
  | { kind: 'SAVED'; store: MedicalStore & { distanceKm: number } }
  | { kind: 'DISCOVERED'; store: DiscoveredPharmacy };

export const NearbyMedicalView: React.FC = () => {
  const {
    firebaseUser,
    activeMedicals,
    workspace,
    mapsApiKey,
    permissions,
    addMedical,
    importMedicalsBatch,
    recordExportLog,
  } = useAuthWorkspace();
  const { lang, t } = useLanguage();

  const map = useMap('nearby-explorer-map');
  const placesLib = useMapsLibrary('places');

  const [radiusKm, setRadiusKm] = useState<number>(workspace?.settings?.defaultRadiusKm || 5);
  const [customKmDraft, setCustomKmDraft] = useState<string>(String(workspace?.settings?.defaultRadiusKm || 5));
  const [viewMode, setViewMode] = useState<'split' | 'list' | 'map'>('split');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locationLabel, setLocationLabel] = useState<string>('');
  const [areaInput, setAreaInput] = useState<string>('');
  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);

  const [locating, setLocating] = useState(false);
  const [loading, setLoading] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgressInfo | null>(null);
  const scanSignalRef = useRef<{ cancelled: boolean } | null>(null);
  const [deepScan, setDeepScan] = useState(false);
  const lastSearchKeyRef = useRef<string>('');
  const [distanceBracket, setDistanceBracket] = useState<'ALL' | '5' | '15' | '50'>('ALL');
  const [filterQuery, setFilterQuery] = useState('');
  const [savingAll, setSavingAll] = useState(false);
  const [results, setResults] = useState<DiscoveredPharmacy[]>([]);
  const [selectedPin, setSelectedPin] = useState<SelectedPin | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [searchedPin, setSearchedPin] = useState<string | null>(null);
  const autoTriedGpsRef = useRef(false);

  const runNearbySearch = useCallback(
    async (origin: { lat: number; lng: number }, km: number, isDeep = false, pinCode: string | null = null) => {
      if (!placesLib) return;
      if (scanSignalRef.current) {
        scanSignalRef.current.cancelled = true;
      }
      const signal = { cancelled: false };
      scanSignalRef.current = signal;

      setLoading(true);
      setScanProgress(null);
      setError(null);
      try {
        const parsed = pinCode
          ? await scanAreaPharmaciesDeep(placesLib, {
              textScope: `${pinCode}, India`,
              center: origin,
              radiusMeters: Math.max(5500, Math.min(25000, Math.round(km * 1000))),
              pincodeFilter: pinCode,
              mode: 'PINCODE',
              deepMode: isDeep,
              onProgress: (info) => {
                if (!signal.cancelled) {
                  setScanProgress(info);
                  setResults(info.items);
                }
              },
              signal,
            })
          : await deepScanNearbyMedicals(
              placesLib,
              origin,
              km,
              (info) => {
                if (!signal.cancelled) {
                  setScanProgress(info);
                  setResults(info.items);
                }
              },
              signal,
              isDeep
            );
        if (!signal.cancelled) {
          setResults(parsed);
        }
      } catch (err: any) {
        if (!signal.cancelled && !triggerQuotaEventIfNeeded(err)) {
          setError(err?.message || 'Unable to scan nearby medical stores.');
        }
      } finally {
        if (scanSignalRef.current === signal) {
          setLoading(false);
          setScanProgress(null);
        }
      }
    },
    [placesLib]
  );

  const applyRadiusKm = useCallback((nextKm: number) => {
    const clamped = Math.max(0.5, Math.min(2000, Math.round(nextKm * 10) / 10));
    setRadiusKm(clamped);
    setCustomKmDraft(String(clamped));
  }, []);

  const handleCancelScan = () => {
    if (scanSignalRef.current) {
      scanSignalRef.current.cancelled = true;
    }
    setLoading(false);
    setScanProgress(null);
  };

  const detectLocation = useCallback(
    (silentOnFail = false) => {
      if (!navigator.geolocation) {
        if (!silentOnFail) setError('Geolocation is not supported in this browser.');
        return;
      }
      setLocating(true);
      if (!silentOnFail) setError(null);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const origin = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          setSearchedPin(null);
          setCoords(origin);
          setLocationLabel(
            lang === 'gu'
              ? 'તમારું હાલનું GPS લોકેશન'
              : lang === 'hi'
                ? 'आपकी वर्तमान GPS लोकेशन'
                : 'Your Current GPS Location'
          );
          setLocating(false);
          setError(null);
        },
        (geoErr) => {
          setLocating(false);
          if (!silentOnFail) {
            setError(
              `${geoErr.message || 'Location access denied.'} — You can search any City, Area, or PIN Code below instead.`
            );
          }
        },
        { enableHighAccuracy: true, timeout: 9000 }
      );
    },
    [lang]
  );

  // Attempt silent GPS once on mount when Google Places is ready
  useEffect(() => {
    if (placesLib && !coords && !autoTriedGpsRef.current) {
      autoTriedGpsRef.current = true;
      detectLocation(true);
    }
  }, [placesLib, coords, detectLocation]);

  // Single debounced & deduplicated trigger when location, radius, or deep mode settles
  useEffect(() => {
    if (!placesLib || !coords) return;
    const key = `${coords.lat.toFixed(4)},${coords.lng.toFixed(4)}:${radiusKm}:${deepScan ? 1 : 0}:${searchedPin || ''}`;
    if (lastSearchKeyRef.current === key) return;
    const timer = setTimeout(() => {
      lastSearchKeyRef.current = key;
      void runNearbySearch(coords, radiusKm, deepScan, searchedPin);
    }, 550);
    return () => clearTimeout(timer);
  }, [placesLib, coords, radiusKm, deepScan, searchedPin, runNearbySearch]);

  // Keep map centered & zoomed to show the active radius circle clearly
  useEffect(() => {
    if (map && coords) {
      map.panTo(coords);
      const zoom =
        radiusKm <= 2
          ? 14
          : radiusKm <= 6
            ? 12
            : radiusKm <= 15
              ? 11
              : radiusKm <= 40
                ? 10
                : radiusKm <= 100
                  ? 8
                  : radiusKm <= 300
                    ? 7
                    : 6;
      map.setZoom(zoom);
    }
  }, [map, coords, radiusKm]);

  // Autocomplete for City / Area / Pincode fallback (throttled to save Places API quota)
  useEffect(() => {
    const q = areaInput.trim();
    if (!placesLib || q.length < 5 || /^\d+$/.test(q)) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        if (!sessionTokenRef.current) {
          sessionTokenRef.current = new placesLib.AutocompleteSessionToken();
        }
        const res = await placesLib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: q,
          includedRegionCodes: ['in'],
          sessionToken: sessionTokenRef.current,
        });
        setSuggestions(res.suggestions.slice(0, 5));
      } catch {
        setSuggestions([]);
      }
    }, 900);
    return () => clearTimeout(timer);
  }, [placesLib, areaInput]);

  const handleSelectQuickArea = (area: { label: string; lat: number; lng: number }) => {
    const origin = { lat: area.lat, lng: area.lng };
    setSearchedPin(null);
    setCoords(origin);
    setLocationLabel(area.label);
    setError(null);
  };

  const handlePickSuggestion = async (sugg: google.maps.places.AutocompleteSuggestion) => {
    if (!placesLib || !sugg.placePrediction) return;
    try {
      const place = sugg.placePrediction.toPlace();
      await place.fetchFields({ fields: ['displayName', 'formattedAddress', 'location'] });
      sessionTokenRef.current = null;
      setSuggestions([]);
      const label = place.displayName || sugg.placePrediction.text.text;
      setAreaInput(label);
      if (place.location) {
        const origin = { lat: place.location.lat(), lng: place.location.lng() };
        setSearchedPin(null);
        setCoords(origin);
        setLocationLabel(label);
        setError(null);
      }
    } catch (err) {
      triggerQuotaEventIfNeeded(err);
    }
  };

  const handleSearchAreaText = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = areaInput.trim();
    if (!q || !placesLib) return;
    const pinMatch = /^\d{6}$/.test(q) ? q : null;
    setLoading(true);
    setError(null);
    setSuggestions([]);
    try {
      // 1. Resolve City, District, State, or 6-digit PIN Code at zero Google Maps quota
      const idToken = firebaseUser ? await firebaseUser.getIdToken().catch(() => undefined) : undefined;
      const zeroQuotaLoc = await resolveIndianAreaZeroQuota(q, idToken);
      if (zeroQuotaLoc) {
        lastSearchKeyRef.current = '';
        setSearchedPin(pinMatch);
        setCoords(zeroQuotaLoc.center);
        setLocationLabel(pinMatch ? `PIN ${pinMatch} (${zeroQuotaLoc.label})` : zeroQuotaLoc.label);
        setLoading(false);
        return;
      }

      // 2. Fallback to Google Places text geocoding only for unstructured landmarks
      const { places } = await placesLib.Place.searchByText({
        textQuery: `${q}, India`,
        fields: ['displayName', 'location'],
        region: 'in',
        maxResultCount: 1,
      });
      const firstLoc = places?.[0]?.location;
      if (firstLoc) {
        const origin = {
          lat: typeof firstLoc.lat === 'function' ? firstLoc.lat() : Number((firstLoc as any).lat),
          lng: typeof firstLoc.lng === 'function' ? firstLoc.lng() : Number((firstLoc as any).lng),
        };
        lastSearchKeyRef.current = '';
        setSearchedPin(pinMatch);
        setCoords(origin);
        setLocationLabel(places[0].displayName || q);
        setLoading(false);
      } else {
        setError('Area or PIN code not found. Try a nearby city or district name.');
        setLoading(false);
      }
    } catch (err: any) {
      if (!triggerQuotaEventIfNeeded(err)) {
        setError(err?.message || 'Unable to locate this area.');
      }
      setLoading(false);
    }
  };

  // Saved workspace RETAIL medical stores only within radiusKm (never mix wholesale distributors)
  const nearbySavedStores = useMemo(() => {
    if (!coords) return [];
    const maxKm = distanceBracket === 'ALL' ? radiusKm : Math.min(radiusKm, Number(distanceBracket));
    const q = filterQuery.trim().toLowerCase();
    return activeMedicals
      .filter((m) => (m.businessCategory || 'RETAIL_MEDICAL') === 'RETAIL_MEDICAL')
      .map((m) => ({
        ...m,
        distanceKm: calculateDistanceKm(coords.lat, coords.lng, m.lat, m.lng),
      }))
      .filter((m) => {
        if (m.distanceKm > maxKm) return false;
        if (!q) return true;
        const hay = `${m.name} ${m.address} ${m.city} ${m.pincode || ''} ${m.phone}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => a.distanceKm - b.distanceKm);
  }, [activeMedicals, coords, radiusKm, distanceBracket, filterQuery]);

  const filteredResults = useMemo(() => {
    const maxKm = distanceBracket === 'ALL' ? radiusKm + 0.5 : Math.min(radiusKm + 0.5, Number(distanceBracket));
    const q = filterQuery.trim().toLowerCase();
    return filterRetailMedicalsOnly(results).filter((r) => {
      if (typeof r.distanceKm === 'number' && r.distanceKm > maxKm) return false;
      if (!q) return true;
      const hay = `${r.name} ${r.address} ${r.city || ''} ${r.pincode || ''} ${r.phone || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [results, distanceBracket, radiusKm, filterQuery]);

  const unsavedGoogleCount = useMemo(() => {
    return results.filter(
      (item) =>
        !findDuplicateMedical(
          {
            name: item.name,
            phone: item.phone || '',
            placeId: item.placeId,
            lat: item.lat,
            lng: item.lng,
            city: item.city,
          },
          activeMedicals
        )
    ).length;
  }, [results, activeMedicals]);

  const totalNearbyUnique = nearbySavedStores.length + unsavedGoogleCount;

  const handleSave = async (item: DiscoveredPharmacy) => {
    if (!permissions.canAddMedical) return;
    setSavingId(item.placeId);
    setSaveMessage(null);
    setError(null);
    try {
      await addMedical({
        name: item.name,
        phone: item.phone || 'Not listed',
        address: item.address,
        state: item.state || 'India',
        district: item.district || item.city || 'District',
        city: item.city || item.district || 'City',
        pincode: item.pincode || '',
        mapsLink: item.mapsUri || buildGoogleMapsDirectionsUrl(item.lat, item.lng, item.placeId, item.name),
        placeId: item.placeId,
        lat: item.lat,
        lng: item.lng,
        source: 'NEARBY_SEARCH',
        businessCategory: (item.businessCategory || 'RETAIL_MEDICAL') as BusinessCategory,
      });
      setSaveMessage(`Saved "${item.name}" to your private workspace directory.`);
    } catch (err: any) {
      setError(formatFirestoreErrorMessage(err) || 'Failed to save store.');
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveAllNearby = async () => {
    if (!permissions.canAddMedical || results.length === 0) return;
    setSavingAll(true);
    setError(null);
    setSaveMessage(null);
    try {
      const rows = results.map((item) => ({
        name: item.name,
        phone: item.phone || 'Not listed',
        address: item.address,
        state: item.state || 'India',
        district: item.district || item.city || 'District',
        city: item.city || item.district || 'City',
        pincode: item.pincode || '',
        placeId: item.placeId,
        lat: item.lat,
        lng: item.lng,
        mapsLink: item.mapsUri || buildGoogleMapsDirectionsUrl(item.lat, item.lng, item.placeId, item.name),
        source: 'NEARBY_SEARCH' as const,
        businessCategory: (item.businessCategory || 'RETAIL_MEDICAL') as BusinessCategory,
      }));
      const res = await importMedicalsBatch(rows, 'CSV');
      setSaveMessage(
        lang === 'gu'
          ? `નજીકના ${res.imported} નવા મેડિકલ તમારા વર્કસ્પેસમાં સેવ થયા (${res.skippedDuplicates} ડુપ્લિકેટ સ્કિપ).`
          : `Saved ${res.imported} nearby medical stores to your workspace (${res.skippedDuplicates} already saved).`
      );
    } catch (err: any) {
      setError(formatFirestoreErrorMessage(err) || 'Unable to save nearby medical stores.');
    } finally {
      setSavingAll(false);
    }
  };

  const handleDownloadNearbyExcel = async () => {
    if (!permissions.canExportData) return;
    const savedIds = new Set(nearbySavedStores.map((s) => s.placeId).filter(Boolean));
    const unsavedLive = filteredResults.filter((r) => !savedIds.has(r.placeId));
    if (nearbySavedStores.length > 0 && unsavedLive.length === 0) {
      downloadMedicalsExcelCsv(nearbySavedStores, `nearby_${locationLabel || 'medicals'}`);
      await recordExportLog('CSV', nearbySavedStores.length);
      setSaveMessage(
        lang === 'gu'
          ? `તમારી નજીકના ${nearbySavedStores.length} મેડિકલની Excel શીટ ડાઉનલોડ થઈ.`
          : `Downloaded Excel (.csv) for ${nearbySavedStores.length} nearby saved medical stores.`
      );
      return;
    }

    const mergedDiscovered: DiscoveredPharmacy[] = [
      ...nearbySavedStores.map((s) => ({
        placeId: s.placeId || s.medicalId,
        name: s.name,
        address: s.address,
        phone: s.phone,
        lat: s.lat,
        lng: s.lng,
        mapsUri: s.mapsLink,
        distanceKm: s.distanceKm,
        city: s.city,
        district: s.district,
        state: s.state,
        pincode: s.pincode,
        businessCategory: s.businessCategory,
      })),
      ...unsavedLive,
    ];
    downloadDiscoveredExcelCsv(mergedDiscovered, `nearby_${radiusKm}km_${locationLabel || 'medicals'}`);
    await recordExportLog('CSV', mergedDiscovered.length);
    setSaveMessage(
      lang === 'gu'
        ? `${radiusKm} km માં મળેલા ${mergedDiscovered.length} મેડિકલની Excel શીટ ડાઉનલોડ થઈ ગઈ.`
        : `Downloaded Excel (.csv) with ${mergedDiscovered.length} medical stores within ${radiusKm} km.`
    );
  };

  if (!mapsApiKey) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <p className="text-sm font-semibold text-slate-900">Google Maps API Key Required</p>
        <p className="mt-1 text-xs text-slate-500">
          Configure VITE_GOOGLE_MAPS_API_KEY to discover nearby medical stores.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{t('navNearby')}</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {lang === 'gu'
              ? `તમારી નજીક (${radiusKm} km) માં કુલ કેટલા મેડિકલ છે તે જુઓ, GPS અથવા શહેર/પિનકોડથી સ્કેન કરો.`
              : lang === 'hi'
                ? `आपके पास (${radiusKm} km) में कुल कितने मेडिकल हैं देखें, GPS या शहर/पिनकोड से खोजें।`
                : `Check exact count of nearby medical stores within ${radiusKm} km via GPS or any City / PIN Code.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => detectLocation(false)}
            disabled={locating || loading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer whitespace-nowrap"
          >
            <Crosshair className="w-3.5 h-3.5" />
            {locating ? 'Detecting GPS…' : coords ? 'Refresh GPS' : 'Detect My GPS'}
          </button>

          {permissions.canAddMedical && results.length > 0 && unsavedGoogleCount > 0 && (
            <button
              type="button"
              disabled={savingAll}
              onClick={() => void handleSaveAllNearby()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              {savingAll ? 'Saving…' : `${t('saveAllToWorkspace')} (${unsavedGoogleCount})`}
            </button>
          )}

          {permissions.canExportData && (nearbySavedStores.length > 0 || filteredResults.length > 0) && (
            <button
              type="button"
              onClick={() => void handleDownloadNearbyExcel()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-emerald-700" />
              {t('downloadExcel')} ({nearbySavedStores.length + filteredResults.filter((r) => !nearbySavedStores.some((s) => s.placeId === r.placeId)).length})
            </button>
          )}

          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
            {(['split', 'list', 'map'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setViewMode(m)}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                  viewMode === m ? 'bg-slate-900 text-white' : 'text-slate-600'
                }`}
              >
                {m === 'list' && <List className="w-3.5 h-3.5" />}
                {m === 'map' && <MapIcon className="w-3.5 h-3.5" />}
                {m === 'split' ? 'Map + List' : m === 'list' ? 'List' : 'Map'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Location Fallback + Radius Controls */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
        <form onSubmit={handleSearchAreaText} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 relative">
          <div className="md:col-span-9 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={areaInput}
              onChange={(e) => setAreaInput(e.target.value)}
              placeholder={
                lang === 'gu'
                  ? 'GPS બંધ હોય તો અહીં શહેર, વિસ્તાર અથવા ૬ અંકનો પિનકોડ લખો (દા.ત. Navrangpura, Surat, 380009)...'
                  : 'Or enter any City, Area, or 6-digit PIN Code (e.g. Navrangpura, Surat, 380009)...'
              }
              className="w-full rounded-lg border border-slate-200 pl-9 pr-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
            />
            {suggestions.length > 0 && (
              <ul className="absolute left-0 right-0 top-10 z-30 rounded-lg border border-slate-200 bg-white shadow-lg divide-y divide-slate-100">
                {suggestions.map((s, idx) => (
                  <li key={idx}>
                    <button
                      type="button"
                      onClick={() => void handlePickSuggestion(s)}
                      className="w-full text-left px-3 py-2 text-xs text-slate-700 hover:bg-teal-50 cursor-pointer"
                    >
                      {s.placePrediction?.text.text}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="submit"
            disabled={loading || !areaInput.trim()}
            className="md:col-span-3 inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-60"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {loading ? t('scanningArea') : 'Check Medicals Here'}
          </button>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-500 mr-1">Radius (km):</span>
            {RADIUS_OPTIONS.map((km) => (
              <button
                key={km}
                type="button"
                onClick={() => applyRadiusKm(km)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-semibold tabular-nums cursor-pointer transition-colors ${
                  radiusKm === km
                    ? 'border-teal-600 bg-teal-50 text-teal-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {km} km
              </button>
            ))}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const val = parseFloat(customKmDraft);
                if (Number.isFinite(val) && val > 0) applyRadiusKm(val);
              }}
              className="inline-flex items-center gap-1 ml-1"
            >
              <input
                type="number"
                min={0.5}
                max={2000}
                step="0.5"
                value={customKmDraft}
                onChange={(e) => setCustomKmDraft(e.target.value)}
                className="w-20 rounded-lg border border-slate-200 px-2 py-1 text-xs font-mono font-semibold text-slate-900 focus:border-teal-600 focus:outline-none"
                title="Type any KM radius or drag circle on map"
              />
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                {lang === 'gu' ? 'સેટ KM' : 'Set KM'}
              </button>
            </form>

            <button
              type="button"
              onClick={() => setDeepScan((d) => !d)}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ml-1 ${
                deepScan
                  ? 'border-blue-600 bg-blue-50 text-blue-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
              title="Enable wider multi-sector deep scan (uses more API quota)"
            >
              {deepScan ? 'Deep Scan: ON' : 'Deep Scan'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-400">Quick Cities:</span>
            {QUICK_AREAS.map((area) => (
              <button
                key={area.label}
                type="button"
                onClick={() => handleSelectQuickArea(area)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer border ${
                  locationLabel === area.label
                    ? 'border-teal-500 bg-teal-50 text-teal-800'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {area.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Prominent Nearby Medical Count Banner */}
      {coords && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-teal-200 bg-teal-50 p-4 sm:col-span-2">
              <div className="text-xs font-medium text-teal-800">
                {t('nearbyTotalFound')} ({radiusKm} km{locationLabel ? ` · ${locationLabel}` : ''})
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-3xl font-bold font-mono text-teal-950 tabular-nums">
                  {loading
                    ? scanProgress
                      ? scanProgress.uniqueFound
                      : '…'
                    : totalNearbyUnique}
                </span>
                <span className="text-xs text-teal-800">
                  {lang === 'gu'
                    ? 'અલગ મેડિકલ સ્ટોર્સ મળ્યા'
                    : lang === 'hi'
                      ? 'मेडिकल स्टोर्स मिले'
                      : 'unique medical stores found'}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">{t('savedInWorkspace')}</div>
              <div className="mt-1 text-2xl font-bold font-mono text-emerald-700 tabular-nums">
                {nearbySavedStores.length}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">Google Maps Nearby</div>
              <div className="mt-1 text-2xl font-bold font-mono text-blue-700 tabular-nums">
                {loading
                  ? scanProgress
                    ? scanProgress.uniqueFound
                    : '…'
                  : results.length}
              </div>
            </div>
          </div>

          {loading && scanProgress && (
            <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex-1 min-w-[200px] space-y-1">
                <div className="flex items-center justify-between text-xs font-semibold text-blue-900">
                  <span>
                    {lang === 'gu'
                      ? `${radiusKm} km ડીપ ગ્રીડ સ્કેન: સેક્ટર ${scanProgress.completedSectors}/${scanProgress.totalSectors}`
                      : `Deep ${radiusKm} km grid scan: sector ${scanProgress.completedSectors}/${scanProgress.totalSectors}`}
                  </span>
                  <span className="font-mono tabular-nums">{scanProgress.uniqueFound} stores</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-blue-200 overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all duration-300"
                    style={{
                      width: `${Math.round((scanProgress.completedSectors / Math.max(1, scanProgress.totalSectors)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={handleCancelScan}
                className="rounded-lg border border-blue-300 bg-white px-3 py-1 text-xs font-semibold text-blue-900 hover:bg-blue-100 cursor-pointer"
              >
                Cancel Scan
              </button>
            </div>
          )}

          {/* Distance Bracket + Name/PIN Filter Bar */}
          {(results.length > 0 || nearbySavedStores.length > 0) && (
            <div className="rounded-xl border border-slate-200 bg-white p-3 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 mr-1">Filter range:</span>
                {(
                  [
                    ['ALL', `All (${radiusKm} km)`],
                    ['5', '≤ 5 km'],
                    ['15', '≤ 15 km'],
                    ['50', '≤ 50 km'],
                  ] as Array<['ALL' | '5' | '15' | '50', string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDistanceBracket(key)}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                      distanceBracket === key
                        ? 'border-teal-600 bg-teal-50 text-teal-800'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  placeholder="Filter found stores by name, PIN, area..."
                  className="w-full rounded-lg border border-slate-200 pl-8 pr-3 py-1.5 text-xs focus:border-teal-600 focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          {error}
        </div>
      )}

      {saveMessage && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
          {saveMessage}
        </div>
      )}

      {!coords ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-3">
          <Compass className="w-9 h-9 text-teal-600 mx-auto" />
          <h2 className="text-base font-bold text-slate-900">
            {lang === 'gu' ? 'તમારી નજીકના મેડિકલ ગણવા માટે લોકેશન પસંદ કરો' : 'Select or Detect Your Location'}
          </h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {lang === 'gu'
              ? 'GPS લોકેશન ચાલુ કરો અથવા ઉપર આપેલા ગુજરાતના શહેરો (Ahmedabad, Surat, Rajkot…) કે કોઈપણ પિનકોડ પર ક્લિક કરો.'
              : 'Click Detect My GPS or pick any city / PIN code above to immediately see how many medical stores are around you.'}
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => detectLocation(false)}
              disabled={locating}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
            >
              <Crosshair className="w-4 h-4" />
              {locating ? 'Detecting GPS…' : 'Detect Current GPS Location'}
            </button>
          </div>
        </div>
      ) : (
        <div className={`grid gap-4 items-start ${viewMode === 'split' ? 'grid-cols-1 xl:grid-cols-12' : 'grid-cols-1'}`}>
          {(viewMode === 'map' || viewMode === 'split') && (
            <div className={`${viewMode === 'split' ? 'xl:col-span-6' : ''} rounded-xl border border-slate-200 overflow-hidden bg-slate-100 h-[460px] lg:h-[540px] relative`}>
              <GoogleMap
                id="nearby-explorer-map"
                mapId="DEMO_MAP_ID"
                defaultCenter={coords}
                defaultZoom={13}
                gestureHandling="greedy"
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                style={{ width: '100%', height: '100%' }}
              >
                <MapCircle
                  mapId="nearby-explorer-map"
                  center={coords}
                  radiusMeters={radiusKm * 1000}
                  editable
                  draggable
                  strokeColor="#0D9488"
                  fillColor="#14B8A6"
                  fillOpacity={0.1}
                  onRadiusMetersChange={(meters) => {
                    const nextKm = Math.max(0.5, Math.min(2000, Math.round((meters / 1000) * 10) / 10));
                    if (Math.abs(nextKm - radiusKm) >= 0.2) {
                      applyRadiusKm(nextKm);
                    }
                  }}
                  onCenterChange={(nextCenter) => {
                    setCoords(nextCenter);
                    setLocationLabel('Custom Map Circle');
                  }}
                />
                <AdvancedMarker position={coords} title={locationLabel || 'Center'}>
                  <Pin background="#0F172A" borderColor="#FFFFFF" glyphColor="#FFFFFF" />
                </AdvancedMarker>
                {nearbySavedStores.map((s) => (
                  <AdvancedMarker
                    key={`saved_${s.medicalId}`}
                    position={{ lat: s.lat, lng: s.lng }}
                    title={s.name}
                    onClick={() => setSelectedPin({ kind: 'SAVED', store: s })}
                  >
                    <Pin background="#059669" borderColor="#FFFFFF" glyphColor="#FFFFFF" />
                  </AdvancedMarker>
                ))}
                {filteredResults.map((item) => (
                  <AdvancedMarker
                    key={item.placeId}
                    position={{ lat: item.lat, lng: item.lng }}
                    title={item.name}
                    onClick={() => setSelectedPin({ kind: 'DISCOVERED', store: item })}
                  >
                    <Pin background="#0D9488" borderColor="#FFFFFF" glyphColor="#FFFFFF" scale={0.9} />
                  </AdvancedMarker>
                ))}

                {selectedPin && (
                  <InfoWindow
                    position={{ lat: selectedPin.store.lat, lng: selectedPin.store.lng }}
                    onCloseClick={() => setSelectedPin(null)}
                  >
                    <div className="max-w-xs p-1 space-y-1.5 text-xs text-slate-800">
                      <div className="font-bold text-slate-900">{selectedPin.store.name}</div>
                      <p className="text-slate-600">{selectedPin.store.address}</p>
                      {selectedPin.store.phone && (
                        <div className="font-mono text-slate-700">{selectedPin.store.phone}</div>
                      )}
                      {typeof selectedPin.store.distanceKm === 'number' && (
                        <div className="text-[11px] font-semibold text-teal-700">
                          {selectedPin.store.distanceKm.toFixed(2)} km away
                        </div>
                      )}
                    </div>
                  </InfoWindow>
                )}
              </GoogleMap>
            </div>
          )}

          {(viewMode === 'list' || viewMode === 'split') && (
            <div className={`${viewMode === 'split' ? 'xl:col-span-6' : ''} space-y-3`}>
              {loading && nearbySavedStores.length === 0 && results.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
                  Scanning all medical stores within {radiusKm} km…
                </div>
              ) : nearbySavedStores.length === 0 && results.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
                  No pharmacies found within {radiusKm} km. Try increasing the search radius.
                </div>
              ) : (
                <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
                  {/* Saved Workspace Stores Nearby */}
                  {nearbySavedStores.map((med) => (
                    <div key={`my_${med.medicalId}`} className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-[11px] font-semibold text-emerald-700">
                            {t('savedInWorkspace')}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              if (map) {
                                map.panTo({ lat: med.lat, lng: med.lng });
                                map.setZoom(15);
                              }
                              setSelectedPin({ kind: 'SAVED', store: med });
                            }}
                            className="text-left text-sm font-bold text-slate-900 hover:text-teal-700 cursor-pointer"
                          >
                            {med.name}
                          </button>
                        </div>
                        <span className="text-xs font-mono font-semibold text-emerald-800 tabular-nums shrink-0">
                          {med.distanceKm.toFixed(2)} km
                        </span>
                      </div>
                      <p className="text-xs text-slate-600">{med.address}</p>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <span className="font-mono text-xs text-slate-700 mr-auto">{med.phone}</span>
                        <a
                          href={formatTelLink(med.phone)}
                          className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          <Phone className="w-3.5 h-3.5" /> {t('call')}
                        </a>
                        <a
                          href={med.mapsLink || buildGoogleMapsDirectionsUrl(med.lat, med.lng, med.placeId, med.name)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                        >
                          <Navigation className="w-3.5 h-3.5 text-blue-600" /> {t('navigate')}
                        </a>
                      </div>
                    </div>
                  ))}

                  {/* Google Maps Discovered Stores Nearby */}
                  {filteredResults.map((item) => {
                    const existingDup = findDuplicateMedical(
                      {
                        name: item.name,
                        phone: item.phone || '',
                        placeId: item.placeId,
                        lat: item.lat,
                        lng: item.lng,
                        city: item.city,
                      },
                      activeMedicals
                    );

                    return (
                      <div key={item.placeId} className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between gap-2.5">
                        <div className="space-y-1">
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                if (map) {
                                  map.panTo({ lat: item.lat, lng: item.lng });
                                  map.setZoom(15);
                                }
                                setSelectedPin({ kind: 'DISCOVERED', store: item });
                              }}
                              className="text-left text-sm font-bold text-slate-900 hover:text-teal-700 cursor-pointer"
                            >
                              {item.name}
                            </button>
                            {typeof item.distanceKm === 'number' && (
                              <span className="text-xs font-mono font-semibold text-teal-700 tabular-nums whitespace-nowrap shrink-0">
                                {item.distanceKm.toFixed(2)} km
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600">{item.address}</p>
                          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 pt-0.5">
                            <span className="font-mono">{item.phone || 'Phone unavailable'}</span>
                            {item.pincode && <span className="font-mono">PIN {item.pincode}</span>}
                            {typeof item.rating === 'number' && (
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                                {item.rating} ({item.userRatingCount || 0})
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                          {item.phone && (
                            <a
                              href={formatTelLink(item.phone)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              <Phone className="w-3.5 h-3.5 text-teal-600" /> {t('call')}
                            </a>
                          )}
                          <a
                            href={item.mapsUri || buildGoogleMapsDirectionsUrl(item.lat, item.lng, item.placeId, item.name)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Navigation className="w-3.5 h-3.5 text-blue-600" /> {t('navigate')}
                          </a>
                          {existingDup ? (
                            <span className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5" /> {t('alreadySaved')}
                            </span>
                          ) : (
                            permissions.canAddMedical && (
                              <button
                                type="button"
                                disabled={savingId === item.placeId}
                                onClick={() => void handleSave(item)}
                                className="ml-auto inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                {savingId === item.placeId ? 'Saving…' : t('saveToWorkspace')}
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
