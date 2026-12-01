import React, { useMemo, useState } from 'react';
import {
  Archive,
  CalendarPlus,
  Edit3,
  MessageCircle,
  Navigation,
  Phone,
  Save,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { BusinessCategory, MedicalStore } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { INDIA_STATES_AND_DISTRICTS, getDistrictsForState } from '../data/indiaLocations';
import { getTalukasForDistrict } from '../data/indiaGeoHierarchy';
import {
  BUSINESS_CATEGORY_LABELS,
  buildGoogleMapsDirectionsUrl,
  formatDateTime,
  formatTelLink,
  formatWhatsAppLink,
  validateIndianPhone,
  validatePincode,
} from '../lib/geo';
import { formatFirestoreErrorMessage } from '../lib/firebase';

interface MedicalProfileModalProps {
  medical: MedicalStore;
  onClose: () => void;
}

export const MedicalProfileModal: React.FC<MedicalProfileModalProps> = ({ medical, onClose }) => {
  const {
    visits,
    permissions,
    isWorkspaceOwner,
    updateMedical,
    toggleFavorite,
    toggleArchive,
    softDeleteMedical,
    logVisit,
  } = useAuthWorkspace();

  const [editing, setEditing] = useState(false);
  const [loggingVisit, setLoggingVisit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState(medical.name);
  const [ownerName, setOwnerName] = useState(medical.ownerName || '');
  const [phone, setPhone] = useState(medical.phone);
  const [whatsapp, setWhatsapp] = useState(medical.whatsapp || '');
  const [address, setAddress] = useState(medical.address);
  const [stateVal, setStateVal] = useState(medical.state);
  const [district, setDistrict] = useState(medical.district);
  const [taluka, setTaluka] = useState(medical.taluka || '');
  const [village, setVillage] = useState(medical.village || '');
  const [city, setCity] = useState(medical.city);
  const [pincode, setPincode] = useState(medical.pincode || '');
  const [notes, setNotes] = useState(medical.notes || '');
  const [businessCategory, setBusinessCategory] = useState<BusinessCategory>(
    medical.businessCategory || 'RETAIL_MEDICAL'
  );

  const [visitDateStr, setVisitDateStr] = useState(() => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
  });
  const [visitNotes, setVisitNotes] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');

  const storeVisits = useMemo(
    () => visits.filter((v) => v.medicalId === medical.medicalId),
    [visits, medical.medicalId]
  );

  const districtOptions = useMemo(() => getDistrictsForState(stateVal), [stateVal]);
  const talukaOptions = useMemo(() => getTalukasForDistrict(stateVal, district), [stateVal, district]);

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!validateIndianPhone(phone)) {
      setError('Enter a valid 10-digit Indian phone number.');
      return;
    }
    if (!validatePincode(pincode)) {
      setError('PIN Code must be a 6-digit Indian postal code.');
      return;
    }
    setBusy(true);
    try {
      await updateMedical(medical.medicalId, {
        name: name.trim(),
        ownerName: ownerName.trim(),
        phone: phone.trim(),
        whatsapp: whatsapp.trim(),
        address: address.trim(),
        state: stateVal.trim(),
        district: district.trim(),
        taluka: taluka.trim(),
        village: village.trim(),
        city: city.trim(),
        pincode: pincode.trim(),
        notes: notes.trim(),
        businessCategory,
      });
      setEditing(false);
    } catch (err: any) {
      setError(formatFirestoreErrorMessage(err) || 'Unable to update medical record.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await logVisit({
        medicalId: medical.medicalId,
        medicalName: medical.name,
        visitAt: new Date(visitDateStr),
        notes: visitNotes,
        nextFollowUpAt: followUpDate ? new Date(followUpDate) : null,
      });
      setVisitNotes('');
      setFollowUpDate('');
      setLoggingVisit(false);
    } catch (err: any) {
      setError(formatFirestoreErrorMessage(err) || 'Unable to save visit.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    try {
      await softDeleteMedical(medical.medicalId);
      onClose();
    } catch (err: any) {
      setError(formatFirestoreErrorMessage(err) || 'Unable to move to Recycle Bin.');
      setBusy(false);
    }
  };

  const navUrl =
    medical.mapsLink || buildGoogleMapsDirectionsUrl(medical.lat, medical.lng, medical.placeId, medical.name);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 md:p-6">
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-200 bg-white px-6 py-4">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900 truncate">{medical.name}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {medical.village ? `${medical.village} · ` : ''}
              {medical.taluka ? `${medical.taluka} · ` : ''}
              {medical.city} · {medical.district} · {medical.state}
              {medical.pincode ? ` · ${medical.pincode}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void toggleFavorite(medical.medicalId, !medical.isFavorite)}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                medical.isFavorite
                  ? 'border-amber-300 bg-amber-50 text-amber-800'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
              aria-label="Toggle Favorite"
            >
              <Star className={`w-4 h-4 ${medical.isFavorite ? 'fill-amber-500 text-amber-500' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-6">
          {/* Quick Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={formatTelLink(medical.phone)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700"
            >
              <Phone className="w-3.5 h-3.5" />
              Call
            </a>
            <a
              href={formatWhatsAppLink(medical.whatsapp || medical.phone, medical.name)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
              WhatsApp
            </a>
            <a
              href={navUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Navigation className="w-3.5 h-3.5 text-blue-600" />
              Navigate (Google Maps)
            </a>
            {permissions.canLogVisits && (
              <button
                type="button"
                onClick={() => setLoggingVisit((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                <CalendarPlus className="w-3.5 h-3.5 text-teal-600" />
                Log Visit
              </button>
            )}
            {permissions.canEditMedical && (
              <button
                type="button"
                onClick={() => setEditing((e) => !e)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                {editing ? 'Cancel Edit' : 'Edit'}
              </button>
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
              {error}
            </div>
          )}

          {/* Log Visit Inline Form */}
          {loggingVisit && (
            <form onSubmit={handleLogVisit} className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Record Store Visit</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Visit Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    required
                    value={visitDateStr}
                    onChange={(e) => setVisitDateStr(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Next Follow-Up (Optional)</label>
                  <input
                    type="date"
                    value={followUpDate}
                    onChange={(e) => setFollowUpDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Visit Notes</label>
                <textarea
                  rows={2}
                  required
                  value={visitNotes}
                  onChange={(e) => setVisitNotes(e.target.value)}
                  placeholder="Order inquiry, stock discussion, payment status..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setLoggingVisit(false)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
                >
                  Save Visit
                </button>
              </div>
            </form>
          )}

          {/* Profile Details or Edit Form */}
          {editing ? (
            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Medical Name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Owner Name</label>
                  <input
                    type="text"
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">WhatsApp</label>
                  <input
                    type="tel"
                    value={whatsapp}
                    onChange={(e) => setWhatsapp(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Business Category</label>
                  <select
                    value={businessCategory}
                    onChange={(e) => setBusinessCategory(e.target.value as BusinessCategory)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                  >
                    {(Object.keys(BUSINESS_CATEGORY_LABELS) as BusinessCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {BUSINESS_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Address</label>
                <input
                  type="text"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">State</label>
                  <select
                    value={stateVal}
                    onChange={(e) => {
                      setStateVal(e.target.value);
                      setDistrict('');
                      setTaluka('');
                    }}
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs bg-white"
                  >
                    <option value="">Select State</option>
                    {INDIA_STATES_AND_DISTRICTS.map((s) => (
                      <option key={s.code} value={s.state}>
                        {s.state}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">District</label>
                  <input
                    type="text"
                    list="edit-district-list"
                    required
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                  />
                  <datalist id="edit-district-list">
                    {districtOptions.map((d) => (
                      <option key={d} value={d} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Taluka / Block</label>
                  <input
                    type="text"
                    list="edit-taluka-list"
                    value={taluka}
                    onChange={(e) => setTaluka(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                  />
                  <datalist id="edit-taluka-list">
                    {talukaOptions.map((tk) => (
                      <option key={tk.taluka} value={tk.taluka} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Village / Area</label>
                  <input
                    type="text"
                    value={village}
                    onChange={(e) => setVillage(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                  <input
                    type="text"
                    required
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">PIN Code</label>
                  <input
                    type="text"
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save Changes
                </button>
              </div>
            </form>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="space-y-2.5">
                <div>
                  <span className="text-slate-400 block">Business Category</span>
                  <span className="font-semibold text-teal-800">
                    {BUSINESS_CATEGORY_LABELS[medical.businessCategory || 'RETAIL_MEDICAL']}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Owner Name</span>
                  <span className="font-medium text-slate-900">{medical.ownerName || '—'}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">Phone / WhatsApp</span>
                  <span className="font-mono text-slate-900">
                    {medical.phone} {medical.whatsapp && medical.whatsapp !== medical.phone ? `· WA: ${medical.whatsapp}` : ''}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Full Address</span>
                  <span className="text-slate-800">{medical.address}</span>
                </div>
                {(medical.taluka || medical.village) && (
                  <div>
                    <span className="text-slate-400 block">Taluka / Village</span>
                    <span className="text-slate-800">
                      {[medical.taluka, medical.village].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                )}
                <div>
                  <span className="text-slate-400 block">Notes</span>
                  <span className="text-slate-700">{medical.notes || 'No notes recorded'}</span>
                </div>
              </div>
              <div className="space-y-2.5">
                <div>
                  <span className="text-slate-400 block">Coordinates (Lat / Lng)</span>
                  <span className="font-mono tabular-nums text-slate-900">
                    {medical.lat.toFixed(5)}, {medical.lng.toFixed(5)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Added By</span>
                  <span className="font-medium text-slate-900">{medical.addedByName}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">Last Visit &amp; Total Visits</span>
                  <span className="font-mono tabular-nums text-slate-900">
                    {formatDateTime(medical.lastVisitAt)} ({medical.visitCount} visits)
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Google Maps Link</span>
                  <a
                    href={navUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-teal-700 underline break-all"
                  >
                    Open in Google Maps
                  </a>
                </div>
              </div>
            </div>
          )}

          {/* Visit History */}
          <div className="border-t border-slate-200 pt-4">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Visit History ({storeVisits.length})</h3>
            {storeVisits.length === 0 ? (
              <p className="text-xs text-slate-500">No visits logged for this store yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {storeVisits.map((v) => (
                  <li key={v.visitId} className="py-2.5 text-xs">
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="font-semibold text-slate-800">{v.staffName}</span>
                      <span className="font-mono tabular-nums">{formatDateTime(v.visitAt)}</span>
                    </div>
                    <p className="mt-1 text-slate-700">{v.notes}</p>
                    {v.nextFollowUpAt && (
                      <p className="mt-1 text-amber-700">
                        Follow-up: {formatDateTime(v.nextFollowUpAt)} · {v.followUpStatus}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Archive / Move to Recycle Bin */}
          {(isWorkspaceOwner || permissions.canDeleteMedical) && (
            <div className="border-t border-slate-200 pt-4 flex flex-wrap items-center justify-between gap-3">
              {permissions.canEditMedical && (
                <button
                  type="button"
                  onClick={() => void toggleArchive(medical.medicalId, !medical.isArchived)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Archive className="w-3.5 h-3.5" />
                  {medical.isArchived ? 'Restore from Archive' : 'Archive Store'}
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDelete()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Move to Recycle Bin
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
