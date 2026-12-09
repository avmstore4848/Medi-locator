import { BusinessCategory, DiscoveredPharmacy } from '../types';
import { calculateDistanceKm } from './geo';
import { INDIA_STATES_AND_DISTRICTS, getDistrictsForState } from '../data/indiaLocations';
import { ALL_DISTRICT_HIERARCHIES, getDistrictCenter } from '../data/indiaGeoHierarchy';

const PLACE_FIELDS = [
  'id',
  'displayName',
  'formattedAddress',
  'location',
  'nationalPhoneNumber',
  'internationalPhoneNumber',
  'rating',
  'userRatingCount',
  'googleMapsURI',
  'addressComponents',
  'types',
  'primaryType',
];

export interface ScanProgressInfo {
  completedSectors: number;
  totalSectors: number;
  uniqueFound: number;
  items: DiscoveredPharmacy[];
}

export interface BoundsBox {
  north: number;
  south: number;
  east: number;
  west: number;
}

const CACHE_TTL_MS = 60 * 60 * 1000;
const MIN_PLACES_GAP_MS = 850;
const QUOTA_COOLDOWN_MS = 12000;

let pacerTail: Promise<void> = Promise.resolve();
let lastPlacesCallMs = 0;
let quotaCooldownUntilMs = 0;

const resolvedLocationCache = new Map<
  string,
  {
    expiresAt: number;
    value: { label: string; center: { lat: number; lng: number }; viewportBounds?: BoundsBox } | null;
  }
>();
const scanResultCache = new Map<string, { expiresAt: number; items: DiscoveredPharmacy[] }>();
const placeCategoryMetaCache = new Map<string, { primaryType?: string; types?: string[] }>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isMapsQuotaError(err: unknown): boolean {
  if (!err) return false;
  const anyErr = err as { status?: string | number; code?: string | number; message?: string };
  const msg = String(anyErr?.message || err || '');
  const status = String(anyErr?.status || anyErr?.code || '');
  return (
    status === '429' ||
    status === 'RESOURCE_EXHAUSTED' ||
    status === 'OVER_QUERY_LIMIT' ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('OverQuotaMapError') ||
    msg.includes('QuotaExceededError') ||
    msg.includes('429')
  );
}

export function triggerQuotaEventIfNeeded(err: unknown): boolean {
  if (isMapsQuotaError(err)) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    return true;
  }
  return false;
}

function dispatchQuotaOk(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('gmp-quota-ok'));
  }
}

async function schedulePlacesRequest<T>(fn: () => Promise<T>, signal?: { cancelled: boolean }): Promise<T> {
  const run = pacerTail.then(async () => {
    if (signal?.cancelled) {
      throw new Error('Scan cancelled');
    }
    const waitGap = Math.max(0, MIN_PLACES_GAP_MS - (Date.now() - lastPlacesCallMs));
    if (waitGap > 0) {
      await sleep(waitGap);
    }
    if (signal?.cancelled) {
      throw new Error('Scan cancelled');
    }
    lastPlacesCallMs = Date.now();
    return fn();
  });
  pacerTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function executePlacesWithRetry<T>(
  fn: () => Promise<T>,
  signal?: { cancelled: boolean },
  suppressGlobalQuotaEvent = false
): Promise<T> {
  if (Date.now() < quotaCooldownUntilMs) {
    const cooldownErr = new Error('Google Maps rate limit cooldown active (429)');
    if (!suppressGlobalQuotaEvent) {
      triggerQuotaEventIfNeeded(cooldownErr);
    }
    throw cooldownErr;
  }

  const backoffMs = [1800, 3600];
  let lastErr: unknown;
  for (let attempt = 0; attempt <= backoffMs.length; attempt++) {
    if (signal?.cancelled) {
      throw new Error('Scan cancelled');
    }
    try {
      const result = await schedulePlacesRequest(fn, signal);
      dispatchQuotaOk();
      return result;
    } catch (err) {
      lastErr = err;
      if (!isMapsQuotaError(err) || attempt === backoffMs.length) {
        if (isMapsQuotaError(err)) {
          quotaCooldownUntilMs = Date.now() + QUOTA_COOLDOWN_MS;
        }
        if (!suppressGlobalQuotaEvent) {
          triggerQuotaEventIfNeeded(err);
        }
        throw err;
      }
      await sleep(backoffMs[attempt]);
    }
  }
  throw lastErr;
}

const WHOLESALE_CORE_RE =
  /\b(wholesal(?:e|er|ers|ler)|whole\s*sale|distribut(?:or|ors|ion)|stockist|stockists|super\s*stockist|c\s*&\s*f|cnf|carrying\s*(?:and|&)\s*forwarding|depot|agency|agencies|pharma\s*house|medical\s*(?:agency|agencies|sales|suppl(?:y|iers)|distribut(?:or|ion)|traders|house)|pharma\s*agency|surgical\s*supplier|healthcare\s*supplier|drug\s*distributor|cosmetic\s*(?:distributor|wholesale|hub|house|suppl(?:y|iers))|beauty\s*suppl(?:y|iers)|ayurvedic\s*(?:distributor|agency|wholesale|depot))\b/i;

const WHOLESALE_BUSINESS_SUFFIX_RE =
  /\b(traders|trading|marketing|enterprises|associates|corporation|pharmaceuticals|medisales|medi\s*sales|drug\s*house|pharma\s*links?|exports|lifesciences|biotech|formulations|remedies|laboratories|labs|suppliers?|dealers?|solutions|hub)\b/i;

// Require explicit retail suffix after "medical" so "Shreeji Medical Agencies/Suppliers" is NOT falsely treated as retail!
const RETAIL_PHARMACY_RE =
  /\b(medical\s+(?:store|stores|shop|shops|hall|mart|center|centre|corner|point|care|home|emporium)|chemist(?:s)?|druggist(?:s)?|pharmacy|pharmacies|medicos|apothecary|aushadhi|aushadhalaya|jan\s*aushadhi|dava\s*bazar|medplus|apollo\s*pharmacy|wellness\s*forever|hospital\s*pharmacy|medicals)\b/i;

const COSMETIC_CORE_RE =
  /\b(cosmetic|cosmetics|beauty|skincare|skin\s*care|makeup|make\s*up|perfum(?:e|ery)|fragrance|toiletr(?:y|ies)|personal\s*care|hair\s*care|cosmo|lotions?|creams?|shampoo|novelties|parlour\s*suppl(?:y|ies)|salon\s*suppl(?:y|ies)|grooming)\b/i;

const COSMETIC_RETAIL_SALON_RE =
  /\b(salon|saloon|parlour|parlor|spa|bridal|mehendi|tattoo|hair\s*cut|unisex\s*studio|beauty\s*clinic|academy|makeover)\b/i;

const AYURVEDIC_CORE_RE =
  /\b(ayurved(?:a|ic|ik)?|herbal|herbals|patanjali|baidyanath|dabur|zandu|kottakkal|himalaya|charak|unani|siddha|desi\s*dava|jadibuti|churn(?:a|am)|vaidya|rasayan|panchagavya|natural\s*remed|ayush|swadeshi|arogyadham|arogya\s*kendra)\b/i;

const PHARMA_CORE_RE =
  /\b(pharma|pharmaceutical(?:s)?|medisales|medi\s*sales|drug|medicine|medicines|surgical|surgicals|healthcare|biotech|formulation|remedies|lifesciences|medical\s*(?:agency|agencies|sales|suppl|distribut|traders|house))\b/i;

export function isWholesaleDistributorPlace(info: {
  name: string;
  types?: string[];
  primaryType?: string;
}): boolean {
  const name = info.name || '';
  const primary = (info.primaryType || '').toLowerCase();
  const types = (info.types || []).map((t) => t.toLowerCase());
  const isTaggedRetailPharmacy =
    primary === 'pharmacy' ||
    primary === 'drugstore' ||
    types.includes('pharmacy') ||
    types.includes('drugstore');

  if (WHOLESALE_CORE_RE.test(name)) {
    return true;
  }
  if ((primary === 'wholesaler' || types.includes('wholesaler')) && !isTaggedRetailPharmacy) {
    return true;
  }
  // Protect Indian retail medicals named "Apollo Remedies" or "Care Pharmacy Enterprises"
  if (
    WHOLESALE_BUSINESS_SUFFIX_RE.test(name) &&
    !isTaggedRetailPharmacy &&
    !RETAIL_PHARMACY_RE.test(name)
  ) {
    return true;
  }
  return false;
}

export function isVerifiedWholesaleAgency(info: {
  name: string;
  types?: string[];
  primaryType?: string;
}): boolean {
  const name = info.name || '';
  const primary = (info.primaryType || '').toLowerCase();
  const types = (info.types || []).map((t) => t.toLowerCase());

  // Never admit retail beauty salons/parlors/spas unless explicitly tagged wholesale/distributor
  if (
    (COSMETIC_RETAIL_SALON_RE.test(name) || primary === 'beauty_salon' || primary === 'hair_care') &&
    !WHOLESALE_CORE_RE.test(name) &&
    primary !== 'wholesaler'
  ) {
    return false;
  }

  if (WHOLESALE_CORE_RE.test(name)) return true;
  if (primary === 'wholesaler' || types.includes('wholesaler')) return true;

  if (
    (primary === 'pharmacy' || primary === 'drugstore' || RETAIL_PHARMACY_RE.test(name)) &&
    !WHOLESALE_BUSINESS_SUFFIX_RE.test(name)
  ) {
    return false;
  }

  if (WHOLESALE_BUSINESS_SUFFIX_RE.test(name)) return true;

  return /\b(pharma|cosmetic|cosmetics|beauty|ayurved|herbal|surgical|healthcare|wellness)\b/i.test(name);
}

export function classifyWholesaleCategory(
  name: string,
  fallbackCat: BusinessCategory = 'PHARMA_WHOLESALE'
): BusinessCategory {
  const safeName = name || '';
  const hasAyurvedic = AYURVEDIC_CORE_RE.test(safeName);
  const hasCosmetic = COSMETIC_CORE_RE.test(safeName);
  const hasPharma = PHARMA_CORE_RE.test(safeName);

  // Respect query context when dual-matched (e.g., "Ayurvedic Cosmetic Agency")
  if (fallbackCat === 'COSMETIC_WHOLESALE' && hasCosmetic) return 'COSMETIC_WHOLESALE';
  if (fallbackCat === 'AYURVEDIC_WHOLESALE' && hasAyurvedic) return 'AYURVEDIC_WHOLESALE';
  if (fallbackCat === 'PHARMA_WHOLESALE' && hasPharma && !hasCosmetic && !hasAyurvedic) {
    return 'PHARMA_WHOLESALE';
  }

  if (hasAyurvedic && !hasCosmetic) return 'AYURVEDIC_WHOLESALE';
  if (hasCosmetic && !hasAyurvedic) return 'COSMETIC_WHOLESALE';
  if (hasPharma) return 'PHARMA_WHOLESALE';
  if (hasAyurvedic) return 'AYURVEDIC_WHOLESALE';
  if (hasCosmetic) return 'COSMETIC_WHOLESALE';

  return fallbackCat === 'RETAIL_MEDICAL' ? 'PHARMA_WHOLESALE' : fallbackCat;
}

export function matchesWholesaleSubcategory(
  item: { name: string; businessCategory?: BusinessCategory },
  requestedCat: 'ALL' | 'PHARMA_WHOLESALE' | 'COSMETIC_WHOLESALE' | 'AYURVEDIC_WHOLESALE'
): boolean {
  if (requestedCat === 'ALL') return true;
  const name = item.name || '';
  const hasCosmetic = COSMETIC_CORE_RE.test(name);
  const hasAyurvedic = AYURVEDIC_CORE_RE.test(name);
  const hasPharma = PHARMA_CORE_RE.test(name);

  if (requestedCat === 'COSMETIC_WHOLESALE') {
    if (hasCosmetic) return true;
    return item.businessCategory === 'COSMETIC_WHOLESALE' && !hasAyurvedic && !hasPharma;
  }
  if (requestedCat === 'AYURVEDIC_WHOLESALE') {
    if (hasAyurvedic) return true;
    return item.businessCategory === 'AYURVEDIC_WHOLESALE' && !hasCosmetic && !hasPharma;
  }
  // PHARMA_WHOLESALE
  if (hasCosmetic && !hasPharma) return false;
  if (hasAyurvedic && !hasPharma) return false;
  return item.businessCategory === 'PHARMA_WHOLESALE' || hasPharma;
}

export function filterRetailMedicalsOnly(items: DiscoveredPharmacy[]): DiscoveredPharmacy[] {
  return items.filter((item) => {
    const meta = placeCategoryMetaCache.get(item.placeId);
    return !isWholesaleDistributorPlace({
      name: item.name,
      primaryType: meta?.primaryType,
      types: meta?.types,
    });
  });
}

export function filterWholesaleDistributorsOnly(
  items: DiscoveredPharmacy[],
  requestedCat: 'ALL' | 'PHARMA_WHOLESALE' | 'COSMETIC_WHOLESALE' | 'AYURVEDIC_WHOLESALE' = 'ALL'
): DiscoveredPharmacy[] {
  return items.filter((item) => {
    if (
      (item.placeId.startsWith('osm_') ||
        item.placeId.startsWith('nom_') ||
        item.placeId.startsWith('pho_')) &&
      item.businessCategory &&
      item.businessCategory !== 'RETAIL_MEDICAL'
    ) {
      return requestedCat === 'ALL' || item.businessCategory === requestedCat || matchesWholesaleSubcategory(item, requestedCat);
    }
    const meta = placeCategoryMetaCache.get(item.placeId);
    const verified = isVerifiedWholesaleAgency({
      name: item.name,
      primaryType: meta?.primaryType,
      types: meta?.types,
    });
    if (!verified) return false;
    return matchesWholesaleSubcategory(item, requestedCat);
  });
}

/**
 * Resolves any Indian State, District, Taluka, City, or 6-digit PIN Code to coordinates
 * WITHOUT spending Google Maps Places quota.
 */
export async function resolveIndianAreaZeroQuota(
  rawQuery: string,
  idToken?: string
): Promise<{
  label: string;
  center: { lat: number; lng: number };
  state?: string;
  district?: string;
  pincode?: string;
} | null> {
  const clean = rawQuery.trim();
  if (!clean) return null;
  const low = clean.toLowerCase();

  // 1. Instant local match for State or District
  const exactState = INDIA_STATES_AND_DISTRICTS.find((s) => s.state.toLowerCase() === low);
  if (exactState) {
    return {
      label: exactState.state,
      center: exactState.center,
      state: exactState.state,
    };
  }

  for (const st of INDIA_STATES_AND_DISTRICTS) {
    const dist = st.districts.find((d) => d.toLowerCase() === low);
    if (dist) {
      return {
        label: `${dist}, ${st.state}`,
        center: getDistrictCenter(st.state, dist),
        state: st.state,
        district: dist,
      };
    }
  }

  // 2. Instant local match for Talukas in hierarchy
  for (const h of ALL_DISTRICT_HIERARCHIES) {
    const tal = h.talukas.find((t) => t.taluka.toLowerCase() === low);
    if (tal) {
      return {
        label: `${tal.taluka}, ${h.district}, ${h.state}`,
        center: tal.center || getDistrictCenter(h.state, h.district),
        state: h.state,
        district: h.district,
      };
    }
  }

  // 3. Server-side cached resolver (19k PIN DB + Nominatim India) — 0 Google Places quota
  try {
    const resp = await fetch(`/api/geo/resolve?q=${encodeURIComponent(clean)}`, {
      ...(idToken ? { headers: { Authorization: `Bearer ${idToken}` } } : {}),
    });
    if (resp.ok) {
      const data = (await resp.json()) as {
        lat: number;
        lng: number;
        label?: string;
        pincode?: string;
        district?: string;
        state?: string;
      };
      if (Number.isFinite(data.lat) && Number.isFinite(data.lng)) {
        return {
          label: data.label || clean,
          center: { lat: data.lat, lng: data.lng },
          state: data.state,
          district: data.district,
          pincode: data.pincode,
        };
      }
    }
  } catch {
    // fall through cleanly
  }

  return null;
}

export async function reverseGeocodeIndiaZeroQuota(
  lat: number,
  lng: number,
  idToken?: string
): Promise<{
  label: string;
  city?: string;
  district?: string;
  state?: string;
  pincode?: string;
} | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  try {
    const resp = await fetch(
      `/api/geo/reverse?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`,
      idToken ? { headers: { Authorization: `Bearer ${idToken}` } } : undefined
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      label?: string;
      city?: string;
      district?: string;
      state?: string;
      pincode?: string;
    };
    if (!data?.label) return null;
    return {
      label: data.label,
      city: data.city,
      district: data.district,
      state: data.state,
      pincode: data.pincode,
    };
  } catch {
    return null;
  }
}

export function matchIndianStateName(rawState: string): string {
  if (!rawState) return '';
  const cleaned = rawState.trim().toLowerCase();
  const exact = INDIA_STATES_AND_DISTRICTS.find((s) => s.state.toLowerCase() === cleaned);
  if (exact) return exact.state;
  const partial = INDIA_STATES_AND_DISTRICTS.find(
    (s) => s.state.toLowerCase().includes(cleaned) || cleaned.includes(s.state.toLowerCase())
  );
  return partial ? partial.state : rawState.trim();
}

export function stripDistrictSuffix(raw: string): string {
  return raw
    .trim()
    .replace(/\s+(district|division|taluka|tehsil|subdistrict|sub-district)$/i, '')
    .trim();
}

export function normalizeIndianDistrictName(rawDistrict: string, matchedState: string): string {
  if (!rawDistrict) return '';
  const stripped = stripDistrictSuffix(rawDistrict);
  const low = stripped.toLowerCase();
  if (!matchedState) return stripped;

  const list = getDistrictsForState(matchedState);
  const exact = list.find((d) => d.toLowerCase() === low);
  if (exact) return exact;

  const aliases: Record<string, string> = {
    ahmadabad: 'Ahmedabad',
    baroda: 'Vadodara',
    kachchh: 'Kutch',
    mahesana: 'Mehsana',
    panchmahals: 'Panchmahal',
    'panch mahals': 'Panchmahal',
    'the dangs': 'Dang',
    dangs: 'Dang',
    bharuch: 'Bharuch',
    'banas kantha': 'Banaskantha',
    'sabar kantha': 'Sabarkantha',
    dohad: 'Dahod',
    bengaluru: 'Bengaluru Urban',
    bangalore: 'Bengaluru Urban',
    mumbai: 'Mumbai City',
    allahabad: 'Prayagraj',
    faizabad: 'Ayodhya',
    aurangabad: 'Chhatrapati Sambhajinagar',
    osmanabad: 'Dharashiv (Osmanabad)',
    ahmednagar: 'Ahilyanagar (Ahmednagar)',
  };
  if (aliases[low]) {
    const mapped = list.find((d) => d.toLowerCase() === aliases[low].toLowerCase());
    if (mapped) return mapped;
  }

  const partial = list.find(
    (d) => d.toLowerCase().includes(low) || low.includes(d.toLowerCase())
  );
  return partial || stripped;
}

export function districtsMatch(a: string, b: string): boolean {
  const cleanA = stripDistrictSuffix(a).toLowerCase();
  const cleanB = stripDistrictSuffix(b).toLowerCase();
  if (!cleanA || !cleanB) return false;
  if (cleanA === cleanB) return true;
  if (cleanA.includes(cleanB) || cleanB.includes(cleanA)) return true;
  return false;
}

export function parseAddressComponents(
  components?: google.maps.places.AddressComponent[] | null,
  formattedAddress?: string
): { state: string; district: string; city: string; pincode: string } {
  const getByType = (type: string) =>
    components?.find((c) => c.types?.includes(type))?.longText || '';

  const rawState = getByType('administrative_area_level_1');
  const matchedState = matchIndianStateName(rawState);

  const rawDistrict =
    getByType('administrative_area_level_3') ||
    getByType('administrative_area_level_2') ||
    '';
  const district = normalizeIndianDistrictName(rawDistrict, matchedState);

  const city =
    getByType('locality') ||
    getByType('sublocality_level_1') ||
    district ||
    '';

  let pincode = getByType('postal_code').trim();
  if (!/^\d{6}$/.test(pincode) && formattedAddress) {
    const pinFromAddr = formattedAddress.match(/\b([1-9]\d{5})\b/);
    if (pinFromAddr) pincode = pinFromAddr[1];
  }

  return {
    state: matchedState,
    district,
    city,
    pincode,
  };
}

export function mapPlaceToDiscoveredPharmacy(
  place: google.maps.places.Place,
  origin?: { lat: number; lng: number },
  businessCategory?: BusinessCategory
): DiscoveredPharmacy | null {
  const loc = place.location;
  if (!loc) return null;
  const lat = typeof loc.lat === 'function' ? loc.lat() : Number((loc as any).lat);
  const lng = typeof loc.lng === 'function' ? loc.lng() : Number((loc as any).lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const placeId = place.id || `${lat.toFixed(5)}_${lng.toFixed(5)}`;
  const primaryType = (place as any).primaryType as string | undefined;
  const types = (place as any).types as string[] | undefined;
  if (primaryType || (types && types.length > 0)) {
    placeCategoryMetaCache.set(placeId, { primaryType, types });
  }

  const parsed = parseAddressComponents(place.addressComponents, place.formattedAddress || undefined);
  const distanceKm = origin ? calculateDistanceKm(origin.lat, origin.lng, lat, lng) : undefined;

  return {
    placeId,
    name: place.displayName || 'Medical Store',
    address: place.formattedAddress || 'Address available on Google Maps',
    phone: place.nationalPhoneNumber || place.internationalPhoneNumber || '',
    lat,
    lng,
    rating: typeof place.rating === 'number' ? place.rating : undefined,
    userRatingCount: typeof place.userRatingCount === 'number' ? place.userRatingCount : undefined,
    mapsUri: place.googleMapsURI || undefined,
    distanceKm,
    city: parsed.city,
    district: parsed.district,
    state: parsed.state,
    pincode: parsed.pincode,
    ...(businessCategory ? { businessCategory } : {}),
  };
}

function offsetLatLng(
  center: { lat: number; lng: number },
  distanceKm: number,
  bearingDeg: number
): { lat: number; lng: number } {
  const R = 6371;
  const brng = (bearingDeg * Math.PI) / 180;
  const lat1 = (center.lat * Math.PI) / 180;
  const lng1 = (center.lng * Math.PI) / 180;
  const d = distanceKm / R;

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brng)
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat2)
    );

  return {
    lat: (lat2 * 180) / Math.PI,
    lng: (lng2 * 180) / Math.PI,
  };
}

class IncrementalStoreDeduplicator {
  private byId = new Map<string, DiscoveredPharmacy>();
  private byNameCoords = new Map<string, Array<{ lat: number; lng: number }>>();
  public items: DiscoveredPharmacy[] = [];

  public addBatch(batch: DiscoveredPharmacy[]): number {
    let added = 0;
    for (const item of batch) {
      if (this.byId.has(item.placeId)) continue;
      const normName = item.name.trim().toLowerCase();
      const coordsList = this.byNameCoords.get(normName) || [];
      const nearDup = coordsList.some(
        (c) => calculateDistanceKm(c.lat, c.lng, item.lat, item.lng) < 0.045
      );
      if (nearDup) continue;

      this.byId.set(item.placeId, item);
      coordsList.push({ lat: item.lat, lng: item.lng });
      this.byNameCoords.set(normName, coordsList);
      this.items.push(item);
      added++;
    }
    return added;
  }
}

export function deduplicateDiscovered(items: DiscoveredPharmacy[]): DiscoveredPharmacy[] {
  const deduper = new IncrementalStoreDeduplicator();
  deduper.addBatch(items);
  return deduper.items;
}

function extractBoundsBox(viewport: any): BoundsBox | undefined {
  if (!viewport) return undefined;
  try {
    if (typeof viewport.getNorthEast === 'function' && typeof viewport.getSouthWest === 'function') {
      const ne = viewport.getNorthEast();
      const sw = viewport.getSouthWest();
      return {
        north: typeof ne.lat === 'function' ? ne.lat() : Number(ne.lat),
        east: typeof ne.lng === 'function' ? ne.lng() : Number(ne.lng),
        south: typeof sw.lat === 'function' ? sw.lat() : Number(sw.lat),
        west: typeof sw.lng === 'function' ? sw.lng() : Number(sw.lng),
      };
    }
    if (typeof viewport.north === 'number' && typeof viewport.south === 'number') {
      return {
        north: viewport.north,
        south: viewport.south,
        east: viewport.east,
        west: viewport.west,
      };
    }
  } catch {
    // ignore malformed viewport
  }
  return undefined;
}

export async function fetchFreeOsmStores(opts: {
  lat: number;
  lng: number;
  radiusKm?: number;
  category:
    | 'ALL'
    | 'ALL_WHOLESALE'
    | 'RETAIL_MEDICAL'
    | 'PHARMA_WHOLESALE'
    | 'COSMETIC_WHOLESALE'
    | 'AYURVEDIC_WHOLESALE';
  locationText?: string;
  pincode?: string;
  onProgress?: (info: ScanProgressInfo) => void;
  signal?: { cancelled: boolean };
}): Promise<DiscoveredPharmacy[]> {
  if (opts.signal?.cancelled) return [];
  opts.onProgress?.({
    completedSectors: 0,
    totalSectors: 1,
    uniqueFound: 0,
    items: [],
  });

  try {
    const resp = await fetch('/api/geo/scan-stores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lat: opts.lat,
        lng: opts.lng,
        radiusKm: opts.radiusKm ?? 15,
        category: opts.category === 'ALL' ? 'ALL_WHOLESALE' : opts.category,
        locationText: opts.locationText || '',
        pincode: opts.pincode || '',
      }),
    });
    if (!resp.ok || opts.signal?.cancelled) return [];
    const data = (await resp.json()) as { items?: DiscoveredPharmacy[] };
    const items = Array.isArray(data.items) ? data.items : [];
    const sorted = [...items].sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
    if (!opts.signal?.cancelled) {
      opts.onProgress?.({
        completedSectors: 1,
        totalSectors: 1,
        uniqueFound: sorted.length,
        items: sorted,
      });
    }
    return sorted;
  } catch {
    return [];
  }
}

export async function resolvePlaceLocationAndBounds(
  placesLib: google.maps.PlacesLibrary | null | undefined,
  textQuery: string,
  suppressGlobalQuotaEvent = true
): Promise<{
  label: string;
  center: { lat: number; lng: number };
  viewportBounds?: BoundsBox;
} | null> {
  const cacheKey = textQuery.trim().toLowerCase();
  const cached = resolvedLocationCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  if (!placesLib) {
    const fallback = await resolveIndianAreaZeroQuota(textQuery);
    if (!fallback) return null;
    const val = { label: fallback.label, center: fallback.center };
    resolvedLocationCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value: val });
    return val;
  }

  try {
    const { places } = await executePlacesWithRetry(
      () =>
        placesLib.Place.searchByText({
          textQuery,
          fields: ['displayName', 'location', 'viewport'],
          region: 'in',
          maxResultCount: 1,
        }),
      undefined,
      suppressGlobalQuotaEvent
    );
    const p = places?.[0];
    if (!p?.location) {
      resolvedLocationCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value: null });
      return null;
    }
    const lat = typeof p.location.lat === 'function' ? p.location.lat() : Number((p.location as any).lat);
    const lng = typeof p.location.lng === 'function' ? p.location.lng() : Number((p.location as any).lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const value = {
      label: p.displayName || textQuery,
      center: { lat, lng },
      viewportBounds: extractBoundsBox(p.viewport),
    };
    resolvedLocationCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value });
    return value;
  } catch (err) {
    if (!suppressGlobalQuotaEvent) {
      triggerQuotaEventIfNeeded(err);
    }
    return null;
  }
}

function buildCirclesForBounds(bounds: BoundsBox, maxCells = 8): Array<{ center: { lat: number; lng: number }; radiusMeters: number }> {
  const centerLat = (bounds.north + bounds.south) / 2;
  const heightKm = Math.max(1.5, calculateDistanceKm(bounds.south, (bounds.east + bounds.west) / 2, bounds.north, (bounds.east + bounds.west) / 2));
  const widthKm = Math.max(1.5, calculateDistanceKm(centerLat, bounds.west, centerLat, bounds.east));

  const aspect = widthKm / Math.max(0.5, heightKm);
  let rows = Math.max(2, Math.round(Math.sqrt(maxCells / Math.max(0.4, aspect))));
  let cols = Math.max(2, Math.round(maxCells / rows));
  while (rows * cols > maxCells && (rows > 2 || cols > 2)) {
    if (rows >= cols && rows > 2) rows--;
    else if (cols > 2) cols--;
  }

  const latStep = (bounds.north - bounds.south) / rows;
  const lngStep = (bounds.east - bounds.west) / cols;
  const cellHeightKm = heightKm / rows;
  const cellWidthKm = widthKm / cols;
  const rawRadiusMeters = Math.round(Math.sqrt(cellHeightKm * cellHeightKm + cellWidthKm * cellWidthKm) * 0.65 * 1000);
  const radiusMeters = Math.min(45000, Math.max(1200, rawRadiusMeters));

  const cells: Array<{ center: { lat: number; lng: number }; radiusMeters: number }> = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      cells.push({
        center: {
          lat: bounds.south + (r + 0.5) * latStep,
          lng: bounds.west + (c + 0.5) * lngStep,
        },
        radiusMeters,
      });
    }
  }
  return cells;
}

function buildInitialCircleTasks(origin: { lat: number; lng: number }, radiusKm: number): Array<{ center: { lat: number; lng: number }; radiusMeters: number }> {
  if (radiusKm <= 10) {
    return [{ center: origin, radiusMeters: Math.max(500, Math.min(45000, Math.round(radiusKm * 1000))) }];
  }

  if (radiusKm <= 35) {
    const subRadius = Math.min(45000, Math.round(radiusKm * 0.62 * 1000));
    const list = [{ center: origin, radiusMeters: subRadius }];
    for (let deg = 0; deg < 360; deg += 90) {
      list.push({
        center: offsetLatLng(origin, radiusKm * 0.52, deg),
        radiusMeters: subRadius,
      });
    }
    return list;
  }

  if (radiusKm <= 80) {
    const subRadius = Math.min(45000, Math.round(radiusKm * 0.42 * 1000));
    const list = [{ center: origin, radiusMeters: subRadius }];
    for (let deg = 0; deg < 360; deg += 60) {
      list.push({
        center: offsetLatLng(origin, radiusKm * 0.58, deg),
        radiusMeters: subRadius,
      });
    }
    return list;
  }

  const cellRadiusKm = Math.min(42, Math.max(24, radiusKm / 4.2));
  const cellRadiusMeters = Math.round(cellRadiusKm * 1000);
  const ringStepKm = cellRadiusKm * 1.45;
  const list: Array<{ center: { lat: number; lng: number }; radiusMeters: number }> = [
    { center: origin, radiusMeters: cellRadiusMeters },
  ];

  for (let dist = ringStepKm; dist < radiusKm + cellRadiusKm * 0.35; dist += ringStepKm) {
    const circumference = 2 * Math.PI * dist;
    const count = Math.max(4, Math.min(12, Math.ceil(circumference / (cellRadiusKm * 1.5))));
    for (let i = 0; i < count; i++) {
      if (list.length >= 24) break;
      const deg = (i * 360) / count;
      list.push({
        center: offsetLatLng(origin, dist, deg),
        radiusMeters: cellRadiusMeters,
      });
    }
    if (list.length >= 24) break;
  }
  return list;
}

/**
 * Quota-Conscious Adaptive Spatial Engine (Retail Medical Only):
 * - Enforces global 850ms spacing across all Places calls to prevent QPM 429 limits.
 * - Strictly excludes wholesale distributors, stockists, and agencies from Retail Medical results.
 */
async function runAdaptiveNearbyGrid(
  placesLib: google.maps.PlacesLibrary,
  opts: {
    origin: { lat: number; lng: number };
    initialCircles: Array<{ center: { lat: number; lng: number }; radiusMeters: number }>;
    textSweeps?: Array<{ query: string; center: { lat: number; lng: number }; radiusMeters: number }>;
    maxRadiusKmFilter?: number;
    maxTotalCalls?: number;
    minSubdivideRadiusMeters?: number;
    maxDepth?: number;
    onProgress?: (info: ScanProgressInfo) => void;
    signal?: { cancelled: boolean };
  }
): Promise<DiscoveredPharmacy[]> {
  type NearbyTask = {
    kind: 'NEARBY';
    center: { lat: number; lng: number };
    radiusMeters: number;
    depth: number;
  };
  type TextTask = {
    kind: 'TEXT';
    query: string;
    center: { lat: number; lng: number };
    radiusMeters: number;
    depth?: number;
  };

  const maxTotalCalls = opts.maxTotalCalls ?? 5;
  const minSubRadius = opts.minSubdivideRadiusMeters ?? 500;
  const maxDepth = opts.maxDepth ?? 1;

  const queue: Array<NearbyTask | TextTask> = [
    ...opts.initialCircles.map((c) => ({
      kind: 'NEARBY' as const,
      center: c.center,
      radiusMeters: Math.min(48000, Math.max(300, Math.round(c.radiusMeters))),
      depth: 0,
    })),
    ...(opts.textSweeps || []).map((t) => ({
      kind: 'TEXT' as const,
      query: t.query,
      center: t.center,
      radiusMeters: Math.min(50000, Math.max(500, Math.round(t.radiusMeters))),
      depth: 0,
    })),
  ];

  const deduper = new IncrementalStoreDeduplicator();
  let completedSectors = 0;
  let totalScheduled = Math.min(maxTotalCalls, queue.length);
  let callsMade = 0;
  let lastQuotaErr: unknown = null;
  let consecutiveZeroNewWaves = 0;

  const filterWithinRadius = (list: DiscoveredPharmacy[]) => {
    const retailOnly = filterRetailMedicalsOnly(list);
    const sorted = [...retailOnly].sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
    if (opts.maxRadiusKmFilter === undefined) return sorted;
    return sorted.filter((x) => (x.distanceKm ?? 0) <= opts.maxRadiusKmFilter! + 0.5);
  };

  while (queue.length > 0 && callsMade < maxTotalCalls && !lastQuotaErr) {
    if (opts.signal?.cancelled) break;

    const task = queue.shift()!;
    callsMade += 1;

    let mapped: DiscoveredPharmacy[] = [];
    let children: Array<NearbyTask | TextTask> = [];

    try {
      if (task.kind === 'NEARBY') {
        const { places } = await executePlacesWithRetry(
          () =>
            placesLib.Place.searchNearby({
              fields: PLACE_FIELDS,
              locationRestriction: {
                center: task.center,
                radius: task.radiusMeters,
              },
              includedTypes: ['pharmacy', 'drugstore'],
              rankPreference: placesLib.SearchNearbyRankPreference.DISTANCE,
              maxResultCount: 20,
            }),
          opts.signal,
          true
        );
        mapped = filterRetailMedicalsOnly(
          (places || [])
            .map((p) => mapPlaceToDiscoveredPharmacy(p, opts.origin, 'RETAIL_MEDICAL'))
            .filter((x): x is DiscoveredPharmacy => Boolean(x))
        );

        if (
          (places?.length || 0) >= 18 &&
          task.depth < maxDepth &&
          task.radiusMeters > minSubRadius &&
          callsMade + queue.length < maxTotalCalls
        ) {
          const childRadius = Math.max(minSubRadius, Math.round(task.radiusMeters * 0.56));
          const offsetKm = (task.radiusMeters * 0.5) / 1000;
          children = [0, 90, 180, 270].map((deg) => ({
            kind: 'NEARBY' as const,
            center: offsetLatLng(task.center, offsetKm, deg),
            radiusMeters: childRadius,
            depth: task.depth + 1,
          }));
        }
      } else {
        const { places } = await executePlacesWithRetry(
          () =>
            placesLib.Place.searchByText({
              textQuery: task.query,
              fields: PLACE_FIELDS,
              region: 'in',
              maxResultCount: 20,
              locationBias: {
                center: task.center,
                radius: task.radiusMeters,
              },
            }),
          opts.signal,
          true
        );
        mapped = filterRetailMedicalsOnly(
          (places || [])
            .map((p) => mapPlaceToDiscoveredPharmacy(p, opts.origin, 'RETAIL_MEDICAL'))
            .filter((x): x is DiscoveredPharmacy => Boolean(x))
        );

        const depth = task.depth ?? 0;
        if (
          (places?.length || 0) >= 18 &&
          depth < 1 &&
          task.radiusMeters > minSubRadius &&
          callsMade + queue.length < maxTotalCalls
        ) {
          const childRadius = Math.max(minSubRadius, Math.round(task.radiusMeters * 0.55));
          const offsetKm = (task.radiusMeters * 0.45) / 1000;
          children = [0, 180].map((deg) => ({
            kind: 'TEXT' as const,
            query: task.query,
            center: offsetLatLng(task.center, offsetKm, deg),
            radiusMeters: childRadius,
            depth: depth + 1,
          }));
        }
      }
    } catch (err) {
      if (isMapsQuotaError(err)) {
        lastQuotaErr = err;
      }
    }

    const addedInWave = deduper.addBatch(mapped);
    if (children.length > 0 && callsMade + queue.length < maxTotalCalls && !lastQuotaErr) {
      const room = Math.max(0, maxTotalCalls - (callsMade + queue.length));
      const toPush = children.slice(0, room);
      queue.push(...toPush);
      totalScheduled = Math.min(maxTotalCalls, Math.max(totalScheduled, callsMade + queue.length));
    }

    completedSectors += 1;
    if (completedSectors > Math.max(1, opts.initialCircles.length)) {
      consecutiveZeroNewWaves = addedInWave === 0 ? consecutiveZeroNewWaves + 1 : 0;
    }

    const currentFiltered = filterWithinRadius(deduper.items);
    opts.onProgress?.({
      completedSectors,
      totalSectors: Math.max(completedSectors, totalScheduled),
      uniqueFound: currentFiltered.length,
      items: currentFiltered,
    });

    if (consecutiveZeroNewWaves >= 3 && deduper.items.length > 0) {
      break;
    }
  }

  if (lastQuotaErr && deduper.items.length === 0 && !opts.signal?.cancelled) {
    triggerQuotaEventIfNeeded(lastQuotaErr);
  }

  return filterWithinRadius(deduper.items);
}

/**
 * Custom-radius adaptive Retail Medical scan (low-quota standard mode vs optional deepMode).
 */
export async function deepScanNearbyMedicals(
  placesLib: google.maps.PlacesLibrary | null | undefined,
  origin: { lat: number; lng: number },
  radiusKm: number,
  onProgress?: (info: ScanProgressInfo) => void,
  signal?: { cancelled: boolean },
  deepMode = false
): Promise<DiscoveredPharmacy[]> {
  const safeKm = Math.max(0.5, Number.isFinite(radiusKm) ? radiusKm : 5);
  const cacheKey = `deep:${placesLib ? 'gmp' : 'osm'}:${origin.lat.toFixed(2)},${origin.lng.toFixed(2)}:${safeKm}:${deepMode ? 'deep' : 'std'}`;
  const cached = scanResultCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() && cached.items.length > 0) {
    const cleanCached = filterRetailMedicalsOnly(cached.items);
    onProgress?.({
      completedSectors: 1,
      totalSectors: 1,
      uniqueFound: cleanCached.length,
      items: cleanCached,
    });
    return cleanCached;
  }

  if (!placesLib) {
    const osmItems = await fetchFreeOsmStores({
      lat: origin.lat,
      lng: origin.lng,
      radiusKm: Math.min(50, Math.max(2, safeKm)),
      category: 'RETAIL_MEDICAL',
      onProgress,
      signal,
    });
    if (osmItems.length > 0 && !signal?.cancelled) {
      scanResultCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, items: osmItems });
    }
    return osmItems;
  }

  const circleLimit = deepMode
    ? safeKm > 50
      ? 10
      : 6
    : safeKm <= 10
      ? 2
      : safeKm <= 35
        ? 4
        : 5;

  const initialCircles = buildInitialCircleTasks(origin, safeKm).slice(0, circleLimit);
  const sweepRadius = Math.min(50000, Math.round(safeKm * 1000));

  const textSweeps: Array<{ query: string; center: { lat: number; lng: number }; radiusMeters: number }> = [
    { query: 'medical store pharmacy chemist', center: origin, radiusMeters: sweepRadius },
    { query: 'chemist druggist medical shop', center: origin, radiusMeters: sweepRadius },
  ];

  if (deepMode) {
    textSweeps.push({ query: 'aushadhi pharmacy medicals', center: origin, radiusMeters: sweepRadius });
  }

  const maxTotalCalls = deepMode
    ? safeKm > 25
      ? 16
      : 10
    : safeKm <= 10
      ? 4
      : safeKm <= 35
        ? 6
        : 8;

  const results = await runAdaptiveNearbyGrid(placesLib, {
    origin,
    initialCircles,
    textSweeps,
    maxRadiusKmFilter: safeKm,
    maxTotalCalls,
    minSubdivideRadiusMeters: safeKm > 50 ? 1500 : 500,
    maxDepth: 1,
    onProgress,
    signal,
  });

  if (results.length > 0 && !signal?.cancelled) {
    scanResultCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, items: results });
  }
  return results;
}

/**
 * Full-coverage City / Taluka / Village / PIN Code Explorer (Retail Medical Stores only).
 */
export async function scanAreaPharmaciesDeep(
  placesLib: google.maps.PlacesLibrary | null | undefined,
  opts: {
    textScope: string;
    center: { lat: number; lng: number };
    radiusMeters: number;
    subAreas?: string[];
    pincodeFilter?: string;
    mode?: 'CITY' | 'TALUKA' | 'PINCODE' | 'DISTRICT' | 'GENERAL';
    lightweight?: boolean;
    deepMode?: boolean;
    onProgress?: (info: ScanProgressInfo) => void;
    signal?: { cancelled: boolean };
  }
): Promise<DiscoveredPharmacy[]> {
  const cacheKey = `area:${placesLib ? 'gmp' : 'osm'}:${opts.mode || 'GENERAL'}:${opts.textScope.trim().toLowerCase()}:${opts.pincodeFilter || ''}:${opts.lightweight ? 'lite' : opts.deepMode ? 'deep' : 'std'}`;
  const cached = scanResultCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() && cached.items.length > 0) {
    const cleanCached = filterRetailMedicalsOnly(cached.items);
    opts.onProgress?.({
      completedSectors: 1,
      totalSectors: 1,
      uniqueFound: cleanCached.length,
      items: cleanCached,
    });
    return cleanCached;
  }

  if (!placesLib) {
    const osmItems = await fetchFreeOsmStores({
      lat: opts.center.lat,
      lng: opts.center.lng,
      radiusKm: Math.min(45, Math.max(4, Math.round(opts.radiusMeters / 1000))),
      category: 'RETAIL_MEDICAL',
      locationText: opts.textScope,
      pincode: opts.pincodeFilter,
      onProgress: opts.onProgress,
      signal: opts.signal,
    });
    const finalOsm = opts.pincodeFilter ? filterAndRankByPincode(osmItems, opts.pincodeFilter) : osmItems;
    if (finalOsm.length > 0 && !opts.signal?.cancelled) {
      scanResultCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, items: finalOsm });
    }
    return finalOsm;
  }

  // Lightweight mode runs a single gentle text query (ideal for PIN batch counting & background sync)
  if (opts.lightweight) {
    const deduper = new IncrementalStoreDeduplicator();
    try {
      const { places } = await executePlacesWithRetry(
        () =>
          placesLib.Place.searchByText({
            textQuery: `retail medical store pharmacy chemist ${opts.textScope}`,
            fields: PLACE_FIELDS,
            region: 'in',
            maxResultCount: 20,
            locationBias: {
              center: opts.center,
              radius: Math.min(50000, Math.max(2000, opts.radiusMeters)),
            },
          }),
        opts.signal,
        true
      );
      const mapped = filterRetailMedicalsOnly(
        (places || [])
          .map((p) => mapPlaceToDiscoveredPharmacy(p, opts.center, 'RETAIL_MEDICAL'))
          .filter((x): x is DiscoveredPharmacy => Boolean(x))
      );
      deduper.addBatch(mapped);
    } catch {
      // suppress global quota banner during lightweight sweeps
    }
    const liteItems = opts.pincodeFilter
      ? filterAndRankByPincode(deduper.items, opts.pincodeFilter)
      : deduper.items;
    if (liteItems.length > 0) {
      scanResultCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, items: liteItems });
    }
    return liteItems;
  }

  const resolved = opts.deepMode
    ? await resolvePlaceLocationAndBounds(placesLib, opts.textScope, true)
    : null;
  const origin = resolved?.center || opts.center;

  let initialCircles: Array<{ center: { lat: number; lng: number }; radiusMeters: number }> = [];
  if (opts.mode !== 'PINCODE') {
    if (resolved?.viewportBounds) {
      initialCircles = buildCirclesForBounds(resolved.viewportBounds, opts.deepMode ? 5 : 2);
    } else if (opts.deepMode) {
      initialCircles = buildInitialCircleTasks(origin, Math.max(3, opts.radiusMeters / 1000)).slice(0, 5);
    } else {
      initialCircles = [{ center: origin, radiusMeters: Math.min(45000, Math.max(3000, opts.radiusMeters)) }];
    }
  } else {
    // Include a centered nearby circle for PINCODE so dense city PINs expand automatically when >= 18 stores
    initialCircles = [{ center: origin, radiusMeters: 5500 }];
  }

  const textSweeps: Array<{ query: string; center: { lat: number; lng: number }; radiusMeters: number }> = [];

  if (opts.pincodeFilter) {
    textSweeps.push(
      {
        query: `medical store pharmacy chemist ${opts.pincodeFilter} India`,
        center: origin,
        radiusMeters: 12000,
      },
      {
        query: `chemist medical shop druggist ${opts.pincodeFilter}`,
        center: origin,
        radiusMeters: 12000,
      }
    );
  } else {
    textSweeps.push(
      {
        query: `medical store pharmacy chemist ${opts.textScope}`,
        center: origin,
        radiusMeters: Math.min(50000, opts.radiusMeters),
      },
      {
        query: `chemist medical shop druggist ${opts.textScope}`,
        center: origin,
        radiusMeters: Math.min(50000, opts.radiusMeters),
      }
    );
  }

  if (opts.deepMode && opts.subAreas && opts.subAreas.length > 0) {
    const uniqueSubAreas = Array.from(new Set(opts.subAreas.map((s) => s.trim()).filter(Boolean))).slice(0, 4);
    for (const sub of uniqueSubAreas) {
      textSweeps.push({
        query: `medical store pharmacy ${sub} ${opts.textScope}`,
        center: origin,
        radiusMeters: Math.min(45000, opts.radiusMeters),
      });
    }
  }

  // Adaptive call budget: quiet PINs stop early; dense PINs/cities (>= 18 results) subdivide to capture all stores
  const maxTotalCalls = opts.mode === 'PINCODE' ? (opts.deepMode ? 12 : 6) : opts.deepMode ? 12 : 6;

  const rawItems = await runAdaptiveNearbyGrid(placesLib, {
    origin,
    initialCircles,
    textSweeps,
    maxTotalCalls,
    minSubdivideRadiusMeters: opts.mode === 'PINCODE' ? 450 : 750,
    maxDepth: 1,
    onProgress: (info) => {
      const processed = opts.pincodeFilter
        ? filterAndRankByPincode(info.items, opts.pincodeFilter)
        : info.items;
      opts.onProgress?.({
        ...info,
        uniqueFound: processed.length,
        items: processed,
      });
    },
    signal: opts.signal,
  });

  const finalItems = opts.pincodeFilter
    ? filterAndRankByPincode(rawItems, opts.pincodeFilter)
    : rawItems;
  if (finalItems.length > 0 && !opts.signal?.cancelled) {
    scanResultCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, items: finalItems });
  }
  return finalItems;
}

function filterAndRankByPincode(items: DiscoveredPharmacy[], pin: string): DiscoveredPharmacy[] {
  const cleanPin = pin.trim();
  const exactMatches = items.filter(
    (item) => item.pincode === cleanPin || item.address.includes(cleanPin)
  );
  const missingPinNear = items.filter(
    (item) =>
      !item.pincode &&
      !item.address.includes(cleanPin) &&
      (item.distanceKm ?? 99) <= 6
  );

  let base: DiscoveredPharmacy[];
  if (exactMatches.length >= 6) {
    base = [...exactMatches, ...missingPinNear];
  } else {
    const closeRadius = items.filter(
      (item) =>
        item.pincode === cleanPin ||
        item.address.includes(cleanPin) ||
        (item.distanceKm ?? 99) <= 6
    );
    base = closeRadius.length > 0 ? closeRadius : items;
  }

  return [...base].sort((a, b) => {
    const aExact = a.pincode === cleanPin || a.address.includes(cleanPin) ? 0 : 1;
    const bExact = b.pincode === cleanPin || b.address.includes(cleanPin) ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    return (a.distanceKm ?? 0) - (b.distanceKm ?? 0);
  });
}

function buildBoundsFromCenterKm(center: { lat: number; lng: number }, radiusKm: number): BoundsBox {
  const safeKm = Math.max(2, Math.min(250, radiusKm));
  const latDelta = safeKm / 110.574;
  const lngDelta = safeKm / (111.32 * Math.max(0.25, Math.cos((center.lat * Math.PI) / 180)));
  return {
    north: Math.min(89.9, center.lat + latDelta),
    south: Math.max(-89.9, center.lat - latDelta),
    east: Math.min(179.9, center.lng + lngDelta),
    west: Math.max(-179.9, center.lng - lngDelta),
  };
}

/**
 * Live Google Places discovery for All-India Pharma, Cosmetic & Ayurvedic Wholesale Distributors.
 * Strictly filters OUT retail pharmacies/chemists/salons so only verified wholesale agencies appear.
 */
export async function scanWholesaleAgencies(
  placesLib: google.maps.PlacesLibrary | null | undefined,
  opts: {
    category: 'ALL' | 'PHARMA_WHOLESALE' | 'COSMETIC_WHOLESALE' | 'AYURVEDIC_WHOLESALE';
    locationText: string;
    center: { lat: number; lng: number };
    radiusKm?: number;
    subAreas?: string[];
    pincodeFilter?: string;
    nearbyGpsMode?: boolean;
    extraCenters?: Array<{ lat: number; lng: number; label: string }>;
    deepMode?: boolean;
    onProgress?: (info: ScanProgressInfo) => void;
    signal?: { cancelled: boolean };
  }
): Promise<DiscoveredPharmacy[]> {
  const originKey = opts.nearbyGpsMode
    ? `${opts.center.lat.toFixed(2)},${opts.center.lng.toFixed(2)}`
    : '';
  const cacheKey = `ws:${placesLib ? 'gmp' : 'osm'}:${opts.category}:${opts.locationText.trim().toLowerCase()}:${originKey}:${opts.radiusKm || 0}:${opts.pincodeFilter || ''}:${opts.deepMode ? 'deep' : 'std'}`;
  const cached = scanResultCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() && cached.items.length > 0) {
    const cleanCached = filterWholesaleDistributorsOnly(cached.items, opts.category);
    opts.onProgress?.({
      completedSectors: 1,
      totalSectors: 1,
      uniqueFound: cleanCached.length,
      items: cleanCached,
    });
    return cleanCached;
  }

  if (!placesLib) {
    const deduper = new IncrementalStoreDeduplicator();
    const targets =
      opts.extraCenters && opts.extraCenters.length > 0 && !opts.pincodeFilter && !opts.nearbyGpsMode
        ? opts.extraCenters.slice(0, 3)
        : [{ lat: opts.center.lat, lng: opts.center.lng, label: opts.locationText }];

    let completed = 0;
    for (const target of targets) {
      if (opts.signal?.cancelled) break;
      const batch = await fetchFreeOsmStores({
        lat: target.lat,
        lng: target.lng,
        radiusKm: opts.radiusKm || (opts.pincodeFilter ? 15 : 30),
        category: opts.category === 'ALL' ? 'ALL_WHOLESALE' : opts.category,
        locationText: target.label || opts.locationText,
        pincode: opts.pincodeFilter,
        signal: opts.signal,
      });
      deduper.addBatch(batch);
      completed += 1;
      const sorted = [...deduper.items].sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
      opts.onProgress?.({
        completedSectors: completed,
        totalSectors: targets.length,
        uniqueFound: sorted.length,
        items: sorted,
      });
    }

    let finalOsm = [...deduper.items].sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
    if (opts.radiusKm && opts.radiusKm > 0) {
      finalOsm = finalOsm.filter((x) => (x.distanceKm ?? 0) <= opts.radiusKm! + 1.5);
    }
    if (opts.pincodeFilter) {
      finalOsm = filterAndRankByPincode(finalOsm, opts.pincodeFilter);
    }
    if (finalOsm.length > 0 && !opts.signal?.cancelled) {
      scanResultCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, items: finalOsm });
    }
    return finalOsm;
  }

  const origin = opts.center;

  // Clean natural wholesale queries (never use "-retail" web-search operators inside Google Places API)
  const categoryPrefixes: Array<{ prefix: string; cat: BusinessCategory }> = [];
  if (opts.category === 'ALL' || opts.category === 'PHARMA_WHOLESALE') {
    categoryPrefixes.push({
      prefix: 'pharmaceutical wholesale distributor stockist',
      cat: 'PHARMA_WHOLESALE',
    });
    categoryPrefixes.push({
      prefix: 'medicine wholesale agency pharma distributor depot',
      cat: 'PHARMA_WHOLESALE',
    });
    if (opts.deepMode || opts.category === 'PHARMA_WHOLESALE') {
      categoryPrefixes.push({
        prefix: 'medical wholesale supplier C&F surgical pharma house',
        cat: 'PHARMA_WHOLESALE',
      });
    }
  }
  if (opts.category === 'ALL' || opts.category === 'COSMETIC_WHOLESALE') {
    categoryPrefixes.push({
      prefix: 'cosmetic wholesale distributor',
      cat: 'COSMETIC_WHOLESALE',
    });
    categoryPrefixes.push({
      prefix: 'cosmetics beauty products wholesale agency stockist',
      cat: 'COSMETIC_WHOLESALE',
    });
    if (opts.deepMode || opts.category === 'COSMETIC_WHOLESALE') {
      categoryPrefixes.push({
        prefix: 'skincare makeup perfumery wholesale dealer supplier',
        cat: 'COSMETIC_WHOLESALE',
      });
    }
  }
  if (opts.category === 'ALL' || opts.category === 'AYURVEDIC_WHOLESALE') {
    categoryPrefixes.push({
      prefix: 'ayurvedic wholesale distributor',
      cat: 'AYURVEDIC_WHOLESALE',
    });
    categoryPrefixes.push({
      prefix: 'ayurvedic herbal medicine wholesale agency stockist',
      cat: 'AYURVEDIC_WHOLESALE',
    });
    if (opts.deepMode || opts.category === 'AYURVEDIC_WHOLESALE') {
      categoryPrefixes.push({
        prefix: 'herbal ayurveda distributor pharma dealer depot',
        cat: 'AYURVEDIC_WHOLESALE',
      });
    }
  }

  type WholesaleTask = {
    query: string;
    cat: BusinessCategory;
    center: { lat: number; lng: number };
    radiusMeters: number;
    strictBounds?: BoundsBox;
    depth: number;
  };

  const queue: WholesaleTask[] = [];
  const effectiveLocation = opts.pincodeFilter
    ? opts.locationText.includes(opts.pincodeFilter)
      ? opts.locationText
      : `${opts.pincodeFilter}, ${opts.locationText}`
    : opts.locationText;

  const activeKm = opts.radiusKm || (opts.pincodeFilter ? 10 : opts.nearbyGpsMode ? 25 : 35);
  const searchRadiusM = Math.min(50000, Math.round(activeKm * 1000));
  const useStrictBounds = Boolean(
    (opts.nearbyGpsMode && activeKm <= 120) || (opts.radiusKm && opts.radiusKm > 0 && opts.radiusKm <= 120)
  );
  const rootStrictBounds = useStrictBounds ? buildBoundsFromCenterKm(origin, activeKm) : undefined;

  if (opts.extraCenters && opts.extraCenters.length > 0 && !opts.pincodeFilter && !opts.nearbyGpsMode) {
    for (const hub of opts.extraCenters) {
      const firstPrefix = categoryPrefixes[0];
      if (firstPrefix) {
        queue.push({
          query: `${firstPrefix.prefix} ${hub.label}`,
          cat: firstPrefix.cat,
          center: { lat: hub.lat, lng: hub.lng },
          radiusMeters: 30000,
          strictBounds: buildBoundsFromCenterKm({ lat: hub.lat, lng: hub.lng }, 30),
          depth: 0,
        });
      }
    }
  } else {
    for (const cp of categoryPrefixes) {
      const q = opts.nearbyGpsMode
        ? effectiveLocation
          ? `${cp.prefix} near ${effectiveLocation}`
          : cp.prefix
        : effectiveLocation
          ? `${cp.prefix} ${effectiveLocation}`
          : cp.prefix;
      queue.push({
        query: q,
        cat: cp.cat,
        center: origin,
        radiusMeters: searchRadiusM,
        strictBounds: rootStrictBounds,
        depth: 0,
      });
    }
  }

  if ((opts.deepMode || (opts.radiusKm && opts.radiusKm > 15)) && opts.category !== 'ALL' && !opts.extraCenters?.length) {
    const sectors = buildInitialCircleTasks(origin, activeKm).slice(0, 4);
    const primaryCat = categoryPrefixes[0];
    if (primaryCat) {
      for (const sector of sectors) {
        queue.push({
          query: primaryCat.prefix,
          cat: primaryCat.cat,
          center: sector.center,
          radiusMeters: sector.radiusMeters,
          strictBounds: buildBoundsFromCenterKm(sector.center, Math.max(4, sector.radiusMeters / 1000)),
          depth: 0,
        });
      }
    }
  }

  if (opts.deepMode && opts.subAreas && opts.subAreas.length > 0) {
    const subs = Array.from(new Set(opts.subAreas.map((s) => s.trim()).filter(Boolean))).slice(0, 3);
    const mainPrefix = categoryPrefixes[0];
    if (mainPrefix) {
      for (const sub of subs) {
        queue.push({
          query: `${mainPrefix.prefix} ${sub} ${opts.locationText}`,
          cat: mainPrefix.cat,
          center: origin,
          radiusMeters: 35000,
          depth: 0,
        });
      }
    }
  }

  const deduper = new IncrementalStoreDeduplicator();
  const maxTotalCalls = opts.deepMode ? 12 : opts.category === 'ALL' ? 8 : 6;
  let callsMade = 0;
  let completedSectors = 0;
  let totalScheduled = Math.min(maxTotalCalls, queue.length);
  let lastQuotaErr: unknown = null;

  const finalize = (raw: DiscoveredPharmacy[]) => {
    let out = filterWholesaleDistributorsOnly(raw, opts.category);
    if (opts.radiusKm && opts.radiusKm > 0) {
      out = out.filter((x) => (x.distanceKm ?? 0) <= opts.radiusKm! + 0.5);
    }
    if (opts.pincodeFilter) {
      out = filterAndRankByPincode(out, opts.pincodeFilter);
    }
    return [...out].sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
  };

  while (queue.length > 0 && callsMade < maxTotalCalls && !lastQuotaErr) {
    if (opts.signal?.cancelled) break;
    const task = queue.shift()!;
    callsMade += 1;

    try {
      const requestBody: google.maps.places.SearchByTextRequest = {
        textQuery: task.query,
        fields: PLACE_FIELDS,
        region: 'in',
        maxResultCount: 20,
        ...(opts.nearbyGpsMode || (opts.radiusKm && opts.radiusKm > 0 && opts.radiusKm <= 60)
          ? { rankPreference: placesLib.SearchByTextRankPreference.DISTANCE }
          : {}),
        ...(task.strictBounds
          ? { locationRestriction: task.strictBounds }
          : {
              locationBias: {
                center: task.center,
                radius: Math.min(50000, Math.max(1000, task.radiusMeters)),
              },
            }),
      };

      const { places } = await executePlacesWithRetry(
        () => placesLib.Place.searchByText(requestBody),
        opts.signal,
        true
      );
      const mapped = filterWholesaleDistributorsOnly(
        (places || [])
          .map((p) => {
            const guessedCat = classifyWholesaleCategory(p.displayName || '', task.cat);
            return mapPlaceToDiscoveredPharmacy(p, origin, guessedCat);
          })
          .filter((x): x is DiscoveredPharmacy => Boolean(x)),
        opts.category
      );

      deduper.addBatch(mapped);

      if (
        (places?.length || 0) >= 16 &&
        task.depth < 1 &&
        task.radiusMeters > 2500 &&
        callsMade + queue.length < maxTotalCalls
      ) {
        const childRadius = Math.max(2000, Math.round(task.radiusMeters * 0.55));
        const offsetKm = (task.radiusMeters * 0.45) / 1000;
        const room = Math.max(0, maxTotalCalls - (callsMade + queue.length));
        const children = [0, 90, 180, 270]
          .slice(0, room)
          .map((deg) => {
            const childCenter = offsetLatLng(task.center, offsetKm, deg);
            return {
              query: task.query,
              cat: task.cat,
              center: childCenter,
              radiusMeters: childRadius,
              strictBounds: task.strictBounds
                ? buildBoundsFromCenterKm(childCenter, Math.max(2, childRadius / 1000))
                : undefined,
              depth: task.depth + 1,
            };
          });
        queue.push(...children);
        totalScheduled = Math.min(maxTotalCalls, Math.max(totalScheduled, callsMade + queue.length));
      }
    } catch (err) {
      if (isMapsQuotaError(err)) {
        lastQuotaErr = err;
      }
    }

    completedSectors += 1;
    const processed = finalize(deduper.items);
    opts.onProgress?.({
      completedSectors,
      totalSectors: Math.max(completedSectors, totalScheduled),
      uniqueFound: processed.length,
      items: processed,
    });
  }

  if (lastQuotaErr && deduper.items.length === 0 && !opts.signal?.cancelled) {
    triggerQuotaEventIfNeeded(lastQuotaErr);
  }

  const finalResults = finalize(deduper.items);
  if (finalResults.length > 0 && !opts.signal?.cancelled) {
    scanResultCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, items: finalResults });
  }
  return finalResults;
}

/**
 * Category-strict nearby discovery around a user's marked location / My Medical pin.
 * Strictly isolates Retail Medical, Pharma Wholesale, Cosmetic Wholesale, and Ayurvedic Wholesale.
 */
export async function scanCategoryAroundPoint(
  placesLib: google.maps.PlacesLibrary | null | undefined,
  opts: {
    origin: { lat: number; lng: number };
    radiusKm: number;
    category: BusinessCategory;
    locationLabel?: string;
    pincodeFilter?: string;
    deepMode?: boolean;
    onProgress?: (info: ScanProgressInfo) => void;
    signal?: { cancelled: boolean };
  }
): Promise<DiscoveredPharmacy[]> {
  if (opts.category === 'RETAIL_MEDICAL') {
    const items = await deepScanNearbyMedicals(
      placesLib,
      opts.origin,
      opts.radiusKm,
      opts.onProgress,
      opts.signal,
      Boolean(opts.deepMode)
    );
    return opts.pincodeFilter ? filterAndRankByPincode(items, opts.pincodeFilter) : items;
  }

  return scanWholesaleAgencies(placesLib, {
    category: opts.category,
    locationText: opts.locationLabel || '',
    center: opts.origin,
    radiusKm: opts.radiusKm,
    pincodeFilter: opts.pincodeFilter,
    nearbyGpsMode: true,
    deepMode: opts.deepMode,
    onProgress: opts.onProgress,
    signal: opts.signal,
  });
}

