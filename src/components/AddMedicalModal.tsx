import React, { useEffect, useMemo, useState } from 'react';
import { AdvancedMarker, Map as GoogleMap, Pin, RenderingType, useMap } from '@vis.gl/react-google-maps';
import { AlertTriangle, CheckCircle2, Crosshair, Link2, MapPin, Plus, Search, X } from 'lucide-react';
import { BusinessCategory, MedicalSource, MedicalStore } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { INDIA_STATES_AND_DISTRICTS, getDistrictsForState, getStateCenter } from '../data/indiaLocations';
import { getTalukasForDistrict } from '../data/indiaGeoHierarchy';
import {
  BUSINESS_CATEGORY_LABELS,
  detectDeviceGps,
  extractCoordsFromMapsUrlClient,
  findDuplicateMedical,
  validateIndianPhone,
  validatePincode,
} from '../lib/geo';
import {
  matchIndianStateName,
  reverseGeocodeIndiaZeroQuota,
  triggerQuotaEventIfNeeded,
} from '../lib/placesHelpers';
import { formatFirestoreErrorMessage } from '../lib/firebase';
import { FreeIndiaMap } from './FreeIndiaMap';

interface AddMedicalModalProps {
  prefill?: Partial<MedicalStore>;
  onClose: () => void;
}

export const AddMedicalModal: React.FC<AddMedicalModalProps> = ({ prefill, onClose }) => {
  const { firebaseUser, activeMedicals, mapsApiKey, addMedical } = useAuthWorkspace();
  const pickerMap = useMap('add-medical-picker-map');

  const [mode, setMode] = useState<'MANUAL' | 'MAPS_LINK'>(prefill?.mapsLink ? 'MAPS_LINK' : 'MANUAL');
  const [mapsLinkInput, setMapsLinkInput] = useState(prefill?.mapsLink || '');
  const [resolvingLink, setResolvingLink] = useState(false);
  const [geocodingCoords, setGeocodingCoords] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);

  const [name, setName] = useState(prefill?.name || '');
  const [ownerName, setOwnerName] = useState(prefill?.ownerName || '');
  const [phone, setPhone] = useState(prefill?.phone || '');
  const [whatsapp, setWhatsapp] = useState(prefill?.whatsapp || '');
  const [address, setAddress] = useState(prefill?.address || '');
  const [stateVal, setStateVal] = useState(prefill?.state || '');
  const [district, setDistrict] = useState(prefill?.district || '');
  const [taluka, setTaluka] = useState(prefill?.taluka || '');
  const [village, setVillage] = useState(prefill?.village || '');
  const [city, setCity] = useState(prefill?.city || '');
  const [pincode, setPincode] = useState(prefill?.pincode || '');
  const [lat, setLat] = useState<number>(prefill?.lat || 22.5937);
  const [lng, setLng] = useState<number>(prefill?.lng || 78.9629);
  const [placeId, setPlaceId] = useState(prefill?.placeId || '');
  const [notes, setNotes] = useState(prefill?.notes || '');
  const [isFavorite, setIsFavorite] = useState(Boolean(prefill?.isFavorite));
  const [source, setSource] = useState<MedicalSource>(prefill?.source || 'MANUAL');
  const [businessCategory, setBusinessCategory] = useState<BusinessCategory>(
    prefill?.businessCategory || 'RETAIL_MEDICAL'
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (pickerMap) {
      pickerMap.panTo({ lat, lng });
    }
  }, [pickerMap, lat, lng]);

  const districtOptions = useMemo(() => getDistrictsForState(stateVal), [stateVal]);
  const talukaOptions = useMemo(
    () => (stateVal && district ? getTalukasForDistrict(stateVal, district).map((t) => t.taluka) : []),
    [stateVal, district]
  );

  const liveDuplicate = useMemo(() => {
    if (!name.trim() && !phone.trim()) return null;
    return findDuplicateMedical(
      { name, phone, placeId, lat, lng, city },
      activeMedicals
    );
  }, [name, phone, placeId, lat, lng, city, activeMedicals]);

  const reverseGeocodeCoords = async (targetLat: number, targetLng: number) => {
    setGeocodingCoords(true);
    try {
      if (firebaseUser) {
        const token = await firebaseUser.getIdToken();
        const res = await fetch('/api/maps/reverse-geocode', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ lat: targetLat, lng: targetLng }),
        });
        if (res.status === 429) {
          triggerQuotaEventIfNeeded({ status: 429 });
          return;
        }
        if (res.ok) {
          const data = await res.json();
          if (data.status === 'RESOURCE_EXHAUSTED') {
            triggerQuotaEventIfNeeded({ status: 'RESOURCE_EXHAUSTED' });
            return;
          }
          if (data.found) {
            if (data.formattedAddress && !address) setAddress(data.formattedAddress);
            if (data.placeId) setPlaceId(data.placeId);
            if (data.state) setStateVal(matchIndianStateName(data.state));
            if (data.district) setDistrict(data.district);
            if (data.city) setCity(data.city);
            if (data.pincode) setPincode(data.pincode);
            return;
          }
        }
      }

      const rev = await reverseGeocodeIndiaZeroQuota(targetLat, targetLng);
      if (rev) {
        if (rev.label && !address) setAddress(rev.label);
        if (rev.state) setStateVal(matchIndianStateName(rev.state));
        if (rev.district) setDistrict(rev.district);
        if (rev.city) setCity(rev.city);
        if (rev.pincode) setPincode(rev.pincode);
      }
    } catch {
      // non-fatal helper
    } finally {
      setGeocodingCoords(false);
    }
  };

  const handleUseMyCurrentGps = async () => {
    setLocatingGps(true);
    setError(null);
    setInfoMsg(null);
    try {
      const gps = await detectDeviceGps();
      setLat(gps.lat);
      setLng(gps.lng);
      setInfoMsg(
        gps.isApproximate
          ? `Centered near ${gps.areaHint || 'your network location'} (${gps.lat.toFixed(4)}, ${gps.lng.toFixed(4)}). Tap the map to fine-tune the exact shop spot.`
          : `GPS detected (${gps.lat.toFixed(5)}, ${gps.lng.toFixed(5)}). Auto-filling store address…`
      );
      await reverseGeocodeCoords(gps.lat, gps.lng);
    } catch (err: any) {
      setError(err?.message || 'Unable to detect GPS location.');
    } finally {
      setLocatingGps(false);
    }
  };

  const handleResolveLink = async () => {
    if (!mapsLinkInput.trim()) return;
    setResolvingLink(true);
    setError(null);
    setInfoMsg(null);
    try {
      if (!firebaseUser) {
        const clientCoords = extractCoordsFromMapsUrlClient(mapsLinkInput.trim());
        setSource('MAPS_LINK');
        if (clientCoords.placeName && !name) {
          setName(clientCoords.placeName);
        }
        if (typeof clientCoords.lat === 'number' && typeof clientCoords.lng === 'number') {
          setLat(clientCoords.lat);
          setLng(clientCoords.lng);
          setInfoMsg(
            `Extracted coordinates (${clientCoords.lat.toFixed(5)}, ${clientCoords.lng.toFixed(5)}). Auto-filling address…`
          );
          await reverseGeocodeCoords(clientCoords.lat, clientCoords.lng);
        } else {
          setInfoMsg(
            'Google Maps link saved. Paste a full maps.google.com URL with @lat,lng or tap the map below to set exact coordinates.'
          );
        }
        return;
      }

      const token = await firebaseUser.getIdToken();
      const res = await fetch('/api/maps/resolve-link', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ url: mapsLinkInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'Could not resolve Google Maps link.');
        return;
      }
      setSource('MAPS_LINK');
      if (data.placeName && !name) setName(data.placeName);
      if (typeof data.lat === 'number' && typeof data.lng === 'number') {
        setLat(data.lat);
        setLng(data.lng);
        setInfoMsg(`Extracted coordinates (${data.lat.toFixed(5)}, ${data.lng.toFixed(5)}). Auto-filling address…`);
        await reverseGeocodeCoords(data.lat, data.lng);
      } else {
        setInfoMsg('Link accepted. Click on the map below to fine-tune exact store coordinates.');
      }
    } catch {
      setError('Failed to resolve Google Maps URL.');
    } finally {
      setResolvingLink(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!validateIndianPhone(phone)) {
      setError('Please enter a valid Indian phone number (10 digits starting with 6-9, or STD landline).');
      return;
    }
    if (!validatePincode(pincode)) {
      setError('PIN code must be a valid 6-digit Indian postal code.');
      return;
    }
    if (!stateVal.trim() || !district.trim() || !city.trim()) {
      setError('State, District, and City are required.');
      return;
    }

    setBusy(true);
    try {
      await addMedical({
        name,
        ownerName,
        phone,
        whatsapp: whatsapp || phone,
        address,
        state: stateVal,
        district,
        taluka: taluka.trim(),
        village: village.trim(),
        city,
        pincode,
        mapsLink: mapsLinkInput.trim(),
        placeId,
        lat,
        lng,
        notes,
        isFavorite,
        source,
        businessCategory,
      });
      onClose();
    } catch (err: any) {
      setError(formatFirestoreErrorMessage(err) || 'Unable to save medical store.');
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 md:p-6">
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Add Medical Store</h2>
            <p className="text-xs text-slate-500">Saved privately to your isolated workspace directory</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Mode Tabs */}
          <div className="grid grid-cols-2 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setMode('MANUAL')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-semibold cursor-pointer ${
                mode === 'MANUAL' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <MapPin className="w-3.5 h-3.5" /> Add Manually &amp; Map Picker
            </button>
            <button
              type="button"
              onClick={() => setMode('MAPS_LINK')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-semibold cursor-pointer ${
                mode === 'MAPS_LINK' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" /> Import via Google Maps Link
            </button>
          </div>

          {mode === 'MAPS_LINK' && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5">
              <label className="block text-xs font-semibold text-slate-700">
                Paste Google Maps Share Link (maps.app.goo.gl or google.com/maps)
              </label>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={mapsLinkInput}
                  onChange={(e) => setMapsLinkInput(e.target.value)}
                  placeholder="https://maps.app.goo.gl/..."
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  disabled={resolvingLink || !mapsLinkInput.trim()}
                  onClick={() => void handleResolveLink()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                >
                  <Search className="w-3.5 h-3.5" />
                  {resolvingLink ? 'Resolving…' : 'Extract Location'}
                </button>
              </div>
              {infoMsg && (
                <p className="text-xs text-teal-700 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> {infoMsg}
                </p>
              )}
            </div>
          )}

          {liveDuplicate && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">Possible Duplicate Store:</span> "{liveDuplicate.name}" ({liveDuplicate.phone}) already exists in {liveDuplicate.city}.
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Medical Store Name *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Apollo Pharmacy / Shree Sai Medical"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Owner / Contact Person</label>
                <input
                  type="text"
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="e.g. Rajesh Sharma"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Phone Number *</label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="10-digit Indian mobile"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">WhatsApp Number</label>
                <input
                  type="tel"
                  value={whatsapp}
                  onChange={(e) => setWhatsapp(e.target.value)}
                  placeholder="Same as phone if blank"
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
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Address *</label>
              <input
                type="text"
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Shop No, Street, Landmark"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">State *</label>
                <select
                  required
                  value={stateVal}
                  onChange={(e) => {
                    const next = e.target.value;
                    setStateVal(next);
                    setDistrict('');
                    setTaluka('');
                    if (next) {
                      const c = getStateCenter(next);
                      setLat(c.lat);
                      setLng(c.lng);
                    }
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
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
                <label className="block text-xs font-medium text-slate-700 mb-1">District *</label>
                <input
                  type="text"
                  required
                  list="add-district-list"
                  value={district}
                  onChange={(e) => setDistrict(e.target.value)}
                  placeholder="District"
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
                <datalist id="add-district-list">
                  {districtOptions.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Taluka / Tehsil</label>
                <input
                  type="text"
                  list="add-taluka-list"
                  value={taluka}
                  onChange={(e) => setTaluka(e.target.value)}
                  placeholder="Taluka"
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
                <datalist id="add-taluka-list">
                  {talukaOptions.map((tName) => (
                    <option key={tName} value={tName} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Village / Area</label>
                <input
                  type="text"
                  value={village}
                  onChange={(e) => setVillage(e.target.value)}
                  placeholder="Village / Town"
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">City / Town *</label>
                <input
                  type="text"
                  required
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="City"
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">PIN Code</label>
                <input
                  type="text"
                  maxLength={6}
                  value={pincode}
                  onChange={(e) => setPincode(e.target.value)}
                  placeholder="6-digit PIN"
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-mono"
                />
              </div>
            </div>

            {/* Interactive Map Location Picker */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-700">
                  Click on map to pick exact store coordinates {geocodingCoords ? '(Resolving address…)' : ''}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={locatingGps}
                    onClick={() => void handleUseMyCurrentGps()}
                    className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-60 cursor-pointer"
                  >
                    <Crosshair className="w-3 h-3" />
                    {locatingGps ? 'Detecting GPS…' : 'Use My GPS'}
                  </button>
                  <span className="font-mono tabular-nums text-slate-500">
                    {lat.toFixed(5)}, {lng.toFixed(5)}
                  </span>
                </div>
              </div>
              <div className="h-52 rounded-lg border border-slate-200 overflow-hidden bg-slate-100">
                {mapsApiKey ? (
                  <GoogleMap
                    id="add-medical-picker-map"
                    mapId="DEMO_MAP_ID"
                    renderingType={RenderingType.VECTOR}
                    defaultCenter={{ lat, lng }}
                    defaultZoom={stateVal ? 8 : 5}
                    gestureHandling="greedy"
                    isFractionalZoomEnabled={true}
                    rotateControl={true}
                    headingInteractionEnabled={true}
                    tiltInteractionEnabled={true}
                    zoomControl={true}
                    internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                    style={{ width: '100%', height: '100%' }}
                    onClick={(ev) => {
                      const clicked = ev.detail?.latLng;
                      if (clicked) {
                        setLat(clicked.lat);
                        setLng(clicked.lng);
                        void reverseGeocodeCoords(clicked.lat, clicked.lng);
                      }
                    }}
                  >
                    <AdvancedMarker position={{ lat, lng }}>
                      <Pin background="#0D9488" borderColor="#FFFFFF" glyphColor="#FFFFFF" />
                    </AdvancedMarker>
                  </GoogleMap>
                ) : (
                  <FreeIndiaMap
                    center={{ lat, lng }}
                    zoom={stateVal ? 10 : 5}
                    interactivePinMode
                    onMapClick={(clickedLat, clickedLng) => {
                      setLat(clickedLat);
                      setLng(clickedLng);
                      void reverseGeocodeCoords(clickedLat, clickedLng);
                    }}
                    markers={[
                      {
                        id: 'picked_store',
                        lat,
                        lng,
                        title: name || 'Selected Store Location',
                        color: '#0D9488',
                      },
                    ]}
                  />
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Wholesale distributor, 24x7 open, surgical supplies..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isFavorite}
                onChange={(e) => setIsFavorite(e.target.checked)}
                className="rounded border-slate-300 text-teal-600"
              />
              Mark as Favorite Medical Store
            </label>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer disabled:opacity-60"
              >
                <Plus className="w-3.5 h-3.5" />
                {busy ? 'Saving…' : 'Save Medical Store'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
