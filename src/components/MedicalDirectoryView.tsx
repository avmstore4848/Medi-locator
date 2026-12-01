import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  Download,
  ExternalLink,
  MessageCircle,
  Navigation,
  Phone,
  Plus,
  Search,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { BusinessCategory, MedicalStore } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { INDIA_STATES_AND_DISTRICTS, getDistrictsForState } from '../data/indiaLocations';
import {
  BUSINESS_CATEGORY_LABELS,
  buildGoogleMapsDirectionsUrl,
  downloadMedicalsExcelCsv,
  downloadSampleImportTemplateCsv,
  exportMedicalsToCsv,
  formatDateTime,
  formatTelLink,
  formatWhatsAppLink,
} from '../lib/geo';
import { parseAndResolveImportFile } from '../lib/importHelpers';
import { districtsMatch } from '../lib/placesHelpers';
import { formatFirestoreErrorMessage } from '../lib/firebase';

interface MedicalDirectoryViewProps {
  onSelectMedical: (med: MedicalStore) => void;
  onOpenAddMedical: () => void;
}

export const MedicalDirectoryView: React.FC<MedicalDirectoryViewProps> = ({
  onSelectMedical,
  onOpenAddMedical,
}) => {
  const {
    firebaseUser,
    medicals,
    permissions,
    isWorkspaceOwner,
    toggleFavorite,
    toggleArchive,
    softDeleteMedical,
    importMedicalsBatch,
    recordExportLog,
  } = useAuthWorkspace();

  const [searchTerm, setSearchTerm] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [districtFilter, setDistrictFilter] = useState('');
  const [cityFilter, setCityFilter] = useState('');
  const [pincodeFilter, setPincodeFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | BusinessCategory>('ALL');
  const [showArchived, setShowArchived] = useState(false);

  const [importBusy, setImportBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const districtOptions = useMemo(
    () => (stateFilter ? getDistrictsForState(stateFilter) : []),
    [stateFilter]
  );

  const filteredStores = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return medicals.filter((m) => {
      if (m.isDeleted) return false;
      if (showArchived ? !m.isArchived : m.isArchived) return false;
      if (categoryFilter !== 'ALL' && (m.businessCategory || 'RETAIL_MEDICAL') !== categoryFilter) {
        return false;
      }
      if (stateFilter && m.state.toLowerCase() !== stateFilter.toLowerCase()) return false;
      if (districtFilter && !districtsMatch(m.district, districtFilter)) return false;
      if (cityFilter && !m.city.toLowerCase().includes(cityFilter.trim().toLowerCase())) return false;
      if (pincodeFilter && !(m.pincode || '').includes(pincodeFilter.trim())) return false;
      if (q) {
        const hay = `${m.name} ${m.ownerName || ''} ${m.phone} ${m.whatsapp || ''} ${m.city} ${m.district} ${m.state}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [medicals, showArchived, categoryFilter, stateFilter, districtFilter, cityFilter, pincodeFilter, searchTerm]);

  const allActiveCount = useMemo(() => medicals.filter((m) => !m.isDeleted && !m.isArchived).length, [medicals]);

  const handleExportCsv = async () => {
    if (!permissions.canExportData) return;
    const csv = exportMedicalsToCsv(filteredStores);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = [stateFilter || 'all_india', categoryFilter.toLowerCase()].filter(Boolean).join('_');
    a.href = url;
    a.download = `medi_locator_${slug}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    await recordExportLog('CSV', filteredStores.length);
    setNotice(`Exported ${filteredStores.length} records with Name, Phone, Address, PIN & Google Maps Link to Excel (.csv).`);
  };

  const handleExportAllIndiaCsv = async () => {
    if (!permissions.canExportData) return;
    const allActive = medicals.filter(
      (m) =>
        !m.isDeleted &&
        !m.isArchived &&
        (categoryFilter === 'ALL' || (m.businessCategory || 'RETAIL_MEDICAL') === categoryFilter)
    );
    if (allActive.length === 0) return;
    downloadMedicalsExcelCsv(allActive, `all_india_${categoryFilter.toLowerCase()}`);
    await recordExportLog('CSV', allActive.length);
    setNotice(`Downloaded All-India Excel (.csv) with ${allActive.length} records and Google Maps links.`);
  };

  const handleExportJson = async () => {
    if (!permissions.canExportData) return;
    const payload = filteredStores.map((m) => ({
      name: m.name,
      businessCategory: m.businessCategory || 'RETAIL_MEDICAL',
      ownerName: m.ownerName || '',
      phone: m.phone,
      whatsapp: m.whatsapp || '',
      address: m.address,
      village: m.village || '',
      taluka: m.taluka || '',
      city: m.city,
      district: m.district,
      state: m.state,
      pincode: m.pincode || '',
      lat: m.lat,
      lng: m.lng,
      mapsLink: m.mapsLink || buildGoogleMapsDirectionsUrl(m.lat, m.lng, m.placeId, m.name),
      notes: m.notes || '',
    }));
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `medi_locator_directory_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    await recordExportLog('JSON', payload.length);
    setNotice(`Exported ${payload.length} records to JSON.`);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setError(null);
    setNotice(null);
    setImportBusy(true);

    try {
      const idToken = firebaseUser ? await firebaseUser.getIdToken().catch(() => undefined) : undefined;
      const fallbackCat: BusinessCategory = categoryFilter === 'ALL' ? 'RETAIL_MEDICAL' : categoryFilter;
      const parsed = await parseAndResolveImportFile(file, {
        defaultCategory: fallbackCat,
        idToken,
        onProgress: (msg) => setNotice(msg),
      });

      const result = await importMedicalsBatch(parsed.rows, parsed.isJson ? 'JSON' : 'CSV');
      const mapNote =
        parsed.resolvedFromLinks > 0 || parsed.resolvedFromArea > 0
          ? ` (${parsed.resolvedFromLinks} map pins resolved from Google Maps links, ${parsed.resolvedFromArea} from PIN/area)`
          : '';
      setNotice(
        `Imported ${result.imported} records to your workspace & map${mapNote}. ${result.skippedDuplicates} duplicates skipped.`
      );
    } catch (err: any) {
      setError(formatFirestoreErrorMessage(err) || err?.message || 'Import failed.');
    } finally {
      setImportBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Medical Store Directory</h1>
          <p className="text-xs text-slate-500">
            <span className="tabular-nums font-semibold text-slate-700">{filteredStores.length}</span>{' '}
            {showArchived ? 'archived' : 'active'} records · Excel import automatically reads <code className="font-mono">Google Maps Link</code> and adds map pins
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {permissions.canAddMedical && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.json"
                onChange={(e) => void handleImportFile(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={importBusy}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer whitespace-nowrap"
                title="Import filled Excel CSV with Google Maps Link column to plot pins automatically on the map"
              >
                <Upload className="w-3.5 h-3.5" />
                {importBusy ? 'Importing…' : 'Import Excel / JSON'}
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadSampleImportTemplateCsv(
                    categoryFilter === 'ALL' ? 'RETAIL_MEDICAL' : categoryFilter
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                title="Download sample Excel CSV template with Google Maps Link"
              >
                <Download className="w-3.5 h-3.5" /> Template
              </button>
            </>
          )}
          {permissions.canExportData && (
            <>
              <button
                type="button"
                onClick={() => void handleExportCsv()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-emerald-700" /> Excel ({filteredStores.length})
              </button>
              {allActiveCount > filteredStores.length && (
                <button
                  type="button"
                  onClick={() => void handleExportAllIndiaCsv()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" /> All India ({allActiveCount})
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleExportJson()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" /> JSON
              </button>
            </>
          )}
          {permissions.canAddMedical && (
            <button
              type="button"
              onClick={onOpenAddMedical}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" /> Add Medical
            </button>
          )}
        </div>
      </div>

      {/* Category Separation Switcher (Retail vs Pharma / Cosmetic / Ayurvedic Wholesale) */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-2.5">
        {(
          [
            ['ALL', 'All Saved Records'],
            ['RETAIL_MEDICAL', 'Retail Medicals Only'],
            ['PHARMA_WHOLESALE', 'Pharma Wholesale'],
            ['COSMETIC_WHOLESALE', 'Cosmetic Wholesale'],
            ['AYURVEDIC_WHOLESALE', 'Ayurvedic Wholesale'],
          ] as Array<['ALL' | BusinessCategory, string]>
        ).map(([catKey, label]) => (
          <button
            key={catKey}
            type="button"
            onClick={() => setCategoryFilter(catKey)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
              categoryFilter === catKey
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3">
        <div className="lg:col-span-2 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search store name, phone, owner..."
            className="w-full rounded-lg border border-slate-200 pl-9 pr-3 py-2 text-xs"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | BusinessCategory)}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
        >
          <option value="ALL">All Categories</option>
          {(Object.keys(BUSINESS_CATEGORY_LABELS) as BusinessCategory[]).map((cat) => (
            <option key={cat} value={cat}>
              {BUSINESS_CATEGORY_LABELS[cat]}
            </option>
          ))}
        </select>
        <select
          value={stateFilter}
          onChange={(e) => {
            setStateFilter(e.target.value);
            setDistrictFilter('');
          }}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
        >
          <option value="">All States</option>
          {INDIA_STATES_AND_DISTRICTS.map((s) => (
            <option key={s.code} value={s.state}>
              {s.state}
            </option>
          ))}
        </select>
        <select
          value={districtFilter}
          disabled={!stateFilter}
          onChange={(e) => setDistrictFilter(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs disabled:bg-slate-50"
        >
          <option value="">All Districts</option>
          {districtOptions.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
        <input
          type="text"
          value={cityFilter}
          onChange={(e) => setCityFilter(e.target.value)}
          placeholder="Filter City..."
          className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
        />
        <div className="flex gap-2">
          <input
            type="text"
            maxLength={6}
            value={pincodeFilter}
            onChange={(e) => setPincodeFilter(e.target.value)}
            placeholder="PIN"
            className="w-20 rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-mono"
          />
          <button
            type="button"
            onClick={() => setShowArchived((a) => !a)}
            className={`flex-1 rounded-lg border px-2.5 py-2 text-xs font-semibold cursor-pointer ${
              showArchived
                ? 'border-amber-300 bg-amber-50 text-amber-800'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
          >
            {showArchived ? 'Archived' : 'Active'}
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
          {error}
        </div>
      )}

      {filteredStores.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-900">No matching medical stores found</p>
          <p className="text-xs text-slate-500">
            Adjust your filters or add a new medical store to your workspace directory.
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Medical Store</th>
                <th className="py-3 px-4">Location</th>
                <th className="py-3 px-4">Phone</th>
                <th className="py-3 px-4">Visits</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredStores.map((med) => (
                <tr key={med.medicalId} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void toggleFavorite(med.medicalId, !med.isFavorite)}
                        className="text-slate-300 hover:text-amber-500 cursor-pointer shrink-0"
                        title="Favorite"
                      >
                        <Star className={`w-4 h-4 ${med.isFavorite ? 'fill-amber-500 text-amber-500' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectMedical(med)}
                        className="text-left cursor-pointer group"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900 group-hover:text-teal-700">{med.name}</span>
                          {med.businessCategory && med.businessCategory !== 'RETAIL_MEDICAL' && (
                            <span className="rounded bg-blue-50 border border-blue-200 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
                              {BUSINESS_CATEGORY_LABELS[med.businessCategory].replace(' Agency', '')}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {med.ownerName ? `Owner: ${med.ownerName} · ` : ''}Added by {med.addedByName}
                        </div>
                      </button>
                    </div>
                  </td>
                  <td className="py-3 px-4 text-slate-700">
                    <div>
                      {med.city} · {med.district}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {med.state} {med.pincode ? `· ${med.pincode}` : ''}
                    </div>
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-800 whitespace-nowrap">{med.phone}</td>
                  <td className="py-3 px-4 tabular-nums">
                    <div className="font-semibold text-slate-900">{med.visitCount}</div>
                    <div className="text-[11px] text-slate-400">{formatDateTime(med.lastVisitAt)}</div>
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-end gap-1.5">
                      <a
                        href={formatTelLink(med.phone)}
                        className="rounded border border-slate-200 p-1.5 text-slate-600 hover:text-teal-700 hover:bg-slate-50"
                        title="Call"
                      >
                        <Phone className="w-3.5 h-3.5" />
                      </a>
                      <a
                        href={formatWhatsAppLink(med.whatsapp || med.phone, med.name)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded border border-slate-200 p-1.5 text-emerald-600 hover:bg-slate-50"
                        title="WhatsApp"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                      </a>
                      <a
                        href={
                          med.mapsLink || buildGoogleMapsDirectionsUrl(med.lat, med.lng, med.placeId, med.name)
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded border border-slate-200 p-1.5 text-blue-600 hover:bg-slate-50"
                        title="Navigate"
                      >
                        <Navigation className="w-3.5 h-3.5" />
                      </a>
                      <button
                        type="button"
                        onClick={() => onSelectMedical(med)}
                        className="rounded border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 cursor-pointer"
                        title="Open Profile"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                      {permissions.canEditMedical && (
                        <button
                          type="button"
                          onClick={() => void toggleArchive(med.medicalId, !med.isArchived)}
                          className="rounded border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 cursor-pointer"
                          title={med.isArchived ? 'Unarchive' : 'Archive'}
                        >
                          <Archive className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {(isWorkspaceOwner || permissions.canDeleteMedical) && (
                        <button
                          type="button"
                          onClick={() => void softDeleteMedical(med.medicalId)}
                          className="rounded border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50 cursor-pointer"
                          title="Move to Recycle Bin"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
