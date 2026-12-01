import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  CheckCircle2,
  MapPin,
  Plus,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { DiscoveredPharmacy } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { useLanguage } from '../contexts/LanguageContext';
import { getStateCenter } from '../data/indiaLocations';
import {
  buildGoogleMapsDirectionsUrl,
  findDuplicateMedical,
  formatDateTime,
} from '../lib/geo';
import {
  deduplicateDiscovered,
  scanAreaPharmaciesDeep,
  triggerQuotaEventIfNeeded,
} from '../lib/placesHelpers';
import { formatFirestoreErrorMessage } from '../lib/firebase';

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

export const GoogleMapsAutoSyncBanner: React.FC = () => {
  const {
    workspace,
    activeMedicals,
    mapsApiKey,
    permissions,
    isWorkspaceOwner,
    addMedical,
    importMedicalsBatch,
    updateWorkspaceSettings,
  } = useAuthWorkspace();
  const { lang, t } = useLanguage();
  const placesLib = useMapsLibrary('places');

  const [syncing, setSyncing] = useState(false);
  const [newStores, setNewStores] = useState<DiscoveredPharmacy[]>([]);
  const [showList, setShowList] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [areaDraft, setAreaDraft] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const autoRanRef = useRef(false);

  const autoSyncEnabled = workspace?.settings?.autoSyncEnabled ?? false;
  const autoSyncMode = workspace?.settings?.autoSyncMode ?? 'NOTIFY';

  // Watched areas: explicit settings OR auto-inferred top cities/pincodes from user's working medicals
  const watchedAreas = useMemo(() => {
    const explicit = workspace?.settings?.autoSyncAreas || [];
    if (explicit.length > 0) return explicit;
    const derived = new Set<string>();
    for (const m of activeMedicals) {
      if (m.pincode && derived.size < 3) derived.add(`${m.pincode}, ${m.state}`);
      else if (m.city && m.state && derived.size < 3) derived.add(`${m.city}, ${m.state}`);
    }
    return Array.from(derived);
  }, [workspace?.settings?.autoSyncAreas, activeMedicals]);

  const runGoogleSync = useCallback(
    async (isBackgroundAuto = false) => {
      if (!placesLib || syncing) return;
      const areasToScan =
        watchedAreas.length > 0
          ? watchedAreas.slice(0, isBackgroundAuto ? 1 : 2)
          : ['Ahmedabad, Gujarat'];

      setSyncing(true);
      if (!isBackgroundAuto) setStatusMsg(null);
      try {
        const discoveredPool: DiscoveredPharmacy[] = [];

        for (const area of areasToScan) {
          const matchedState = area.split(',').pop()?.trim() || 'Gujarat';
          const center = getStateCenter(matchedState);
          const batch = await scanAreaPharmaciesDeep(placesLib, {
            textScope: `${area} India`,
            center,
            radiusMeters: 20000,
            lightweight: true,
          });
          discoveredPool.push(...batch);
        }

        const deduped = deduplicateDiscovered(discoveredPool);
        const brandNew = deduped.filter(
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
        );

        const nowIso = new Date().toISOString();
        if (isWorkspaceOwner && workspace) {
          updateWorkspaceSettings({
            settings: {
              ...workspace.settings,
              autoSyncEnabled,
              autoSyncMode,
              lastGoogleSyncAt: nowIso,
            },
          }).catch(() => undefined);
        }

        if (brandNew.length > 0 && autoSyncMode === 'AUTO_ADD' && permissions.canAddMedical) {
          const rows = brandNew.map((item) => ({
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
            mapsLink:
              item.mapsUri ||
              buildGoogleMapsDirectionsUrl(item.lat, item.lng, item.placeId, item.name),
            source: 'NEARBY_SEARCH' as const,
            businessCategory: 'RETAIL_MEDICAL' as const,
          }));
          const res = await importMedicalsBatch(rows, 'CSV');
          setNewStores([]);
          setStatusMsg(
            lang === 'gu'
              ? `Google Maps ઓટો-અપડેટ: ${res.imported} નવા મેડિકલ આપમેળે તમારા વર્કસ્પેસમાં ઉમેરાઈ ગયા.`
              : `Google Maps Auto-Sync: Automatically added ${res.imported} newly discovered medical stores to your workspace.`
          );
        } else {
          setNewStores(brandNew);
          if (brandNew.length > 0) {
            setShowList(true);
            setStatusMsg(
              lang === 'gu'
                ? `Google Maps પર ${brandNew.length} નવા મેડિકલ મળ્યા છે જે તમારા લિસ્ટમાં નથી.`
                : `Detected ${brandNew.length} new medical stores on Google Maps in your watched areas.`
            );
          } else if (!isBackgroundAuto) {
            setStatusMsg(
              lang === 'gu'
                ? 'તમારા વિસ્તારના બધા મેડિકલ પહેલેથી અપડેટ છે.'
                : 'Your workspace is up to date with Google Maps in your watched areas.'
            );
          }
        }
      } catch (err) {
        triggerQuotaEventIfNeeded(err);
      } finally {
        setSyncing(false);
      }
    },
    [
      placesLib,
      syncing,
      watchedAreas,
      activeMedicals,
      isWorkspaceOwner,
      workspace,
      autoSyncEnabled,
      autoSyncMode,
      permissions.canAddMedical,
      importMedicalsBatch,
      updateWorkspaceSettings,
      lang,
    ]
  );

  // Automatic check when user opens app (throttled every 6 hours)
  useEffect(() => {
    if (!placesLib || !mapsApiKey || !autoSyncEnabled || autoRanRef.current) return;
    if (watchedAreas.length === 0) return;

    const lastIso = workspace?.settings?.lastGoogleSyncAt;
    const lastMs = lastIso ? Date.parse(lastIso) : 0;
    if (lastMs && Date.now() - lastMs < SIX_HOURS_MS) {
      autoRanRef.current = true;
      return;
    }

    autoRanRef.current = true;
    void runGoogleSync(true);
  }, [placesLib, mapsApiKey, autoSyncEnabled, watchedAreas.length, workspace?.settings?.lastGoogleSyncAt, runGoogleSync]);

  const handleAddWatchedArea = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = areaDraft.trim();
    if (!cleaned || !workspace || !isWorkspaceOwner) return;
    const current = workspace.settings?.autoSyncAreas || [];
    if (current.some((a) => a.toLowerCase() === cleaned.toLowerCase())) {
      setAreaDraft('');
      return;
    }
    const nextAreas = [...current, cleaned].slice(0, 6);
    setAreaDraft('');
    await updateWorkspaceSettings({
      settings: {
        ...workspace.settings,
        autoSyncAreas: nextAreas,
      },
    });
  };

  const handleRemoveWatchedArea = async (area: string) => {
    if (!workspace || !isWorkspaceOwner) return;
    const nextAreas = (workspace.settings?.autoSyncAreas || []).filter((a) => a !== area);
    await updateWorkspaceSettings({
      settings: {
        ...workspace.settings,
        autoSyncAreas: nextAreas,
      },
    });
  };

  const handleImportAllNew = async () => {
    if (!permissions.canAddMedical || newStores.length === 0) return;
    setSyncing(true);
    try {
      const rows = newStores.map((item) => ({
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
        mapsLink:
          item.mapsUri ||
          buildGoogleMapsDirectionsUrl(item.lat, item.lng, item.placeId, item.name),
        source: 'NEARBY_SEARCH' as const,
        businessCategory: 'RETAIL_MEDICAL' as const,
      }));
      const res = await importMedicalsBatch(rows, 'CSV');
      setNewStores([]);
      setShowList(false);
      setStatusMsg(
        lang === 'gu'
          ? `${res.imported} નવા મેડિકલ તમારા વર્કસ્પેસમાં ઉમેરાઈ ગયા!`
          : `Added ${res.imported} new medical stores from Google Maps to your workspace.`
      );
    } catch (err: any) {
      setStatusMsg(formatFirestoreErrorMessage(err) || 'Unable to save medical stores.');
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveOne = async (item: DiscoveredPharmacy) => {
    if (!permissions.canAddMedical) return;
    setSavingId(item.placeId);
    try {
      await addMedical({
        name: item.name,
        phone: item.phone || 'Not listed',
        address: item.address,
        state: item.state || 'India',
        district: item.district || item.city || 'District',
        city: item.city || item.district || 'City',
        pincode: item.pincode || '',
        mapsLink:
          item.mapsUri ||
          buildGoogleMapsDirectionsUrl(item.lat, item.lng, item.placeId, item.name),
        placeId: item.placeId,
        lat: item.lat,
        lng: item.lng,
        source: 'NEARBY_SEARCH',
        businessCategory: 'RETAIL_MEDICAL',
      });
      setNewStores((prev) => prev.filter((x) => x.placeId !== item.placeId));
    } catch (err: any) {
      setStatusMsg(formatFirestoreErrorMessage(err) || 'Unable to save medical store.');
    } finally {
      setSavingId(null);
    }
  };

  if (!mapsApiKey) return null;

  return (
    <div className="rounded-xl border border-blue-200 bg-gradient-to-r from-blue-50/80 to-teal-50/70 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-700" />
            <h2 className="text-sm font-bold text-slate-900">{t('autoSyncTitle')}</h2>
            <span className="rounded-md bg-white border border-blue-200 px-2 py-0.5 text-[10px] font-semibold text-blue-800">
              {autoSyncEnabled
                ? autoSyncMode === 'AUTO_ADD'
                  ? 'Auto-Add ON'
                  : 'Auto-Notify ON'
                : 'Manual'}
            </span>
          </div>
          <p className="text-xs text-slate-600">
            {lang === 'gu'
              ? 'Google Maps પર કોઈ નવું મેડિકલ અપડેટ થાય ત્યારે તમારા પસંદ કરેલા શહેર / પિનકોડમાં આપમેળે સ્કેન કરીને નવા મેડિકલ બતાવે કે ઉમેરે છે.'
              : 'Monitors your watched Cities & Pincodes on Google Maps and alerts or auto-adds newly listed medical stores.'}{' '}
            {workspace?.settings?.lastGoogleSyncAt && (
              <span className="font-mono text-[11px] text-slate-500">
                · Last sync: {formatDateTime(workspace.settings.lastGoogleSyncAt)}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {newStores.length > 0 && (
            <button
              type="button"
              onClick={() => setShowList((s) => !s)}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 cursor-pointer"
            >
              {newStores.length} New Found
            </button>
          )}
          <button
            type="button"
            disabled={syncing || !placesLib}
            onClick={() => void runGoogleSync(false)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? t('scanningArea') : t('autoSyncNowBtn')}
          </button>
        </div>
      </div>

      {/* Watched Areas Chips & Add Input */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <span className="text-[11px] font-medium text-slate-500">
          {lang === 'gu' ? 'ઓટો-ચેક વિસ્તારો:' : 'Watched Areas:'}
        </span>
        {(workspace?.settings?.autoSyncAreas || []).length === 0 && watchedAreas.length > 0 && (
          <span className="text-[11px] text-slate-500">
            Auto ({watchedAreas.join(' · ')})
          </span>
        )}
        {(workspace?.settings?.autoSyncAreas || []).map((area) => (
          <span
            key={area}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700"
          >
            <MapPin className="w-3 h-3 text-teal-600" />
            {area}
            {isWorkspaceOwner && (
              <button
                type="button"
                onClick={() => void handleRemoveWatchedArea(area)}
                className="text-slate-400 hover:text-rose-600 cursor-pointer"
                aria-label="Remove area"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </span>
        ))}
        {isWorkspaceOwner && (
          <form onSubmit={handleAddWatchedArea} className="inline-flex items-center gap-1.5">
            <input
              type="text"
              value={areaDraft}
              onChange={(e) => setAreaDraft(e.target.value)}
              placeholder={lang === 'gu' ? '+ શહેર / PIN ઉમેરો (દા.ત. 380015)' : '+ Add City or PIN (e.g. 380015)'}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] w-48 focus:border-blue-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!areaDraft.trim()}
              className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-40"
            >
              Add
            </button>
          </form>
        )}
      </div>

      {statusMsg && (
        <div className="rounded-lg border border-teal-200 bg-white/90 px-3 py-2 text-xs text-teal-900 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-teal-600 shrink-0" />
            {statusMsg}
          </span>
          <button
            type="button"
            onClick={() => setStatusMsg(null)}
            className="text-[11px] font-semibold text-slate-500 cursor-pointer"
          >
            OK
          </button>
        </div>
      )}

      {showList && newStores.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
            <span className="text-xs font-bold text-slate-900">
              {t('newMedicalsDetected')} ({newStores.length})
            </span>
            {permissions.canAddMedical && (
              <button
                type="button"
                disabled={syncing}
                onClick={() => void handleImportAllNew()}
                className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-700 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                {t('saveAllToWorkspace')} ({newStores.length})
              </button>
            )}
          </div>
          <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
            {newStores.map((item) => (
              <div key={item.placeId} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 truncate">{item.name}</div>
                  <div className="text-[11px] text-slate-500 truncate">{item.address}</div>
                  <div className="text-[11px] font-mono text-slate-500">
                    {item.phone || 'Phone via Google Maps'} {item.pincode ? `· PIN ${item.pincode}` : ''}
                  </div>
                </div>
                {permissions.canAddMedical && (
                  <button
                    type="button"
                    disabled={savingId === item.placeId}
                    onClick={() => void handleSaveOne(item)}
                    className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3 h-3" />
                    {savingId === item.placeId ? '…' : t('saveToWorkspace')}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
