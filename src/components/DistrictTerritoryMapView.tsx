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
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  Compass,
  Crosshair,
  Download,
  ExternalLink,
  Layers,
  Loader2,
  MapPin,
  Navigation,
  Phone,
  Plus,
  Search,
  Sparkles,
  Store,
  X,
} from 'lucide-react';
import { BusinessCategory, DiscoveredPharmacy, MedicalStore } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { useLanguage } from '../contexts/LanguageContext';
import { INDIA_STATES_AND_DISTRICTS, getDistrictsForState } from '../data/indiaLocations';
import { getDistrictCenter, getDistrictHierarchy } from '../data/indiaGeoHierarchy';
import {
  BUSINESS_CATEGORY_LABELS,
  buildGoogleMapsDirectionsUrl,
  calculateDistanceKm,
  detectDeviceGps,
  downloadDiscoveredExcelCsv,
  downloadDistrictAtlasCsv,
  downloadMedicalsExcelCsv,
  findDuplicateMedical,
  formatTelLink,
  formatWhatsAppLink,
} from '../lib/geo';
import {
  reverseGeocodeIndiaZeroQuota,
  scanCategoryAroundPoint,
  ScanProgressInfo,
  triggerQuotaEventIfNeeded,
} from '../lib/placesHelpers';
import { formatFirestoreErrorMessage } from '../lib/firebase';
import { FreeIndiaMap, FreeMapMarker } from './FreeIndiaMap';
import { InteractiveMapFrame } from './InteractiveMapFrame';

interface GeoBoundsBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

interface DistrictBoundaryResponse {
  district: string;
  state: string;
  label: string;
  source: 'OSM_POLYGON' | 'BBOX_FALLBACK';
  center: { lat: number; lng: number };
  bbox: GeoBoundsBox;
  geojson: {
    type: 'FeatureCollection';
    features: Array<{
      type: 'Feature';
      properties: Record<string, unknown>;
      geometry: {
        type: 'Polygon' | 'MultiPolygon';
        coordinates: any;
      };
    }>;
  };
}

interface AtlasVillageItem {
  name: string;
  branchType: string;
  pincode: string;
  taluka: string;
  deliveryStatus: string;
}

interface AtlasPincodeEntry {
  pincode: string;
  taluka: string;
  officeCount: number;
  areas: string[];
  villages: AtlasVillageItem[];
  center?: { lat: number; lng: number };
  coordSource?: 'NOMINATIM_PIN' | 'OPEN_METEO' | 'TALUKA_HIERARCHY';
}

interface AtlasTalukaSummary {
  taluka: string;
  pincodeCount: number;
  villageCount: number;
  pincodes: string[];
  villages: string[];
  center?: { lat: number; lng: number };
}

interface DistrictAtlasResponse {
  state: string;
  district: string;
  totalPincodes: number;
  totalTalukas: number;
  totalVillages: number;
  enrichedPincodes: number;
  pincodes: AtlasPincodeEntry[];
  talukas: AtlasTalukaSummary[];
}

interface PinnedDistrictItem {
  state: string;
  district: string;
}

interface MarkedPointState {
  lat: number;
  lng: number;
  label: string;
  taluka?: string;
  village?: string;
  pincode?: string;
  district?: string;
  state?: string;
  city?: string;
}

type MapSelection =
  | { kind: 'PINCODE'; entry: AtlasPincodeEntry }
  | { kind: 'SAVED'; store: MedicalStore }
  | { kind: 'DISCOVERED'; store: DiscoveredPharmacy }
  | { kind: 'MARKED' };

interface DistrictTerritoryMapViewProps {
  onSelectMedical: (med: MedicalStore) => void;
  onOpenAddMedical: (prefill?: Partial<MedicalStore>) => void;
}

const PINNED_DISTRICTS_KEY = 'medilocator_pinned_districts_v1';
const DEFAULT_PINNED_DISTRICTS: PinnedDistrictItem[] = [
  { state: 'Gujarat', district: 'Bharuch' },
  { state: 'Gujarat', district: 'Surat' },
  { state: 'Gujarat', district: 'Vadodara' },
  { state: 'Gujarat', district: 'Ahmedabad' },
];

const RADIUS_OPTIONS = [1, 3, 5, 10, 25];

const CATEGORY_TABS: Array<{ id: BusinessCategory; en: string; gu: string }> = [
  { id: 'RETAIL_MEDICAL', en: 'Retail Medical', gu: 'મેડિકલ સ્ટોર' },
  { id: 'PHARMA_WHOLESALE', en: 'Pharma Agency', gu: 'ફાર્મા એજન્સી' },
  { id: 'COSMETIC_WHOLESALE', en: 'Cosmetic Agency', gu: 'કોસ્મેટિક' },
  { id: 'AYURVEDIC_WHOLESALE', en: 'Ayurvedic Agency', gu: 'આયુર્વેદિક' },
];

export const DistrictTerritoryMapView: React.FC<DistrictTerritoryMapViewProps> = ({
  onSelectMedical,
  onOpenAddMedical,
}) => {
  const { firebaseUser, activeMedicals, mapsApiKey, permissions, addMedical } = useAuthWorkspace();
  const { lang } = useLanguage();
  const map = useMap();
  const placesLib = useMapsLibrary('places');

  // Territory selection (defaults to Gujarat -> Bharuch ready to view)
  const [selectedState, setSelectedState] = useState('Gujarat');
  const [selectedDistrict, setSelectedDistrict] = useState('Bharuch');
  const [customCityQuery, setCustomCityQuery] = useState('');
  const [activePlaceTitle, setActivePlaceTitle] = useState('Bharuch');

  // Pinned districts "file"
  const [pinnedDistricts, setPinnedDistricts] = useState<PinnedDistrictItem[]>(() => {
    try {
      const raw = localStorage.getItem(PINNED_DISTRICTS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_PINNED_DISTRICTS;
  });

  useEffect(() => {
    try {
      localStorage.setItem(PINNED_DISTRICTS_KEY, JSON.stringify(pinnedDistricts));
    } catch {
      // ignore quota
    }
  }, [pinnedDistricts]);

  // Boundary & Atlas data
  const [boundary, setBoundary] = useState<DistrictBoundaryResponse | null>(null);
  const [atlas, setAtlas] = useState<DistrictAtlasResponse | null>(null);
  const [loadingTerritory, setLoadingTerritory] = useState(false);
  const [resolvingMorePins, setResolvingMorePins] = useState(false);
  const [territoryError, setTerritoryError] = useState<string | null>(null);
  const [showPinMarkers, setShowPinMarkers] = useState(true);
  const [showBorderLayer, setShowBorderLayer] = useState(true);

  // Marked Anchor Pin & Radius
  const [markedPin, setMarkedPin] = useState<MarkedPointState | null>(null);
  const [markMode, setMarkMode] = useState(true);
  const [radiusKm, setRadiusKm] = useState<number>(5);
  const [showRadiusCircle, setShowRadiusCircle] = useState<boolean>(true);
  const [locatingGps, setLocatingGps] = useState(false);

  // Synchronized Inspector Tabs
  const [inspectorTab, setInspectorTab] = useState<'VILLAGES' | 'NEARBY'>('VILLAGES');
  const [selectedTalukaFilter, setSelectedTalukaFilter] = useState('');
  const [villageSearch, setVillageSearch] = useState('');

  // Nearby 4-Category Discovery
  const [nearbyCategory, setNearbyCategory] = useState<BusinessCategory>('RETAIL_MEDICAL');
  const [discovered, setDiscovered] = useState<DiscoveredPharmacy[]>([]);
  const [scanningNearby, setScanningNearby] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgressInfo | null>(null);
  const scanSignalRef = useRef<{ cancelled: boolean } | null>(null);
  const [savingPlaceId, setSavingPlaceId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selection, setSelection] = useState<MapSelection | null>(null);

  // Imperative Google Maps Data Layer features & Radius Circle refs
  const dataFeaturesRef = useRef<google.maps.Data.Feature[]>([]);
  const radiusCircleRef = useRef<google.maps.Circle | null>(null);

  const districtOptions = useMemo(() => getDistrictsForState(selectedState), [selectedState]);

  const isPinned = useMemo(
    () =>
      pinnedDistricts.some(
        (p) =>
          p.state.toLowerCase() === selectedState.toLowerCase() &&
          p.district.toLowerCase() === activePlaceTitle.toLowerCase()
      ),
    [pinnedDistricts, selectedState, activePlaceTitle]
  );

  const togglePinDistrict = () => {
    const item = { state: selectedState, district: activePlaceTitle };
    setPinnedDistricts((prev) => {
      const exists = prev.some(
        (p) =>
          p.state.toLowerCase() === item.state.toLowerCase() &&
          p.district.toLowerCase() === item.district.toLowerCase()
      );
      if (exists) {
        return prev.filter(
          (p) =>
            !(
              p.state.toLowerCase() === item.state.toLowerCase() &&
              p.district.toLowerCase() === item.district.toLowerCase()
            )
        );
      }
      return [item, ...prev.slice(0, 14)];
    });
  };

  // Load District Boundary + All Talukas/Villages/PINs Atlas
  const loadDistrictTerritory = useCallback(
    async (targetState: string, targetDistrict: string) => {
      if (!targetDistrict.trim()) return;
      setLoadingTerritory(true);
      setTerritoryError(null);
      setSelectedTalukaFilter('');
      setVillageSearch('');
      setSelection(null);
      setDiscovered([]);

      try {
        const token = firebaseUser ? await firebaseUser.getIdToken().catch(() => undefined) : undefined;
        const url = `/api/geo/district-atlas?state=${encodeURIComponent(targetState)}&district=${encodeURIComponent(targetDistrict)}`;
        const resp = await fetch(url, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);
        if (!resp.ok) {
          throw new Error('Could not load district map data.');
        }
        const data = (await resp.json()) as {
          boundary: DistrictBoundaryResponse | null;
          atlas: DistrictAtlasResponse;
        };

        // Enrich any Taluka coordinates from static verified hierarchy if server Open-Meteo missed
        const hierarchy = getDistrictHierarchy(targetState, targetDistrict);
        if (hierarchy && data.atlas) {
          data.atlas.talukas = data.atlas.talukas.map((t) => {
            if (t.center) return t;
            const match = hierarchy.talukas.find(
              (ht) =>
                ht.taluka.toLowerCase().includes(t.taluka.toLowerCase()) ||
                t.taluka.toLowerCase().includes(ht.taluka.split('(')[0].trim().toLowerCase())
            );
            return match?.center ? { ...t, center: match.center } : t;
          });
        }

        setBoundary(data.boundary);
        setAtlas(data.atlas);
        setActivePlaceTitle(targetDistrict);

        const initialCenter =
          data.boundary?.center || getDistrictCenter(targetState, targetDistrict);
        setMarkedPin({
          lat: initialCenter.lat,
          lng: initialCenter.lng,
          label: `${targetDistrict} Center`,
          district: targetDistrict,
          state: targetState,
          city: targetDistrict,
        });
      } catch (err: any) {
        setTerritoryError(err?.message || 'Unable to load district map.');
      } finally {
        setLoadingTerritory(false);
      }
    },
    [firebaseUser]
  );

  // Load initial Bharuch district immediately on view mount
  useEffect(() => {
    void loadDistrictTerritory(selectedState, selectedDistrict);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Resolve remaining PIN coordinates inside district on user click
  const handleResolveMorePins = async () => {
    if (!atlas) return;
    const missing = atlas.pincodes.filter((p) => !p.center).slice(0, 24);
    if (missing.length === 0) return;

    setResolvingMorePins(true);
    try {
      const token = firebaseUser ? await firebaseUser.getIdToken().catch(() => undefined) : undefined;
      const resp = await fetch('/api/geo/resolve-pins', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          state: atlas.state,
          district: atlas.district,
          pins: missing.map((m) => ({
            pincode: m.pincode,
            placeName: m.villages[0]?.name || m.areas[0],
          })),
        }),
      });
      if (resp.ok) {
        const { resolved } = (await resp.json()) as {
          resolved: Record<string, { lat: number; lng: number; source: 'NOMINATIM_PIN' | 'OPEN_METEO' }>;
        };
        setAtlas((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            pincodes: prev.pincodes.map((p) =>
              resolved[p.pincode]
                ? {
                    ...p,
                    center: { lat: resolved[p.pincode].lat, lng: resolved[p.pincode].lng },
                    coordSource: resolved[p.pincode].source,
                  }
                : p
            ),
          };
        });
      }
    } catch {
      // non-fatal
    } finally {
      setResolvingMorePins(false);
    }
  };

  // Render District Border Polygon onto Google Maps Data Layer (`map.data`)
  useEffect(() => {
    if (!map) return;

    // Clear previous features
    for (const f of dataFeaturesRef.current) {
      map.data.remove(f);
    }
    dataFeaturesRef.current = [];

    if (!boundary || !showBorderLayer) {
      if (boundary?.bbox) {
        const bounds = new google.maps.LatLngBounds(
          { lat: boundary.bbox.south, lng: boundary.bbox.west },
          { lat: boundary.bbox.north, lng: boundary.bbox.east }
        );
        map.fitBounds(bounds, 36);
      }
      return;
    }

    try {
      const added = map.data.addGeoJson(boundary.geojson as any);
      dataFeaturesRef.current = added;
      map.data.setStyle({
        fillColor: '#0F766E',
        fillOpacity: boundary.source === 'OSM_POLYGON' ? 0.08 : 0.04,
        strokeColor: '#0F766E',
        strokeWeight: boundary.source === 'OSM_POLYGON' ? 3 : 2,
        strokeOpacity: 0.92,
        clickable: false, // Keep clicks passing directly to GoogleMap onClick for pin marking!
      });

      const bounds = new google.maps.LatLngBounds(
        { lat: boundary.bbox.south, lng: boundary.bbox.west },
        { lat: boundary.bbox.north, lng: boundary.bbox.east }
      );
      map.fitBounds(bounds, 36);
    } catch {
      // ignore invalid geojson
    }

    return () => {
      for (const f of dataFeaturesRef.current) {
        map.data.remove(f);
      }
      dataFeaturesRef.current = [];
    };
  }, [map, boundary, showBorderLayer]);

  // Render Radius Circle around Marked Location via useRef
  useEffect(() => {
    if (!map || !markedPin || !showRadiusCircle) {
      if (radiusCircleRef.current) {
        radiusCircleRef.current.setMap(null);
      }
      return;
    }

    if (!radiusCircleRef.current) {
      radiusCircleRef.current = new google.maps.Circle({
        clickable: false,
        fillColor: '#0D9488',
        fillOpacity: 0.09,
        strokeColor: '#0F766E',
        strokeOpacity: 0.7,
        strokeWeight: 1.5,
      });
    }

    radiusCircleRef.current.setMap(map);
    radiusCircleRef.current.setCenter({ lat: markedPin.lat, lng: markedPin.lng });
    radiusCircleRef.current.setRadius(radiusKm * 1000);
  }, [map, markedPin, radiusKm, showRadiusCircle]);

  useEffect(() => {
    return () => {
      if (radiusCircleRef.current) {
        radiusCircleRef.current.setMap(null);
        radiusCircleRef.current = null;
      }
    };
  }, []);

  // Place/Move Anchor Pin and optionally auto-reverse-geocode via 0-quota OSM/Photon
  const placeAnchorPin = async (point: MarkedPointState, shouldReverseGeocode = false) => {
    setMarkedPin(point);
    setDiscovered([]);
    setSelection({ kind: 'MARKED' });
    if (shouldReverseGeocode) {
      const idToken = firebaseUser ? await firebaseUser.getIdToken().catch(() => undefined) : undefined;
      const rev = await reverseGeocodeIndiaZeroQuota(point.lat, point.lng, idToken);
      if (rev) {
        setMarkedPin((prev) =>
          prev && Math.abs(prev.lat - point.lat) < 0.001 && Math.abs(prev.lng - point.lng) < 0.001
            ? {
                ...prev,
                label: rev.label || prev.label,
                city: rev.city || prev.city,
                district: rev.district || prev.district,
                state: rev.state || prev.state,
                pincode: rev.pincode || prev.pincode,
              }
            : prev
        );
      }
    }
  };

  const handleLocateGpsPin = async () => {
    setLocatingGps(true);
    setNotice(null);
    try {
      const pos = await detectDeviceGps();
      const lat = pos.lat;
      const lng = pos.lng;
      setLocatingGps(false);
      if (map) {
        map.panTo({ lat, lng });
        map.setZoom(13);
      }
      setInspectorTab('NEARBY');
      void placeAnchorPin(
        {
          lat,
          lng,
          label: 'My Current GPS Location',
          district: activePlaceTitle,
          state: selectedState,
          city: activePlaceTitle,
        },
        true
      );
    } catch (err: any) {
      setLocatingGps(false);
      setNotice(err?.message || 'Location permission denied.');
    }
  };

  // Click any Village or PIN entry -> jump to map coordinates & mark pin
  const handleSelectVillageOrPin = async (opts: {
    pincode: string;
    villageName?: string;
    taluka?: string;
    center?: { lat: number; lng: number };
  }) => {
    let targetCenter = opts.center;
    if (!targetCenter) {
      setResolvingMorePins(true);
      try {
        const token = firebaseUser ? await firebaseUser.getIdToken().catch(() => undefined) : undefined;
        const resp = await fetch('/api/geo/resolve-pins', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            state: selectedState,
            district: activePlaceTitle,
            pins: [{ pincode: opts.pincode, placeName: opts.villageName }],
          }),
        });
        if (resp.ok) {
          const { resolved } = await resp.json();
          if (resolved?.[opts.pincode]) {
            targetCenter = {
              lat: resolved[opts.pincode].lat,
              lng: resolved[opts.pincode].lng,
            };
            setAtlas((prev) =>
              prev
                ? {
                    ...prev,
                    pincodes: prev.pincodes.map((p) =>
                      p.pincode === opts.pincode ? { ...p, center: targetCenter } : p
                    ),
                  }
                : prev
            );
          }
        }
      } catch {
        // ignore
      } finally {
        setResolvingMorePins(false);
      }
    }

    if (!targetCenter) {
      const talukaMatch = atlas?.talukas.find(
        (t) => opts.taluka && t.taluka.toLowerCase() === opts.taluka.toLowerCase()
      );
      targetCenter = talukaMatch?.center || boundary?.center || getDistrictCenter(selectedState, selectedDistrict);
    }

    if (map) {
      map.panTo(targetCenter);
      map.setZoom(13);
    }

    await placeAnchorPin(
      {
        lat: targetCenter.lat,
        lng: targetCenter.lng,
        label: opts.villageName
          ? `${opts.villageName} (${opts.pincode})`
          : `PIN ${opts.pincode} · ${opts.taluka || activePlaceTitle}`,
        village: opts.villageName,
        taluka: opts.taluka,
        pincode: opts.pincode,
        district: activePlaceTitle,
        state: selectedState,
        city: opts.villageName || opts.taluka || activePlaceTitle,
      },
      false
    );
    setInspectorTab('NEARBY');
  };

  // Filtered PINs & Villages inside District Inspector
  const filteredAtlasPincodes = useMemo(() => {
    if (!atlas) return [];
    const q = villageSearch.trim().toLowerCase();
    return atlas.pincodes.filter((p) => {
      if (selectedTalukaFilter && p.taluka.toLowerCase() !== selectedTalukaFilter.toLowerCase()) {
        return false;
      }
      if (!q) return true;
      return (
        p.pincode.includes(q) ||
        p.taluka.toLowerCase().includes(q) ||
        p.villages.some((v) => v.name.toLowerCase().includes(q)) ||
        p.areas.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [atlas, selectedTalukaFilter, villageSearch]);

  const pinEntriesWithCoords = useMemo(
    () => (atlas ? atlas.pincodes.filter((p) => Boolean(p.center)) : []),
    [atlas]
  );

  const missingPinCoordCount = useMemo(
    () => (atlas ? atlas.pincodes.filter((p) => !p.center).length : 0),
    [atlas]
  );

  // Saved Workspace stores matching selected category within radius around markedPin
  const nearbySavedStores = useMemo(() => {
    if (!markedPin) return [];
    return activeMedicals
      .filter((m) => {
        const cat = m.businessCategory || 'RETAIL_MEDICAL';
        return cat === nearbyCategory;
      })
      .map((m) => ({
        store: m,
        distanceKm: calculateDistanceKm(markedPin.lat, markedPin.lng, m.lat, m.lng),
      }))
      .filter((x) => x.distanceKm <= radiusKm + 0.3)
      .sort((a, b) => a.distanceKm - b.distanceKm);
  }, [activeMedicals, markedPin, nearbyCategory, radiusKm]);

  // Live discovery strictly for chosen category around Marked Pin (Google Places or free OSM fallback)
  const handleScanNearbyCategory = async (
    categoryOverride?: BusinessCategory,
    pointOverride?: MarkedPointState
  ) => {
    const targetPoint = pointOverride || markedPin;
    if (!targetPoint) return;
    const targetCat = categoryOverride || nearbyCategory;
    if (scanSignalRef.current) scanSignalRef.current.cancelled = true;
    const signal = { cancelled: false };
    scanSignalRef.current = signal;

    setScanningNearby(true);
    setScanProgress(null);
    setNotice(null);

    try {
      const results = await scanCategoryAroundPoint(placesLib, {
        origin: { lat: targetPoint.lat, lng: targetPoint.lng },
        radiusKm,
        category: targetCat,
        locationLabel: [targetPoint.village || targetPoint.taluka || activePlaceTitle, selectedState]
          .filter(Boolean)
          .join(', '),
        onProgress: (info) => {
          if (!signal.cancelled) {
            setScanProgress(info);
            setDiscovered(info.items);
          }
        },
        signal,
      });

      if (!signal.cancelled) {
        setDiscovered(results);
        if (results.length === 0) {
          setNotice(
            lang === 'gu'
              ? `આ પોઈન્ટથી ${radiusKm} km માં ${BUSINESS_CATEGORY_LABELS[targetCat]} મળ્યા નથી. Radius વધારીને ફરી ચેક કરો.`
              : `No ${BUSINESS_CATEGORY_LABELS[targetCat]} found within ${radiusKm} km. Try increasing radius.`
          );
        }
      }
    } catch (err) {
      if (!signal.cancelled && !triggerQuotaEventIfNeeded(err)) {
        setNotice('Unable to query nearby places right now.');
      }
    } finally {
      if (scanSignalRef.current === signal) {
        setScanningNearby(false);
        setScanProgress(null);
      }
    }
  };

  const handleStopScan = () => {
    if (scanSignalRef.current) scanSignalRef.current.cancelled = true;
    setScanningNearby(false);
    setScanProgress(null);
  };

  const handleSaveDiscovered = async (store: DiscoveredPharmacy) => {
    if (!permissions.canAddMedical) return;
    setSavingPlaceId(store.placeId);
    setNotice(null);
    try {
      await addMedical({
        name: store.name,
        phone: store.phone || 'Not listed',
        address: store.address,
        state: store.state || selectedState,
        district: store.district || activePlaceTitle,
        taluka: markedPin?.taluka || '',
        village: markedPin?.village || '',
        city: store.city || activePlaceTitle,
        pincode: store.pincode || markedPin?.pincode || '',
        mapsLink:
          store.mapsUri ||
          buildGoogleMapsDirectionsUrl(store.lat, store.lng, store.placeId, store.name),
        placeId: store.placeId,
        lat: store.lat,
        lng: store.lng,
        source: 'NEARBY_SEARCH',
        businessCategory: store.businessCategory || nearbyCategory,
      });
      setNotice(`Saved "${store.name}" to Workspace.`);
    } catch (err: any) {
      setNotice(formatFirestoreErrorMessage(err) || 'Unable to save store.');
    } finally {
      setSavingPlaceId(null);
    }
  };

  const handleSaveMarkedPointAsMyMedical = () => {
    if (!markedPin) return;
    onOpenAddMedical({
      name: markedPin.village ? `My Medical - ${markedPin.village}` : 'My Medical Store',
      state: markedPin.state || selectedState,
      district: markedPin.district || activePlaceTitle,
      taluka: markedPin.taluka || '',
      village: markedPin.village || '',
      city: markedPin.city || activePlaceTitle,
      pincode: markedPin.pincode || '',
      address: markedPin.label,
      lat: markedPin.lat,
      lng: markedPin.lng,
      source: 'MANUAL',
      businessCategory: 'RETAIL_MEDICAL',
      isFavorite: true,
    });
  };

  const handleExportDistrictVillagesExcel = () => {
    if (!atlas) return;
    const rows = atlas.pincodes.flatMap((p) =>
      (p.villages.length > 0
        ? p.villages
        : [{ name: p.areas[0] || p.taluka, branchType: 'Post Office', pincode: p.pincode, taluka: p.taluka, deliveryStatus: 'Delivery' }]
      ).map((v) => ({
        state: atlas.state,
        district: atlas.district,
        taluka: v.taluka || p.taluka,
        village: v.name,
        branchType: v.branchType,
        pincode: p.pincode,
        lat: p.center?.lat,
        lng: p.center?.lng,
      }))
    );
    downloadDistrictAtlasCsv(rows, `${atlas.state}_${atlas.district}`);
  };

  const handleExportNearbyExcel = () => {
    if (discovered.length > 0) {
      downloadDiscoveredExcelCsv(
        discovered,
        `${activePlaceTitle}_${nearbyCategory.toLowerCase()}_nearby`
      );
    } else if (nearbySavedStores.length > 0) {
      downloadMedicalsExcelCsv(
        nearbySavedStores.map((x) => x.store),
        `${activePlaceTitle}_${nearbyCategory.toLowerCase()}_saved`
      );
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl md:text-2xl font-bold tracking-tight text-slate-900">
            {lang === 'gu'
              ? 'જિલ્લા બોર્ડર, ગામ-પિનકોડ અને મારું મેડિકલ મેપ'
              : 'All-India District Boundary, Village/PIN & Nearby Explorer'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {lang === 'gu'
              ? 'કોઈપણ રાજ્ય/જિલ્લો પસંદ કરો, બોર્ડર લાઈન અને બધા ગામ-પિનકોડ જુઓ, તમારું મેડિકલ માર્ક કરો અને નજીકના મેડિકલ/એજન્સી શોધો.'
              : 'Select any Indian district or city to render its border polygon, all talukas, villages & PIN codes, mark your medical pin, and discover nearby agencies.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={togglePinDistrict}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold cursor-pointer whitespace-nowrap ${
              isPinned
                ? 'border-teal-600 bg-teal-50 text-teal-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {isPinned ? <BookmarkCheck className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
            {isPinned ? 'Pinned in Atlas File' : 'Pin District Map'}
          </button>

          <button
            type="button"
            onClick={handleExportDistrictVillagesExcel}
            disabled={!atlas || atlas.pincodes.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-teal-700" />
            {lang === 'gu' ? 'ગામ અને પિનકોડ Excel' : 'District Villages + PIN Excel'}
          </button>
        </div>
      </div>

      {/* Pinned All-India District Maps "File" Strip */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
        <span className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
          {lang === 'gu' ? 'સેવ કરેલા જિલ્લા મેપ્સ:' : 'Saved District File:'}
        </span>
        {pinnedDistricts.map((item) => {
          const active =
            item.state.toLowerCase() === selectedState.toLowerCase() &&
            item.district.toLowerCase() === activePlaceTitle.toLowerCase();
          return (
            <button
              key={`${item.state}_${item.district}`}
              type="button"
              onClick={() => {
                setSelectedState(item.state);
                setSelectedDistrict(item.district);
                setCustomCityQuery('');
                void loadDistrictTerritory(item.state, item.district);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                active
                  ? 'border-teal-600 bg-teal-700 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span>{item.district}</span>
              <span className={`text-[10px] ${active ? 'text-teal-100' : 'text-slate-400'}`}>
                {item.state.slice(0, 3).toUpperCase()}
              </span>
            </button>
          );
        })}
      </div>

      {/* State, District & Custom City / Taluka Selector Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-3">
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">
            {lang === 'gu' ? 'રાજ્ય (All India State / UT)' : 'State / Union Territory (36)'}
          </label>
          <select
            value={selectedState}
            onChange={(e) => {
              const nextState = e.target.value;
              const nextList = getDistrictsForState(nextState);
              const firstDist = nextList[0] || '';
              setSelectedState(nextState);
              setSelectedDistrict(firstDist);
              setCustomCityQuery('');
              if (firstDist) void loadDistrictTerritory(nextState, firstDist);
            }}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-900"
          >
            {INDIA_STATES_AND_DISTRICTS.map((s) => (
              <option key={s.code} value={s.state}>
                {s.state} ({s.districts.length})
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-3">
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">
            {lang === 'gu' ? 'જિલ્લો (District)' : 'District (760+ India)'}
          </label>
          <select
            value={selectedDistrict}
            onChange={(e) => {
              const nextDist = e.target.value;
              setSelectedDistrict(nextDist);
              setCustomCityQuery('');
              if (nextDist) void loadDistrictTerritory(selectedState, nextDist);
            }}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-900"
          >
            {districtOptions.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (customCityQuery.trim()) {
              void loadDistrictTerritory(selectedState, customCityQuery.trim());
            }
          }}
          className="md:col-span-4 flex gap-2"
        >
          <div className="flex-1">
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              {lang === 'gu' ? 'અથવા શહેર / તાલુકો લખી મેપ બનાવો' : 'Or Enter Any City / Taluka Name'}
            </label>
            <input
              type="text"
              value={customCityQuery}
              onChange={(e) => setCustomCityQuery(e.target.value)}
              placeholder="e.g. Ankleshwar, Bharuch, Vapi, Gandhidham..."
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={loadingTerritory || !customCityQuery.trim()}
            className="self-end inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Search className="w-3.5 h-3.5" />
            {lang === 'gu' ? 'મેપ બનાવો' : 'Load Map'}
          </button>
        </form>

        <div className="md:col-span-2 flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={handleLocateGpsPin}
            disabled={locatingGps}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-teal-600 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer whitespace-nowrap"
          >
            <Crosshair className="w-3.5 h-3.5" />
            {locatingGps ? 'Locating…' : lang === 'gu' ? 'મારું GPS લોકેશન' : 'Use My GPS'}
          </button>
        </div>

        {/* Summary Metrics & Map Layers Row */}
        {atlas && (
          <div className="md:col-span-12 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-slate-600">
              <span className="font-bold text-slate-900">
                {atlas.district}, {atlas.state}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                <strong className="font-mono tabular-nums text-slate-900">{atlas.totalTalukas}</strong>{' '}
                {lang === 'gu' ? 'તાલુકા' : 'Talukas'}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                <strong className="font-mono tabular-nums text-slate-900">{atlas.totalVillages}</strong>{' '}
                {lang === 'gu' ? 'ગામ / એરિયા' : 'Villages / Areas'}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                <strong className="font-mono tabular-nums text-slate-900">{atlas.totalPincodes}</strong>{' '}
                {lang === 'gu' ? 'પિનકોડ' : 'PIN Codes'}
              </span>
              {boundary && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[11px] text-teal-700 font-medium">
                    {boundary.source === 'OSM_POLYGON'
                      ? lang === 'gu'
                        ? 'સત્તાવાર બોર્ડર લાઈન સક્રિય'
                        : 'Official District Border Polygon'
                      : 'Region Boundary Box'}
                  </span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowBorderLayer((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                  showBorderLayer
                    ? 'border-teal-600 bg-teal-50 text-teal-800'
                    : 'border-slate-200 bg-white text-slate-600'
                }`}
              >
                <Layers className="w-3 h-3" /> Border Line
              </button>
              <button
                type="button"
                onClick={() => setShowPinMarkers((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                  showPinMarkers
                    ? 'border-teal-600 bg-teal-50 text-teal-800'
                    : 'border-slate-200 bg-white text-slate-600'
                }`}
              >
                <MapPin className="w-3 h-3" /> PIN Labels ({pinEntriesWithCoords.length})
              </button>
              {missingPinCoordCount > 0 && (
                <button
                  type="button"
                  disabled={resolvingMorePins}
                  onClick={() => void handleResolveMorePins()}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                >
                  {resolvingMorePins ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Compass className="w-3 h-3 text-teal-700" />
                  )}
                  Plot +{Math.min(24, missingPinCoordCount)} More PINs
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {territoryError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800">
          {territoryError}
        </div>
      )}

      {notice && (
        <div className="rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs text-teal-900 flex items-center justify-between gap-2">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-teal-700 hover:text-teal-900 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Split Viewport: Map Canvas + Synchronized Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left: Google Map with Border GeoJSON + PIN Labels + Mark My Medical */}
        <div className="xl:col-span-7 space-y-3">
          {/* Interactive Anchor Bar */}
          <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setMarkMode((m) => !m)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  markMode
                    ? 'border-rose-600 bg-rose-50 text-rose-800'
                    : 'border-slate-200 bg-slate-50 text-slate-700'
                }`}
              >
                <MapPin className="w-3.5 h-3.5" />
                {markMode
                  ? lang === 'gu'
                    ? 'મેપ પર ક્લિક કરી પિન માર્ક કરો: ચાલુ'
                    : 'Click Map to Mark Location: ON'
                  : 'Mark Mode: OFF'}
              </button>

              {markedPin && (
                <span className="text-xs text-slate-600 truncate max-w-[240px]" title={markedPin.label}>
                  {markedPin.label}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={radiusKm}
                onChange={(e) => setRadiusKm(Number(e.target.value))}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800"
              >
                {RADIUS_OPTIONS.map((km) => (
                  <option key={km} value={km}>
                    {km} km radius
                  </option>
                ))}
              </select>

              {markedPin && permissions.canAddMedical && (
                <button
                  type="button"
                  onClick={handleSaveMarkedPointAsMyMedical}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer whitespace-nowrap"
                >
                  <Store className="w-3.5 h-3.5" />
                  {lang === 'gu' ? 'મારું મેડિકલ સેવ કરો' : 'Save as My Medical'}
                </button>
              )}
            </div>
          </div>

          {/* Map Box */}
          <InteractiveMapFrame
            className="rounded-xl border border-slate-200 overflow-hidden bg-slate-100 h-[470px] lg:h-[600px]"
            hasCircle={Boolean(markedPin)}
            showCircle={showRadiusCircle}
            onToggleCircle={() => setShowRadiusCircle((v) => !v)}
            pinMode={markMode}
            onTogglePinMode={() => setMarkMode((m) => !m)}
            locatingGps={locatingGps}
            onDetectGps={handleLocateGpsPin}
            onSearchLocation={(res) => {
              if (map) {
                map.panTo({ lat: res.lat, lng: res.lng });
                map.setZoom(res.pincode ? 13 : 12);
              }
              const nextPt: MarkedPointState = {
                lat: res.lat,
                lng: res.lng,
                label: res.label,
                pincode: res.pincode,
                district: res.district || activePlaceTitle,
                state: res.state || selectedState,
                city: res.label,
              };
              setInspectorTab('NEARBY');
              void placeAnchorPin(nextPt, false);
              void handleScanNearbyCategory(nearbyCategory, nextPt);
            }}
          >
            {loadingTerritory && (
              <div className="absolute top-14 left-1/2 -translate-x-1/2 z-[450] rounded-lg border border-slate-200 bg-white/95 px-3.5 py-2 shadow-sm inline-flex items-center gap-2 text-xs font-semibold text-slate-800">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700" />
                Loading {activePlaceTitle} boundary &amp; villages…
              </div>
            )}

            {mapsApiKey ? (
              <>
                <GoogleMap
                  mapId="DEMO_MAP_ID"
                  renderingType={RenderingType.VECTOR}
                  defaultCenter={{ lat: 21.7051, lng: 72.9959 }}
                  defaultZoom={9}
                  gestureHandling="greedy"
                  isFractionalZoomEnabled={true}
                  rotateControl={true}
                  headingInteractionEnabled={true}
                  tiltInteractionEnabled={true}
                  zoomControl={true}
                  internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                  style={{ width: '100%', height: '100%' }}
              onClick={(ev) => {
                if (!markMode) return;
                const clicked = ev.detail?.latLng;
                if (clicked) {
                  const pt: MarkedPointState = {
                    lat: clicked.lat,
                    lng: clicked.lng,
                    label: `Marked Pin (${clicked.lat.toFixed(4)}, ${clicked.lng.toFixed(4)})`,
                    district: activePlaceTitle,
                    state: selectedState,
                    city: activePlaceTitle,
                  };
                  void placeAnchorPin(pt, true);
                  setInspectorTab('NEARBY');
                  void handleScanNearbyCategory(nearbyCategory, pt);
                }
              }}
            >
              {/* Marked "My Medical / Anchor" Pin */}
              {markedPin && (
                <AdvancedMarker
                  position={{ lat: markedPin.lat, lng: markedPin.lng }}
                  title={markedPin.label}
                  zIndex={90}
                  onClick={() => setSelection({ kind: 'MARKED' })}
                >
                  <Pin background="#DC2626" borderColor="#FFFFFF" glyphColor="#FFFFFF" scale={1.15} />
                </AdvancedMarker>
              )}

              {/* Verified PIN Code + Area Markers inside the District */}
              {showPinMarkers &&
                pinEntriesWithCoords.map((entry) => {
                  if (!entry.center) return null;
                  const shortArea = entry.villages[0]?.name || entry.areas[0] || entry.taluka;
                  return (
                    <AdvancedMarker
                      key={`pin_${entry.pincode}`}
                      position={entry.center}
                      title={`${entry.pincode} - ${shortArea} (${entry.taluka})`}
                      zIndex={25}
                      onClick={() => {
                        setSelection({ kind: 'PINCODE', entry });
                        void placeAnchorPin(
                          {
                            lat: entry.center!.lat,
                            lng: entry.center!.lng,
                            label: `${shortArea} (${entry.pincode})`,
                            village: shortArea,
                            taluka: entry.taluka,
                            pincode: entry.pincode,
                            district: activePlaceTitle,
                            state: selectedState,
                            city: shortArea,
                          },
                          false
                        );
                      }}
                    >
                      <div className="rounded-md border border-teal-700 bg-white/95 px-1.5 py-0.5 shadow-sm text-[10px] leading-tight text-slate-900 hover:bg-teal-50 transition-colors max-w-[115px]">
                        <div className="font-mono font-bold text-teal-800 tabular-nums">
                          {entry.pincode}
                        </div>
                        <div className="truncate text-[9px] text-slate-600">{shortArea}</div>
                      </div>
                    </AdvancedMarker>
                  );
                })}

              {/* Nearby Saved Workspace Stores in Selected Category */}
              {nearbySavedStores.map(({ store }) => (
                <AdvancedMarker
                  key={`saved_${store.medicalId}`}
                  position={{ lat: store.lat, lng: store.lng }}
                  title={store.name}
                  zIndex={60}
                  onClick={() => setSelection({ kind: 'SAVED', store })}
                >
                  <Pin background="#0F766E" borderColor="#FFFFFF" glyphColor="#FFFFFF" />
                </AdvancedMarker>
              ))}

              {/* Nearby Google Discovered Stores / Agencies */}
              {discovered.map((store) => (
                <AdvancedMarker
                  key={`disc_${store.placeId}`}
                  position={{ lat: store.lat, lng: store.lng }}
                  title={store.name}
                  zIndex={55}
                  onClick={() => setSelection({ kind: 'DISCOVERED', store })}
                >
                  <Pin background="#2563EB" borderColor="#FFFFFF" glyphColor="#FFFFFF" scale={0.95} />
                </AdvancedMarker>
              ))}

              {/* InfoWindow */}
              {selection && (
                <InfoWindow
                  position={
                    selection.kind === 'MARKED' && markedPin
                      ? { lat: markedPin.lat, lng: markedPin.lng }
                      : selection.kind === 'PINCODE' && selection.entry.center
                        ? selection.entry.center
                        : selection.kind === 'SAVED' || selection.kind === 'DISCOVERED'
                          ? { lat: selection.store.lat, lng: selection.store.lng }
                          : { lat: 21.7051, lng: 72.9959 }
                  }
                  onCloseClick={() => setSelection(null)}
                >
                  {selection.kind === 'MARKED' && markedPin ? (
                    <div className="max-w-xs p-1 space-y-2 text-xs text-slate-800">
                      <div className="font-bold text-slate-900 text-sm">{markedPin.label}</div>
                      <p className="text-slate-600">
                        {markedPin.taluka ? `${markedPin.taluka} · ` : ''}
                        {markedPin.district || activePlaceTitle}, {markedPin.state || selectedState}
                        {markedPin.pincode ? ` · ${markedPin.pincode}` : ''}
                      </p>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setInspectorTab('NEARBY');
                            void handleScanNearbyCategory();
                          }}
                          className="inline-flex items-center gap-1 rounded bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                        >
                          <Sparkles className="w-3 h-3" /> Find Nearby Around Here
                        </button>
                        {permissions.canAddMedical && (
                          <button
                            type="button"
                            onClick={handleSaveMarkedPointAsMyMedical}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-800 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" /> Save My Medical
                          </button>
                        )}
                      </div>
                    </div>
                  ) : selection.kind === 'PINCODE' ? (
                    <div className="max-w-xs p-1 space-y-2 text-xs text-slate-800">
                      <div className="font-bold text-slate-900 text-sm font-mono tabular-nums">
                        PIN {selection.entry.pincode} · {selection.entry.taluka}
                      </div>
                      <p className="text-slate-600 text-[11px]">
                        {selection.entry.villages.slice(0, 8).map((v) => v.name).join(', ')}
                        {selection.entry.villages.length > 8
                          ? ` (+${selection.entry.villages.length - 8} more)`
                          : ''}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setInspectorTab('NEARBY');
                          void handleScanNearbyCategory();
                        }}
                        className="inline-flex items-center gap-1 rounded bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" /> Scan Medical / Agency Here
                      </button>
                    </div>
                  ) : selection.kind === 'SAVED' ? (
                    <div className="max-w-xs p-1 space-y-2 text-xs text-slate-800">
                      <div className="font-bold text-slate-900 text-sm">{selection.store.name}</div>
                      <p className="text-[11px] text-teal-800 font-semibold">
                        {BUSINESS_CATEGORY_LABELS[selection.store.businessCategory || 'RETAIL_MEDICAL']}
                      </p>
                      <p className="text-slate-600">{selection.store.address}</p>
                      <p className="font-mono text-slate-700">{selection.store.phone}</p>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        <a
                          href={formatTelLink(selection.store.phone)}
                          className="inline-flex items-center gap-1 rounded bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white"
                        >
                          <Phone className="w-3 h-3" /> Call
                        </a>
                        <button
                          type="button"
                          onClick={() => onSelectMedical(selection.store)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-800 cursor-pointer"
                        >
                          <ExternalLink className="w-3 h-3" /> Profile
                        </button>
                      </div>
                    </div>
                  ) : selection.kind === 'DISCOVERED' ? (
                    <div className="max-w-xs p-1 space-y-2 text-xs text-slate-800">
                      <div className="font-bold text-slate-900 text-sm">{selection.store.name}</div>
                      <p className="text-slate-600">{selection.store.address}</p>
                      {selection.store.phone && (
                        <p className="font-mono text-slate-700">{selection.store.phone}</p>
                      )}
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {selection.store.phone && (
                          <a
                            href={formatTelLink(selection.store.phone)}
                            className="inline-flex items-center gap-1 rounded bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white"
                          >
                            <Phone className="w-3 h-3" /> Call
                          </a>
                        )}
                        <a
                          href={
                            selection.store.mapsUri ||
                            buildGoogleMapsDirectionsUrl(
                              selection.store.lat,
                              selection.store.lng,
                              selection.store.placeId,
                              selection.store.name
                            )
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-800"
                        >
                          <Navigation className="w-3 h-3 text-blue-600" /> Map
                        </a>
                        {permissions.canAddMedical &&
                          !findDuplicateMedical(
                            {
                              name: selection.store.name,
                              phone: selection.store.phone || '',
                              placeId: selection.store.placeId,
                              lat: selection.store.lat,
                              lng: selection.store.lng,
                              city: selection.store.city,
                            },
                            activeMedicals
                          ) && (
                            <button
                              type="button"
                              onClick={() => void handleSaveDiscovered(selection.store)}
                              className="inline-flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                            >
                              <Plus className="w-3 h-3" /> Save
                            </button>
                          )}
                      </div>
                    </div>
                  ) : null}
                </InfoWindow>
              )}
                </GoogleMap>

                {/* Compact Bottom Legend */}
                <div className="absolute bottom-3 left-3 rounded-lg border border-slate-200 bg-white/95 px-3 py-1.5 text-[11px] text-slate-700 shadow-sm flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-600 inline-block" /> My Marked Pin
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-teal-700 inline-block" /> Saved
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-blue-600 inline-block" /> Live Nearby
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-0.5 bg-teal-700 inline-block" /> District Border
                  </span>
                </div>
              </>
            ) : (
              <FreeIndiaMap
                center={
                  markedPin
                    ? { lat: markedPin.lat, lng: markedPin.lng }
                    : boundary?.center || getDistrictCenter(selectedState, selectedDistrict)
                }
                zoom={11}
                fitBoundsBbox={!markedPin || selection?.kind !== 'MARKED' ? boundary?.bbox || null : null}
                geojsonBoundary={showBorderLayer ? boundary?.geojson || null : null}
                userLocation={
                  markedPin
                    ? { lat: markedPin.lat, lng: markedPin.lng, label: markedPin.label }
                    : null
                }
                radiusKm={markedPin && showRadiusCircle ? radiusKm : undefined}
                radiusColor="#0F766E"
                interactivePinMode={markMode}
                onMapClick={(clickedLat, clickedLng) => {
                  if (!markMode) return;
                  const pt: MarkedPointState = {
                    lat: clickedLat,
                    lng: clickedLng,
                    label: `Marked Pin (${clickedLat.toFixed(4)}, ${clickedLng.toFixed(4)})`,
                    district: activePlaceTitle,
                    state: selectedState,
                    city: activePlaceTitle,
                  };
                  void placeAnchorPin(pt, true);
                  setInspectorTab('NEARBY');
                  void handleScanNearbyCategory(nearbyCategory, pt);
                }}
                onMarkerClick={(marker) => {
                  if (marker.id.startsWith('pin_')) {
                    const pinCode = marker.id.replace('pin_', '');
                    const entry = pinEntriesWithCoords.find((p) => p.pincode === pinCode);
                    if (entry && entry.center) {
                      const shortArea = entry.villages[0]?.name || entry.areas[0] || entry.taluka;
                      setSelection({ kind: 'PINCODE', entry });
                      void placeAnchorPin(
                        {
                          lat: entry.center.lat,
                          lng: entry.center.lng,
                          label: `${shortArea} (${entry.pincode})`,
                          village: shortArea,
                          taluka: entry.taluka,
                          pincode: entry.pincode,
                          district: activePlaceTitle,
                          state: selectedState,
                          city: shortArea,
                        },
                        false
                      );
                    }
                  } else if (marker.id.startsWith('saved_')) {
                    const id = marker.id.replace('saved_', '');
                    const found = nearbySavedStores.find((x) => x.store.medicalId === id)?.store;
                    if (found) setSelection({ kind: 'SAVED', store: found });
                  } else if (marker.id.startsWith('disc_')) {
                    const pid = marker.id.replace('disc_', '');
                    const found = discovered.find((d) => d.placeId === pid);
                    if (found) setSelection({ kind: 'DISCOVERED', store: found });
                  }
                }}
                markers={[
                  ...(showPinMarkers
                    ? pinEntriesWithCoords
                        .filter((e) => Boolean(e.center))
                        .map(
                          (entry): FreeMapMarker => ({
                            id: `pin_${entry.pincode}`,
                            lat: entry.center!.lat,
                            lng: entry.center!.lng,
                            title: `${entry.pincode} · ${entry.taluka}`,
                            subtitle: entry.villages[0]?.name || entry.areas[0] || entry.taluka,
                            badgeText: entry.pincode,
                            isLabelBadge: true,
                            color: '#0F766E',
                            zIndexOffset: 50,
                          })
                        )
                    : []),
                  ...nearbySavedStores.map(
                    ({ store }): FreeMapMarker => ({
                      id: `saved_${store.medicalId}`,
                      lat: store.lat,
                      lng: store.lng,
                      title: store.name,
                      subtitle: BUSINESS_CATEGORY_LABELS[store.businessCategory || 'RETAIL_MEDICAL'],
                      address: store.address,
                      phone: store.phone,
                      color: '#0F766E',
                      zIndexOffset: 150,
                    })
                  ),
                  ...discovered.map(
                    (store): FreeMapMarker => ({
                      id: `disc_${store.placeId}`,
                      lat: store.lat,
                      lng: store.lng,
                      title: store.name,
                      subtitle: BUSINESS_CATEGORY_LABELS[store.businessCategory || nearbyCategory],
                      address: store.address,
                      phone: store.phone,
                      color: '#2563EB',
                      zIndexOffset: 120,
                    })
                  ),
                ]}
              />
            )}
          </InteractiveMapFrame>
        </div>

        {/* Right: Synchronized District Inspector (Tab 1: All Villages & PINs | Tab 2: Nearby 4-Category Explorer) */}
        <div className="xl:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col max-h-[665px]">
          {/* Dual Mode Switcher */}
          <div className="grid grid-cols-2 border-b border-slate-200 bg-slate-50 p-1 gap-1">
            <button
              type="button"
              onClick={() => setInspectorTab('VILLAGES')}
              className={`rounded-lg py-2 px-3 text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                inspectorTab === 'VILLAGES'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {lang === 'gu'
                ? `બધા ગામ અને PIN (${atlas?.totalVillages ?? 0})`
                : `District Villages & PINs (${atlas?.totalVillages ?? 0})`}
            </button>
            <button
              type="button"
              onClick={() => setInspectorTab('NEARBY')}
              className={`rounded-lg py-2 px-3 text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                inspectorTab === 'NEARBY'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {lang === 'gu'
                ? `નજીકના મેડિકલ / એજન્સી (${nearbySavedStores.length + discovered.length})`
                : `Nearby Around Pin (${nearbySavedStores.length + discovered.length})`}
            </button>
          </div>

          {inspectorTab === 'VILLAGES' ? (
            <div className="flex flex-col flex-1 min-h-0">
              {/* Taluka & Search Filters */}
              <div className="p-3 border-b border-slate-100 space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      value={villageSearch}
                      onChange={(e) => setVillageSearch(e.target.value)}
                      placeholder={
                        lang === 'gu'
                          ? 'ગામ, તાલુકો અથવા પિનકોડ શોધો...'
                          : 'Search village, area or 6-digit PIN...'
                      }
                      className="w-full rounded-lg border border-slate-200 pl-8 pr-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                  <select
                    value={selectedTalukaFilter}
                    onChange={(e) => setSelectedTalukaFilter(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                  >
                    <option value="">
                      All Talukas ({atlas?.talukas.length ?? 0})
                    </option>
                    {atlas?.talukas.map((t) => (
                      <option key={t.taluka} value={t.taluka}>
                        {t.taluka} ({t.villageCount} areas · {t.pincodeCount} PINs)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Complete Taluka -> PIN -> Every Village List */}
              <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                {loadingTerritory ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    Loading all villages, talukas &amp; PIN codes…
                  </div>
                ) : filteredAtlasPincodes.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No matching villages or PIN codes found in {activePlaceTitle}.
                  </div>
                ) : (
                  filteredAtlasPincodes.map((entry) => (
                    <div key={entry.pincode} className="p-3.5 space-y-2 hover:bg-slate-50/70">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-mono font-bold text-teal-800 tabular-nums">
                              {entry.pincode}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="font-semibold text-slate-900 truncate">
                              {entry.taluka} Taluka
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 tabular-nums">
                            {entry.villages.length} villages / post offices
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            void handleSelectVillageOrPin({
                              pincode: entry.pincode,
                              taluka: entry.taluka,
                              villageName: entry.villages[0]?.name || entry.areas[0],
                              center: entry.center,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-teal-600 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer shrink-0 whitespace-nowrap"
                        >
                          <MapPin className="w-3 h-3" />
                          {lang === 'gu' ? 'મેપ પર માર્ક' : 'Mark PIN'}
                        </button>
                      </div>

                      {/* Clickable Villages / Areas inside this PIN */}
                      <div className="flex flex-wrap gap-1.5">
                        {entry.villages.map((v, i) => (
                          <button
                            key={`${entry.pincode}_${v.name}_${i}`}
                            type="button"
                            onClick={() =>
                              void handleSelectVillageOrPin({
                                pincode: entry.pincode,
                                taluka: v.taluka || entry.taluka,
                                villageName: v.name,
                                center: entry.center,
                              })
                            }
                            className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700 hover:border-teal-500 hover:text-teal-800 cursor-pointer"
                          >
                            {v.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-col flex-1 min-h-0">
              {/* 4-Category Strict Switcher + Live Scan */}
              <div className="p-3 border-b border-slate-100 space-y-2.5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 bg-slate-100 p-1 rounded-lg">
                  {CATEGORY_TABS.map((tab) => {
                    const active = nearbyCategory === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => {
                          setNearbyCategory(tab.id);
                          setDiscovered([]);
                          if (markedPin) {
                            void handleScanNearbyCategory(tab.id, markedPin);
                          }
                        }}
                        className={`rounded-md px-2 py-1.5 text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap truncate ${
                          active
                            ? 'bg-white text-teal-800 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {lang === 'gu' ? tab.gu : tab.en}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  {scanningNearby ? (
                    <button
                      type="button"
                      onClick={handleStopScan}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800 cursor-pointer whitespace-nowrap"
                    >
                      <X className="w-3.5 h-3.5" />
                      Stop Scan ({scanProgress?.uniqueFound ?? 0} found…)
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!markedPin}
                      onClick={() => void handleScanNearbyCategory()}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {lang === 'gu'
                        ? `માર્ક પિનની ${radiusKm} km માં શોધો`
                        : `Scan ${BUSINESS_CATEGORY_LABELS[nearbyCategory].split(' ')[0]} (${radiusKm} km)`}
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={discovered.length === 0 && nearbySavedStores.length === 0}
                    onClick={handleExportNearbyExcel}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-teal-700" /> Excel
                  </button>
                </div>
              </div>

              {/* Nearby Results List */}
              <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                {nearbySavedStores.map(({ store, distanceKm }) => (
                  <div key={`ns_${store.medicalId}`} className="p-3.5 space-y-1.5 hover:bg-slate-50">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (map) {
                            map.panTo({ lat: store.lat, lng: store.lng });
                            map.setZoom(15);
                          }
                          setSelection({ kind: 'SAVED', store });
                        }}
                        className="text-left text-xs font-bold text-slate-900 hover:text-teal-700 cursor-pointer"
                      >
                        {store.name}
                      </button>
                      <span className="text-[11px] font-mono text-teal-800 font-semibold tabular-nums shrink-0">
                        {distanceKm.toFixed(1)} km · Saved
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 line-clamp-2">{store.address}</p>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] font-mono text-slate-500">{store.phone}</span>
                      <div className="flex items-center gap-1.5">
                        <a
                          href={formatTelLink(store.phone)}
                          className="inline-flex items-center gap-1 rounded bg-teal-700 px-2 py-1 text-[10px] font-semibold text-white"
                        >
                          <Phone className="w-3 h-3" /> Call
                        </a>
                        <button
                          type="button"
                          onClick={() => onSelectMedical(store)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[10px] font-semibold text-slate-700 cursor-pointer"
                        >
                          Profile
                        </button>
                      </div>
                    </div>
                  </div>
                ))}

                {discovered.map((store) => {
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
                  return (
                    <div key={`nd_${store.placeId}`} className="p-3.5 space-y-1.5 bg-blue-50/20 hover:bg-blue-50/40">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            if (map) {
                              map.panTo({ lat: store.lat, lng: store.lng });
                              map.setZoom(15);
                            }
                            setSelection({ kind: 'DISCOVERED', store });
                          }}
                          className="text-left text-xs font-bold text-slate-900 hover:text-blue-700 cursor-pointer"
                        >
                          {store.name}
                        </button>
                        <span className="text-[11px] font-mono text-blue-700 font-semibold tabular-nums shrink-0">
                          {typeof store.distanceKm === 'number' ? `${store.distanceKm.toFixed(1)} km` : ''}
                          {store.pincode ? ` · ${store.pincode}` : ''}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 line-clamp-2">{store.address}</p>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="text-[11px] font-mono text-slate-500">
                          {store.phone || 'Phone on Maps'}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {store.phone && (
                            <>
                              <a
                                href={formatTelLink(store.phone)}
                                className="inline-flex items-center gap-1 rounded bg-teal-700 px-2 py-1 text-[10px] font-semibold text-white"
                              >
                                <Phone className="w-3 h-3" /> Call
                              </a>
                              <a
                                href={formatWhatsAppLink(store.phone, store.name)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-emerald-700"
                              >
                                WA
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
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-700"
                          >
                            <Navigation className="w-3 h-3 text-blue-600" />
                          </a>
                          {isDup ? (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700">
                              <CheckCircle2 className="w-3 h-3" /> Saved
                            </span>
                          ) : (
                            permissions.canAddMedical && (
                              <button
                                type="button"
                                disabled={savingPlaceId === store.placeId}
                                onClick={() => void handleSaveDiscovered(store)}
                                className="inline-flex items-center gap-1 rounded bg-slate-900 px-2 py-1 text-[10px] font-semibold text-white cursor-pointer"
                              >
                                <Plus className="w-3 h-3" /> Save
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {nearbySavedStores.length === 0 && discovered.length === 0 && (
                  <div className="p-8 text-center space-y-2">
                    <p className="text-xs font-medium text-slate-600">
                      {lang === 'gu'
                        ? `માર્ક કરેલા લોકેશનની ${radiusKm} km આજુબાજુ ${BUSINESS_CATEGORY_LABELS[nearbyCategory]} જોવા "શોધો" બટન દબાવો.`
                        : `Click "Scan" above to find ${BUSINESS_CATEGORY_LABELS[nearbyCategory]} within ${radiusKm} km of your marked pin.`}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
