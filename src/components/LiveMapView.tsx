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
import { Marker, MarkerClusterer } from '@googlemaps/markerclusterer';
import {
  CheckCircle2,
  Crosshair,
  ExternalLink,
  Navigation,
  Phone,
  Plus,
  Search,
  Sparkles,
  Star,
} from 'lucide-react';
import { DiscoveredPharmacy, MedicalStore } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { useLanguage } from '../contexts/LanguageContext';
import { INDIA_STATES_AND_DISTRICTS, getDistrictsForState, getStateCenter } from '../data/indiaLocations';
import { getDistrictCenter } from '../data/indiaGeoHierarchy';
import {
  buildGoogleMapsDirectionsUrl,
  calculateDistanceKm,
  detectDeviceGps,
  findDuplicateMedical,
  formatTelLink,
} from '../lib/geo';
import {
  districtsMatch,
  filterRetailMedicalsOnly,
  resolveIndianAreaZeroQuota,
  reverseGeocodeIndiaZeroQuota,
  scanAreaPharmaciesDeep,
  ScanProgressInfo,
  triggerQuotaEventIfNeeded,
} from '../lib/placesHelpers';
import { formatFirestoreErrorMessage } from '../lib/firebase';
import { FreeIndiaMap, FreeMapMarker } from './FreeIndiaMap';
import { InteractiveMapFrame } from './InteractiveMapFrame';

interface LiveMapViewProps {
  onSelectMedical: (med: MedicalStore) => void;
  onOpenAddMedical: (prefill?: Partial<MedicalStore>) => void;
}

type SelectedItem =
  | { kind: 'SAVED'; store: MedicalStore }
  | { kind: 'DISCOVERED'; store: DiscoveredPharmacy };

const INDIA_CENTER = { lat: 22.5937, lng: 78.9629 };

export const LiveMapView: React.FC<LiveMapViewProps> = ({ onSelectMedical, onOpenAddMedical }) => {
  const { firebaseUser, activeMedicals, mapsApiKey, permissions, addMedical } = useAuthWorkspace();
  const { t } = useLanguage();

  const map = useMap();
  const placesLib = useMapsLibrary('places');

  const [stateFilter, setStateFilter] = useState('');
  const [districtFilter, setDistrictFilter] = useState('');
  const [searchText, setSearchText] = useState('');
  const [distanceFilterKm, setDistanceFilterKm] = useState<number>(0);
  const [categoryFilter, setCategoryFilter] = useState<'RETAIL_MEDICAL' | 'WHOLESALE' | 'ALL'>('RETAIL_MEDICAL');
  const [showDiscovered, setShowDiscovered] = useState(true);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [searchedMapCenter, setSearchedMapCenter] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [pinScanMode, setPinScanMode] = useState(false);
  const [locating, setLocating] = useState(false);

  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const [discovered, setDiscovered] = useState<DiscoveredPharmacy[]>([]);
  const [searchingPlaces, setSearchingPlaces] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgressInfo | null>(null);
  const scanSignalRef = useRef<{ cancelled: boolean } | null>(null);
  const [mapNotice, setMapNotice] = useState<string | null>(null);
  const [savingPlaceId, setSavingPlaceId] = useState<string | null>(null);
  const [selected, setSelected] = useState<SelectedItem | null>(null);

  // Clusterer marker registry (Record used instead of global Map to avoid collision)
  const [savedMarkers, setSavedMarkers] = useState<Record<string, Marker>>({});
  const clusterer = useMemo(() => {
    if (!map) return null;
    return new MarkerClusterer({ map });
  }, [map]);

  const setSavedMarkerRef = useCallback((marker: Marker | null, key: string) => {
    setSavedMarkers((prev) => {
      if ((marker && prev[key]) || (!marker && !prev[key])) return prev;
      if (marker) return { ...prev, [key]: marker };
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
  }, []);

  useEffect(() => {
    if (!clusterer) return;
    clusterer.clearMarkers();
    clusterer.addMarkers(Object.values(savedMarkers));
  }, [clusterer, savedMarkers]);

  const districtOptions = useMemo(
    () => (stateFilter ? getDistrictsForState(stateFilter) : []),
    [stateFilter]
  );

  const filteredSaved = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return activeMedicals.filter((m) => {
      const cat = m.businessCategory || 'RETAIL_MEDICAL';
      if (categoryFilter === 'RETAIL_MEDICAL' && cat !== 'RETAIL_MEDICAL') return false;
      if (categoryFilter === 'WHOLESALE' && cat === 'RETAIL_MEDICAL') return false;
      if (stateFilter && m.state.toLowerCase() !== stateFilter.toLowerCase()) return false;
      if (districtFilter && !districtsMatch(m.district, districtFilter)) return false;
      if (distanceFilterKm > 0 && userLocation) {
        if (calculateDistanceKm(userLocation.lat, userLocation.lng, m.lat, m.lng) > distanceFilterKm) {
          return false;
        }
      }
      if (q) {
        const hay = `${m.name} ${m.address} ${m.taluka || ''} ${m.village || ''} ${m.city} ${m.district} ${m.state} ${m.pincode || ''} ${m.phone}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeMedicals, categoryFilter, stateFilter, districtFilter, distanceFilterKm, userLocation, searchText]);

  // Autocomplete Suggestions (Places API New) - throttled to conserve quota
  useEffect(() => {
    const q = searchText.trim();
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
  }, [placesLib, searchText]);

  const handleUseMyLocation = async () => {
    setLocating(true);
    setMapNotice(null);
    try {
      const loc = await detectDeviceGps();
      setUserLocation(loc);
      setLocating(false);
      if (loc.isApproximate) {
        setMapNotice(
          `Centered near ${loc.areaHint || 'your network location'} (approximate). Allow Phone/Chrome Location permission for exact GPS.`
        );
      }
      if (map) {
        map.panTo(loc);
        map.setZoom(13);
      }
    } catch (err: any) {
      setLocating(false);
      setMapNotice(err?.message || 'Unable to detect current location. Check browser location permission.');
    }
  };

  const handleManualPinOnMap = async (pt: { lat: number; lng: number }) => {
    setPinScanMode(false);
    setUserLocation(pt);
    let label = `Pinned (${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)})`;
    setSearchedMapCenter({ lat: pt.lat, lng: pt.lng, label });
    try {
      const idToken = firebaseUser ? await firebaseUser.getIdToken().catch(() => undefined) : undefined;
      const rev = await reverseGeocodeIndiaZeroQuota(pt.lat, pt.lng, idToken);
      if (rev?.label) {
        label = rev.label;
        setSearchedMapCenter({ lat: pt.lat, lng: pt.lng, label });
      }
    } catch {
      // non-fatal
    }
    if (map) {
      map.panTo(pt);
      map.setZoom(13);
    }
    setMapNotice(`Manual pin placed at ${label}. Scanning nearby medical stores…`);
    void handleSearchGooglePharmacies(pt, `${label}, India`);
  };

  const handleStopScan = () => {
    if (scanSignalRef.current) scanSignalRef.current.cancelled = true;
    setSearchingPlaces(false);
    setScanProgress(null);
  };

  const handleSearchGooglePharmacies = async (centerOverride?: { lat: number; lng: number }, queryOverride?: string) => {
    if (scanSignalRef.current) scanSignalRef.current.cancelled = true;
    const signal = { cancelled: false };
    scanSignalRef.current = signal;

    setSearchingPlaces(true);
    setScanProgress(null);
    setMapNotice(null);
    try {
      const rawSearch = searchText.trim();
      const isPin = /^\d{6}$/.test(rawSearch);

      let center =
        centerOverride ||
        (userLocation && !rawSearch && !stateFilter
          ? userLocation
          : districtFilter && stateFilter
            ? getDistrictCenter(stateFilter, districtFilter)
            : stateFilter
              ? getStateCenter(stateFilter)
              : map?.getCenter()
                ? { lat: map.getCenter()!.lat(), lng: map.getCenter()!.lng() }
                : INDIA_CENTER);

      if (!centerOverride && rawSearch) {
        const idToken = firebaseUser ? await firebaseUser.getIdToken().catch(() => undefined) : undefined;
        const resolved = await resolveIndianAreaZeroQuota(rawSearch, idToken);
        if (resolved?.center) {
          center = resolved.center;
          if (map) {
            map.panTo(resolved.center);
            map.setZoom(isPin ? 13 : 12);
          }
        }
      }

      const textScope =
        queryOverride ||
        (rawSearch
          ? `${rawSearch}, India`
          : districtFilter || stateFilter
            ? `${[districtFilter, stateFilter].filter(Boolean).join(', ')}, India`
            : 'India');

      const rawMapped = await scanAreaPharmaciesDeep(placesLib, {
        textScope,
        center,
        radiusMeters: isPin ? 10000 : 25000,
        pincodeFilter: isPin ? rawSearch : undefined,
        mode: isPin ? 'PINCODE' : districtFilter ? 'DISTRICT' : rawSearch ? 'CITY' : 'GENERAL',
        onProgress: (info) => {
          if (!signal.cancelled) {
            const retail = filterRetailMedicalsOnly(info.items);
            setScanProgress({ ...info, uniqueFound: retail.length, items: retail });
            setDiscovered(retail);
            setShowDiscovered(true);
          }
        },
        signal,
      });

      const mapped = filterRetailMedicalsOnly(rawMapped);

      if (!signal.cancelled) {
        setDiscovered(mapped);
        setShowDiscovered(true);
        if (mapped.length === 0) {
          setMapNotice('No pharmacies found via Google Places in this search area.');
        } else if (map && mapped[0]) {
          map.panTo({ lat: mapped[0].lat, lng: mapped[0].lng });
          if ((map.getZoom() || 5) < 11) map.setZoom(12);
        }
      }
    } catch (err) {
      if (!signal.cancelled && !triggerQuotaEventIfNeeded(err)) {
        setMapNotice('Unable to query Google Places right now.');
      }
    } finally {
      if (scanSignalRef.current === signal) {
        setSearchingPlaces(false);
        setScanProgress(null);
      }
    }
  };

  const handlePickSuggestion = async (sugg: google.maps.places.AutocompleteSuggestion) => {
    if (!placesLib || !sugg.placePrediction) return;
    try {
      const place = sugg.placePrediction.toPlace();
      await place.fetchFields({
        fields: ['displayName', 'formattedAddress', 'location', 'viewport'],
      });
      sessionTokenRef.current = null;
      setSuggestions([]);
      const label = place.displayName || sugg.placePrediction.text.text;
      setSearchText(label);
      if (place.location && map) {
        const pos = { lat: place.location.lat(), lng: place.location.lng() };
        map.panTo(pos);
        map.setZoom(13);
        void handleSearchGooglePharmacies(pos, `medical store pharmacy near ${label}`);
      }
    } catch (err) {
      triggerQuotaEventIfNeeded(err);
    }
  };

  const handleSaveDiscovered = async (store: DiscoveredPharmacy) => {
    if (!permissions.canAddMedical) return;
    setSavingPlaceId(store.placeId);
    setMapNotice(null);
    try {
      await addMedical({
        name: store.name,
        phone: store.phone || 'Not listed',
        address: store.address,
        state: store.state || stateFilter || 'India',
        district: store.district || districtFilter || store.city || 'District',
        city: store.city || store.district || 'City',
        pincode: store.pincode || '',
        mapsLink: store.mapsUri || buildGoogleMapsDirectionsUrl(store.lat, store.lng, store.placeId, store.name),
        placeId: store.placeId,
        lat: store.lat,
        lng: store.lng,
        source: 'NEARBY_SEARCH',
      });
      setMapNotice(`Saved "${store.name}" to your private workspace.`);
    } catch (err: any) {
      setMapNotice(formatFirestoreErrorMessage(err) || 'Unable to save store.');
    } finally {
      setSavingPlaceId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">All India Live Medical Map</h1>
          <p className="text-xs text-slate-500">
            Showing <span className="font-semibold text-slate-800 tabular-nums">{filteredSaved.length}</span> saved workspace stores
            {showDiscovered && discovered.length > 0 ? (
              <> · <span className="font-semibold text-blue-700 tabular-nums">{discovered.length}</span> Google-discovered pharmacies</>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleUseMyLocation}
            disabled={locating}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <Crosshair className="w-3.5 h-3.5 text-teal-600" />
            {locating ? 'Locating…' : 'My Location'}
          </button>
          {searchingPlaces ? (
            <button
              type="button"
              onClick={handleStopScan}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Stop ({scanProgress ? scanProgress.uniqueFound : 0} found…)
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleSearchGooglePharmacies()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Discover Pharmacies Here
            </button>
          )}
          {permissions.canAddMedical && (
            <button
              type="button"
              onClick={() => onOpenAddMedical()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Medical
            </button>
          )}
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 grid grid-cols-1 md:grid-cols-12 gap-3 relative">
        <div className="md:col-span-5 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Search medical name, city, PIN, or India place..."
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

        <div className="md:col-span-3">
          <select
            value={stateFilter}
            onChange={(e) => {
              const nextState = e.target.value;
              setStateFilter(nextState);
              setDistrictFilter('');
              if (nextState && map) {
                map.panTo(getStateCenter(nextState));
                map.setZoom(7);
              } else if (!nextState && map) {
                map.panTo(INDIA_CENTER);
                map.setZoom(5);
              }
            }}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800"
          >
            <option value="">All India (28 States + 8 UTs)</option>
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
              const nextDist = e.target.value;
              setDistrictFilter(nextDist);
              if (nextDist && stateFilter && map) {
                map.panTo(getDistrictCenter(stateFilter, nextDist));
                map.setZoom(10);
              } else if (stateFilter && map) {
                map.panTo(getStateCenter(stateFilter));
                map.setZoom(7);
              }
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
            value={distanceFilterKm}
            onChange={(e) => {
              const val = Number(e.target.value);
              setDistanceFilterKm(val);
              if (val > 0 && !userLocation) handleUseMyLocation();
            }}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800"
          >
            <option value={0}>Any Distance</option>
            <option value={3}>Within 3 km</option>
            <option value={10}>Within 10 km</option>
            <option value={25}>Within 25 km</option>
            <option value={50}>Within 50 km</option>
          </select>
        </div>

        <div className="md:col-span-12 flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
          <span className="text-[11px] font-medium text-slate-500">Workspace Filter:</span>
          {(
            [
              ['RETAIL_MEDICAL', 'Retail Medicals Only'],
              ['WHOLESALE', 'Wholesale Agencies Only'],
              ['ALL', 'All Saved'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setCategoryFilter(val)}
              className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                categoryFilter === val
                  ? 'border-teal-600 bg-teal-50 text-teal-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {mapNotice && (
        <div className="rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs text-teal-900 flex items-center justify-between">
          <span>{mapNotice}</span>
          <button type="button" onClick={() => setMapNotice(null)} className="text-teal-700 font-semibold cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Map + Inside-Map Medical List Split Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <InteractiveMapFrame
          className="xl:col-span-8 rounded-xl border border-slate-200 overflow-hidden bg-slate-100 h-[440px] lg:h-[580px]"
          pinMode={pinScanMode}
          onTogglePinMode={() => setPinScanMode((p) => !p)}
          locatingGps={locating}
          onDetectGps={handleUseMyLocation}
          onSearchLocation={(res) => {
            setSearchedMapCenter({ lat: res.lat, lng: res.lng, label: res.label });
            setSearchText(res.query);
            if (map) {
              map.panTo({ lat: res.lat, lng: res.lng });
              map.setZoom(res.pincode ? 13 : 12);
            }
            void handleSearchGooglePharmacies({ lat: res.lat, lng: res.lng }, `${res.label}, India`);
          }}
        >
          {mapsApiKey ? (
            <>
              <GoogleMap
                mapId="DEMO_MAP_ID"
                renderingType={RenderingType.VECTOR}
                defaultCenter={INDIA_CENTER}
                defaultZoom={5}
                gestureHandling="greedy"
                isFractionalZoomEnabled={true}
                rotateControl={true}
                headingInteractionEnabled={true}
                tiltInteractionEnabled={true}
                zoomControl={true}
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                style={{ width: '100%', height: '100%' }}
                onClick={(ev) => {
                  if (pinScanMode && ev.detail?.latLng) {
                    void handleManualPinOnMap({ lat: ev.detail.latLng.lat, lng: ev.detail.latLng.lng });
                  }
                }}
              >
                {/* Current User Location Marker */}
                {userLocation && (
                  <AdvancedMarker position={userLocation} title="Your Current Location">
                    <Pin background="#0F172A" borderColor="#FFFFFF" glyphColor="#FFFFFF" scale={0.9} />
                  </AdvancedMarker>
                )}

                {/* Clustered Saved Workspace Medical Markers */}
                {filteredSaved.map((store) => (
                  <AdvancedMarker
                    key={store.medicalId}
                    position={{ lat: store.lat, lng: store.lng }}
                    title={store.name}
                    ref={(marker) => setSavedMarkerRef(marker, store.medicalId)}
                    onClick={() => setSelected({ kind: 'SAVED', store })}
                  >
                    <Pin
                      background={store.isFavorite ? '#D97706' : '#0D9488'}
                      borderColor="#FFFFFF"
                      glyphColor="#FFFFFF"
                    />
                  </AdvancedMarker>
                ))}

                {/* Google-Discovered Pharmacy Markers */}
                {showDiscovered &&
                  discovered.map((p) => (
                    <AdvancedMarker
                      key={`disc_${p.placeId}`}
                      position={{ lat: p.lat, lng: p.lng }}
                      title={p.name}
                      onClick={() => setSelected({ kind: 'DISCOVERED', store: p })}
                    >
                      <Pin background="#2563EB" borderColor="#FFFFFF" glyphColor="#FFFFFF" scale={0.9} />
                    </AdvancedMarker>
                  ))}

                {/* InfoWindow */}
                {selected && (
                  <InfoWindow
                    position={{ lat: selected.store.lat, lng: selected.store.lng }}
                    onCloseClick={() => setSelected(null)}
                  >
                    {selected.kind === 'SAVED' ? (
                      <div className="max-w-xs p-1 space-y-2 text-xs text-slate-800">
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-bold text-slate-900 text-sm">{selected.store.name}</div>
                          {selected.store.isFavorite && <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500 shrink-0" />}
                        </div>
                        <p className="text-slate-600">{selected.store.address}</p>
                        <p className="font-mono text-slate-700">{selected.store.phone}</p>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          <a
                            href={formatTelLink(selected.store.phone)}
                            className="inline-flex items-center gap-1 rounded bg-teal-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                          >
                            <Phone className="w-3 h-3" /> {t('call')}
                          </a>
                          <a
                            href={
                              selected.store.mapsLink ||
                              buildGoogleMapsDirectionsUrl(selected.store.lat, selected.store.lng, selected.store.placeId, selected.store.name)
                            }
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-800"
                          >
                            <Navigation className="w-3 h-3 text-blue-600" /> {t('navigate')}
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectMedical(selected.store);
                              setSelected(null);
                            }}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-teal-700 cursor-pointer"
                          >
                            <ExternalLink className="w-3 h-3" /> {t('profile')}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="max-w-xs p-1 space-y-2 text-xs text-slate-800">
                        <div className="font-bold text-slate-900 text-sm">{selected.store.name}</div>
                        <p className="text-slate-600">{selected.store.address}</p>
                        {selected.store.phone && <p className="font-mono text-slate-700">{selected.store.phone}</p>}
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {findDuplicateMedical(
                            {
                              name: selected.store.name,
                              phone: selected.store.phone || '',
                              placeId: selected.store.placeId,
                              lat: selected.store.lat,
                              lng: selected.store.lng,
                              city: selected.store.city,
                            },
                            activeMedicals
                          ) ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5" /> {t('alreadySaved')}
                            </span>
                          ) : (
                            permissions.canAddMedical && (
                              <button
                                type="button"
                                disabled={savingPlaceId === selected.store.placeId}
                                onClick={() => void handleSaveDiscovered(selected.store)}
                                className="inline-flex items-center gap-1 rounded bg-teal-600 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                                {savingPlaceId === selected.store.placeId ? 'Saving…' : t('saveToWorkspace')}
                              </button>
                            )
                          )}
                          <a
                            href={
                              selected.store.mapsUri ||
                              buildGoogleMapsDirectionsUrl(selected.store.lat, selected.store.lng, selected.store.placeId, selected.store.name)
                            }
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-800"
                          >
                            <Navigation className="w-3 h-3 text-blue-600" /> {t('navigate')}
                          </a>
                        </div>
                      </div>
                    )}
                  </InfoWindow>
                )}
              </GoogleMap>

              {/* Compact Map Legend */}
              <div className="absolute bottom-3 left-3 rounded-lg border border-slate-200 bg-white/95 px-3 py-2 text-[11px] text-slate-700 shadow-sm flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-teal-600 inline-block" /> Saved Store
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-600 inline-block" /> Favorite
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-600 inline-block" /> Google Places
                </span>
                {discovered.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowDiscovered((s) => !s)}
                    className="text-blue-700 font-semibold underline cursor-pointer"
                  >
                    {showDiscovered ? 'Hide Google Pins' : 'Show Google Pins'}
                  </button>
                )}
              </div>
            </>
          ) : (
            <FreeIndiaMap
              center={
                searchedMapCenter ||
                userLocation ||
                (districtFilter && stateFilter
                  ? getDistrictCenter(stateFilter, districtFilter)
                  : stateFilter
                    ? getStateCenter(stateFilter)
                    : INDIA_CENTER)
              }
              zoom={searchedMapCenter ? 12 : userLocation ? 12 : districtFilter ? 10 : stateFilter ? 7 : 5}
              userLocation={userLocation ? { ...userLocation, label: 'Your Current Location' } : null}
              searchCenter={searchedMapCenter}
              interactivePinMode={pinScanMode}
              onMapClick={(clickedLat, clickedLng) => {
                if (pinScanMode) {
                  void handleManualPinOnMap({ lat: clickedLat, lng: clickedLng });
                }
              }}
              fitMarkersBounds={!searchedMapCenter && !userLocation && filteredSaved.length + (showDiscovered ? discovered.length : 0) > 1}
              selectedMarkerId={
                selected
                  ? selected.kind === 'SAVED'
                    ? selected.store.medicalId
                    : `disc_${selected.store.placeId}`
                  : null
              }
              onMarkerClick={(marker) => {
                if (marker.id.startsWith('disc_')) {
                  const pid = marker.id.replace('disc_', '');
                  const found = discovered.find((d) => d.placeId === pid);
                  if (found) setSelected({ kind: 'DISCOVERED', store: found });
                } else {
                  const found = filteredSaved.find((s) => s.medicalId === marker.id);
                  if (found) setSelected({ kind: 'SAVED', store: found });
                }
              }}
              markers={[
                ...filteredSaved.map(
                  (store): FreeMapMarker => ({
                    id: store.medicalId,
                    lat: store.lat,
                    lng: store.lng,
                    title: store.name,
                    subtitle: store.isFavorite ? 'Favorite Store' : 'Saved Store',
                    address: store.address,
                    phone: store.phone,
                    color: store.isFavorite ? '#D97706' : '#0D9488',
                    directionsUrl:
                      store.mapsLink ||
                      buildGoogleMapsDirectionsUrl(store.lat, store.lng, store.placeId, store.name, userLocation),
                    zIndexOffset: 140,
                  })
                ),
                ...(showDiscovered
                  ? discovered.map(
                      (p): FreeMapMarker => ({
                        id: `disc_${p.placeId}`,
                        lat: p.lat,
                        lng: p.lng,
                        title: p.name,
                        subtitle: 'Discovered Pharmacy',
                        address: p.address,
                        phone: p.phone,
                        color: '#2563EB',
                        directionsUrl:
                          p.mapsUri ||
                          buildGoogleMapsDirectionsUrl(p.lat, p.lng, p.placeId, p.name, userLocation),
                        zIndexOffset: 100,
                      })
                    )
                  : []),
              ]}
            />
          )}
        </InteractiveMapFrame>

        {/* Inside-Map Medical Store List Panel */}
        <div className="xl:col-span-4 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100">
            <h2 className="text-sm font-bold text-slate-900">{t('mapMedicalListTitle')}</h2>
            <p className="text-[11px] text-slate-500">
              {filteredSaved.length} {t('savedInWorkspace')} · {discovered.length} {t('discoveredOnMap')}
            </p>
          </div>
          <div className="max-h-[520px] overflow-y-auto divide-y divide-slate-100">
            {filteredSaved.map((med) => (
              <div key={med.medicalId} className="p-3.5 space-y-1.5 hover:bg-slate-50">
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (map) {
                        map.panTo({ lat: med.lat, lng: med.lng });
                        map.setZoom(15);
                      }
                      setSelected({ kind: 'SAVED', store: med });
                    }}
                    className="text-left text-xs font-bold text-slate-900 hover:text-teal-700 cursor-pointer"
                  >
                    {med.name}
                  </button>
                  <span className="text-[10px] font-semibold text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded shrink-0">
                    {med.pincode || med.city}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 line-clamp-2">{med.address}</p>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] font-mono text-slate-500">{med.phone}</span>
                  <div className="flex items-center gap-1.5">
                    <a
                      href={formatTelLink(med.phone)}
                      className="inline-flex items-center gap-1 rounded bg-teal-600 px-2 py-1 text-[10px] font-semibold text-white"
                    >
                      <Phone className="w-3 h-3" /> {t('call')}
                    </a>
                    <button
                      type="button"
                      onClick={() => onSelectMedical(med)}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[10px] font-semibold text-slate-700 cursor-pointer"
                    >
                      {t('profile')}
                    </button>
                  </div>
                </div>
              </div>
            ))}

            {showDiscovered &&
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
                return (
                  <div key={`list_${store.placeId}`} className="p-3.5 space-y-1.5 bg-blue-50/30 hover:bg-blue-50/60">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (map) {
                            map.panTo({ lat: store.lat, lng: store.lng });
                            map.setZoom(15);
                          }
                          setSelected({ kind: 'DISCOVERED', store });
                        }}
                        className="text-left text-xs font-bold text-slate-900 hover:text-blue-700 cursor-pointer"
                      >
                        {store.name}
                      </button>
                      {store.pincode && (
                        <span className="text-[10px] font-mono font-semibold text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded shrink-0">
                          {store.pincode}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 line-clamp-2">{store.address}</p>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] font-mono text-slate-500">{store.phone || 'Google Places'}</span>
                      <div className="flex items-center gap-1.5">
                        {store.phone && (
                          <a
                            href={formatTelLink(store.phone)}
                            className="inline-flex items-center gap-1 rounded bg-teal-600 px-2 py-1 text-[10px] font-semibold text-white"
                          >
                            <Phone className="w-3 h-3" /> {t('call')}
                          </a>
                        )}
                        {!isDup && permissions.canAddMedical && (
                          <button
                            type="button"
                            disabled={savingPlaceId === store.placeId}
                            onClick={() => void handleSaveDiscovered(store)}
                            className="inline-flex items-center gap-1 rounded bg-slate-900 px-2 py-1 text-[10px] font-semibold text-white cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            {savingPlaceId === store.placeId ? '…' : t('saveToWorkspace')}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

            {filteredSaved.length === 0 && (!showDiscovered || discovered.length === 0) && (
              <div className="p-6 text-center text-xs text-slate-500">
                {t('noMedicalsHere')}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
