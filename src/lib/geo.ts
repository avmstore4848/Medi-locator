import { BusinessCategory, DiscoveredPharmacy, MedicalStore } from '../types';

export const BUSINESS_CATEGORY_LABELS: Record<BusinessCategory, string> = {
  RETAIL_MEDICAL: 'Retail Medical / Pharmacy',
  PHARMA_WHOLESALE: 'Pharma Wholesale Agency',
  COSMETIC_WHOLESALE: 'Cosmetic Wholesale Agency',
  AYURVEDIC_WHOLESALE: 'Ayurvedic Wholesale Agency',
};

export function calculateDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export interface GpsPositionResult {
  lat: number;
  lng: number;
  accuracy?: number;
}

/**
 * Multi-attempt device GPS detector optimized for Android APKs / mobile WebViews:
 * 1. Tries high-accuracy GPS first (short timeout so indoors doesn't hang).
 * 2. Automatically falls back to network/WiFi/cell positioning (`enableHighAccuracy: false`)
 *    if hardware GPS times out or returns POSITION_UNAVAILABLE.
 */
export function detectDeviceGps(opts?: {
  highAccuracyTimeoutMs?: number;
  fallbackTimeoutMs?: number;
}): Promise<GpsPositionResult> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('GPS / Location services are not available on this device.'));
      return;
    }

    const highTimeout = opts?.highAccuracyTimeoutMs ?? 7000;
    const lowTimeout = opts?.fallbackTimeoutMs ?? 12000;

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        });
      },
      (err) => {
        // Permission denied cannot be bypassed by low-accuracy fallback
        if (err && err.code === 1) {
          reject(
            new Error(
              'Location permission is disabled. Allow Location access in Phone Settings or Browser, or tap "Pin on Map" to choose your spot manually.'
            )
          );
          return;
        }
        // Retry with network/cell/WiFi accuracy (much faster indoors & in Android WebViews)
        navigator.geolocation.getCurrentPosition(
          (pos2) => {
            resolve({
              lat: pos2.coords.latitude,
              lng: pos2.coords.longitude,
              accuracy: pos2.coords.accuracy,
            });
          },
          (err2) => {
            reject(
              new Error(
                err2?.message ||
                  'Unable to detect GPS automatically. Turn on Phone GPS or tap "Pin on Map" / pick a City above.'
              )
            );
          },
          { enableHighAccuracy: false, timeout: lowTimeout, maximumAge: 300000 }
        );
      },
      { enableHighAccuracy: true, timeout: highTimeout, maximumAge: 60000 }
    );
  });
}

export function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length > 10 && digits.startsWith('91')) {
    return digits.slice(-10);
  }
  return digits;
}

export function validateIndianPhone(phone: string): boolean {
  const digits = normalizePhone(phone);
  return /^[6-9]\d{9}$/.test(digits) || /^\d{8,12}$/.test(digits);
}

export function validatePincode(pincode: string): boolean {
  if (!pincode.trim()) return true;
  return /^[1-9][0-9]{5}$/.test(pincode.trim());
}

export function formatTelLink(phone: string): string {
  const cleaned = phone.replace(/[^\d+]/g, '');
  return `tel:${cleaned}`;
}

export function formatWhatsAppLink(phone: string, storeName?: string): string {
  const digits = normalizePhone(phone);
  const full = digits.length === 10 ? `91${digits}` : digits;
  const text = storeName
    ? encodeURIComponent(`Hello ${storeName}, connecting with you via MEDI LOCATOR.`)
    : '';
  return `https://wa.me/${full}${text ? `?text=${text}` : ''}`;
}

export function buildGoogleMapsDirectionsUrl(
  lat: number,
  lng: number,
  placeId?: string,
  label?: string,
  origin?: { lat: number; lng: number } | null
): string {
  const dest = `${lat},${lng}`;
  const hasOrigin =
    Boolean(origin) &&
    typeof origin?.lat === 'number' &&
    typeof origin?.lng === 'number' &&
    Number.isFinite(origin.lat) &&
    Number.isFinite(origin.lng);

  let url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`;
  if (hasOrigin && origin) {
    url += `&origin=${encodeURIComponent(`${origin.lat},${origin.lng}`)}&travelmode=driving`;
  }
  if (placeId) {
    url += `&destination_place_id=${encodeURIComponent(placeId)}`;
  } else if (!hasOrigin && label) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${label} ${dest}`)}`;
  }
  return url;
}

export function findDuplicateMedical(
  candidate: {
    name: string;
    phone: string;
    placeId?: string;
    lat?: number;
    lng?: number;
    city?: string;
  },
  existing: MedicalStore[],
  excludeMedicalId?: string
): MedicalStore | null {
  const normCandidatePhone = normalizePhone(candidate.phone);
  const normCandidateName = candidate.name.trim().toLowerCase();

  for (const item of existing) {
    if (item.isDeleted) continue;
    if (excludeMedicalId && item.medicalId === excludeMedicalId) continue;

    if (candidate.placeId && item.placeId && candidate.placeId === item.placeId) {
      return item;
    }

    if (normCandidatePhone && normCandidatePhone.length >= 8) {
      const normExistingPhone = normalizePhone(item.phone);
      if (normExistingPhone === normCandidatePhone) {
        return item;
      }
    }

    if (
      normCandidateName &&
      item.name.trim().toLowerCase() === normCandidateName &&
      candidate.city &&
      item.city.trim().toLowerCase() === candidate.city.trim().toLowerCase()
    ) {
      return item;
    }

    if (
      typeof candidate.lat === 'number' &&
      typeof candidate.lng === 'number' &&
      normCandidateName &&
      item.name.trim().toLowerCase() === normCandidateName
    ) {
      const dist = calculateDistanceKm(candidate.lat, candidate.lng, item.lat, item.lng);
      if (dist < 0.08) return item;
    }
  }
  return null;
}

export async function computeSha256(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function toMillis(ts: any): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string') return Date.parse(ts) || 0;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  return 0;
}

export function formatDateTime(ts: any): string {
  const ms = toMillis(ts);
  if (!ms) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
}

export function formatDateOnly(ts: any): string {
  const ms = toMillis(ts);
  if (!ms) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(ms));
}

export function exportMedicalsToCsv(medicals: MedicalStore[]): string {
  const headers = [
    'Name',
    'Category',
    'Owner Name',
    'Phone',
    'WhatsApp',
    'Address',
    'Village',
    'Taluka',
    'City',
    'District',
    'State',
    'PIN Code',
    'Latitude',
    'Longitude',
    'Google Maps Link',
    'Favorite',
    'Visit Count',
    'Notes',
  ];
  const escapeCsv = (val: unknown) => {
    const str = String(val ?? '').replace(/"/g, '""');
    return `"${str}"`;
  };
  const rows = medicals.map((m) =>
    [
      m.name,
      BUSINESS_CATEGORY_LABELS[m.businessCategory || 'RETAIL_MEDICAL'],
      m.ownerName || '',
      m.phone,
      m.whatsapp || '',
      m.address,
      m.village || '',
      m.taluka || '',
      m.city,
      m.district,
      m.state,
      m.pincode || '',
      m.lat,
      m.lng,
      m.mapsLink || buildGoogleMapsDirectionsUrl(m.lat, m.lng, m.placeId, m.name),
      m.isFavorite ? 'Yes' : 'No',
      m.visitCount,
      m.notes || '',
    ]
      .map(escapeCsv)
      .join(',')
  );
  return '\uFEFF' + [headers.join(','), ...rows].join('\n');
}

export function extractCoordsFromMapsUrlClient(
  rawUrl: string
): { lat: number | null; lng: number | null; placeName: string | null } {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { lat: null, lng: null, placeName: null };
  }
  const trimmed = rawUrl.trim();
  let lat: number | null = null;
  let lng: number | null = null;
  let placeName: string | null = null;

  // Pattern 1: /@lat,lng,zoom
  const atMatch = trimmed.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (atMatch) {
    lat = parseFloat(atMatch[1]);
    lng = parseFloat(atMatch[2]);
  }

  // Pattern 2: !3dlat!4dlng (exact pin coordinates inside Google Maps URLs)
  const bangMatch = trimmed.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (bangMatch) {
    lat = parseFloat(bangMatch[1]);
    lng = parseFloat(bangMatch[2]);
  }

  // Pattern 3: ?q=lat,lng, ?destination=lat,lng, or ?ll=lat,lng
  try {
    const parsed = new URL(trimmed);
    const coordParam =
      parsed.searchParams.get('destination') ||
      parsed.searchParams.get('q') ||
      parsed.searchParams.get('query') ||
      parsed.searchParams.get('ll');
    if (coordParam) {
      const exactCoord = coordParam.match(/(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/);
      if (exactCoord && lat === null) {
        lat = parseFloat(exactCoord[1]);
        lng = parseFloat(exactCoord[2]);
      } else if (!placeName) {
        placeName = coordParam;
      }
    }
    const placeMatch = parsed.pathname.match(/\/maps\/place\/([^/]+)/);
    if (placeMatch?.[1]) {
      placeName = decodeURIComponent(placeMatch[1].replace(/\+/g, ' '));
    }
  } catch {
    // fallback plain regex for lat,lng in query text
    const qMatch = trimmed.match(/[?&](?:q|destination|query|ll)=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
    if (qMatch && lat === null) {
      lat = parseFloat(qMatch[1]);
      lng = parseFloat(qMatch[2]);
    }
  }

  if (lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) lat = null;
  if (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180)) lng = null;
  if (lat === null || lng === null) {
    lat = null;
    lng = null;
  }

  return { lat, lng, placeName };
}

export function downloadSampleImportTemplateCsv(defaultCategory: BusinessCategory = 'RETAIL_MEDICAL'): void {
  const headers = [
    'Name',
    'Category',
    'Owner Name',
    'Phone',
    'WhatsApp',
    'Address',
    'Village',
    'Taluka',
    'City',
    'District',
    'State',
    'PIN Code',
    'Latitude',
    'Longitude',
    'Google Maps Link',
    'Notes',
  ];
  const sampleRow =
    defaultCategory === 'RETAIL_MEDICAL'
      ? [
          'Shree Ram Medical Store',
          BUSINESS_CATEGORY_LABELS.RETAIL_MEDICAL,
          'Rameshbhai Patel',
          '9876543210',
          '9876543210',
          'Station Road, Near Bus Stand',
          '',
          'Daskroi',
          'Ahmedabad',
          'Ahmedabad',
          'Gujarat',
          '380001',
          '',
          '',
          'https://www.google.com/maps/place/Ahmedabad/@23.0225,72.5714,15z',
          'Sample retail medical store (leave Latitude/Longitude empty if providing Google Maps Link)',
        ]
      : [
          'Gujarat Pharma Distributors',
          BUSINESS_CATEGORY_LABELS[defaultCategory],
          'Kiran Shah',
          '9876500001',
          '9876500001',
          'B-12 Pharma Market, Relief Road',
          '',
          'City',
          'Ahmedabad',
          'Ahmedabad',
          'Gujarat',
          '380001',
          '',
          '',
          'https://www.google.com/maps/place/Ahmedabad/@23.0258,72.5873,15z',
          'Sample wholesale agency (leave Latitude/Longitude empty if providing Google Maps Link)',
        ];
  const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const csv = '\uFEFF' + [headers.map(escapeCsv).join(','), sampleRow.map(escapeCsv).join(',')].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `medi_locator_import_template_${defaultCategory.toLowerCase()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadMedicalsExcelCsv(medicals: MedicalStore[], filenameBase: string): void {
  const csv = exportMedicalsToCsv(medicals);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = filenameBase.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'medi_locator';
  a.href = url;
  a.download = `${safeName}_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportDiscoveredToCsv(items: DiscoveredPharmacy[]): string {
  const headers = [
    'Name',
    'Category',
    'Phone',
    'Address',
    'City',
    'District',
    'State',
    'PIN Code',
    'Latitude',
    'Longitude',
    'Distance (km)',
    'Rating',
    'Reviews',
    'Google Maps Link',
  ];
  const escapeCsv = (val: unknown) => {
    const str = String(val ?? '').replace(/"/g, '""');
    return `"${str}"`;
  };
  const rows = items.map((item) =>
    [
      item.name,
      BUSINESS_CATEGORY_LABELS[item.businessCategory || 'RETAIL_MEDICAL'],
      item.phone || '',
      item.address,
      item.city || '',
      item.district || '',
      item.state || '',
      item.pincode || '',
      item.lat,
      item.lng,
      typeof item.distanceKm === 'number' ? item.distanceKm.toFixed(2) : '',
      typeof item.rating === 'number' ? item.rating : '',
      typeof item.userRatingCount === 'number' ? item.userRatingCount : '',
      item.mapsUri || buildGoogleMapsDirectionsUrl(item.lat, item.lng, item.placeId, item.name),
    ]
      .map(escapeCsv)
      .join(',')
  );
  return '\uFEFF' + [headers.join(','), ...rows].join('\n');
}

export function downloadDiscoveredExcelCsv(items: DiscoveredPharmacy[], filenameBase: string): void {
  const csv = exportDiscoveredToCsv(items);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = filenameBase.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'medi_locator';
  a.href = url;
  a.download = `${safeName}_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export interface PincodeSummaryExportRow {
  pincode: string;
  state: string;
  district: string;
  taluka: string;
  areas: string[];
  savedMedicalCount: number;
  liveMedicalCount?: number;
}

export function downloadPincodeDirectoryCsv(rows: PincodeSummaryExportRow[], filenameBase: string): void {
  const headers = [
    'PIN Code',
    'State',
    'District',
    'Taluka / Block',
    'Areas / Post Offices',
    'Saved Medicals',
    'Live Map Medicals',
  ];
  const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const lines = rows.map((r) =>
    [
      r.pincode,
      r.state,
      r.district,
      r.taluka,
      r.areas.join(' · '),
      r.savedMedicalCount,
      r.liveMedicalCount !== undefined ? r.liveMedicalCount : '',
    ]
      .map(escapeCsv)
      .join(',')
  );
  const csv = '\uFEFF' + [headers.join(','), ...lines].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = filenameBase.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'medi_locator_pincodes';
  a.href = url;
  a.download = `${safeName}_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export interface DistrictVillageExportRow {
  state: string;
  district: string;
  taluka: string;
  village: string;
  branchType: string;
  pincode: string;
  lat?: number;
  lng?: number;
}

export function downloadDistrictAtlasCsv(rows: DistrictVillageExportRow[], filenameBase: string): void {
  const headers = [
    'State',
    'District',
    'Taluka / Block',
    'Village / Area / Post Office',
    'Office Type',
    'PIN Code',
    'Latitude',
    'Longitude',
    'Google Maps Link',
  ];
  const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const lines = rows.map((r) => {
    const mapsUrl =
      typeof r.lat === 'number' && typeof r.lng === 'number'
        ? buildGoogleMapsDirectionsUrl(r.lat, r.lng, undefined, `${r.village} ${r.pincode}`)
        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${r.village} ${r.pincode} ${r.district} ${r.state} India`)}`;
    return [
      r.state,
      r.district,
      r.taluka,
      r.village,
      r.branchType,
      r.pincode,
      typeof r.lat === 'number' ? r.lat.toFixed(5) : '',
      typeof r.lng === 'number' ? r.lng.toFixed(5) : '',
      mapsUrl,
    ]
      .map(escapeCsv)
      .join(',');
  });
  const csv = '\uFEFF' + [headers.join(','), ...lines].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = filenameBase.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'district_atlas';
  a.href = url;
  a.download = `${safeName}_villages_pincodes_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}


