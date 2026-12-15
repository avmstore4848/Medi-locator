import React, { useEffect, useMemo, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  RenderingType,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  Building2,
  CalendarCheck,
  Crosshair,
  Download,
  ExternalLink,
  FolderTree,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  Plus,
  Search,
  Star,
} from 'lucide-react';
import { AppView, BusinessCategory, MedicalStore } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { useLanguage } from '../contexts/LanguageContext';
import { INDIA_STATES_AND_DISTRICTS, getDistrictsForState } from '../data/indiaLocations';
import {
  buildGoogleMapsDirectionsUrl,
  detectDeviceGps,
  downloadMedicalsExcelCsv,
  formatDateTime,
  formatTelLink,
  formatWhatsAppLink,
} from '../lib/geo';
import { FreeIndiaMap, FreeMapMarker } from './FreeIndiaMap';
import { InteractiveMapFrame } from './InteractiveMapFrame';

interface MyWorkingMapViewProps {
  onSelectMedical: (med: MedicalStore) => void;
  onOpenAddMedical: () => void;
  onNavigate: (view: AppView) => void;
}

type WorkFilter = 'ALL' | 'WORKING' | 'FOLLOWUP' | 'FAVORITE';

const GUJARAT_DEFAULT_CENTER = { lat: 22.6708, lng: 71.5724 };

export const MyWorkingMapView: React.FC<MyWorkingMapViewProps> = ({
  onSelectMedical,
  onOpenAddMedical,
  onNavigate,
}) => {
  const {
    activeMedicals,
    visits,
    mapsApiKey,
    permissions,
    recordExportLog,
  } = useAuthWorkspace();
  const { lang, t } = useLanguage();

  const map = useMap('my-working-map');

  const [workFilter, setWorkFilter] = useState<WorkFilter>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | 'RETAIL_MEDICAL' | 'WHOLESALE_ALL' | BusinessCategory>('ALL');
  const [stateFilter, setStateFilter] = useState('');
  const [districtFilter, setDistrictFilter] = useState('');
  const [searchText, setSearchText] = useState('');
  const [selectedStore, setSelectedStore] = useState<MedicalStore | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [myLocation, setMyLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [customFocusCenter, setCustomFocusCenter] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);

  const handleMyLocation = async () => {
    setLocatingGps(true);
    setNotice(null);
    try {
      const gps = await detectDeviceGps();
      setMyLocation({ lat: gps.lat, lng: gps.lng });
      if (map) {
        map.panTo({ lat: gps.lat, lng: gps.lng });
        map.setZoom(13);
      }
      setNotice(
        gps.isApproximate
          ? `Centered near ${gps.areaHint || 'your approximate location'} (${gps.lat.toFixed(4)}, ${gps.lng.toFixed(4)}). Enable Phone GPS for exact location.`
          : `Centered on your current GPS (${gps.lat.toFixed(4)}, ${gps.lng.toFixed(4)}).`
      );
    } catch (err: any) {
      setNotice(err?.message || 'Unable to detect your location.');
    } finally {
      setLocatingGps(false);
    }
  };

  const followUpMedicalIds = useMemo(
    () => new Set(visits.filter((v) => v.followUpStatus === 'PENDING').map((v) => v.medicalId)),
    [visits]
  );

  const visitedMedicalIds = useMemo(() => {
    const set = new Set<string>();
    for (const v of visits) set.add(v.medicalId);
    for (const m of activeMedicals) {
      if ((m.visitCount || 0) > 0) set.add(m.medicalId);
    }
    return set;
  }, [visits, activeMedicals]);

  const counts = useMemo(() => {
    const workingCount = activeMedicals.filter((m) => visitedMedicalIds.has(m.medicalId)).length;
    const followUpCount = activeMedicals.filter((m) => followUpMedicalIds.has(m.medicalId)).length;
    const favoriteCount = activeMedicals.filter((m) => m.isFavorite).length;
    const statesCount = new Set(activeMedicals.map((m) => m.state).filter(Boolean)).size;
    const districtsCount = new Set(
      activeMedicals.map((m) => `${m.state}::${m.district}`).filter((x) => !x.endsWith('::'))
    ).size;
    return {
      total: activeMedicals.length,
      workingCount,
      followUpCount,
      favoriteCount,
      statesCount,
      districtsCount,
    };
  }, [activeMedicals, visitedMedicalIds, followUpMedicalIds]);

  const districtOptions = useMemo(
    () => (stateFilter ? getDistrictsForState(stateFilter) : []),
    [stateFilter]
  );

  const filteredStores = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return activeMedicals.filter((m) => {
      const cat = m.businessCategory || 'RETAIL_MEDICAL';
      if (categoryFilter === 'RETAIL_MEDICAL' && cat !== 'RETAIL_MEDICAL') return false;
      if (categoryFilter === 'WHOLESALE_ALL' && cat === 'RETAIL_MEDICAL') return false;
      if (
        categoryFilter !== 'ALL' &&
        categoryFilter !== 'RETAIL_MEDICAL' &&
        categoryFilter !== 'WHOLESALE_ALL' &&
        cat !== categoryFilter
      ) {
        return false;
      }
      if (workFilter === 'WORKING' && !visitedMedicalIds.has(m.medicalId)) return false;
      if (workFilter === 'FOLLOWUP' && !followUpMedicalIds.has(m.medicalId)) return false;
      if (workFilter === 'FAVORITE' && !m.isFavorite) return false;
      if (stateFilter && m.state.toLowerCase() !== stateFilter.toLowerCase()) return false;
      if (districtFilter && m.district.toLowerCase() !== districtFilter.toLowerCase()) return false;
      if (q) {
        const hay = `${m.name} ${m.ownerName || ''} ${m.phone} ${m.address} ${m.village || ''} ${m.taluka || ''} ${m.city} ${m.district} ${m.state} ${m.pincode || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    activeMedicals,
    categoryFilter,
    workFilter,
    visitedMedicalIds,
    followUpMedicalIds,
    stateFilter,
    districtFilter,
    searchText,
  ]);

  // Fit Google Map bounds automatically to the user's working medical pins
  useEffect(() => {
    if (!map) return;
    if (filteredStores.length === 0) {
      map.panTo(GUJARAT_DEFAULT_CENTER);
      map.setZoom(7);
      return;
    }
    if (filteredStores.length === 1) {
      map.panTo({ lat: filteredStores[0].lat, lng: filteredStores[0].lng });
      map.setZoom(14);
      return;
    }
    if (typeof google !== 'undefined' && google.maps?.LatLngBounds) {
      const bounds = new google.maps.LatLngBounds();
      for (const s of filteredStores) {
        if (Number.isFinite(s.lat) && Number.isFinite(s.lng)) {
          bounds.extend({ lat: s.lat, lng: s.lng });
        }
      }
      map.fitBounds(bounds, 60);
    }
  }, [map, filteredStores]);

  const handleDownloadExcel = async () => {
    if (!permissions.canExportData) return;
    downloadMedicalsExcelCsv(filteredStores, 'my_working_medicals');
    await recordExportLog('CSV', filteredStores.length);
    setNotice(
      lang === 'gu'
        ? `${filteredStores.length} મેડિકલની Excel શીટ ડાઉનલોડ થઈ ગઈ છે.`
        : `Downloaded Excel (.csv) for ${filteredStores.length} working medical stores.`
    );
  };

  const getPinColor = (store: MedicalStore) => {
    if (followUpMedicalIds.has(store.medicalId)) return '#E11D48'; // rose
    if (store.isFavorite) return '#D97706'; // amber
    if (visitedMedicalIds.has(store.medicalId)) return '#059669'; // emerald
    return '#0D9488'; // teal
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{t('navMyMap')}</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {lang === 'gu'
              ? 'તમે જે મેડિકલ સ્ટોર સાથે કામ કરો છો તે તમામ મેડિકલની સંખ્યા, વિઝિટ સ્ટેટસ અને સમર્પિત મેપ.'
              : lang === 'hi'
                ? 'जिन मेडिकल स्टोर्स के साथ आप काम करते हैं उनकी कुल संख्या, विज़िट स्टेटस और समर्पित मैप।'
                : 'Dedicated map & live count of all medical stores you work with in your private workspace.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {permissions.canExportData && (
            <button
              type="button"
              disabled={filteredStores.length === 0}
              onClick={() => void handleDownloadExcel()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-emerald-700" />
              {t('downloadExcel')} ({filteredStores.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('district-directory')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <FolderTree className="w-3.5 h-3.5 text-teal-600" />
            {t('navDistrictDir')}
          </button>
          {permissions.canAddMedical && (
            <button
              type="button"
              onClick={onOpenAddMedical}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              {t('addMedical')}
            </button>
          )}
        </div>
      </div>

      {/* KPI Counter Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="rounded-xl border border-teal-200 bg-teal-50 p-3.5">
          <div className="text-xs font-medium text-teal-800">{t('myTotalMedicals')}</div>
          <div className="mt-1 text-2xl font-bold font-mono text-teal-950 tabular-nums">{counts.total}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-xs text-slate-500">{t('visitedWorking')}</div>
          <div className="mt-1 text-2xl font-bold font-mono text-emerald-700 tabular-nums">{counts.workingCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-xs text-slate-500">{t('followUpPending')}</div>
          <div className="mt-1 text-2xl font-bold font-mono text-rose-700 tabular-nums">{counts.followUpCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="text-xs text-slate-500">{t('navFavorites')}</div>
          <div className="mt-1 text-2xl font-bold font-mono text-amber-600 tabular-nums">{counts.favoriteCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 col-span-2 sm:col-span-1">
          <div className="text-xs text-slate-500">States / Districts</div>
          <div className="mt-1 text-2xl font-bold font-mono text-slate-900 tabular-nums">
            {counts.statesCount} <span className="text-sm font-normal text-slate-400">/</span> {counts.districtsCount}
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <div className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
            {(
              [
                ['ALL', 'All Types'],
                ['RETAIL_MEDICAL', 'Retail Medicals'],
                ['WHOLESALE_ALL', 'All Wholesale'],
                ['PHARMA_WHOLESALE', 'Pharma'],
                ['COSMETIC_WHOLESALE', 'Cosmetic'],
                ['AYURVEDIC_WHOLESALE', 'Ayurvedic'],
              ] as Array<[typeof categoryFilter, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setCategoryFilter(key)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                  categoryFilter === key
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={locatingGps}
              onClick={() => void handleMyLocation()}
              className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-60 cursor-pointer"
            >
              <Crosshair className="w-3 h-3" />
              {locatingGps ? 'GPS…' : myLocation ? 'Update My GPS' : 'My Location'}
            </button>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              Showing {filteredStores.length} stores on map
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
            {(
              [
                ['ALL', `All (${counts.total})`],
                ['WORKING', `${t('visitedWorking')} (${counts.workingCount})`],
                ['FOLLOWUP', `${t('followUpPending')} (${counts.followUpCount})`],
                ['FAVORITE', `${t('navFavorites')} (${counts.favoriteCount})`],
              ] as Array<[WorkFilter, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setWorkFilter(key)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                  workFilter === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-6 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={t('searchPlaceholder')}
              className="w-full rounded-lg border border-slate-200 pl-9 pr-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>
          <div className="md:col-span-3">
            <select
              value={stateFilter}
              onChange={(e) => {
                setStateFilter(e.target.value);
                setDistrictFilter('');
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800"
            >
              <option value="">All States</option>
              {INDIA_STATES_AND_DISTRICTS.map((s) => (
                <option key={s.code} value={s.state}>
                  {s.state}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-3">
            <select
              value={districtFilter}
              disabled={!stateFilter}
              onChange={(e) => setDistrictFilter(e.target.value)}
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
        </div>
      </div>

      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800 flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="font-semibold cursor-pointer">
            OK
          </button>
        </div>
      )}

      {/* Map + Store List */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <InteractiveMapFrame
          className="xl:col-span-7 rounded-xl border border-slate-200 overflow-hidden bg-slate-100 h-[440px] lg:h-[560px]"
          locatingGps={locatingGps}
          onDetectGps={handleMyLocation}
          onSearchLocation={(res) => {
            setCustomFocusCenter({ lat: res.lat, lng: res.lng, label: res.label });
            if (map) {
              map.panTo({ lat: res.lat, lng: res.lng });
              map.setZoom(res.pincode ? 13 : 12);
            }
            setNotice(
              lang === 'gu'
                ? `મેપ "${res.label}" પર કેન્દ્રિત થયો.`
                : `Map centered on ${res.label}.`
            );
          }}
        >
          {mapsApiKey ? (
            <GoogleMap
              id="my-working-map"
              mapId="DEMO_MAP_ID"
              renderingType={RenderingType.VECTOR}
              defaultCenter={GUJARAT_DEFAULT_CENTER}
              defaultZoom={7}
              gestureHandling="greedy"
              isFractionalZoomEnabled={true}
              rotateControl={true}
              headingInteractionEnabled={true}
              tiltInteractionEnabled={true}
              zoomControl={true}
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              style={{ width: '100%', height: '100%' }}
            >
              {myLocation && (
                <AdvancedMarker position={myLocation} title="My Location" zIndex={999}>
                  <Pin background="#E11D48" borderColor="#FFFFFF" glyphColor="#FFFFFF" glyph="ME" />
                </AdvancedMarker>
              )}

              {filteredStores.map((store) => (
                <AdvancedMarker
                  key={store.medicalId}
                  position={{ lat: store.lat, lng: store.lng }}
                  title={store.name}
                  onClick={() => setSelectedStore(store)}
                >
                  <Pin background={getPinColor(store)} borderColor="#FFFFFF" glyphColor="#FFFFFF" />
                </AdvancedMarker>
              ))}

              {selectedStore && (
                <InfoWindow
                  position={{ lat: selectedStore.lat, lng: selectedStore.lng }}
                  onCloseClick={() => setSelectedStore(null)}
                >
                  <div className="max-w-xs p-1 space-y-2 text-xs text-slate-800">
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-bold text-slate-900 text-sm">{selectedStore.name}</div>
                      {selectedStore.isFavorite && (
                        <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500 shrink-0" />
                      )}
                    </div>
                    <p className="text-slate-600">{selectedStore.address}</p>
                    <div className="font-mono text-slate-700">{selectedStore.phone}</div>
                    <div className="text-[11px] text-slate-500">
                      Visits: {selectedStore.visitCount} · Last: {formatDateTime(selectedStore.lastVisitAt)}
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <a
                        href={formatTelLink(selectedStore.phone)}
                        className="inline-flex items-center gap-1 rounded bg-teal-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        <Phone className="w-3 h-3" /> {t('call')}
                      </a>
                      <a
                        href={
                          selectedStore.mapsLink ||
                          buildGoogleMapsDirectionsUrl(
                            selectedStore.lat,
                            selectedStore.lng,
                            selectedStore.placeId,
                            selectedStore.name
                          )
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
                          onSelectMedical(selectedStore);
                          setSelectedStore(null);
                        }}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-teal-700 cursor-pointer"
                      >
                        <ExternalLink className="w-3 h-3" /> {t('profile')}
                      </button>
                    </div>
                  </div>
                </InfoWindow>
              )}
            </GoogleMap>
          ) : (
            <FreeIndiaMap
              center={
                customFocusCenter
                  ? { lat: customFocusCenter.lat, lng: customFocusCenter.lng }
                  : myLocation
                    ? myLocation
                    : filteredStores.length === 1
                      ? { lat: filteredStores[0].lat, lng: filteredStores[0].lng }
                      : GUJARAT_DEFAULT_CENTER
              }
              zoom={customFocusCenter ? 12 : myLocation ? 13 : filteredStores.length === 1 ? 14 : 7}
              userLocation={myLocation ? { ...myLocation, label: 'My Location' } : null}
              searchCenter={customFocusCenter}
              fitMarkersBounds={!customFocusCenter && !myLocation && filteredStores.length > 1}
              selectedMarkerId={selectedStore?.medicalId || null}
              onMarkerClick={(marker) => {
                const found = filteredStores.find((s) => s.medicalId === marker.id);
                if (found) setSelectedStore(found);
              }}
              markers={[
                ...(myLocation
                  ? [
                      {
                        id: 'my_working_gps',
                        lat: myLocation.lat,
                        lng: myLocation.lng,
                        title: 'My Location (ME)',
                        subtitle: `${myLocation.lat.toFixed(4)}, ${myLocation.lng.toFixed(4)}`,
                        color: '#E11D48',
                        glyph: 'ME',
                        zIndexOffset: 999,
                      } as FreeMapMarker,
                    ]
                  : []),
                ...filteredStores.map(
                  (store): FreeMapMarker => ({
                    id: store.medicalId,
                    lat: store.lat,
                    lng: store.lng,
                    title: store.name,
                    subtitle: `${store.visitCount} visits`,
                    address: store.address,
                    phone: store.phone,
                    color: getPinColor(store),
                    directionsUrl:
                      store.mapsLink ||
                      buildGoogleMapsDirectionsUrl(store.lat, store.lng, store.placeId, store.name),
                    zIndexOffset: 120,
                  })
                ),
              ]}
            />
          )}

          {/* Map Legend */}
          <div className="absolute bottom-3 left-3 z-[450] rounded-lg border border-slate-200 bg-white/95 px-3 py-2 text-[11px] text-slate-700 shadow-sm flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" /> {t('visitedWorking')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-600 inline-block" /> {t('followUpPending')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-600 inline-block" /> Favorite
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-teal-600 inline-block" /> Saved
            </span>
          </div>
        </InteractiveMapFrame>

        {/* Synchronized Working Store List */}
        <div className="xl:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-teal-600" />
              <h2 className="text-sm font-bold text-slate-900">
                {t('myTotalMedicals')} ({filteredStores.length})
              </h2>
            </div>
            {permissions.canExportData && filteredStores.length > 0 && (
              <button
                type="button"
                onClick={() => void handleDownloadExcel()}
                className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Excel
              </button>
            )}
          </div>

          <div className="max-h-[505px] overflow-y-auto divide-y divide-slate-100">
            {filteredStores.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <MapPin className="w-8 h-8 text-slate-300 mx-auto" />
                <div className="text-sm font-semibold text-slate-800">
                  {activeMedicals.length === 0
                    ? lang === 'gu'
                      ? 'તમારા વર્કસ્પેસમાં હજુ 0 મેડિકલ સેવ છે'
                      : 'No working medical stores added yet'
                    : 'No stores match the selected filter'}
                </div>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  {lang === 'gu'
                    ? 'તમે જે મેડિકલ સાથે કામ કરો છો તેને મેન્યુઅલ ઉમેરો અથવા રાજ્ય/પિનકોડ/નજીકના મેડિકલમાંથી "સેવ કરો" બટન દબાવીને અહીં લાવો.'
                    : 'Add stores manually or save pharmacies from State/Pincode or Nearby searches to track all your working medicals on this map.'}
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-1">
                  {permissions.canAddMedical && (
                    <button
                      type="button"
                      onClick={onOpenAddMedical}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> {t('addMedical')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigate('district-directory')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <FolderTree className="w-3.5 h-3.5 text-teal-600" /> {t('navDistrictDir')}
                  </button>
                </div>
              </div>
            ) : (
              filteredStores.map((med) => {
                const isDue = followUpMedicalIds.has(med.medicalId);
                const isVisited = visitedMedicalIds.has(med.medicalId);
                return (
                  <div key={med.medicalId} className="p-3.5 space-y-2 hover:bg-slate-50/80">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (map) {
                            map.panTo({ lat: med.lat, lng: med.lng });
                            map.setZoom(15);
                          }
                          setSelectedStore(med);
                        }}
                        className="text-left text-sm font-bold text-slate-900 hover:text-teal-700 cursor-pointer"
                      >
                        {med.name}
                      </button>
                      <span className="text-[11px] font-mono text-slate-500 shrink-0 tabular-nums">
                        {med.pincode || med.city}
                      </span>
                    </div>

                    <p className="text-xs text-slate-600">{med.address}</p>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      <span className="font-mono text-slate-700">{med.phone}</span>
                      <span aria-hidden="true">·</span>
                      <span>{[med.taluka, med.district, med.state].filter(Boolean).join(', ')}</span>
                      <span aria-hidden="true">·</span>
                      <span className={isDue ? 'text-rose-700 font-semibold' : isVisited ? 'text-emerald-700 font-semibold' : ''}>
                        {isDue ? t('followUpPending') : isVisited ? `${med.visitCount || 1} visits` : 'New'}
                      </span>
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
                        className="ml-auto inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <CalendarCheck className="w-3 h-3 text-teal-600" /> {t('profile')}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
