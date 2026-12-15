import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  RenderingType,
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
  Route,
  Search,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { BusinessCategory, DiscoveredPharmacy, MedicalStore } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  buildGoogleMapsDirectionsUrl,
  calculateDistanceKm,
  detectDeviceGps,
  downloadDiscoveredExcelCsv,
  downloadMedicalsExcelCsv,
  findDuplicateMedical,
  formatTelLink,
} from '../lib/geo';
import {
  deepScanNearbyMedicals,
  filterRetailMedicalsOnly,
  resolveIndianAreaZeroQuota,
  resolvePlaceLocationAndBounds,
  reverseGeocodeIndiaZeroQuota,
  scanAreaPharmaciesDeep,
  ScanProgressInfo,
  triggerQuotaEventIfNeeded,
} from '../lib/placesHelpers';
import { formatFirestoreErrorMessage } from '../lib/firebase';
import { FreeIndiaMap, FreeMapMarker } from './FreeIndiaMap';
import { InteractiveMapFrame } from './InteractiveMapFrame';
import { MapCircle } from './MapCircle';
import { RouteDisplay, RouteSummaryInfo } from './RouteDisplay';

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
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [userLocationLabel, setUserLocationLabel] = useState<string>('');
  const [pinMyLocationMode, setPinMyLocationMode] = useState(false);
  const [routeTarget, setRouteTarget] = useState<{
    name: string;
    lat: number;
    lng: number;
    placeId?: string;
    address?: string;
  } | null>(null);
  const [routeSummary, setRouteSummary] = useState<RouteSummaryInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [searchedPin, setSearchedPin] = useState<string | null>(null);
  const [showRadiusCircle, setShowRadiusCircle] = useState<boolean>(true);
  const autoTriedGpsRef = useRef(false);

  const activeOrigin = userLocation || coords;

  const runNearbySearch = useCallback(
    async (origin: { lat: number; lng: number }, km: number, isDeep = false, pinCode: string | null = null) => {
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
    async (silentOnFail = false) => {
      setLocating(true);
      if (!silentOnFail) setError(null);
      try {
        const origin = await detectDeviceGps();
        setSearchedPin(null);
        setCoords(origin);
        setUserLocation(origin);
        const defaultLabel = origin.isApproximate
          ? origin.areaHint ||
            (lang === 'gu'
              ? 'અંદાજિત લોકેશન (ચોક્કસ GPS માટે Phone Location ચાલુ કરો)'
              : 'Approx. Network Location (Enable Phone GPS for exact pin)')
          : lang === 'gu'
            ? 'તમારું હાલનું GPS લોકેશન'
            : lang === 'hi'
              ? 'आपकी वर्तमान GPS लोकेशन'
              : 'Your Current GPS Location';
        setLocationLabel(defaultLabel);
        setUserLocationLabel(defaultLabel);
        setLocating(false);
        setError(null);

        try {
          const idToken = firebaseUser ? await firebaseUser.getIdToken().catch(() => undefined) : undefined;
          const rev = await reverseGeocodeIndiaZeroQuota(origin.lat, origin.lng, idToken);
          if (rev?.label) {
            const fullLabel = origin.isApproximate ? `~${rev.label} (Approx.)` : rev.label;
            setUserLocationLabel(fullLabel);
            setLocationLabel(fullLabel);
          }
        } catch {
          // non-fatal
        }
      } catch (geoErr: any) {
        setLocating(false);
        if (!silentOnFail) {
          setError(
            `${geoErr?.message || 'Location access denied.'} — You can search any City, Area, or PIN Code below or tap "Pin on Map".`
          );
        }
      }
    },
    [lang, firebaseUser]
  );

  const handleSetManualMyLocation = async (pt: { lat: number; lng: number }) => {
    setUserLocation(pt);
    setSearchedPin(null);
    setCoords(pt);
    setPinMyLocationMode(false);
    setError(null);
    let label = `Pinned (${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)})`;
    setUserLocationLabel(label);
    setLocationLabel(label);
    try {
      const idToken = firebaseUser ? await firebaseUser.getIdToken().catch(() => undefined) : undefined;
      const rev = await reverseGeocodeIndiaZeroQuota(pt.lat, pt.lng, idToken);
      if (rev?.label) {
        label = rev.label;
        setUserLocationLabel(rev.label);
        setLocationLabel(rev.label);
      }
    } catch {
      // non-fatal
    }
    setSaveMessage(
      lang === 'gu'
        ? `મેન્યુઅલ પિન "${label}" પર સેટ થયો. આસપાસના (${radiusKm} km) મેડિકલ સ્ટોર ચેક થઈ રહ્યા છે.`
        : `Manual pin placed at ${label}. Scanning medical stores within ${radiusKm} km.`
    );
  };

  const selectStoreForRoute = (pin: SelectedPin) => {
    setSelectedPin(pin);
    setRouteTarget({
      name: pin.store.name,
      lat: pin.store.lat,
      lng: pin.store.lng,
      placeId: pin.store.placeId,
      address: pin.store.address,
    });
    if (map && !activeOrigin) {
      map.panTo({ lat: pin.store.lat, lng: pin.store.lng });
      map.setZoom(15);
    }
  };

  // Attempt silent GPS once on mount
  useEffect(() => {
    if (!coords && !autoTriedGpsRef.current) {
      autoTriedGpsRef.current = true;
      detectLocation(true);
    }
  }, [coords, detectLocation]);

  // Single debounced & deduplicated trigger when location, radius, or deep mode settles
  useEffect(() => {
    if (!coords || (mapsApiKey && !placesLib)) return;
    const key = `${coords.lat.toFixed(4)},${coords.lng.toFixed(4)}:${radiusKm}:${deepScan ? 1 : 0}:${searchedPin || ''}:${placesLib ? 'gmp' : 'osm'}`;
    if (lastSearchKeyRef.current === key) return;
    const timer = setTimeout(() => {
      lastSearchKeyRef.current = key;
      void runNearbySearch(coords, radiusKm, deepScan, searchedPin);
    }, 450);
    return () => clearTimeout(timer);
  }, [mapsApiKey, placesLib, coords, radiusKm, deepScan, searchedPin, runNearbySearch]);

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
    if (!q) return;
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

      // 2. Fallback to Google Places text geocoding only if Maps JS Places library is loaded
      if (placesLib) {
        const fallbackGeo = await resolvePlaceLocationAndBounds(
          placesLib,
          pinMatch ? `${pinMatch}, India` : `${q}, India`,
          false
        );
        if (fallbackGeo?.center) {
          lastSearchKeyRef.current = '';
          setSearchedPin(pinMatch);
          setCoords(fallbackGeo.center);
          setLocationLabel(pinMatch ? `PIN ${pinMatch} (${fallbackGeo.label})` : fallbackGeo.label);
          setLoading(false);
          return;
        }
      }

      setError('Area or PIN code not found. Try a nearby city or district name.');
      setLoading(false);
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
      const matchesSearchedPin =
        Boolean(searchedPin) &&
        (r.pincode === searchedPin || r.address.includes(searchedPin!));
      if (
        !(matchesSearchedPin && distanceBracket === 'ALL') &&
        typeof r.distanceKm === 'number' &&
        r.distanceKm > maxKm
      ) {
        return false;
      }
      if (!q) return true;
      const hay = `${r.name} ${r.address} ${r.city || ''} ${r.pincode || ''} ${r.phone || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [results, distanceBracket, radiusKm, filterQuery, searchedPin]);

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
            <div className={`${viewMode === 'split' ? 'xl:col-span-6' : ''} space-y-2.5`}>
              {/* My Location Control Strip above Map */}
              <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-rose-600 text-[10px] font-bold text-white shrink-0">
                    ME
                  </span>
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-slate-900 truncate">
                      {userLocation
                        ? `My Location: ${userLocationLabel || `${userLocation.lat.toFixed(4)}, ${userLocation.lng.toFixed(4)}`}`
                        : `Start Point: ${locationLabel || `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`}`}
                    </div>
                    <div className="text-[10px] text-slate-500 truncate">
                      {pinMyLocationMode
                        ? 'Click anywhere on the map below to place your location pin'
                        : 'Click any store pin or "Show Route" to navigate from your location'}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={locating}
                    onClick={() => detectLocation(false)}
                    className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer"
                  >
                    <Crosshair className="w-3 h-3" />
                    {locating ? 'GPS…' : userLocation ? 'Update GPS' : 'Detect GPS'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPinMyLocationMode((prev) => !prev)}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                      pinMyLocationMode
                        ? 'border-rose-600 bg-rose-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                    title="Click on the map to manually set where you are located"
                  >
                    <MapPin className="w-3 h-3" />
                    {pinMyLocationMode ? 'Click Map Now…' : 'Pin on Map'}
                  </button>
                </div>
              </div>

              <InteractiveMapFrame
                className="rounded-xl border border-slate-200 overflow-hidden bg-slate-100 h-[440px] lg:h-[510px]"
                hasCircle={true}
                showCircle={showRadiusCircle}
                onToggleCircle={() => setShowRadiusCircle((v) => !v)}
                pinMode={pinMyLocationMode}
                onTogglePinMode={() => setPinMyLocationMode((prev) => !prev)}
                locatingGps={locating}
                onDetectGps={() => detectLocation(false)}
                onSearchLocation={(res) => {
                  setSearchedPin(res.pincode || null);
                  setCoords({ lat: res.lat, lng: res.lng });
                  setLocationLabel(res.label);
                  setAreaInput(res.label);
                  setError(null);
                  if (map) {
                    map.panTo({ lat: res.lat, lng: res.lng });
                    map.setZoom(res.pincode ? 13 : 12);
                  }
                }}
              >
                {mapsApiKey ? (
                  <GoogleMap
                    id="nearby-explorer-map"
                    mapId="DEMO_MAP_ID"
                    renderingType={RenderingType.VECTOR}
                    defaultCenter={coords}
                    defaultZoom={13}
                    gestureHandling="greedy"
                    isFractionalZoomEnabled={true}
                    rotateControl={true}
                    headingInteractionEnabled={true}
                    tiltInteractionEnabled={true}
                    zoomControl={true}
                    internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                    style={{ width: '100%', height: '100%' }}
                    onClick={(ev) => {
                      if (pinMyLocationMode && ev.detail?.latLng) {
                        void handleSetManualMyLocation({
                          lat: ev.detail.latLng.lat,
                          lng: ev.detail.latLng.lng,
                        });
                      }
                    }}
                  >
                    {showRadiusCircle && (
                      <MapCircle
                        mapId="nearby-explorer-map"
                        center={coords}
                        radiusMeters={radiusKm * 1000}
                        editable={false}
                        draggable={false}
                        clickable={false}
                        strokeColor="#0D9488"
                        fillColor="#14B8A6"
                        fillOpacity={0.1}
                      />
                    )}

                    {activeOrigin && routeTarget && (
                      <RouteDisplay
                        mapId="nearby-explorer-map"
                        origin={activeOrigin}
                        destination={{ lat: routeTarget.lat, lng: routeTarget.lng }}
                        onRouteSummary={setRouteSummary}
                      />
                    )}

                    {/* Always show distinct YOU marker at activeOrigin (user GPS/pinned spot or active search center) */}
                    {activeOrigin && (
                      <AdvancedMarker
                        position={activeOrigin}
                        title={userLocation ? `My Location: ${userLocationLabel || 'You Are Here'}` : locationLabel || 'You Are Here'}
                        zIndex={100}
                      >
                        <div className="flex flex-col items-center">
                          <span className="rounded-md bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white shadow-md border border-white whitespace-nowrap">
                            YOU
                          </span>
                          <span className="w-3 h-3 rounded-full bg-rose-600 border-2 border-white shadow -mt-0.5" />
                        </div>
                      </AdvancedMarker>
                    )}

                    {userLocation &&
                      (Math.abs(coords.lat - userLocation.lat) > 0.0005 ||
                        Math.abs(coords.lng - userLocation.lng) > 0.0005) && (
                        <AdvancedMarker position={coords} title={locationLabel || 'Search Area Center'} zIndex={40}>
                          <Pin background="#0F172A" borderColor="#FFFFFF" glyphColor="#FFFFFF" scale={0.85} />
                        </AdvancedMarker>
                      )}

                    {nearbySavedStores.map((s) => (
                      <AdvancedMarker
                        key={`saved_${s.medicalId}`}
                        position={{ lat: s.lat, lng: s.lng }}
                        title={s.name}
                        zIndex={55}
                        onClick={() => selectStoreForRoute({ kind: 'SAVED', store: s })}
                      >
                        <Pin background="#059669" borderColor="#FFFFFF" glyphColor="#FFFFFF" />
                      </AdvancedMarker>
                    ))}
                    {filteredResults.map((item) => (
                      <AdvancedMarker
                        key={item.placeId}
                        position={{ lat: item.lat, lng: item.lng }}
                        title={item.name}
                        zIndex={50}
                        onClick={() => selectStoreForRoute({ kind: 'DISCOVERED', store: item })}
                      >
                        <Pin background="#0D9488" borderColor="#FFFFFF" glyphColor="#FFFFFF" scale={0.9} />
                      </AdvancedMarker>
                    ))}

                    {selectedPin && (
                      <InfoWindow
                        position={{ lat: selectedPin.store.lat, lng: selectedPin.store.lng }}
                        onCloseClick={() => setSelectedPin(null)}
                      >
                        <div className="max-w-xs p-1 space-y-2 text-xs text-slate-800">
                          <div className="font-bold text-slate-900">{selectedPin.store.name}</div>
                          <p className="text-slate-600">{selectedPin.store.address}</p>
                          {selectedPin.store.phone && (
                            <div className="font-mono text-slate-700">{selectedPin.store.phone}</div>
                          )}
                          {activeOrigin && (
                            <div className="text-[11px] font-semibold text-teal-700 tabular-nums">
                              {routeSummary &&
                              routeTarget &&
                              Math.abs(routeTarget.lat - selectedPin.store.lat) < 0.0001
                                ? `${(routeSummary.distanceMeters / 1000).toFixed(1)} km${
                                    routeSummary.durationMillis > 0
                                      ? ` · ~${Math.max(1, Math.round(routeSummary.durationMillis / 60000))} min drive`
                                      : ''
                                  } from you`
                                : `${calculateDistanceKm(
                                    activeOrigin.lat,
                                    activeOrigin.lng,
                                    selectedPin.store.lat,
                                    selectedPin.store.lng
                                  ).toFixed(2)} km from you`}
                            </div>
                          )}
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            <a
                              href={buildGoogleMapsDirectionsUrl(
                                selectedPin.store.lat,
                                selectedPin.store.lng,
                                selectedPin.store.placeId,
                                selectedPin.store.name,
                                activeOrigin
                              )}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
                            >
                              <Navigation className="w-3 h-3" />
                              Directions from My Location
                            </a>
                          </div>
                        </div>
                      </InfoWindow>
                    )}
                  </GoogleMap>
                ) : (
                  <FreeIndiaMap
                    center={coords}
                    zoom={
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
                                : 7
                    }
                    userLocation={
                      activeOrigin
                        ? {
                            ...activeOrigin,
                            label: userLocation ? userLocationLabel || 'Your Location' : locationLabel || 'You Are Here',
                          }
                        : null
                    }
                    searchCenter={
                      userLocation &&
                      (Math.abs(coords.lat - userLocation.lat) > 0.0005 ||
                        Math.abs(coords.lng - userLocation.lng) > 0.0005)
                        ? { ...coords, label: locationLabel || 'Search Area Center' }
                        : null
                    }
                    radiusKm={showRadiusCircle ? radiusKm : undefined}
                    radiusColor="#0D9488"
                    routeTarget={routeTarget ? { lat: routeTarget.lat, lng: routeTarget.lng, name: routeTarget.name } : null}
                    interactivePinMode={pinMyLocationMode}
                    onMapClick={(lat, lng) => {
                      if (pinMyLocationMode) {
                        void handleSetManualMyLocation({ lat, lng });
                      }
                    }}
                    selectedMarkerId={
                      selectedPin
                        ? selectedPin.kind === 'SAVED'
                          ? `saved_${selectedPin.store.medicalId}`
                          : selectedPin.store.placeId
                        : null
                    }
                    onMarkerClick={(marker) => {
                      if (marker.id.startsWith('saved_')) {
                        const id = marker.id.replace('saved_', '');
                        const store = nearbySavedStores.find((s) => s.medicalId === id);
                        if (store) selectStoreForRoute({ kind: 'SAVED', store });
                      } else {
                        const store = filteredResults.find((r) => r.placeId === marker.id);
                        if (store) selectStoreForRoute({ kind: 'DISCOVERED', store });
                      }
                    }}
                    markers={[
                      ...nearbySavedStores.map(
                        (s): FreeMapMarker => ({
                          id: `saved_${s.medicalId}`,
                          lat: s.lat,
                          lng: s.lng,
                          title: s.name,
                          subtitle: 'Saved Medical Store',
                          address: s.address,
                          phone: s.phone,
                          color: '#059669',
                          directionsUrl: buildGoogleMapsDirectionsUrl(s.lat, s.lng, s.placeId, s.name, activeOrigin),
                          zIndexOffset: 150,
                        })
                      ),
                      ...filteredResults.map(
                        (item): FreeMapMarker => ({
                          id: item.placeId,
                          lat: item.lat,
                          lng: item.lng,
                          title: item.name,
                          subtitle: 'Nearby Medical Store',
                          address: item.address,
                          phone: item.phone,
                          color: '#0D9488',
                          directionsUrl: buildGoogleMapsDirectionsUrl(
                            item.lat,
                            item.lng,
                            item.placeId,
                            item.name,
                            activeOrigin
                          ),
                          zIndexOffset: 100,
                        })
                      ),
                    ]}
                  />
                )}
              </InteractiveMapFrame>

              {/* Active Route Strip */}
              {routeTarget && (
                <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 truncate">
                      <Route className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                      <span className="truncate">
                        {userLocation ? 'My Location' : 'Start'} → {routeTarget.name}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600">
                      {routeSummary ? (
                        <span className="font-mono font-semibold text-blue-900 tabular-nums">
                          {(routeSummary.distanceMeters / 1000).toFixed(1)} km{' '}
                          {routeSummary.durationMillis > 0
                            ? `· ~${Math.max(1, Math.round(routeSummary.durationMillis / 60000))} min drive`
                            : ''}
                          {routeSummary.isRoadRoute ? ' (Road route shown on map)' : ' (Direct line shown on map)'}
                        </span>
                      ) : (
                        <span>Calculating route from your location…</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <a
                      href={buildGoogleMapsDirectionsUrl(
                        routeTarget.lat,
                        routeTarget.lng,
                        routeTarget.placeId,
                        routeTarget.name,
                        activeOrigin
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                    >
                      <Navigation className="w-3.5 h-3.5" />
                      Start Directions
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        setRouteTarget(null);
                        setRouteSummary(null);
                      }}
                      className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:text-slate-800 cursor-pointer"
                      aria-label="Clear route"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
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
                  {nearbySavedStores.map((med) => {
                    const isRouted =
                      routeTarget &&
                      Math.abs(routeTarget.lat - med.lat) < 0.0001 &&
                      Math.abs(routeTarget.lng - med.lng) < 0.0001;
                    const distFromUser = activeOrigin
                      ? calculateDistanceKm(activeOrigin.lat, activeOrigin.lng, med.lat, med.lng)
                      : med.distanceKm;
                    return (
                    <div
                      key={`my_${med.medicalId}`}
                      className={`rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-2 ${isRouted ? 'ring-2 ring-blue-500/40' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-[11px] font-semibold text-emerald-700">
                            {t('savedInWorkspace')}
                          </div>
                          <button
                            type="button"
                            onClick={() => selectStoreForRoute({ kind: 'SAVED', store: med })}
                            className="text-left text-sm font-bold text-slate-900 hover:text-teal-700 cursor-pointer"
                          >
                            {med.name}
                          </button>
                        </div>
                        <span className="text-xs font-mono font-semibold text-emerald-800 tabular-nums shrink-0">
                          {distFromUser.toFixed(2)} km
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
                        <button
                          type="button"
                          onClick={() => selectStoreForRoute({ kind: 'SAVED', store: med })}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                            isRouted
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100'
                          }`}
                        >
                          <Route className="w-3.5 h-3.5" /> {isRouted ? 'Routed' : 'Show Route'}
                        </button>
                        <a
                          href={buildGoogleMapsDirectionsUrl(med.lat, med.lng, med.placeId, med.name, activeOrigin)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                        >
                          <Navigation className="w-3.5 h-3.5 text-blue-600" /> Directions
                        </a>
                      </div>
                    </div>
                    );
                  })}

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

                    const isRouted =
                      routeTarget &&
                      Math.abs(routeTarget.lat - item.lat) < 0.0001 &&
                      Math.abs(routeTarget.lng - item.lng) < 0.0001;
                    const distFromUser = activeOrigin
                      ? calculateDistanceKm(activeOrigin.lat, activeOrigin.lng, item.lat, item.lng)
                      : item.distanceKm;

                    return (
                      <div
                        key={item.placeId}
                        className={`rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between gap-2.5 ${isRouted ? 'ring-2 ring-blue-500/40 bg-blue-50/20' : ''}`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => selectStoreForRoute({ kind: 'DISCOVERED', store: item })}
                              className="text-left text-sm font-bold text-slate-900 hover:text-teal-700 cursor-pointer"
                            >
                              {item.name}
                            </button>
                            {typeof distFromUser === 'number' && (
                              <span className="text-xs font-mono font-semibold text-teal-700 tabular-nums whitespace-nowrap shrink-0">
                                {distFromUser.toFixed(2)} km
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
                          <button
                            type="button"
                            onClick={() => selectStoreForRoute({ kind: 'DISCOVERED', store: item })}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                              isRouted
                                ? 'border-blue-600 bg-blue-600 text-white'
                                : 'border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100'
                            }`}
                          >
                            <Route className="w-3.5 h-3.5" /> {isRouted ? 'Routed' : 'Show Route'}
                          </button>
                          <a
                            href={buildGoogleMapsDirectionsUrl(item.lat, item.lng, item.placeId, item.name, activeOrigin)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Navigation className="w-3.5 h-3.5 text-blue-600" /> Directions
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
