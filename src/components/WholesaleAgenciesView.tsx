import React, { useEffect, useMemo, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Building2,
  CheckCircle2,
  CheckSquare,
  Crosshair,
  Download,
  ExternalLink,
  MessageCircle,
  Navigation,
  Package,
  Phone,
  Plus,
  Search,
  Sparkles,
  Square,
  Star,
  Upload,
} from 'lucide-react';
import { BusinessCategory, DiscoveredPharmacy, MedicalStore } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { useLanguage } from '../contexts/LanguageContext';
import { INDIA_STATES_AND_DISTRICTS, getDistrictsForState, getStateCenter } from '../data/indiaLocations';
import { getDistrictCenter, getTalukasForDistrict } from '../data/indiaGeoHierarchy';
import {
  BUSINESS_CATEGORY_LABELS,
  buildGoogleMapsDirectionsUrl,
  downloadDiscoveredExcelCsv,
  downloadMedicalsExcelCsv,
  downloadSampleImportTemplateCsv,
  findDuplicateMedical,
  formatTelLink,
  formatWhatsAppLink,
} from '../lib/geo';
import { parseAndResolveImportFile } from '../lib/importHelpers';
import {
  districtsMatch,
  filterWholesaleDistributorsOnly,
  resolveIndianAreaZeroQuota,
  ScanProgressInfo,
  scanWholesaleAgencies,
  triggerQuotaEventIfNeeded,
} from '../lib/placesHelpers';
import { formatFirestoreErrorMessage } from '../lib/firebase';
import { MapCircle } from './MapCircle';

interface WholesaleAgenciesViewProps {
  onSelectMedical: (med: MedicalStore) => void;
  onOpenAddMedical: (prefill?: Partial<MedicalStore>) => void;
}

type WholesaleFilter = 'ALL' | 'PHARMA_WHOLESALE' | 'COSMETIC_WHOLESALE' | 'AYURVEDIC_WHOLESALE';

type MapPinItem =
  | { kind: 'SAVED'; store: MedicalStore }
  | { kind: 'DISCOVERED'; store: DiscoveredPharmacy };

const WHOLESALE_HUBS: Array<{ label: string; state: string; lat: number; lng: number }> = [
  { label: 'Ahmedabad', state: 'Gujarat', lat: 23.0225, lng: 72.5714 },
  { label: 'Surat', state: 'Gujarat', lat: 21.1702, lng: 72.8311 },
  { label: 'Vadodara', state: 'Gujarat', lat: 22.3072, lng: 73.1812 },
  { label: 'Rajkot', state: 'Gujarat', lat: 22.3039, lng: 70.8022 },
  { label: 'Mumbai', state: 'Maharashtra', lat: 19.076, lng: 72.8777 },
  { label: 'Pune', state: 'Maharashtra', lat: 18.5204, lng: 73.8567 },
  { label: 'New Delhi', state: 'Delhi', lat: 28.6139, lng: 77.209 },
  { label: 'Jaipur', state: 'Rajasthan', lat: 26.9124, lng: 75.7873 },
  { label: 'Indore', state: 'Madhya Pradesh', lat: 22.7196, lng: 75.8577 },
  { label: 'Hyderabad', state: 'Telangana', lat: 17.385, lng: 78.4867 },
  { label: 'Bengaluru', state: 'Karnataka', lat: 12.9716, lng: 77.5946 },
  { label: 'Chennai', state: 'Tamil Nadu', lat: 13.0827, lng: 80.2707 },
];

export const WholesaleAgenciesView: React.FC<WholesaleAgenciesViewProps> = ({
  onSelectMedical,
  onOpenAddMedical,
}) => {
  const {
    firebaseUser,
    activeMedicals,
    mapsApiKey,
    permissions,
    addMedical,
    importMedicalsBatch,
    recordExportLog,
  } = useAuthWorkspace();
  const { lang, t } = useLanguage();

  const map = useMap('wholesale-agencies-map');
  const placesLib = useMapsLibrary('places');

  const [categoryTab, setCategoryTab] = useState<WholesaleFilter>('ALL');
  const [stateFilter, setStateFilter] = useState<string>('Gujarat');
  const [districtFilter, setDistrictFilter] = useState<string>('');
  const [talukaFilter, setTalukaFilter] = useState<string>('');
  const [searchText, setSearchText] = useState<string>('');
  const [customRadiusKm, setCustomRadiusKm] = useState<number>(0);
  const [radiusDraft, setRadiusDraft] = useState<string>('25');
  const [customCenter, setCustomCenter] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [deepScan, setDeepScan] = useState(false);
  const [activeListTab, setActiveListTab] = useState<'discovered' | 'saved'>('discovered');

  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgressInfo | null>(null);
  const scanSignalRef = React.useRef<{ cancelled: boolean } | null>(null);
  const lastResolvedQueryRef = React.useRef<string>('');
  const importFileRef = React.useRef<HTMLInputElement | null>(null);
  const [importing, setImporting] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [discovered, setDiscovered] = useState<DiscoveredPharmacy[]>([]);
  const [selectedPin, setSelectedPin] = useState<MapPinItem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const districtOptions = useMemo(
    () => (stateFilter ? getDistrictsForState(stateFilter) : []),
    [stateFilter]
  );

  const talukaOptions = useMemo(
    () => (stateFilter && districtFilter ? getTalukasForDistrict(stateFilter, districtFilter) : []),
    [stateFilter, districtFilter]
  );

  // Saved wholesale agencies in user's private workspace (strictly separated from Retail Medicals & filtered by subcategory)
  const savedWholesaleAgencies = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return activeMedicals.filter((m) => {
      const cat = m.businessCategory || 'RETAIL_MEDICAL';
      if (cat === 'RETAIL_MEDICAL') return false;
      if (categoryTab !== 'ALL' && cat !== categoryTab) return false;
      if (stateFilter && m.state.toLowerCase() !== stateFilter.toLowerCase()) return false;
      if (districtFilter && !districtsMatch(m.district, districtFilter)) return false;
      if (q) {
        const hay = `${m.name} ${m.ownerName || ''} ${m.address} ${m.phone} ${m.city} ${m.district} ${m.state} ${m.pincode || ''} ${m.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeMedicals, categoryTab, stateFilter, districtFilter, searchText]);

  const allSavedWholesaleAcrossIndia = useMemo(
    () =>
      activeMedicals.filter((m) => {
        const cat = m.businessCategory || 'RETAIL_MEDICAL';
        if (cat === 'RETAIL_MEDICAL') return false;
        if (categoryTab !== 'ALL' && cat !== categoryTab) return false;
        return true;
      }),
    [activeMedicals, categoryTab]
  );

  const filteredDiscovered = useMemo(() => {
    return filterWholesaleDistributorsOnly(discovered, categoryTab);
  }, [discovered, categoryTab]);

  const targetCenter = useMemo(() => {
    if (customCenter) return customCenter;
    if (stateFilter && districtFilter && talukaFilter) {
      const talObj = talukaOptions.find((x) => x.taluka.toLowerCase() === talukaFilter.toLowerCase());
      if (talObj?.center) return talObj.center;
    }
    if (stateFilter && districtFilter) return getDistrictCenter(stateFilter, districtFilter);
    if (stateFilter) return getStateCenter(stateFilter);
    return { lat: 22.5937, lng: 78.9629 };
  }, [customCenter, stateFilter, districtFilter, talukaFilter, talukaOptions]);

  useEffect(() => {
    if (!map) return;
    map.panTo(targetCenter);
    if (customRadiusKm > 0) {
      map.setZoom(customRadiusKm <= 10 ? 12 : customRadiusKm <= 35 ? 10 : customRadiusKm <= 100 ? 8 : 7);
    } else {
      map.setZoom(talukaFilter ? 11 : districtFilter ? 10 : stateFilter ? 7 : 5);
    }
  }, [map, targetCenter, stateFilter, districtFilter, talukaFilter, customRadiusKm]);

  const handleStopScan = () => {
    if (scanSignalRef.current) scanSignalRef.current.cancelled = true;
    setScanning(false);
    setScanProgress(null);
  };

  const runLiveWholesaleScan = async (override?: {
    locationText?: string;
    center?: { lat: number; lng: number };
    cat?: WholesaleFilter;
    radiusKm?: number;
    deep?: boolean;
  }) => {
    if (!placesLib) {
      setError('Google Maps Places library is still loading. Please wait a moment.');
      return;
    }
    if (scanSignalRef.current) scanSignalRef.current.cancelled = true;
    const signal = { cancelled: false };
    scanSignalRef.current = signal;

    setScanning(true);
    setScanProgress(null);
    setError(null);
    setNotice(null);
    try {
      const rawQuery = searchText.trim();
      const pinMatch = /^\d{6}$/.test(rawQuery) ? rawQuery : undefined;
      const locParts = [
        override?.locationText ?? rawQuery,
        talukaFilter ? `${talukaFilter} Taluka` : '',
        districtFilter,
        stateFilter,
        'India',
      ].filter(Boolean);
      const locationText = locParts.join(', ');
      let center = override?.center ?? targetCenter;

      const queryKey = rawQuery.toLowerCase();
      if (!override?.center && rawQuery && (pinMatch || !customCenter || lastResolvedQueryRef.current !== queryKey)) {
        const idToken = firebaseUser ? await firebaseUser.getIdToken().catch(() => undefined) : undefined;
        const resolved = await resolveIndianAreaZeroQuota(rawQuery, idToken);
        if (resolved?.center) {
          center = resolved.center;
          lastResolvedQueryRef.current = queryKey;
          setCustomCenter(resolved.center);
        }
      }

      const cat = override?.cat ?? categoryTab;
      const activeRadiusKm = override?.radiusKm ?? customRadiusKm;

      const talObj = talukaFilter
        ? talukaOptions.find((x) => x.taluka.toLowerCase() === talukaFilter.toLowerCase())
        : undefined;
      const subAreas = talObj ? [...talObj.villages, ...talObj.pincodes] : undefined;

      const items = await scanWholesaleAgencies(placesLib, {
        category: cat,
        locationText,
        center,
        radiusKm: activeRadiusKm > 0 ? activeRadiusKm : undefined,
        subAreas,
        pincodeFilter: pinMatch,
        deepMode: override?.deep ?? deepScan,
        onProgress: (info) => {
          if (!signal.cancelled) {
            const cleanItems = filterWholesaleDistributorsOnly(info.items, cat);
            setScanProgress({ ...info, uniqueFound: cleanItems.length, items: cleanItems });
            setDiscovered(cleanItems);
            setActiveListTab('discovered');
          }
        },
        signal,
      });

      if (signal.cancelled) return;
      const cleanFinal = filterWholesaleDistributorsOnly(items, cat);
      setDiscovered(cleanFinal);
      setActiveListTab('discovered');
      if (cleanFinal.length === 0) {
        setNotice(
          lang === 'gu'
            ? 'આ વિસ્તાર કે કેટેગરીમાં Google Maps પર કોઈ હોલસેલ એજન્સી મળી નથી. બીજું શહેર, તાલુકો કે પિનકોડ ટ્રાય કરો.'
            : 'No wholesale agencies returned by Google Maps for this selection. Try another City, PIN Code, District, or Category.'
        );
      } else {
        setNotice(
          lang === 'gu'
            ? `Google Maps પરથી ${cleanFinal.length} અસલી હોલસેલ એજન્સીઓ મળી.`
            : `Found ${cleanFinal.length} verified wholesale agencies from Google Maps.`
        );
        if (map && cleanFinal[0]) {
          map.panTo({ lat: cleanFinal[0].lat, lng: cleanFinal[0].lng });
          if ((map.getZoom() || 5) < 10) map.setZoom(11);
        }
      }
    } catch (err: any) {
      if (!signal.cancelled && !triggerQuotaEventIfNeeded(err)) {
        setError(err?.message || 'Unable to fetch wholesale agencies from Google Maps.');
      }
    } finally {
      if (scanSignalRef.current === signal) {
        setScanning(false);
        setScanProgress(null);
      }
    }
  };

  const handleUseGpsLocation = () => {
    if (!navigator.geolocation) {
      setError('Geolocation is not supported by your browser.');
      return;
    }
    setLocating(true);
    setError(null);
    setNotice(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setLocating(false);
        setCustomCenter(coords);
        const radius = customRadiusKm > 0 ? customRadiusKm : 25;
        if (customRadiusKm === 0) {
          setCustomRadiusKm(25);
          setRadiusDraft('25');
        }
        void runLiveWholesaleScan({
          center: coords,
          radiusKm: radius,
          locationText: `${stateFilter || 'India'}`,
        });
      },
      (err) => {
        setLocating(false);
        setError(err.message || 'Unable to access GPS location.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleSelectHub = (hub: { label: string; state: string; lat: number; lng: number }) => {
    setStateFilter(hub.state);
    setDistrictFilter('');
    setTalukaFilter('');
    setCustomCenter({ lat: hub.lat, lng: hub.lng });
    setSearchText(hub.label);
    void runLiveWholesaleScan({
      locationText: `${hub.label}, ${hub.state}, India`,
      center: { lat: hub.lat, lng: hub.lng },
    });
  };

  const handleSaveOne = async (item: DiscoveredPharmacy) => {
    if (!permissions.canAddMedical) return;
    setSavingId(item.placeId);
    setError(null);
    try {
      const cat: BusinessCategory =
        item.businessCategory ||
        (categoryTab !== 'ALL' ? categoryTab : 'PHARMA_WHOLESALE');
      await addMedical({
        name: item.name,
        phone: item.phone || 'Not listed',
        address: item.address,
        state: item.state || stateFilter || 'India',
        district: item.district || districtFilter || item.city || 'District',
        city: item.city || item.district || 'City',
        pincode: item.pincode || '',
        mapsLink:
          item.mapsUri ||
          buildGoogleMapsDirectionsUrl(item.lat, item.lng, item.placeId, item.name),
        placeId: item.placeId,
        lat: item.lat,
        lng: item.lng,
        source: 'NEARBY_SEARCH',
        businessCategory: cat,
      });
      setNotice(`Saved "${item.name}" (${BUSINESS_CATEGORY_LABELS[cat]}) to your workspace.`);
    } catch (err: any) {
      setError(formatFirestoreErrorMessage(err) || 'Unable to save agency.');
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveAllDiscovered = async () => {
    if (!permissions.canAddMedical || filteredDiscovered.length === 0) return;
    setSavingAll(true);
    setError(null);
    try {
      const rows = filteredDiscovered.map((item) => ({
        name: item.name,
        phone: item.phone || 'Not listed',
        address: item.address,
        state: item.state || stateFilter || 'India',
        district: item.district || districtFilter || item.city || 'District',
        city: item.city || item.district || 'City',
        pincode: item.pincode || '',
        placeId: item.placeId,
        lat: item.lat,
        lng: item.lng,
        mapsLink:
          item.mapsUri ||
          buildGoogleMapsDirectionsUrl(item.lat, item.lng, item.placeId, item.name),
        source: 'NEARBY_SEARCH' as const,
        businessCategory: (item.businessCategory ||
          (categoryTab !== 'ALL' ? categoryTab : 'PHARMA_WHOLESALE')) as BusinessCategory,
      }));
      const res = await importMedicalsBatch(rows, 'CSV');
      setNotice(
        lang === 'gu'
          ? `${res.imported} નવી હોલસેલ એજન્સી વર્કસ્પેસમાં સેવ થઈ (${res.skippedDuplicates} પહેલેથી હતી).`
          : `Saved ${res.imported} wholesale agencies to your workspace (${res.skippedDuplicates} already saved).`
      );
      setActiveListTab('saved');
    } catch (err: any) {
      setError(formatFirestoreErrorMessage(err) || 'Failed to save agencies.');
    } finally {
      setSavingAll(false);
    }
  };

  const handleDownloadExcel = async () => {
    if (!permissions.canExportData) return;
    const exportDiscovered =
      (activeListTab === 'discovered' && filteredDiscovered.length > 0) ||
      (savedWholesaleAgencies.length === 0 && filteredDiscovered.length > 0);

    if (exportDiscovered) {
      downloadDiscoveredExcelCsv(
        filteredDiscovered,
        `wholesale_live_${categoryTab.toLowerCase()}_${districtFilter || stateFilter || 'india'}`
      );
      await recordExportLog('CSV', filteredDiscovered.length);
      setNotice(
        lang === 'gu'
          ? `Google Maps પર મળેલી ${filteredDiscovered.length} હોલસેલ એજન્સીની Excel શીટ સીધી ડાઉનલોડ થઈ ગઈ.`
          : `Downloaded Excel (.csv) directly with ${filteredDiscovered.length} live wholesale agencies.`
      );
      return;
    }

    if (savedWholesaleAgencies.length === 0) return;
    downloadMedicalsExcelCsv(
      savedWholesaleAgencies,
      `wholesale_agencies_${categoryTab.toLowerCase()}_${districtFilter || stateFilter || 'india'}`
    );
    await recordExportLog('CSV', savedWholesaleAgencies.length);
    setNotice(
      lang === 'gu'
        ? `${savedWholesaleAgencies.length} હોલસેલ એજન્સીની Excel શીટ ડાઉનલોડ થઈ ગઈ.`
        : `Downloaded Excel (.csv) with ${savedWholesaleAgencies.length} wholesale agencies.`
    );
  };

  const handleDownloadAllIndiaSavedWholesale = async () => {
    if (!permissions.canExportData || allSavedWholesaleAcrossIndia.length === 0) return;
    downloadMedicalsExcelCsv(
      allSavedWholesaleAcrossIndia,
      `all_india_wholesale_${categoryTab.toLowerCase()}`
    );
    await recordExportLog('CSV', allSavedWholesaleAcrossIndia.length);
    setNotice(
      lang === 'gu'
        ? `સમગ્ર ભારતની ${allSavedWholesaleAcrossIndia.length} સેવ થયેલી હોલસેલ એજન્સીની Excel ડાઉનલોડ થઈ.`
        : `Downloaded All-India Excel (.csv) with ${allSavedWholesaleAcrossIndia.length} saved wholesale agencies.`
    );
  };

  const handleImportWholesaleExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setImporting(true);
    setError(null);
    setNotice(null);
    try {
      const idToken = firebaseUser ? await firebaseUser.getIdToken().catch(() => undefined) : undefined;
      const fallbackCat: BusinessCategory =
        categoryTab !== 'ALL' ? categoryTab : 'PHARMA_WHOLESALE';
      const parsed = await parseAndResolveImportFile(file, {
        defaultCategory: fallbackCat,
        idToken,
        onProgress: (msg) => setNotice(msg),
      });
      const res = await importMedicalsBatch(parsed.rows, parsed.isJson ? 'JSON' : 'CSV');
      setActiveListTab('saved');
      setNotice(
        lang === 'gu'
          ? `Excel માંથી ${res.imported} હોલસેલ એજન્સી ઇમ્પોર્ટ થઈ (${parsed.resolvedFromLinks} Maps લિંક પરથી મેપ પિન મુકાયા, ${res.skippedDuplicates} ડુપ્લિકેટ સ્કિપ).`
          : `Imported ${res.imported} wholesale agencies (${parsed.resolvedFromLinks} map pins placed from Google Maps links, ${res.skippedDuplicates} duplicates skipped).`
      );
    } catch (err: any) {
      setError(formatFirestoreErrorMessage(err) || err?.message || 'Wholesale Excel import failed.');
    } finally {
      setImporting(false);
    }
  };

  const getCategoryColor = (cat?: BusinessCategory) => {
    if (cat === 'COSMETIC_WHOLESALE') return '#DB2777';
    if (cat === 'AYURVEDIC_WHOLESALE') return '#16A34A';
    return '#2563EB';
  };

  const getCategoryBadgeStyle = (cat?: BusinessCategory) => {
    if (cat === 'COSMETIC_WHOLESALE') return 'bg-pink-50 text-pink-700 border-pink-200';
    if (cat === 'AYURVEDIC_WHOLESALE') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    return 'bg-blue-50 text-blue-700 border-blue-200';
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-700 mb-1">
            <Package className="w-3.5 h-3.5" />
            All India Wholesale Distributor Directory
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{t('wholesaleTitle')}</h1>
          <p className="text-xs text-slate-500 mt-0.5 max-w-3xl">{t('wholesaleSub')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {permissions.canAddMedical && (
            <>
              <input
                ref={importFileRef}
                type="file"
                accept=".csv,.json"
                onChange={(e) => void handleImportWholesaleExcel(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={importing}
                onClick={() => importFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer"
                title="Import filled Excel CSV with Google Maps Links to drop wholesale pins on the map"
              >
                <Upload className="w-3.5 h-3.5" />
                {importing ? 'Importing…' : 'Import Excel'}
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadSampleImportTemplateCsv(
                    categoryTab !== 'ALL' ? categoryTab : 'PHARMA_WHOLESALE'
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                title="Download sample Excel template with Google Maps Link column"
              >
                <Download className="w-3.5 h-3.5" /> Template
              </button>
            </>
          )}
          {permissions.canExportData && allSavedWholesaleAcrossIndia.length > 0 && (
            <button
              type="button"
              onClick={() => void handleDownloadAllIndiaSavedWholesale()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              All India Saved ({allSavedWholesaleAcrossIndia.length})
            </button>
          )}
          {permissions.canExportData && (filteredDiscovered.length > 0 || savedWholesaleAgencies.length > 0) && (
            <button
              type="button"
              onClick={() => void handleDownloadExcel()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-emerald-700" />
              {t('downloadExcel')} (
              {activeListTab === 'discovered' && filteredDiscovered.length > 0
                ? filteredDiscovered.length
                : savedWholesaleAgencies.length || filteredDiscovered.length}
              )
            </button>
          )}
          {permissions.canAddMedical && (
            <button
              type="button"
              onClick={() =>
                onOpenAddMedical({
                  state: stateFilter || '',
                  district: districtFilter || '',
                  businessCategory:
                    categoryTab !== 'ALL' ? categoryTab : 'PHARMA_WHOLESALE',
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add Agency Manually
            </button>
          )}
        </div>
      </div>

      {/* Category Filter Tabs (Tick selection strictly separates Pharma / Cosmetic / Ayurvedic Wholesale) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="inline-flex flex-wrap gap-1.5 rounded-lg bg-slate-100 p-1">
          {(
            [
              ['ALL', t('catAllWholesale')],
              ['PHARMA_WHOLESALE', t('catPharma')],
              ['COSMETIC_WHOLESALE', t('catCosmetic')],
              ['AYURVEDIC_WHOLESALE', t('catAyurvedic')],
            ] as Array<[WholesaleFilter, string]>
          ).map(([key, label]) => {
            const active = categoryTab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setCategoryTab(key);
                  const remainingAfterFilter = filterWholesaleDistributorsOnly(discovered, key);
                  if (
                    key !== 'ALL' &&
                    remainingAfterFilter.length === 0 &&
                    placesLib &&
                    !scanning &&
                    (discovered.length > 0 || Boolean(customCenter) || Boolean(districtFilter) || Boolean(searchText.trim()))
                  ) {
                    void runLiveWholesaleScan({ cat: key });
                  }
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                  active
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {active ? (
                  <CheckSquare className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-slate-400" />
                )}
                {label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-4 text-xs">
          <span>
            <strong className="font-mono text-blue-700">{filteredDiscovered.length}</strong> Google Maps Live
          </span>
          <span>
            <strong className="font-mono text-teal-700">{savedWholesaleAgencies.length}</strong> {t('savedInWorkspace')}
          </span>
        </div>
      </div>

      {/* State / District / Taluka / Radius / Hub Search Controls */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runLiveWholesaleScan();
          }}
          className="grid grid-cols-1 md:grid-cols-12 gap-2.5"
        >
          <div className="md:col-span-4 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={
                lang === 'gu'
                  ? 'શહેર, ૬ અંકનો પિનકોડ અથવા એજન્સી નામ લખો...'
                  : 'Enter City, 6-digit PIN, or Agency name...'
              }
              className="w-full rounded-lg border border-slate-200 pl-9 pr-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="md:col-span-2">
            <select
              value={stateFilter}
              onChange={(e) => {
                setStateFilter(e.target.value);
                setDistrictFilter('');
                setTalukaFilter('');
                setCustomCenter(null);
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800"
            >
              <option value="">All India (36 States)</option>
              {INDIA_STATES_AND_DISTRICTS.map((s) => (
                <option key={s.code} value={s.state}>
                  {s.state}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              value={districtFilter}
              disabled={!stateFilter}
              onChange={(e) => {
                setDistrictFilter(e.target.value);
                setTalukaFilter('');
                setCustomCenter(null);
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 disabled:bg-slate-50"
            >
              <option value="">All Districts</option>
              {districtOptions.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              value={talukaFilter}
              disabled={!districtFilter || talukaOptions.length === 0}
              onChange={(e) => {
                setTalukaFilter(e.target.value);
                setCustomCenter(null);
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 disabled:bg-slate-50"
            >
              <option value="">All Talukas</option>
              {talukaOptions.map((tal) => (
                <option key={tal.taluka} value={tal.taluka}>
                  {tal.taluka}
                </option>
              ))}
            </select>
          </div>

          {scanning ? (
            <button
              type="button"
              onClick={handleStopScan}
              className="md:col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer"
            >
              Stop ({scanProgress?.uniqueFound || 0})
            </button>
          ) : (
            <button
              type="submit"
              disabled={!mapsApiKey}
              className="md:col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-60"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {t('scanWholesaleBtn')}
            </button>
          )}
        </form>

        {/* Editable KM Radius & Map Circle Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-500 mr-1">
              {lang === 'gu' ? 'વિસ્તાર / KM રેન્જ:' : 'Radius Circle:'}
            </span>
            <button
              type="button"
              onClick={() => setCustomRadiusKm(0)}
              className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                customRadiusKm === 0
                  ? 'border-blue-600 bg-blue-50 text-blue-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              Full City / Taluka / PIN
            </button>
            {[10, 25, 50, 100].map((km) => (
              <button
                key={km}
                type="button"
                onClick={() => {
                  setCustomRadiusKm(km);
                  setRadiusDraft(String(km));
                }}
                className={`rounded-md border px-2 py-1 text-[11px] font-semibold tabular-nums cursor-pointer ${
                  customRadiusKm === km
                    ? 'border-blue-600 bg-blue-50 text-blue-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {km} km
              </button>
            ))}
            <div className="inline-flex items-center gap-1 ml-1">
              <input
                type="number"
                min={1}
                max={2000}
                value={radiusDraft}
                onChange={(e) => setRadiusDraft(e.target.value)}
                className="w-16 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-mono font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
                title="Custom KM radius for map circle"
              />
              <button
                type="button"
                onClick={() => {
                  const val = parseFloat(radiusDraft);
                  if (Number.isFinite(val) && val > 0) {
                    const clamped = Math.max(1, Math.min(2000, Math.round(val)));
                    setCustomRadiusKm(clamped);
                    void runLiveWholesaleScan({ radiusKm: clamped });
                  }
                }}
                className="rounded-md bg-slate-900 px-2 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                Set KM
              </button>
              <button
                type="button"
                disabled={locating}
                onClick={handleUseGpsLocation}
                className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer ml-1"
              >
                <Crosshair className="w-3 h-3" />
                {locating ? 'GPS…' : 'Detect GPS'}
              </button>
              <button
                type="button"
                onClick={() => setDeepScan((v) => !v)}
                className={`rounded-md border px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                  deepScan
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
                title="Deep scan finds more wholesale distributors using extra Google Maps queries"
              >
                {deepScan ? 'Deep Scan: ON' : 'Deep Scan'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-400 mr-1">
              {lang === 'gu' ? 'મુખ્ય હબ:' : 'Hubs:'}
            </span>
            {WHOLESALE_HUBS.map((hub) => (
              <button
                key={hub.label}
                type="button"
                onClick={() => handleSelectHub(hub)}
                className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-800 cursor-pointer"
              >
                {hub.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {scanning && scanProgress && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex-1 min-w-[200px] space-y-1">
            <div className="flex items-center justify-between text-xs font-semibold text-blue-900">
              <span>
                {lang === 'gu'
                  ? `હોલસેલ ગ્રીડ સ્કેન: સેક્ટર ${scanProgress.completedSectors}/${scanProgress.totalSectors}`
                  : `Deep Wholesale Grid Scan: sector ${scanProgress.completedSectors}/${scanProgress.totalSectors}`}
              </span>
              <span className="font-mono tabular-nums">{scanProgress.uniqueFound} agencies</span>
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
            onClick={handleStopScan}
            className="rounded-lg border border-blue-300 bg-white px-3 py-1 text-xs font-semibold text-blue-900 hover:bg-blue-100 cursor-pointer"
          >
            Stop Scan
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          {notice}
        </div>
      )}

      {/* Map + Inside-Map Agency List */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <div className="xl:col-span-6 rounded-xl border border-slate-200 overflow-hidden bg-slate-100 h-[440px] lg:h-[560px] relative">
          {mapsApiKey ? (
            <GoogleMap
              id="wholesale-agencies-map"
              mapId="DEMO_MAP_ID"
              defaultCenter={targetCenter}
              defaultZoom={7}
              gestureHandling="greedy"
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              style={{ width: '100%', height: '100%' }}
            >
              {customRadiusKm > 0 && (
                <MapCircle
                  mapId="wholesale-agencies-map"
                  center={targetCenter}
                  radiusMeters={customRadiusKm * 1000}
                  editable
                  draggable
                  strokeColor="#2563EB"
                  fillColor="#3B82F6"
                  fillOpacity={0.1}
                  onRadiusMetersChange={(meters) => {
                    const nextKm = Math.max(1, Math.min(2000, Math.round(meters / 1000)));
                    if (Math.abs(nextKm - customRadiusKm) >= 1) {
                      setCustomRadiusKm(nextKm);
                      setRadiusDraft(String(nextKm));
                    }
                  }}
                  onCenterChange={(nextCenter) => {
                    setCustomCenter(nextCenter);
                  }}
                />
              )}

              {savedWholesaleAgencies.map((store) => (
                <AdvancedMarker
                  key={`ws_saved_${store.medicalId}`}
                  position={{ lat: store.lat, lng: store.lng }}
                  title={store.name}
                  onClick={() => setSelectedPin({ kind: 'SAVED', store })}
                >
                  <Pin background="#0D9488" borderColor="#FFFFFF" glyphColor="#FFFFFF" />
                </AdvancedMarker>
              ))}

              {filteredDiscovered.map((item) => (
                <AdvancedMarker
                  key={`ws_disc_${item.placeId}`}
                  position={{ lat: item.lat, lng: item.lng }}
                  title={item.name}
                  onClick={() => setSelectedPin({ kind: 'DISCOVERED', store: item })}
                >
                  <Pin
                    background={getCategoryColor(item.businessCategory)}
                    borderColor="#FFFFFF"
                    glyphColor="#FFFFFF"
                    scale={0.92}
                  />
                </AdvancedMarker>
              ))}

              {selectedPin && (
                <InfoWindow
                  position={{ lat: selectedPin.store.lat, lng: selectedPin.store.lng }}
                  onCloseClick={() => setSelectedPin(null)}
                >
                  <div className="max-w-xs p-1 space-y-1.5 text-xs text-slate-800">
                    <div className="font-bold text-slate-900">{selectedPin.store.name}</div>
                    <div className="text-[11px] font-semibold text-blue-700">
                      {BUSINESS_CATEGORY_LABELS[selectedPin.store.businessCategory || 'PHARMA_WHOLESALE']}
                    </div>
                    <p className="text-slate-600">{selectedPin.store.address}</p>
                    {selectedPin.store.phone && (
                      <div className="font-mono text-slate-700">{selectedPin.store.phone}</div>
                    )}
                  </div>
                </InfoWindow>
              )}
            </GoogleMap>
          ) : (
            <div className="h-full flex items-center justify-center p-6 text-center text-xs text-slate-500">
              Google Maps API Key required to scan live wholesale agencies.
            </div>
          )}

          {/* Legend */}
          <div className="absolute bottom-3 left-3 rounded-lg border border-slate-200 bg-white/95 px-3 py-2 text-[11px] text-slate-700 shadow-sm flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-600 inline-block" /> Pharma
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-pink-600 inline-block" /> Cosmetic
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-green-600 inline-block" /> Ayurvedic
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-teal-600 inline-block" /> Saved
            </span>
          </div>
        </div>

        {/* Agency List Panel */}
        <div className="xl:col-span-6 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setActiveListTab('discovered')}
                className={`px-3 py-1.5 rounded-md cursor-pointer ${
                  activeListTab === 'discovered' ? 'bg-white text-blue-800 shadow-xs' : 'text-slate-600'
                }`}
              >
                Google Maps ({filteredDiscovered.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveListTab('saved')}
                className={`px-3 py-1.5 rounded-md cursor-pointer ${
                  activeListTab === 'saved' ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600'
                }`}
              >
                {t('savedInWorkspace')} ({savedWholesaleAgencies.length})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {permissions.canExportData && (filteredDiscovered.length > 0 || savedWholesaleAgencies.length > 0) && (
                <button
                  type="button"
                  onClick={() => void handleDownloadExcel()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Download className="w-3 h-3 text-emerald-700" />
                  Excel (
                  {activeListTab === 'discovered' && filteredDiscovered.length > 0
                    ? filteredDiscovered.length
                    : savedWholesaleAgencies.length || filteredDiscovered.length}
                  )
                </button>
              )}

              {activeListTab === 'discovered' &&
                permissions.canAddMedical &&
                filteredDiscovered.length > 0 && (
                  <button
                    type="button"
                    disabled={savingAll}
                    onClick={() => void handleSaveAllDiscovered()}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    {savingAll ? 'Saving…' : `${t('saveAllToWorkspace')} (${filteredDiscovered.length})`}
                  </button>
                )}
            </div>
          </div>

          <div className="max-h-[500px] overflow-y-auto divide-y divide-slate-100">
            {activeListTab === 'discovered' ? (
              filteredDiscovered.length === 0 ? (
                <div className="p-8 text-center space-y-3">
                  <Building2 className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    {lang === 'gu'
                      ? 'કોઈપણ રાજ્ય, જિલ્લો કે મુખ્ય શહેર પસંદ કરીને "હોલસેલ એજન્સી શોધો" બટન દબાવો એટલે ફાર્મા, કોસ્મેટિક અને આયુર્વેદિક હોલસેલરોની અસલી યાદી આવશે.'
                      : 'Select any State, District, or City Hub above and click "Find Wholesale Agencies" to load verified Pharma, Cosmetic & Ayurvedic wholesale distributors directly from Google Maps.'}
                  </p>
                  <button
                    type="button"
                    disabled={scanning || !mapsApiKey}
                    onClick={() => void runLiveWholesaleScan()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {scanning ? t('scanningArea') : t('scanWholesaleBtn')}
                  </button>
                </div>
              ) : (
                filteredDiscovered.map((item) => {
                  const isDup = Boolean(
                    findDuplicateMedical(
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
                  );
                  return (
                    <div key={item.placeId} className="p-4 space-y-2 hover:bg-slate-50/70">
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
                          className="text-left text-sm font-bold text-slate-900 hover:text-blue-700 cursor-pointer"
                        >
                          {item.name}
                        </button>
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap shrink-0 ${getCategoryBadgeStyle(
                            item.businessCategory
                          )}`}
                        >
                          {BUSINESS_CATEGORY_LABELS[item.businessCategory || 'PHARMA_WHOLESALE'].replace(' Agency', '')}
                        </span>
                      </div>

                      <p className="text-xs text-slate-600">{item.address}</p>

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                        <span className="font-mono text-slate-700">
                          {item.phone || 'Phone via Google Maps'}
                        </span>
                        {item.pincode && <span className="font-mono">PIN {item.pincode}</span>}
                        {typeof item.rating === 'number' && (
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                            {item.rating} ({item.userRatingCount || 0})
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {item.phone && (
                          <a
                            href={formatTelLink(item.phone)}
                            className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                          >
                            <Phone className="w-3 h-3" /> {t('call')}
                          </a>
                        )}
                        <a
                          href={
                            item.mapsUri ||
                            buildGoogleMapsDirectionsUrl(item.lat, item.lng, item.placeId, item.name)
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700"
                        >
                          <Navigation className="w-3 h-3 text-blue-600" /> {t('navigate')}
                        </a>
                        {isDup ? (
                          <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" /> {t('alreadySaved')}
                          </span>
                        ) : (
                          permissions.canAddMedical && (
                            <button
                              type="button"
                              disabled={savingId === item.placeId}
                              onClick={() => void handleSaveOne(item)}
                              className="ml-auto inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              {savingId === item.placeId ? 'Saving…' : t('saveToWorkspace')}
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  );
                })
              )
            ) : savedWholesaleAgencies.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No wholesale agencies saved in your workspace for this filter yet.
              </div>
            ) : (
              savedWholesaleAgencies.map((med) => (
                <div key={med.medicalId} className="p-4 space-y-2 hover:bg-slate-50/70">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectMedical(med)}
                      className="text-left text-sm font-bold text-slate-900 hover:text-teal-700 cursor-pointer"
                    >
                      {med.name}
                    </button>
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap shrink-0 ${getCategoryBadgeStyle(
                        med.businessCategory
                      )}`}
                    >
                      {BUSINESS_CATEGORY_LABELS[med.businessCategory || 'PHARMA_WHOLESALE'].replace(' Agency', '')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">{med.address}</p>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    <span className="font-mono text-slate-700">{med.phone}</span>
                    <span>· {med.city}, {med.district}, {med.state}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <a
                      href={formatTelLink(med.phone)}
                      className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                    >
                      <Phone className="w-3 h-3" /> {t('call')}
                    </a>
                    <a
                      href={formatWhatsAppLink(med.whatsapp || med.phone, med.name)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-700"
                    >
                      <MessageCircle className="w-3 h-3" /> WhatsApp
                    </a>
                    <a
                      href={
                        med.mapsLink ||
                        buildGoogleMapsDirectionsUrl(med.lat, med.lng, med.placeId, med.name)
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700"
                    >
                      <Navigation className="w-3 h-3 text-blue-600" /> {t('navigate')}
                    </a>
                    <button
                      type="button"
                      onClick={() => onSelectMedical(med)}
                      className="ml-auto inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 cursor-pointer"
                    >
                      <ExternalLink className="w-3 h-3" /> {t('profile')}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
