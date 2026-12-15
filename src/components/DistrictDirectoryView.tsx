import React, { useEffect, useMemo, useState } from 'react';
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
  Building2,
  CheckCircle2,
  ChevronRight,
  Download,
  Hash,
  Loader2,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';
import { BusinessCategory, DiscoveredPharmacy, MedicalStore } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  INDIA_STATES_AND_DISTRICTS,
  getDistrictsForState,
  getStateCenter,
} from '../data/indiaLocations';
import {
  ALL_DISTRICT_HIERARCHIES,
  getDistrictCenter,
  getStateGeoSummary,
  getTalukasForDistrict,
} from '../data/indiaGeoHierarchy';
import {
  buildGoogleMapsDirectionsUrl,
  downloadDiscoveredExcelCsv,
  downloadMedicalsExcelCsv,
  downloadPincodeDirectoryCsv,
  findDuplicateMedical,
  formatTelLink,
  formatWhatsAppLink,
  normalizePhone,
} from '../lib/geo';
import {
  districtsMatch,
  filterRetailMedicalsOnly,
  matchIndianStateName,
  resolveIndianAreaZeroQuota,
  resolvePlaceLocationAndBounds,
  scanAreaPharmaciesDeep,
  ScanProgressInfo,
  triggerQuotaEventIfNeeded,
} from '../lib/placesHelpers';
import { formatFirestoreErrorMessage } from '../lib/firebase';
import { FreeIndiaMap, FreeMapMarker } from './FreeIndiaMap';
import { InteractiveMapFrame } from './InteractiveMapFrame';

interface DistrictDirectoryViewProps {
  onSelectMedical: (med: MedicalStore) => void;
  onOpenAddMedical?: (prefill?: Partial<MedicalStore>) => void;
}

type DirectoryMode = 'hierarchy' | 'pincode';

type MapSelected =
  | { kind: 'SAVED'; store: MedicalStore }
  | { kind: 'DISCOVERED'; store: DiscoveredPharmacy };

export const DistrictDirectoryView: React.FC<DistrictDirectoryViewProps> = ({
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

  const map = useMap('district-explorer-map');
  const placesLib = useMapsLibrary('places');

  const [mode, setMode] = useState<DirectoryMode>('hierarchy');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedState, setSelectedState] = useState<string>('Gujarat');
  const [selectedDistrict, setSelectedDistrict] = useState<string | null>(null);
  const [selectedTaluka, setSelectedTaluka] = useState<string | null>(null);
  const [selectedVillage, setSelectedVillage] = useState<string | null>(null);
  const [selectedPincode, setSelectedPincode] = useState<string | null>(null);

  const [apiPincodes, setApiPincodes] = useState<
    Array<{ pincode: string; state: string; district: string; taluka: string; areas: string[] }>
  >([]);
  const [totalApiPincodes, setTotalApiPincodes] = useState(0);
  const [loadingPincodes, setLoadingPincodes] = useState(false);
  const [pincodeApiError, setPincodeApiError] = useState<string | null>(null);

  const [discovered, setDiscovered] = useState<DiscoveredPharmacy[]>([]);
  const [liveCountByPincode, setLiveCountByPincode] = useState<Record<string, number>>({});
  const [liveCacheByPin, setLiveCacheByPin] = useState<Record<string, DiscoveredPharmacy[]>>({});
  const [liveCountByArea, setLiveCountByArea] = useState<Record<string, number>>({});
  const [batchScanningPins, setBatchScanningPins] = useState(false);
  const batchCancelRef = React.useRef(false);

  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgressInfo | null>(null);
  const scanSignalRef = React.useRef<{ cancelled: boolean } | null>(null);
  const [savingAll, setSavingAll] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [savingPlaceId, setSavingPlaceId] = useState<string | null>(null);
  const [mapSelected, setMapSelected] = useState<MapSelected | null>(null);
  const [customExploreCenter, setCustomExploreCenter] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [activeListTab, setActiveListTab] = useState<'saved' | 'discovered'>('saved');

  const retailActiveMedicals = useMemo(
    () => activeMedicals.filter((m) => (m.businessCategory || 'RETAIL_MEDICAL') === 'RETAIL_MEDICAL'),
    [activeMedicals]
  );

  const stateDistrictOptions = useMemo(
    () => (selectedState ? getDistrictsForState(selectedState) : []),
    [selectedState]
  );

  // Fetch All-India State & District-wise PIN codes from server database (+ live India Post fallback)
  useEffect(() => {
    if (mode !== 'pincode') return;
    let cancelled = false;
    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      setLoadingPincodes(true);
      setPincodeApiError(null);
      try {
        const token = firebaseUser ? await firebaseUser.getIdToken().catch(() => undefined) : undefined;
        const params = new URLSearchParams();
        const qClean = searchQuery.trim();
        const qIsExactPin = /^\d{6}$/.test(qClean);
        if (!qIsExactPin) {
          if (selectedState) params.set('state', selectedState);
          if (selectedDistrict) params.set('district', selectedDistrict);
        }
        if (qClean) params.set('q', qClean);
        params.set('limit', '2500');

        const res = await fetch(`/api/pincodes/search?${params.toString()}`, {
          ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
          signal: controller.signal,
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || 'Unable to load PIN codes');
        }
        if (!cancelled) {
          setApiPincodes(Array.isArray(data.items) ? data.items : []);
          setTotalApiPincodes(typeof data.totalUniquePincodes === 'number' ? data.totalUniquePincodes : 0);
        }
      } catch (err: any) {
        if (!cancelled && err?.name !== 'AbortError') {
          setPincodeApiError(err?.message || 'Unable to load all-India PIN codes');
        }
      } finally {
        if (!cancelled) {
          setLoadingPincodes(false);
        }
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [mode, firebaseUser, selectedState, selectedDistrict, searchQuery]);

  // Helper matching with taluka/village fallback to city/address
  const matchesTaluka = (m: MedicalStore, talukaName: string) => {
    const tLow = talukaName.toLowerCase();
    if (m.taluka && m.taluka.toLowerCase() === tLow) return true;
    return (
      m.city.toLowerCase().includes(tLow) ||
      m.address.toLowerCase().includes(tLow)
    );
  };

  const matchesVillage = (m: MedicalStore, villageName: string) => {
    const vLow = villageName.toLowerCase();
    if (m.village && m.village.toLowerCase() === vLow) return true;
    return (
      m.city.toLowerCase() === vLow ||
      m.address.toLowerCase().includes(vLow)
    );
  };

  // State-level aggregate summaries (Retail Medicals only)
  const stateEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return INDIA_STATES_AND_DISTRICTS.map((st) => {
      const geo = getStateGeoSummary(st.state);
      const savedInState = retailActiveMedicals.filter(
        (m) => m.state.toLowerCase() === st.state.toLowerCase()
      );
      return {
        ...st,
        districtCount: st.districts.length,
        talukaCount: geo.talukaCount,
        villageCount: geo.villageCount,
        pincodeCount: new Set([
          ...geo.pincodes,
          ...savedInState.map((m) => m.pincode).filter(Boolean),
        ]).size,
        medicalCount: savedInState.length,
      };
    }).filter((st) => {
      if (!q || selectedState) return true;
      return (
        st.state.toLowerCase().includes(q) ||
        st.districts.some((d) => d.toLowerCase().includes(q))
      );
    });
  }, [retailActiveMedicals, searchQuery, selectedState]);

  const currentStateSummary = useMemo(() => {
    if (!selectedState) return null;
    return stateEntries.find((s) => s.state.toLowerCase() === selectedState.toLowerCase()) || null;
  }, [selectedState, stateEntries]);

  // Districts for selected state (Retail Medicals only)
  const districtsForState = useMemo(() => {
    if (!selectedState) return [];
    const entry = INDIA_STATES_AND_DISTRICTS.find(
      (s) => s.state.toLowerCase() === selectedState.toLowerCase()
    );
    const base = entry?.districts || [];
    const extra = retailActiveMedicals
      .filter(
        (m) =>
          m.state.toLowerCase() === selectedState.toLowerCase() &&
          m.district &&
          !base.some((b) => districtsMatch(b, m.district))
      )
      .map((m) => m.district);
    const merged = Array.from(new Set([...base, ...extra])).filter(Boolean);
    const q = searchQuery.trim().toLowerCase();

    return merged
      .map((distName) => {
        const talukas = getTalukasForDistrict(selectedState, distName);
        const villageCount = talukas.reduce((sum, x) => sum + (x.villageCount || x.villages.length), 0);
        const savedInDistrict = retailActiveMedicals.filter(
          (m) =>
            m.state.toLowerCase() === selectedState.toLowerCase() &&
            districtsMatch(m.district, distName)
        );
        const pinCount = new Set([
          ...talukas.flatMap((x) => x.pincodes),
          ...savedInDistrict.map((m) => m.pincode).filter(Boolean),
        ]).size;

        return {
          name: distName,
          talukaCount: talukas.length,
          villageCount,
          pincodeCount: pinCount,
          medicalCount: savedInDistrict.length,
        };
      })
      .filter((d) => !q || selectedDistrict || d.name.toLowerCase().includes(q));
  }, [selectedState, selectedDistrict, retailActiveMedicals, searchQuery]);

  // Talukas for selected district (Retail Medicals only)
  const talukasForDistrict = useMemo(() => {
    if (!selectedState || !selectedDistrict) return [];
    const base = getTalukasForDistrict(selectedState, selectedDistrict);
    const districtStores = retailActiveMedicals.filter(
      (m) =>
        m.state.toLowerCase() === selectedState.toLowerCase() &&
        districtsMatch(m.district, selectedDistrict)
    );

    const extraTalukas = districtStores
      .map((m) => m.taluka?.trim())
      .filter((x): x is string => Boolean(x))
      .filter((tName) => !base.some((b) => b.taluka.toLowerCase() === tName.toLowerCase()));

    const all = [
      ...base,
      ...extraTalukas.map((tName) => ({
        taluka: tName,
        villageCount: 0,
        villages: [] as string[],
        pincodes: [] as string[],
        center: getDistrictCenter(selectedState, selectedDistrict),
      })),
    ];

    const q = searchQuery.trim().toLowerCase();
    return all
      .map((tal) => {
        const matchingStores = districtStores.filter((m) => matchesTaluka(m, tal.taluka));
        const villageNames = Array.from(
          new Set([
            ...tal.villages,
            ...matchingStores.map((m) => m.village || m.city).filter(Boolean),
          ])
        );
        return {
          ...tal,
          effectiveVillageCount: tal.villageCount || villageNames.length,
          mergedVillages: villageNames,
          medicalCount: matchingStores.length,
        };
      })
      .filter(
        (tal) =>
          !q ||
          selectedTaluka ||
          tal.taluka.toLowerCase().includes(q) ||
          tal.mergedVillages.some((v) => v.toLowerCase().includes(q)) ||
          tal.pincodes.some((p) => p.includes(q))
      );
  }, [selectedState, selectedDistrict, selectedTaluka, retailActiveMedicals, searchQuery]);

  // Villages for selected taluka (Retail Medicals only)
  const villagesForTaluka = useMemo(() => {
    if (!selectedState || !selectedDistrict || !selectedTaluka) return [];
    const talObj = talukasForDistrict.find(
      (tItem) => tItem.taluka.toLowerCase() === selectedTaluka.toLowerCase()
    );
    const names = talObj?.mergedVillages || [];
    const districtStores = retailActiveMedicals.filter(
      (m) =>
        m.state.toLowerCase() === selectedState.toLowerCase() &&
        districtsMatch(m.district, selectedDistrict)
    );

    return names.map((vName) => ({
      name: vName,
      medicalCount: districtStores.filter((m) => matchesVillage(m, vName)).length,
    }));
  }, [selectedState, selectedDistrict, selectedTaluka, talukasForDistrict, retailActiveMedicals]);

  // Pincode directory for selected state / district (All-India API + Hierarchy + Workspace Retail Medicals)
  const pincodeRows = useMemo(() => {
    const mapPin: Record<
      string,
      {
        pincode: string;
        state: string;
        district: string;
        taluka: string;
        areas: string[];
        medicalCount: number;
      }
    > = {};

    const qClean = searchQuery.trim();
    const qIsPin = /^\d{6}$/.test(qClean);

    for (const item of apiPincodes) {
      if (!qIsPin) {
        if (selectedState && item.state.toLowerCase() !== selectedState.toLowerCase()) continue;
        if (selectedDistrict && !districtsMatch(item.district, selectedDistrict)) continue;
      }
      if (!mapPin[item.pincode]) {
        mapPin[item.pincode] = {
          pincode: item.pincode,
          state: item.state,
          district: item.district,
          taluka: item.taluka || item.district,
          areas: Array.isArray(item.areas) ? item.areas : [],
          medicalCount: 0,
        };
      } else if (Array.isArray(item.areas) && item.areas.length > 0) {
        mapPin[item.pincode].areas = Array.from(
          new Set([...mapPin[item.pincode].areas, ...item.areas])
        ).slice(0, 8);
      }
    }

    const hierarchies = selectedState
      ? ALL_DISTRICT_HIERARCHIES.filter((d) => d.state.toLowerCase() === selectedState.toLowerCase())
      : ALL_DISTRICT_HIERARCHIES;

    for (const dist of hierarchies) {
      if (selectedDistrict && !districtsMatch(dist.district, selectedDistrict)) continue;
      for (const tal of dist.talukas) {
        if (selectedTaluka && tal.taluka.toLowerCase() !== selectedTaluka.toLowerCase()) continue;
        for (const pin of tal.pincodes) {
          if (!mapPin[pin]) {
            mapPin[pin] = {
              pincode: pin,
              state: dist.state,
              district: dist.district,
              taluka: tal.taluka,
              areas: tal.villages.slice(0, 4),
              medicalCount: 0,
            };
          } else if (mapPin[pin].areas.length === 0 && tal.villages.length > 0) {
            mapPin[pin].areas = tal.villages.slice(0, 4);
          }
        }
      }
    }

    for (const m of retailActiveMedicals) {
      if (selectedState && m.state.toLowerCase() !== selectedState.toLowerCase()) continue;
      if (selectedDistrict && !districtsMatch(m.district, selectedDistrict)) continue;
      const pin = (m.pincode || '').trim();
      if (!pin) continue;
      if (!mapPin[pin]) {
        mapPin[pin] = {
          pincode: pin,
          state: m.state,
          district: m.district,
          taluka: m.taluka || m.city,
          areas: m.village ? [m.village] : m.city ? [m.city] : [],
          medicalCount: 0,
        };
      }
      mapPin[pin].medicalCount += 1;
    }

    const q = searchQuery.trim().toLowerCase();
    return Object.values(mapPin)
      .filter((row) => {
        if (!q) return true;
        return (
          row.pincode.includes(q) ||
          row.district.toLowerCase().includes(q) ||
          row.taluka.toLowerCase().includes(q) ||
          row.state.toLowerCase().includes(q) ||
          row.areas.some((a) => a.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        if (b.medicalCount !== a.medicalCount) return b.medicalCount - a.medicalCount;
        const aLive = liveCountByPincode[a.pincode] ?? -1;
        const bLive = liveCountByPincode[b.pincode] ?? -1;
        if (bLive !== aLive) return bLive - aLive;
        return a.pincode.localeCompare(b.pincode);
      });
  }, [
    apiPincodes,
    selectedState,
    selectedDistrict,
    selectedTaluka,
    retailActiveMedicals,
    searchQuery,
    liveCountByPincode,
  ]);

  // Saved Retail Medical Stores strictly matching current drilldown / pincode selection
  const scopedSavedStores = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return retailActiveMedicals.filter((m) => {
      if (selectedState && m.state.toLowerCase() !== selectedState.toLowerCase()) return false;
      if (selectedDistrict && !districtsMatch(m.district, selectedDistrict)) return false;
      if (selectedTaluka && !matchesTaluka(m, selectedTaluka)) return false;
      if (selectedVillage && !matchesVillage(m, selectedVillage)) return false;
      if (selectedPincode && (m.pincode || '').trim() !== selectedPincode) return false;
      if (q && !selectedPincode && !selectedVillage) {
        const hay = `${m.name} ${m.address} ${m.phone} ${m.city} ${m.taluka || ''} ${m.village || ''} ${m.pincode || ''} ${m.district} ${m.state}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [retailActiveMedicals, selectedState, selectedDistrict, selectedTaluka, selectedVillage, selectedPincode, searchQuery]);

  // Synchronized Map Focus Center & Zoom
  const targetMapView = useMemo(() => {
    if (scopedSavedStores.length > 0) {
      const first = scopedSavedStores[0];
      return {
        center: { lat: first.lat, lng: first.lng },
        zoom: selectedVillage || selectedPincode ? 13 : selectedTaluka ? 11 : selectedDistrict ? 10 : 7,
      };
    }
    if (selectedPincode && discovered.length > 0) {
      const firstLive = discovered[0];
      return {
        center: { lat: firstLive.lat, lng: firstLive.lng },
        zoom: 13,
      };
    }
    if (selectedState && selectedDistrict && selectedTaluka) {
      const talObj = talukasForDistrict.find(
        (tItem) => tItem.taluka.toLowerCase() === selectedTaluka.toLowerCase()
      );
      if (talObj?.center) {
        return { center: talObj.center, zoom: selectedVillage ? 13 : 11 };
      }
    }
    if (selectedState && selectedDistrict) {
      return { center: getDistrictCenter(selectedState, selectedDistrict), zoom: 10 };
    }
    if (selectedState) {
      return { center: getStateCenter(selectedState), zoom: 7 };
    }
    return { center: { lat: 22.5937, lng: 78.9629 }, zoom: 5 };
  }, [scopedSavedStores, discovered, selectedState, selectedDistrict, selectedTaluka, selectedVillage, selectedPincode, talukasForDistrict]);

  useEffect(() => {
    setCustomExploreCenter(null);
  }, [selectedState, selectedDistrict, selectedTaluka, selectedVillage, selectedPincode]);

  useEffect(() => {
    if (!map) return;
    map.panTo(targetMapView.center);
    map.setZoom(targetMapView.zoom);
  }, [map, targetMapView]);

  const freeDirectoryMarkers = useMemo<FreeMapMarker[]>(() => {
    const savedMarkers: FreeMapMarker[] = scopedSavedStores.map((store) => ({
      id: `saved_${store.medicalId}`,
      lat: store.lat,
      lng: store.lng,
      title: store.name,
      color: '#0D9488',
      subtitle: 'Saved Medical',
      address: store.address,
      phone: store.phone,
      directionsUrl:
        store.mapsLink ||
        buildGoogleMapsDirectionsUrl(store.lat, store.lng, store.placeId, store.name),
      zIndexOffset: 250,
    }));

    const liveMarkers: FreeMapMarker[] = discovered.map((p) => ({
      id: `exp_${p.placeId}`,
      lat: p.lat,
      lng: p.lng,
      title: p.name,
      color: '#2563EB',
      subtitle: p.pincode ? `Live · PIN ${p.pincode}` : 'Live Map Store',
      address: p.address,
      phone: p.phone,
      directionsUrl:
        p.mapsUri || buildGoogleMapsDirectionsUrl(p.lat, p.lng, p.placeId, p.name),
      zIndexOffset: 150,
    }));

    return [...savedMarkers, ...liveMarkers];
  }, [scopedSavedStores, discovered]);

  const handleStopAreaScan = () => {
    if (scanSignalRef.current) scanSignalRef.current.cancelled = true;
    setScanning(false);
    setScanProgress(null);
  };

  // Live adaptive deep scan (Google Places with automatic OpenStreetMap fallback) for State / District / Taluka / City / Village / Pincode
  const handleScanAreaPharmacies = async (opts?: {
    pincode?: string;
    district?: string;
    state?: string;
    taluka?: string;
    village?: string;
    cityQuery?: string;
    silent?: boolean;
    lightweight?: boolean;
    deepMode?: boolean;
  }) => {

    let signal: { cancelled: boolean } | undefined;
    if (!opts?.silent) {
      if (scanSignalRef.current) scanSignalRef.current.cancelled = true;
      signal = { cancelled: false };
      scanSignalRef.current = signal;
      setScanning(true);
      setScanProgress(null);
      setScanNotice(null);
    }

    try {
      const rawQuery = searchQuery.trim();
      const queryIsPin = /^\d{6}$/.test(rawQuery);
      const activePin = opts?.pincode ?? selectedPincode ?? (queryIsPin ? rawQuery : undefined);
      let activeState = opts?.state ?? selectedState;
      let activeDistrict = opts?.district ?? selectedDistrict;
      const activeTaluka = opts?.taluka ?? selectedTaluka;
      const activeVillage = opts?.village ?? selectedVillage;
      const activeCity =
        opts?.cityQuery ??
        (!activePin && !activeVillage && !queryIsPin && rawQuery ? rawQuery : undefined);

      const talObj =
        activeTaluka && activeState && activeDistrict
          ? getTalukasForDistrict(activeState, activeDistrict).find(
              (x) => x.taluka.toLowerCase() === activeTaluka.toLowerCase()
            )
          : undefined;

      const talukaSubAreas = talObj
        ? [...talObj.villages, ...talObj.pincodes]
        : undefined;

      let biasCenter =
        talObj?.center ||
        (activeState && activeDistrict
          ? getDistrictCenter(activeState, activeDistrict)
          : activeState
            ? getStateCenter(activeState)
            : targetMapView.center);

      if (!talObj && (activePin || activeCity)) {
        const lookupKey = activePin || activeCity || '';
        const idToken = firebaseUser ? await firebaseUser.getIdToken().catch(() => undefined) : undefined;
        let resolvedGeo = await resolveIndianAreaZeroQuota(lookupKey, idToken);
        if (!resolvedGeo?.center && !opts?.silent) {
          const fallbackGeo = await resolvePlaceLocationAndBounds(
            placesLib,
            activePin ? `${activePin}, India` : `${lookupKey}, India`,
            true
          );
          if (fallbackGeo?.center) {
            resolvedGeo = { label: fallbackGeo.label, center: fallbackGeo.center };
          }
        }
        if (resolvedGeo?.center) {
          biasCenter = resolvedGeo.center;
        }
        if (resolvedGeo?.state) {
          const matchedState = matchIndianStateName(resolvedGeo.state);
          if (matchedState && matchedState.toLowerCase() !== activeState.toLowerCase()) {
            activeState = matchedState;
            activeDistrict = resolvedGeo.district || '';
            if (!opts?.silent) {
              setSelectedState(matchedState);
              setSelectedDistrict(resolvedGeo.district || null);
              setSelectedTaluka(null);
              setSelectedVillage(null);
            }
          } else if (resolvedGeo.district && !activeDistrict) {
            activeDistrict = resolvedGeo.district;
          }
        } else if (activePin && !opts?.state) {
          // Avoid polluting an unresolved cross-state PIN search with an unrelated default Gujarat filter
          activeState = '';
          activeDistrict = '';
        }
      }

      const parts = activePin
        ? [activePin, activeDistrict, activeState, 'India'].filter(Boolean)
        : [
            activeCity,
            activeVillage,
            activeTaluka ? `${activeTaluka} Taluka` : undefined,
            activeDistrict,
            activeState,
            'India',
          ].filter(Boolean);

      const modeKind = activePin
        ? 'PINCODE'
        : activeTaluka && !activeVillage
          ? 'TALUKA'
          : activeCity
            ? 'CITY'
            : activeDistrict
              ? 'DISTRICT'
              : 'GENERAL';

      const rawMapped = await scanAreaPharmaciesDeep(placesLib, {
        textScope: parts.join(', '),
        center: biasCenter,
        radiusMeters: activePin || activeVillage ? 10000 : activeTaluka ? 25000 : 35000,
        subAreas: !activeVillage && !activePin ? talukaSubAreas : undefined,
        pincodeFilter: activePin,
        mode: modeKind,
        lightweight: opts?.lightweight,
        deepMode: opts?.deepMode,
        onProgress: !opts?.silent
          ? (info) => {
              if (!signal?.cancelled) {
                const retailItems = filterRetailMedicalsOnly(info.items);
                setScanProgress({ ...info, uniqueFound: retailItems.length, items: retailItems });
                setDiscovered(retailItems);
                setActiveListTab('discovered');
              }
            }
          : undefined,
        signal,
      });

      const mapped = filterRetailMedicalsOnly(rawMapped);

      if (signal?.cancelled) return mapped;

      if (activePin) {
        setLiveCountByPincode((prev) => ({ ...prev, [activePin]: mapped.length }));
        setLiveCacheByPin((prev) => ({ ...prev, [activePin]: mapped }));
      }

      const extraPinCounts: Record<string, number> = {};
      for (const item of mapped) {
        if (item.pincode) {
          extraPinCounts[item.pincode] = (extraPinCounts[item.pincode] || 0) + 1;
        }
      }
      if (Object.keys(extraPinCounts).length > 0) {
        setLiveCountByPincode((prev) => {
          const next = { ...prev };
          for (const [pinKey, cnt] of Object.entries(extraPinCounts)) {
            if (next[pinKey] === undefined || cnt > next[pinKey]) {
              next[pinKey] = cnt;
            }
          }
          return next;
        });
      }

      const areaKey = [activeState, activeDistrict, activeTaluka, activeVillage].filter(Boolean).join('::');
      if (areaKey) {
        setLiveCountByArea((prev) => ({ ...prev, [areaKey]: mapped.length }));
      }

      if (!opts?.silent) {
        setDiscovered(mapped);
        setActiveListTab('discovered');
        if (mapped.length === 0) {
          setScanNotice(
            'No pharmacies found for this selection. Try widening to District or searching another City/Pincode.'
          );
        } else if (map && mapped[0]) {
          map.panTo({ lat: mapped[0].lat, lng: mapped[0].lng });
          map.setZoom(12);
        }
      }
      return mapped;
    } catch (err) {
      if (!signal?.cancelled && !triggerQuotaEventIfNeeded(err) && !opts?.silent) {
        setScanNotice('Unable to fetch live pharmacies right now. Please try again.');
      }
      return [] as DiscoveredPharmacy[];
    } finally {
      if (!opts?.silent && scanSignalRef.current === signal) {
        setScanning(false);
        setScanProgress(null);
      }
    }
  };

  const handleBatchCountPincodes = async () => {
    if (batchScanningPins) {
      batchCancelRef.current = true;
      return;
    }
    const candidates = pincodeRows
      .filter((r) => liveCountByPincode[r.pincode] === undefined)
      .slice(0, 5);
    if (candidates.length === 0) {
      setScanNotice('Visible pincodes are already counted.');
      return;
    }
    batchCancelRef.current = false;
    setBatchScanningPins(true);
    setScanNotice(null);
    let counted = 0;
    for (const row of candidates) {
      if (batchCancelRef.current) break;
      await handleScanAreaPharmacies({
        pincode: row.pincode,
        district: row.district,
        state: row.state,
        silent: true,
        lightweight: true,
      });
      counted++;
      if (!batchCancelRef.current && counted < candidates.length) {
        await new Promise((resolve) => setTimeout(resolve, placesLib ? 350 : 600));
      }
    }
    setBatchScanningPins(false);
    setScanNotice(`Counted medical stores in ${counted} pincodes.`);
  };

  const handleSaveDiscoveredStore = async (store: DiscoveredPharmacy) => {
    if (!permissions.canAddMedical) return;
    setSavingPlaceId(store.placeId);
    setScanNotice(null);
    try {
      await addMedical({
        name: store.name,
        phone: store.phone || 'Not listed',
        address: store.address,
        state: store.state || selectedState || 'India',
        district: store.district || selectedDistrict || store.city || 'District',
        taluka: selectedTaluka || '',
        village: selectedVillage || store.city || '',
        city: store.city || selectedVillage || selectedDistrict || 'City',
        pincode: store.pincode || selectedPincode || '',
        mapsLink: store.mapsUri || buildGoogleMapsDirectionsUrl(store.lat, store.lng, store.placeId, store.name),
        placeId: store.placeId,
        lat: store.lat,
        lng: store.lng,
        source: 'NEARBY_SEARCH',
      });
      setScanNotice(`Saved "${store.name}" to your private workspace.`);
    } catch (err: any) {
      setScanNotice(formatFirestoreErrorMessage(err) || 'Unable to save store.');
    } finally {
      setSavingPlaceId(null);
    }
  };

  const handleSaveAllDiscovered = async (): Promise<number> => {
    if (!permissions.canAddMedical || discovered.length === 0) return 0;
    setSavingAll(true);
    setScanNotice(null);
    try {
      const rows = discovered.map((store) => ({
        name: store.name,
        phone: store.phone || 'Not listed',
        address: store.address,
        state: store.state || selectedState || 'India',
        district: store.district || selectedDistrict || store.city || 'District',
        taluka: selectedTaluka || '',
        village: selectedVillage || store.city || '',
        city: store.city || selectedVillage || selectedDistrict || 'City',
        pincode: store.pincode || selectedPincode || '',
        placeId: store.placeId,
        lat: store.lat,
        lng: store.lng,
        mapsLink: store.mapsUri || buildGoogleMapsDirectionsUrl(store.lat, store.lng, store.placeId, store.name),
        source: 'NEARBY_SEARCH' as const,
        businessCategory: (store.businessCategory || 'RETAIL_MEDICAL') as BusinessCategory,
      }));
      const res = await importMedicalsBatch(rows, 'CSV');
      setScanNotice(
        lang === 'gu'
          ? `${res.imported} મેડિકલ તમારા વર્કસ્પેસમાં સેવ થઈ ગયા (${res.skippedDuplicates} પહેલેથી હતા). હવે Excel ડાઉનલોડ કરી શકો છો.`
          : `Saved ${res.imported} medical stores to your workspace (${res.skippedDuplicates} already saved).`
      );
      setActiveListTab('saved');
      return res.imported;
    } catch (err: any) {
      setScanNotice(formatFirestoreErrorMessage(err) || 'Unable to save discovered stores.');
      return 0;
    } finally {
      setSavingAll(false);
    }
  };

  const handleDownloadPincodesExcel = async () => {
    if (!permissions.canExportData || pincodeRows.length === 0) return;
    const scopeSlug = [selectedState, selectedDistrict].filter(Boolean).join('_') || 'all_india';
    downloadPincodeDirectoryCsv(
      pincodeRows.map((row) => ({
        pincode: row.pincode,
        state: row.state,
        district: row.district,
        taluka: row.taluka,
        areas: row.areas,
        savedMedicalCount: row.medicalCount,
        liveMedicalCount: liveCountByPincode[row.pincode],
      })),
      `medi_locator_pincodes_${scopeSlug}`
    );
    await recordExportLog('CSV', pincodeRows.length);
    setScanNotice(
      lang === 'gu'
        ? `${pincodeRows.length} પિનકોડ અને મેડિકલ સંખ્યાની Excel શીટ ડાઉનલોડ થઈ ગઈ.`
        : `Downloaded Excel (.csv) for ${pincodeRows.length} PIN codes with medical counts.`
    );
  };

  const mergedScopeForExport = useMemo(() => {
    const unsavedLive = discovered.filter(
      (store) =>
        !findDuplicateMedical(
          {
            name: store.name,
            phone: store.phone || '',
            placeId: store.placeId,
            lat: store.lat,
            lng: store.lng,
            city: store.city,
          },
          scopedSavedStores
        )
    );
    return { saved: scopedSavedStores, unsavedLive, total: scopedSavedStores.length + unsavedLive.length };
  }, [scopedSavedStores, discovered]);

  const handleDownloadScopeExcel = async () => {
    if (!permissions.canExportData) return;
    const scopeSlug = [selectedState, selectedDistrict, selectedTaluka, selectedVillage, selectedPincode]
      .filter(Boolean)
      .join('_') || 'all_india';

    if (mergedScopeForExport.total === 0) {
      setScanNotice(
        lang === 'gu'
          ? 'Excel ડાઉનલોડ કરવા માટે આ વિસ્તારમાં પહેલા મેડિકલ સ્કેન અથવા સેવ કરો.'
          : 'No medical stores in this area yet. Click Scan Map or add stores to download Excel.'
      );
      return;
    }

    if (mergedScopeForExport.unsavedLive.length === 0) {
      downloadMedicalsExcelCsv(mergedScopeForExport.saved, `medi_locator_${scopeSlug}`);
      await recordExportLog('CSV', mergedScopeForExport.saved.length);
      setScanNotice(
        lang === 'gu'
          ? `${mergedScopeForExport.saved.length} મેડિકલની Excel શીટ ડાઉનલોડ થઈ ગઈ.`
          : `Downloaded Excel (.csv) with ${mergedScopeForExport.saved.length} medical stores.`
      );
      return;
    }

    const combined: DiscoveredPharmacy[] = [
      ...mergedScopeForExport.saved.map((s) => ({
        placeId: s.placeId || s.medicalId,
        name: s.name,
        address: s.address,
        phone: s.phone,
        lat: s.lat,
        lng: s.lng,
        mapsUri: s.mapsLink,
        city: s.city,
        district: s.district,
        state: s.state,
        pincode: s.pincode,
        businessCategory: s.businessCategory,
      })),
      ...mergedScopeForExport.unsavedLive,
    ];
    downloadDiscoveredExcelCsv(combined, `medi_locator_${scopeSlug}`);
    await recordExportLog('CSV', combined.length);
    setScanNotice(
      lang === 'gu'
        ? `કુલ ${combined.length} મેડિકલ (Saved + Live) ની સંપૂર્ણ Excel શીટ ડાઉનલોડ થઈ ગઈ.`
        : `Downloaded complete Excel (.csv) with ${combined.length} medical stores (Saved + Live).`
    );
  };

  const handleDownloadAllIndiaRetailExcel = async () => {
    if (!permissions.canExportData || retailActiveMedicals.length === 0) return;
    downloadMedicalsExcelCsv(retailActiveMedicals, 'all_india_retail_medicals');
    await recordExportLog('CSV', retailActiveMedicals.length);
    setScanNotice(
      lang === 'gu'
        ? `સમગ્ર ભારતના ${retailActiveMedicals.length} સેવ મેડિકલની Excel શીટ ડાઉનલોડ થઈ ગઈ.`
        : `Downloaded All-India Retail Medicals Excel (.csv) with ${retailActiveMedicals.length} records.`
    );
  };

  const activeScopeLabel = useMemo(() => {
    const parts = [selectedState, selectedDistrict, selectedTaluka, selectedVillage, selectedPincode ? `PIN ${selectedPincode}` : null].filter(Boolean);
    return parts.length > 0 ? parts.join(' → ') : 'All India';
  }, [selectedState, selectedDistrict, selectedTaluka, selectedVillage, selectedPincode]);

  return (
    <div className="space-y-5">
      {/* Header & Mode Switcher */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{t('allIndiaTitle')}</h1>
          <p className="text-xs text-slate-500 mt-0.5">{t('allIndiaSub')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSelectedState('Gujarat');
              setSelectedDistrict(null);
              setSelectedTaluka(null);
              setSelectedVillage(null);
              setSelectedPincode(null);
              setDiscovered([]);
            }}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer border ${
              selectedState === 'Gujarat'
                ? 'border-teal-600 bg-teal-50 text-teal-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {lang === 'gu' ? 'ગુજરાત (૩૩ જિલ્લા / ૨૫૨ તાલુકા)' : 'Gujarat Focus (33 Dist · 252 Talukas)'}
          </button>

          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => {
                setMode('hierarchy');
                setSelectedPincode(null);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                mode === 'hierarchy' ? 'bg-teal-600 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('modeHierarchy')}
            </button>
            <button
              type="button"
              onClick={() => setMode('pincode')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                mode === 'pincode' ? 'bg-teal-600 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('modePincode')}
            </button>
          </div>
        </div>
      </div>

      {/* Search, State, District & Breadcrumb Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-4 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('searchPlaceholder')}
              className="w-full rounded-lg border border-slate-200 pl-9 pr-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={selectedState || ''}
              onChange={(e) => {
                setSelectedState(e.target.value);
                setSelectedDistrict(null);
                setSelectedTaluka(null);
                setSelectedVillage(null);
                setSelectedPincode(null);
                setDiscovered([]);
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800"
            >
              <option value="">All India (36 States &amp; UTs)</option>
              {INDIA_STATES_AND_DISTRICTS.map((st) => (
                <option key={st.code} value={st.state}>
                  {st.state} ({st.districts.length} {t('districtsLabel')})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              value={selectedDistrict || ''}
              disabled={!selectedState}
              onChange={(e) => {
                setSelectedDistrict(e.target.value || null);
                setSelectedTaluka(null);
                setSelectedVillage(null);
                setSelectedPincode(null);
                setDiscovered([]);
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 disabled:bg-slate-50 disabled:text-slate-400"
            >
              <option value="">{t('allDistrictsOption')}</option>
              {stateDistrictOptions.map((dist) => (
                <option key={dist} value={dist}>
                  {dist}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3 flex flex-wrap gap-2">
            {/^\d{6}$/.test(searchQuery.trim()) ? (
              <button
                type="button"
                disabled={scanning}
                onClick={() => {
                  const pin = searchQuery.trim();
                  setSelectedPincode(pin);
                  void handleScanAreaPharmacies({ pincode: pin });
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-60"
              >
                <Hash className="w-3.5 h-3.5" />
                {scanning ? t('scanningArea') : `Scan PIN ${searchQuery.trim()}`}
              </button>
            ) : (
              <button
                type="button"
                disabled={scanning}
                onClick={() => void handleScanAreaPharmacies()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-60"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {scanning ? t('scanningArea') : t('scanMapBtn')}
              </button>
            )}
            {permissions.canExportData && (
              <>
                <button
                  type="button"
                  onClick={() => void handleDownloadScopeExcel()}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  title={t('downloadExcel')}
                >
                  <Download className="w-3.5 h-3.5 text-emerald-700" />
                  <span className="hidden sm:inline">{selectedState ? `${selectedState} Excel` : 'Excel'}</span>
                </button>
                {selectedState && retailActiveMedicals.length > scopedSavedStores.length && (
                  <button
                    type="button"
                    onClick={() => void handleDownloadAllIndiaRetailExcel()}
                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                    title="Export All India saved retail medicals to Excel"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span className="hidden xl:inline">India ({retailActiveMedicals.length})</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Breadcrumbs */}
        <nav className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-slate-600 pt-1 border-t border-slate-100">
          <button
            type="button"
            onClick={() => {
              setSelectedState('');
              setSelectedDistrict(null);
              setSelectedTaluka(null);
              setSelectedVillage(null);
              setSelectedPincode(null);
              setDiscovered([]);
            }}
            className={`hover:text-teal-700 cursor-pointer ${!selectedState ? 'font-bold text-slate-900' : ''}`}
          >
            India ({retailActiveMedicals.length} {t('medicalsLabel')})
          </button>

          {selectedState && (
            <>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              <button
                type="button"
                onClick={() => {
                  setSelectedDistrict(null);
                  setSelectedTaluka(null);
                  setSelectedVillage(null);
                  setSelectedPincode(null);
                  setDiscovered([]);
                }}
                className={`hover:text-teal-700 cursor-pointer ${
                  !selectedDistrict && !selectedPincode ? 'font-bold text-teal-800' : ''
                }`}
              >
                {selectedState}
              </button>
            </>
          )}

          {selectedDistrict && (
            <>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              <button
                type="button"
                onClick={() => {
                  setSelectedTaluka(null);
                  setSelectedVillage(null);
                  setSelectedPincode(null);
                  setDiscovered([]);
                }}
                className={`hover:text-teal-700 cursor-pointer ${
                  !selectedTaluka && !selectedPincode ? 'font-bold text-teal-800' : ''
                }`}
              >
                {selectedDistrict}
              </button>
            </>
          )}

          {selectedTaluka && (
            <>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              <button
                type="button"
                onClick={() => {
                  setSelectedVillage(null);
                  setSelectedPincode(null);
                }}
                className={`hover:text-teal-700 cursor-pointer ${
                  !selectedVillage ? 'font-bold text-teal-800' : ''
                }`}
              >
                {selectedTaluka}
              </button>
            </>
          )}

          {selectedVillage && (
            <>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              <span className="font-bold text-teal-800">{selectedVillage}</span>
            </>
          )}

          {selectedPincode && (
            <>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              <span className="font-bold text-blue-700">PIN {selectedPincode}</span>
            </>
          )}
        </nav>
      </div>

      {/* State Summary KPI Banner */}
      {currentStateSummary && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-xs text-slate-500">{t('districtsLabel')}</div>
            <div className="text-xl font-bold font-mono text-slate-900 tabular-nums mt-0.5">
              {currentStateSummary.districtCount}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-xs text-slate-500">{t('talukasLabel')}</div>
            <div className="text-xl font-bold font-mono text-slate-900 tabular-nums mt-0.5">
              {currentStateSummary.talukaCount || '—'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-xs text-slate-500">{t('villagesLabel')}</div>
            <div className="text-xl font-bold font-mono text-slate-900 tabular-nums mt-0.5">
              {currentStateSummary.villageCount ? currentStateSummary.villageCount.toLocaleString('en-IN') : '—'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-xs text-slate-500">{t('pincodesLabel')}</div>
            <div className="text-xl font-bold font-mono text-slate-900 tabular-nums mt-0.5">
              {currentStateSummary.pincodeCount}
            </div>
          </div>
          <div className="rounded-xl border border-teal-200 bg-teal-50 p-3.5 col-span-2 sm:col-span-1">
            <div className="text-xs text-teal-800 font-medium">{t('medicalsLabel')} ({selectedState})</div>
            <div className="text-xl font-bold font-mono text-teal-900 tabular-nums mt-0.5">
              {currentStateSummary.medicalCount}
            </div>
          </div>
        </div>
      )}

      {/* Main Split Grid: Left = Drilldown / Pincode Cards, Right = Live Map + Inside-Map Medical List */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN: Geographic Drilldown or Pincode Cards */}
        <div className="xl:col-span-6 space-y-4">
          {mode === 'pincode' ? (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    {selectedDistrict
                      ? `${selectedDistrict}, ${selectedState}`
                      : selectedState || 'All India'}{' '}
                    — {t('pincodesLabel')} (
                    {totalApiPincodes > pincodeRows.length
                      ? `${pincodeRows.length} / ${totalApiPincodes.toLocaleString('en-IN')}`
                      : pincodeRows.length}
                    )
                  </h2>
                  {loadingPincodes && (
                    <div className="inline-flex items-center gap-1.5 text-[11px] text-teal-700 mt-0.5">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      {t('loadingPincodes')}
                    </div>
                  )}
                  {pincodeApiError && (
                    <div className="text-[11px] text-amber-700 mt-0.5">{pincodeApiError}</div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {permissions.canExportData && pincodeRows.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleDownloadPincodesExcel()}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      {t('exportPincodesExcel')}
                    </button>
                  )}
                  {pincodeRows.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleBatchCountPincodes()}
                      className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3" />
                      {batchScanningPins ? 'Stop Counting' : t('scanAllPincodes')}
                    </button>
                  )}
                  {selectedPincode && (
                    <button
                      type="button"
                      onClick={() => setSelectedPincode(null)}
                      className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
                    >
                      Show All Pincodes
                    </button>
                  )}
                </div>
              </div>

              <div className="max-h-[540px] overflow-y-auto divide-y divide-slate-100">
                {loadingPincodes && pincodeRows.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
                    <Loader2 className="w-5 h-5 text-teal-600 animate-spin" />
                    <span>{t('loadingPincodes')}</span>
                  </div>
                ) : pincodeRows.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Type any 6-digit PIN code in the search bar above and click <strong>Scan PIN</strong> to discover pharmacies inside that PIN code.
                  </div>
                ) : (
                  pincodeRows.map((row) => {
                    const active = selectedPincode === row.pincode;
                    const liveCnt = liveCountByPincode[row.pincode];
                    const hasLive = liveCnt !== undefined;
                    return (
                      <button
                        key={`${row.pincode}-${row.district}`}
                        type="button"
                        onClick={() => {
                          if (!selectedState) setSelectedState(row.state);
                          setSelectedPincode(row.pincode);
                          const cached = liveCacheByPin[row.pincode];
                          if (cached) {
                            setDiscovered(cached);
                            setActiveListTab(row.medicalCount > 0 ? 'saved' : 'discovered');
                          } else {
                            void handleScanAreaPharmacies({
                              pincode: row.pincode,
                              district: row.district,
                              state: row.state,
                            });
                          }
                        }}
                        className={`w-full text-left px-4 py-3 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                          active ? 'bg-teal-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sm font-bold text-slate-900">{row.pincode}</span>
                            <span className="text-xs text-slate-500">· {row.taluka}</span>
                          </div>
                          {row.areas.length > 0 && (
                            <div className="text-[11px] font-medium text-teal-800 truncate mt-0.5">
                              {row.areas.slice(0, 4).join(', ')}
                            </div>
                          )}
                          <div className="text-[11px] text-slate-500">
                            {row.district}, {row.state}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          {hasLive ? (
                            <div>
                              <span className="text-sm font-mono font-bold text-blue-700 tabular-nums">
                                {liveCnt}
                              </span>{' '}
                              <span className="text-[11px] text-slate-500">{t('liveMapCountLabel')}</span>
                              <div className="text-[10px] font-mono text-teal-700 tabular-nums">
                                {row.medicalCount} {t('savedCountLabel')}
                              </div>
                            </div>
                          ) : (
                            <div>
                              <span
                                className={`text-sm font-mono font-bold tabular-nums ${
                                  row.medicalCount > 0 ? 'text-teal-700' : 'text-slate-500'
                                }`}
                              >
                                {row.medicalCount} {t('savedCountLabel')}
                              </span>
                              <div className="text-[10px] text-blue-600 font-medium">
                                {lang === 'gu' ? 'મેડિકલ જોવા ક્લિક કરો' : 'Click for medicals'}
                              </div>
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Level 1: All States & UTs */}
              {!selectedState && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[620px] overflow-y-auto pr-1">
                  {stateEntries.map((st) => (
                    <button
                      key={st.code}
                      type="button"
                      onClick={() => setSelectedState(st.state)}
                      className="text-left rounded-xl border border-slate-200 bg-white p-4 hover:border-teal-500 transition-colors cursor-pointer flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-900 truncate">{st.state}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {st.districtCount} {t('districtsLabel')}
                          {st.talukaCount > 0 ? ` · ${st.talukaCount} ${t('talukasLabel')}` : ''}
                          {st.villageCount > 0 ? ` · ${st.villageCount.toLocaleString('en-IN')} ${t('villagesLabel')}` : ''}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span
                          className={`text-sm font-mono font-bold tabular-nums ${
                            st.medicalCount > 0 ? 'text-teal-700' : 'text-slate-300'
                          }`}
                        >
                          {st.medicalCount}
                        </span>
                        <div className="text-[10px] text-slate-400">{t('medicalsLabel')}</div>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {/* Level 2: Districts inside Selected State */}
              {selectedState && !selectedDistrict && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5">
                    <div className="text-xs font-semibold text-slate-700">
                      {selectedState} — {districtsForState.length} {t('districtsLabel')}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('pincode');
                        setSelectedPincode(null);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-700 cursor-pointer"
                    >
                      <Hash className="w-3.5 h-3.5" />
                      {t('viewDistrictPincodes')}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[570px] overflow-y-auto pr-1">
                    {districtsForState.map((d) => (
                      <div
                        key={d.name}
                        className="rounded-xl border border-slate-200 bg-white p-4 hover:border-teal-500 transition-colors flex flex-col justify-between gap-2.5"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedDistrict(d.name)}
                          className="text-left cursor-pointer flex items-center justify-between gap-3 w-full"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-slate-900 truncate">{d.name}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {d.talukaCount > 0
                                ? `${d.talukaCount} ${t('talukasLabel')} · ${d.villageCount.toLocaleString('en-IN')} ${t('villagesLabel')}`
                                : selectedState}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <span
                              className={`text-sm font-mono font-bold tabular-nums ${
                                d.medicalCount > 0 ? 'text-teal-700' : 'text-slate-300'
                              }`}
                            >
                              {d.medicalCount}
                            </span>
                            <div className="text-[10px] text-slate-400">{t('medicalsLabel')}</div>
                          </div>
                        </button>
                        <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDistrict(d.name);
                              setSelectedTaluka(null);
                              setSelectedVillage(null);
                              setSelectedPincode(null);
                              setMode('pincode');
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                          >
                            <Hash className="w-3 h-3" />
                            {t('pincodesLabel')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedDistrict(d.name)}
                            className="text-[11px] font-semibold text-teal-700 hover:underline cursor-pointer"
                          >
                            {t('talukasLabel')} →
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Level 3: Talukas inside Selected District */}
              {selectedState && selectedDistrict && !selectedTaluka && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5">
                    <div className="text-xs font-semibold text-slate-700">
                      {selectedDistrict}, {selectedState}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('pincode');
                        setSelectedPincode(null);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-700 cursor-pointer"
                    >
                      <Hash className="w-3.5 h-3.5" />
                      {t('viewDistrictPincodes')}
                    </button>
                  </div>
                  {talukasForDistrict.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 bg-white p-6 text-center space-y-3">
                      <p className="text-xs text-slate-600">
                        {lang === 'gu'
                          ? `${selectedDistrict} જિલ્લાના બધા પિનકોડ અને મેડિકલ જોવા નીચેનું બટન દબાવો.`
                          : `View all official PIN codes and medical stores inside ${selectedDistrict}, ${selectedState}.`}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('pincode');
                          setSelectedPincode(null);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
                      >
                        <Hash className="w-3.5 h-3.5" />
                        {t('viewDistrictPincodes')}
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[570px] overflow-y-auto pr-1">
                      {talukasForDistrict.map((tal) => (
                        <button
                          key={tal.taluka}
                          type="button"
                          onClick={() => setSelectedTaluka(tal.taluka)}
                          className="text-left rounded-xl border border-slate-200 bg-white p-4 hover:border-teal-500 transition-colors cursor-pointer flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-slate-900">{tal.taluka}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {tal.effectiveVillageCount} {t('villagesLabel')}
                              {tal.pincodes.length > 0 ? ` · PIN: ${tal.pincodes.slice(0, 2).join(', ')}` : ''}
                            </div>
                            {tal.mergedVillages.length > 0 && (
                              <div className="text-[11px] text-slate-400 mt-1 truncate">
                                {tal.mergedVillages.slice(0, 4).join(', ')}
                              </div>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            <span
                              className={`text-sm font-mono font-bold tabular-nums ${
                                tal.medicalCount > 0 ? 'text-teal-700' : 'text-slate-300'
                              }`}
                            >
                              {tal.medicalCount}
                            </span>
                            <div className="text-[10px] text-slate-400">{t('medicalsLabel')}</div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Level 4: Villages / Towns inside Selected Taluka */}
              {selectedState && selectedDistrict && selectedTaluka && (
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {selectedTaluka} — {t('villagesLabel')} ({villagesForTaluka.length})
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Click a village/town to filter the map &amp; medical list
                      </p>
                    </div>
                    {selectedVillage && (
                      <button
                        type="button"
                        onClick={() => setSelectedVillage(null)}
                        className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
                      >
                        All Villages
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3.5 max-h-[520px] overflow-y-auto">
                    {villagesForTaluka.length === 0 ? (
                      <p className="col-span-full text-xs text-slate-500 text-center py-6">
                        No villages listed yet. Use "Find Medicals in This Area" or Add Medical to save records here.
                      </p>
                    ) : (
                      villagesForTaluka.map((v) => {
                        const isSel = selectedVillage === v.name;
                        return (
                          <button
                            key={v.name}
                            type="button"
                            onClick={() => setSelectedVillage(isSel ? null : v.name)}
                            className={`text-left rounded-lg border p-3 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                              isSel
                                ? 'border-teal-600 bg-teal-50'
                                : 'border-slate-200 bg-white hover:border-teal-400'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <MapPin className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                              <span className="text-xs font-semibold text-slate-900 truncate">{v.name}</span>
                            </div>
                            <span
                              className={`text-xs font-mono font-bold tabular-nums ${
                                v.medicalCount > 0 ? 'text-teal-700' : 'text-slate-400'
                              }`}
                            >
                              {v.medicalCount}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* RIGHT COLUMN: Synchronized Interactive Map + Inside-Map Medical Store List */}
        <div className="xl:col-span-6 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-800 truncate">{activeScopeLabel}</div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => void handleScanAreaPharmacies()}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-50 border border-blue-200 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer"
                >
                  <Sparkles className="w-3 h-3" />
                  {scanning ? t('scanningArea') : t('scanMapBtn')}
                </button>
                {permissions.canAddMedical && onOpenAddMedical && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenAddMedical({
                        state: selectedState || '',
                        district: selectedDistrict || '',
                        taluka: selectedTaluka || '',
                        village: selectedVillage || '',
                        pincode: selectedPincode || '',
                        lat: targetMapView.center.lat,
                        lng: targetMapView.center.lng,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-700 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> {t('addMedical')}
                  </button>
                )}
              </div>
            </div>

            <InteractiveMapFrame
              className="h-[340px] lg:h-[380px] bg-slate-100"
              onSearchLocation={(res) => {
                setCustomExploreCenter({ lat: res.lat, lng: res.lng, label: res.label });
                if (map) {
                  map.panTo({ lat: res.lat, lng: res.lng });
                  map.setZoom(res.pincode ? 13 : 12);
                }
              }}
            >
              {mapsApiKey ? (
                <GoogleMap
                  id="district-explorer-map"
                  mapId="DEMO_MAP_ID"
                  renderingType={RenderingType.VECTOR}
                  defaultCenter={targetMapView.center}
                  defaultZoom={targetMapView.zoom}
                  gestureHandling="greedy"
                  isFractionalZoomEnabled={true}
                  rotateControl={true}
                  headingInteractionEnabled={true}
                  tiltInteractionEnabled={true}
                  zoomControl={true}
                  internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                  style={{ width: '100%', height: '100%' }}
                >
                  {scopedSavedStores.map((store) => (
                    <AdvancedMarker
                      key={store.medicalId}
                      position={{ lat: store.lat, lng: store.lng }}
                      title={store.name}
                      onClick={() => setMapSelected({ kind: 'SAVED', store })}
                    >
                      <Pin background="#0D9488" borderColor="#FFFFFF" glyphColor="#FFFFFF" />
                    </AdvancedMarker>
                  ))}

                  {discovered.map((p) => (
                    <AdvancedMarker
                      key={`exp_${p.placeId}`}
                      position={{ lat: p.lat, lng: p.lng }}
                      title={p.name}
                      onClick={() => setMapSelected({ kind: 'DISCOVERED', store: p })}
                    >
                      <Pin background="#2563EB" borderColor="#FFFFFF" glyphColor="#FFFFFF" scale={0.9} />
                    </AdvancedMarker>
                  ))}

                  {mapSelected && (
                    <InfoWindow
                      position={{ lat: mapSelected.store.lat, lng: mapSelected.store.lng }}
                      onCloseClick={() => setMapSelected(null)}
                    >
                      <div className="max-w-xs p-1 space-y-1.5 text-xs text-slate-800">
                        <div className="font-bold text-slate-900">{mapSelected.store.name}</div>
                        <p className="text-slate-600">{mapSelected.store.address}</p>
                        {mapSelected.store.phone && (
                          <p className="font-mono text-slate-700">{mapSelected.store.phone}</p>
                        )}
                      </div>
                    </InfoWindow>
                  )}
                </GoogleMap>
              ) : (
                <FreeIndiaMap
                  center={customExploreCenter || targetMapView.center}
                  zoom={customExploreCenter ? 12 : targetMapView.zoom}
                  searchCenter={customExploreCenter}
                  markers={freeDirectoryMarkers}
                />
              )}
            </InteractiveMapFrame>
          </div>

          {scanning && scanProgress && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-blue-900">
                {lang === 'gu'
                  ? `ડીપ સ્કેન ચાલુ છે: સેક્ટર ${scanProgress.completedSectors}/${scanProgress.totalSectors} · ${scanProgress.uniqueFound} મેડિકલ મળ્યા`
                  : `Deep area scan: sector ${scanProgress.completedSectors}/${scanProgress.totalSectors} · ${scanProgress.uniqueFound} stores found`}
              </div>
              <button
                type="button"
                onClick={handleStopAreaScan}
                className="rounded-md border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-900 hover:bg-blue-100 cursor-pointer"
              >
                Stop Scan
              </button>
            </div>
          )}

          {scanNotice && (
            <div className="rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs text-teal-900 flex items-center justify-between">
              <span>{scanNotice}</span>
              <button type="button" onClick={() => setScanNotice(null)} className="font-semibold text-teal-700 cursor-pointer">
                OK
              </button>
            </div>
          )}

          {/* Inside-Map Medical Store List (Name, Address, Phone, Map Location) */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-teal-600" />
                <h2 className="text-sm font-bold text-slate-900">{t('mapMedicalListTitle')}</h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {selectedPincode && (
                  <button
                    type="button"
                    disabled={scanning}
                    onClick={() =>
                      void handleScanAreaPharmacies({ pincode: selectedPincode, deepMode: true })
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer disabled:opacity-60"
                  >
                    <Sparkles className="w-3 h-3" />
                    {t('deepScanPin')}
                  </button>
                )}
                {permissions.canAddMedical && discovered.length > 0 && (
                  <button
                    type="button"
                    disabled={savingAll}
                    onClick={() => void handleSaveAllDiscovered()}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    {savingAll ? 'Saving…' : `${t('saveAllToWorkspace')} (${discovered.length})`}
                  </button>
                )}

                {permissions.canExportData && mergedScopeForExport.total > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleDownloadScopeExcel()}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Download className="w-3 h-3 text-emerald-700" />
                    {t('downloadExcel')} ({mergedScopeForExport.total})
                  </button>
                )}
              </div>
            </div>

            <div className="px-4 py-2 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setActiveListTab('saved')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    activeListTab === 'saved' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {t('savedInWorkspace')} ({scopedSavedStores.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveListTab('discovered')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    activeListTab === 'discovered' ? 'bg-white text-blue-800 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {t('discoveredOnMap')} ({discovered.length})
                </button>
              </div>
              <span className="text-[11px] font-mono text-slate-500">
                {activeScopeLabel}
              </span>
            </div>

            <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100">
              {activeListTab === 'saved' ? (
                scopedSavedStores.length === 0 ? (
                  <div className="p-6 text-center space-y-3">
                    <p className="text-xs text-slate-500">{t('noMedicalsHere')}</p>
                    <button
                      type="button"
                      disabled={scanning}
                      onClick={() => void handleScanAreaPharmacies()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {scanning ? t('scanningArea') : t('scanMapBtn')}
                    </button>
                  </div>
                ) : (
                  scopedSavedStores.map((med) => {
                    const validPhoneDigits = normalizePhone(med.phone || '');
                    const hasCallPhone = validPhoneDigits.length >= 8;
                    return (
                      <div key={med.medicalId} className="p-4 space-y-2 hover:bg-slate-50/70">
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectMedical(med)}
                            className="text-left text-sm font-bold text-slate-900 hover:text-teal-700 cursor-pointer"
                          >
                            {med.name}
                          </button>
                          {med.pincode && (
                            <span className="font-mono text-[11px] font-semibold bg-slate-100 text-slate-700 px-2 py-0.5 rounded shrink-0">
                              PIN {med.pincode}
                            </span>
                          )}
                        </div>
                        <div className="flex items-start gap-1.5 text-xs text-slate-600">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                          <span>{med.address}</span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="text-[11px] font-mono text-slate-600 flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                              <Phone className="w-3 h-3 text-teal-700" />
                              {med.phone || 'Not listed'}
                            </span>
                            <span className="text-slate-400">·</span>
                            <span>
                              {med.lat.toFixed(5)}, {med.lng.toFixed(5)}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {hasCallPhone && (
                              <>
                                <a
                                  href={formatTelLink(med.phone)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-700"
                                >
                                  <Phone className="w-3 h-3" /> {t('call')}
                                </a>
                                <a
                                  href={formatWhatsAppLink(med.phone, med.name)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                                >
                                  <MessageCircle className="w-3 h-3" /> WhatsApp
                                </a>
                              </>
                            )}
                            <a
                              href={
                                med.mapsLink ||
                                buildGoogleMapsDirectionsUrl(med.lat, med.lng, med.placeId, med.name)
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              <Navigation className="w-3 h-3 text-blue-600" /> {t('navigate')}
                            </a>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )
              ) : discovered.length === 0 ? (
                <div className="p-6 text-center space-y-2">
                  <p className="text-xs text-slate-500">
                    Click <strong>{t('scanMapBtn')}</strong> above to list real pharmacies inside {activeScopeLabel} with Name, Address, Phone &amp; Location.
                  </p>
                </div>
              ) : (
                discovered.map((store) => {
                  const isDup = Boolean(
                    findDuplicateMedical(
                      {
                        name: store.name,
                        phone: store.phone || '',
                        placeId: store.placeId,
                        lat: store.lat,
                        lng: store.lng,
                        city: store.city,
                      },
                      activeMedicals
                    )
                  );
                  const validPhoneDigits = normalizePhone(store.phone || '');
                  const hasCallPhone = validPhoneDigits.length >= 8;
                  return (
                    <div key={store.placeId} className="p-4 space-y-2 hover:bg-slate-50/70">
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-sm font-bold text-slate-900">{store.name}</div>
                        {store.pincode && (
                          <span className="font-mono text-[11px] font-semibold bg-blue-50 text-blue-700 px-2 py-0.5 rounded shrink-0">
                            PIN {store.pincode}
                          </span>
                        )}
                      </div>
                      <div className="flex items-start gap-1.5 text-xs text-slate-600">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        <span>{store.address}</span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="text-[11px] font-mono text-slate-600 flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                            <Phone className="w-3 h-3 text-teal-700" />
                            {store.phone || 'Phone via Google Maps'}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span>
                            {store.lat.toFixed(5)}, {store.lng.toFixed(5)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {hasCallPhone && store.phone && (
                            <>
                              <a
                                href={formatTelLink(store.phone)}
                                className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-700"
                              >
                                <Phone className="w-3 h-3" /> {t('call')}
                              </a>
                              <a
                                href={formatWhatsAppLink(store.phone, store.name)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                              >
                                <MessageCircle className="w-3 h-3" /> WhatsApp
                              </a>
                            </>
                          )}
                          <a
                            href={
                              store.mapsUri ||
                              buildGoogleMapsDirectionsUrl(store.lat, store.lng, store.placeId, store.name)
                            }
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Navigation className="w-3 h-3 text-blue-600" /> {t('navigate')}
                          </a>
                          {isDup ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5" /> {t('alreadySaved')}
                            </span>
                          ) : (
                            permissions.canAddMedical && (
                              <button
                                type="button"
                                disabled={savingPlaceId === store.placeId}
                                onClick={() => void handleSaveDiscoveredStore(store)}
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer hover:bg-slate-800"
                              >
                                <Plus className="w-3 h-3" />
                                {savingPlaceId === store.placeId ? '…' : t('saveToWorkspace')}
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
