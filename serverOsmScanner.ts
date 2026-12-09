export type ScanCategory =
  | 'ALL'
  | 'ALL_WHOLESALE'
  | 'RETAIL_MEDICAL'
  | 'PHARMA_WHOLESALE'
  | 'COSMETIC_WHOLESALE'
  | 'AYURVEDIC_WHOLESALE';

export interface OsmDiscoveredStore {
  placeId: string;
  name: string;
  address: string;
  phone: string;
  lat: number;
  lng: number;
  mapsUri: string;
  distanceKm: number;
  city: string;
  district: string;
  state: string;
  pincode: string;
  businessCategory: 'RETAIL_MEDICAL' | 'PHARMA_WHOLESALE' | 'COSMETIC_WHOLESALE' | 'AYURVEDIC_WHOLESALE';
}

const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

const WHOLESALE_CORE_RE =
  /\b(wholesal(?:e|er|ers|ler)|whole\s*sale|distribut(?:or|ors|ion)|stockist|stockists|super\s*stockist|c\s*&\s*f|cnf|carrying\s*(?:and|&)\s*forwarding|depot|agency|agencies|pharma\s*house|medical\s*(?:agency|agencies|sales|suppl(?:y|iers)|distribut(?:or|ion)|traders|house)|pharma\s*agency|surgical\s*supplier|healthcare\s*supplier|drug\s*distributor|cosmetic\s*(?:distributor|wholesale|hub|house|suppl(?:y|iers))|beauty\s*suppl(?:y|iers)|ayurvedic\s*(?:distributor|agency|wholesale|depot))\b/i;

const WHOLESALE_BUSINESS_SUFFIX_RE =
  /\b(traders|trading|marketing|enterprises|associates|corporation|pharmaceuticals|medisales|medi\s*sales|drug\s*house|pharma\s*links?|exports|lifesciences|biotech|formulations|remedies|laboratories|labs|suppliers?|dealers?|solutions|hub)\b/i;

const RETAIL_PHARMACY_RE =
  /\b(medical\s+(?:store|stores|shop|shops|hall|mart|center|centre|corner|point|care|home|emporium)|chemist(?:s)?|druggist(?:s)?|pharmacy|pharmacies|medicos|apothecary|aushadhi|aushadhalaya|jan\s*aushadhi|dava\s*bazar|medplus|apollo\s*pharmacy|wellness\s*forever|hospital\s*pharmacy|medicals)\b/i;

const COSMETIC_CORE_RE =
  /\b(cosmetic|cosmetics|beauty|skincare|skin\s*care|makeup|make\s*up|perfum(?:e|ery)|fragrance|toiletr(?:y|ies)|personal\s*care|hair\s*care|cosmo|lotions?|creams?|shampoo|novelties|parlour\s*suppl(?:y|ies)|salon\s*suppl(?:y|ies)|grooming)\b/i;

const COSMETIC_SALON_RE =
  /\b(salon|saloon|parlour|parlor|spa|bridal|mehendi|tattoo|hair\s*cut|unisex\s*studio|beauty\s*clinic|academy|makeover)\b/i;

const AYURVEDIC_CORE_RE =
  /\b(ayurved(?:a|ic|ik)?|herbal|herbals|patanjali|baidyanath|dabur|zandu|kottakkal|himalaya|charak|unani|siddha|desi\s*dava|jadibuti|churn(?:a|am)|vaidya|rasayan|panchagavya|natural\s*remed|ayush|swadeshi|arogyadham|arogya\s*kendra)\b/i;

const PHARMA_CORE_RE =
  /\b(pharma|pharmaceutical(?:s)?|medisales|medi\s*sales|drug|medicine|medicines|surgical|surgicals|healthcare|biotech|formulation|remedies|lifesciences|medical\s*(?:agency|agencies|sales|suppl|distribut|traders|house))\b/i;

const scanCache = new Map<string, { expiresAt: number; items: OsmDiscoveredStore[] }>();
const reverseCache = new Map<string, { town?: string; district?: string; state?: string }>();

function calcDistKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function buildDirectionsUri(lat: number, lng: number, name: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${lat},${lng}`)}`;
}

async function fetchJsonWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...init, signal: controller.signal });
    if (!resp.ok) return null;
    const text = await resp.text();
    const trimmed = text.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
    return JSON.parse(trimmed);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function reverseAreaHints(lat: number, lng: number): Promise<{ town?: string; district?: string; state?: string }> {
  const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  const cached = reverseCache.get(key);
  if (cached) return cached;
  const data = await fetchJsonWithTimeout(
    `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=12`,
    {
      headers: {
        'User-Agent': 'MediLocatorIndia/2.1 (pharmacy-directory)',
        'Accept-Language': 'en',
      },
    },
    3000
  );
  const addr = data?.address || {};
  const result = {
    town: addr.city || addr.town || addr.village || addr.suburb || '',
    district: addr.state_district || addr.county || '',
    state: addr.state || '',
  };
  if (result.town || result.district) {
    reverseCache.set(key, result);
  }
  return result;
}

function formatOsmAddress(tags: Record<string, string>, fallbackLabel?: string): {
  address: string;
  city: string;
  district: string;
  state: string;
  pincode: string;
} {
  const full = tags['addr:full'] || '';
  const house = tags['addr:housenumber'] || '';
  const street = tags['addr:street'] || tags['addr:road'] || '';
  const suburb = tags['addr:suburb'] || tags['addr:neighbourhood'] || tags['addr:place'] || '';
  const city = tags['addr:city'] || tags['addr:town'] || tags['addr:village'] || '';
  const district = tags['addr:district'] || tags['addr:state_district'] || city || '';
  const state = tags['addr:state'] || '';
  const pincode = (tags['addr:postcode'] || '').match(/\b([1-9]\d{5})\b/)?.[1] || '';

  const composed = [house, street, suburb, city, district, state, pincode]
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((v, idx, arr) => arr.indexOf(v) === idx)
    .join(', ');

  return {
    address: full || composed || fallbackLabel || 'India (OpenStreetMap Live Location)',
    city,
    district,
    state,
    pincode,
  };
}

const NON_PHARMACY_INSTITUTE_RE =
  /\b(college|university|school|institute|academy|research|nursing\s*home|blood\s*bank|diagnostic|pathology|laboratory|hospital|clinic|dental|veterinary)\b/i;

function classifyOsmElement(
  name: string,
  tags: Record<string, string>,
  requestedCategory: ScanCategory
): 'RETAIL_MEDICAL' | 'PHARMA_WHOLESALE' | 'COSMETIC_WHOLESALE' | 'AYURVEDIC_WHOLESALE' | null {
  const shop = (tags.shop || '').toLowerCase();
  const amenity = (tags.amenity || '').toLowerCase();
  const healthcare = (tags.healthcare || '').toLowerCase();
  const wholesale = (tags.wholesale || '').toLowerCase();
  const office = (tags.office || '').toLowerCase();
  const industrial = (tags.industrial || '').toLowerCase();

  const isWholesaleTag =
    Boolean(wholesale) ||
    office === 'company' ||
    office === 'pharmaceutical' ||
    industrial === 'pharmaceutical';
  const isSalon = COSMETIC_SALON_RE.test(name) || shop === 'hairdresser' || shop === 'beauty';

  if (requestedCategory === 'RETAIL_MEDICAL') {
    if (WHOLESALE_CORE_RE.test(name) && !RETAIL_PHARMACY_RE.test(name)) return null;
    if (isWholesaleTag && !RETAIL_PHARMACY_RE.test(name) && amenity !== 'pharmacy' && healthcare !== 'pharmacy') {
      return null;
    }
    const explicitlyPharmacy =
      amenity === 'pharmacy' ||
      healthcare === 'pharmacy' ||
      shop === 'chemist' ||
      RETAIL_PHARMACY_RE.test(name);
    if (!explicitlyPharmacy && NON_PHARMACY_INSTITUTE_RE.test(name)) {
      return null;
    }
    if (explicitlyPharmacy || /\bmedical\b/i.test(name)) {
      return 'RETAIL_MEDICAL';
    }
    return null;
  }

  // Wholesale modes: ALL_WHOLESALE / ALL / PHARMA_WHOLESALE / COSMETIC_WHOLESALE / AYURVEDIC_WHOLESALE
  if (isSalon && !WHOLESALE_CORE_RE.test(name) && !isWholesaleTag) return null;

  const hasAyur = AYURVEDIC_CORE_RE.test(name) || shop === 'herbalist';
  const hasCosm = COSMETIC_CORE_RE.test(name) || shop === 'cosmetics' || shop === 'perfumery';
  const hasPharma =
    PHARMA_CORE_RE.test(name) ||
    wholesale.includes('pharma') ||
    wholesale.includes('medicine') ||
    office === 'pharmaceutical' ||
    industrial === 'pharmaceutical' ||
    shop === 'medical_supply';

  const looksWholesale =
    WHOLESALE_CORE_RE.test(name) ||
    WHOLESALE_BUSINESS_SUFFIX_RE.test(name) ||
    isWholesaleTag ||
    shop === 'herbalist' ||
    shop === 'cosmetics' ||
    shop === 'perfumery' ||
    shop === 'medical_supply';

  if (!looksWholesale && !hasAyur && !hasCosm && !hasPharma) {
    return null;
  }

  let detected: 'PHARMA_WHOLESALE' | 'COSMETIC_WHOLESALE' | 'AYURVEDIC_WHOLESALE' = 'PHARMA_WHOLESALE';
  if (hasAyur && !hasCosm) detected = 'AYURVEDIC_WHOLESALE';
  else if (hasCosm && !hasAyur) detected = 'COSMETIC_WHOLESALE';
  else if (hasPharma) detected = 'PHARMA_WHOLESALE';
  else if (hasAyur) detected = 'AYURVEDIC_WHOLESALE';
  else if (hasCosm) detected = 'COSMETIC_WHOLESALE';

  if (requestedCategory === 'PHARMA_WHOLESALE' && detected !== 'PHARMA_WHOLESALE' && !hasPharma) return null;
  if (requestedCategory === 'COSMETIC_WHOLESALE' && detected !== 'COSMETIC_WHOLESALE' && !hasCosm) return null;
  if (requestedCategory === 'AYURVEDIC_WHOLESALE' && detected !== 'AYURVEDIC_WHOLESALE' && !hasAyur) return null;

  return detected;
}

async function queryOverpassParallelRace(ql: string): Promise<any[]> {
  try {
    const attempts = OVERPASS_MIRRORS.map(async (mirror) => {
      const json = await fetchJsonWithTimeout(
        mirror,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            'User-Agent': 'MediLocatorIndia/2.1 (pharmacy-directory)',
          },
          body: `data=${encodeURIComponent(ql)}`,
        },
        5800
      );
      if (json && Array.isArray(json.elements) && json.elements.length > 0) {
        return json.elements as any[];
      }
      throw new Error('empty_or_failed');
    });
    return await Promise.any(attempts);
  } catch {
    return [];
  }
}

async function queryNominatimAndPhoton(
  lat: number,
  lng: number,
  radiusKm: number,
  category: ScanCategory,
  locationHints: string[]
): Promise<OsmDiscoveredStore[]> {
  const latDelta = Math.min(1.2, Math.max(0.08, radiusKm / 111));
  const lngDelta = Math.min(1.2, Math.max(0.08, radiusKm / (111 * Math.max(0.3, Math.cos((lat * Math.PI) / 180)))));
  const viewbox = `${(lng - lngDelta).toFixed(4)},${(lat + latDelta).toFixed(4)},${(lng + lngDelta).toFixed(4)},${(lat - latDelta).toFixed(4)}`;
  const photonBbox = `${(lng - lngDelta).toFixed(4)},${(lat - latDelta).toFixed(4)},${(lng + lngDelta).toFixed(4)},${(lat + latDelta).toFixed(4)}`;

  const area = locationHints.find((s) => s.trim().length >= 2)?.trim() || '';
  const nomQueries: string[] = [];
  const photonQueries: string[] = [];

  if (category === 'RETAIL_MEDICAL') {
    nomQueries.push(area ? `pharmacy ${area}` : 'pharmacy');
    nomQueries.push(area ? `medical ${area}` : 'medical store');
    photonQueries.push('pharmacy', 'medical');
  } else if (category === 'COSMETIC_WHOLESALE') {
    nomQueries.push(area ? `cosmetics ${area}` : 'cosmetics');
    photonQueries.push('cosmetic');
  } else if (category === 'AYURVEDIC_WHOLESALE') {
    nomQueries.push(area ? `ayurvedic ${area}` : 'ayurvedic');
    photonQueries.push('ayurvedic', 'herbal');
  } else {
    nomQueries.push(area ? `pharma ${area}` : 'pharma');
    nomQueries.push(area ? `medical agency ${area}` : 'medical');
    photonQueries.push('pharma', 'agency', 'ayurvedic', 'cosmetic');
  }

  const tasks: Array<Promise<OsmDiscoveredStore[]>> = [];

  for (const q of nomQueries.slice(0, 2)) {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=in&addressdetails=1&extratags=1&limit=35&viewbox=${viewbox}&q=${encodeURIComponent(q)}`;
    tasks.push(
      fetchJsonWithTimeout(
        url,
        {
          headers: {
            'User-Agent': 'MediLocatorIndia/2.1 (pharmacy-directory)',
            'Accept-Language': 'en',
          },
        },
        4200
      ).then((rows) => {
        if (!Array.isArray(rows)) return [];
        const items: OsmDiscoveredStore[] = [];
        for (const r of rows) {
          const rLat = Number(r.lat);
          const rLng = Number(r.lon);
          if (!Number.isFinite(rLat) || !Number.isFinite(rLng)) continue;
          const dist = calcDistKm(lat, lng, rLat, rLng);
          if (dist > radiusKm + 10) continue;
          const name = String(r.name || r.display_name?.split(',')[0] || '').trim();
          if (!name || name.length < 2) continue;
          const tags: Record<string, string> = {
            ...(r.extratags || {}),
            ...(r.category === 'amenity' && r.type ? { amenity: r.type } : {}),
            ...(r.category === 'shop' && r.type ? { shop: r.type } : {}),
            ...(r.category === 'healthcare' && r.type ? { healthcare: r.type } : {}),
          };
          const cat = classifyOsmElement(name, tags, category);
          if (!cat) continue;
          const addr = r.address || {};
          items.push({
            placeId: `nom_${r.osm_type || 'node'}_${r.osm_id || `${rLat.toFixed(5)}_${rLng.toFixed(5)}`}`,
            name,
            address: r.display_name || `${name}, India`,
            phone: tags.phone || tags['contact:phone'] || tags['contact:mobile'] || '',
            lat: rLat,
            lng: rLng,
            mapsUri: buildDirectionsUri(rLat, rLng, name),
            distanceKm: dist,
            city: addr.city || addr.town || addr.village || addr.suburb || '',
            district: addr.state_district || addr.county || addr.city || '',
            state: addr.state || '',
            pincode: addr.postcode || r.display_name?.match(/\b([1-9]\d{5})\b/)?.[1] || '',
            businessCategory: cat,
          });
        }
        return items;
      })
    );
  }

  for (const pq of photonQueries.slice(0, 3)) {
    const pUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(pq)}&bbox=${photonBbox}&lat=${lat}&lon=${lng}&limit=25`;
    tasks.push(
      fetchJsonWithTimeout(
        pUrl,
        { headers: { 'User-Agent': 'MediLocatorIndia/2.1 (pharmacy-directory)' } },
        4200
      ).then((json) => {
        const features = Array.isArray(json?.features) ? json.features : [];
        const items: OsmDiscoveredStore[] = [];
        for (const f of features) {
          const coords = f?.geometry?.coordinates;
          if (!Array.isArray(coords) || coords.length < 2) continue;
          const rLng = Number(coords[0]);
          const rLat = Number(coords[1]);
          if (!Number.isFinite(rLat) || !Number.isFinite(rLng)) continue;
          const dist = calcDistKm(lat, lng, rLat, rLng);
          if (dist > radiusKm + 10) continue;
          const props = f.properties || {};
          const name = String(props.name || '').trim();
          if (!name || name.length < 2) continue;
          const tags: Record<string, string> = {};
          if (props.osm_key && props.osm_value) {
            tags[String(props.osm_key)] = String(props.osm_value);
          }
          const cat = classifyOsmElement(name, tags, category);
          if (!cat) continue;
          const addrLine = [props.street, props.district, props.city, props.state, props.postcode]
            .filter(Boolean)
            .join(', ');
          items.push({
            placeId: `pho_${props.osm_type || 'N'}_${props.osm_id || `${rLat.toFixed(5)}_${rLng.toFixed(5)}`}`,
            name,
            address: addrLine || `${name}, India`,
            phone: '',
            lat: rLat,
            lng: rLng,
            mapsUri: buildDirectionsUri(rLat, rLng, name),
            distanceKm: dist,
            city: props.city || props.town || props.village || '',
            district: props.county || props.city || '',
            state: props.state || '',
            pincode: props.postcode || '',
            businessCategory: cat,
          });
        }
        return items;
      })
    );
  }

  const settled = await Promise.all(tasks);
  return settled.flat();
}

export async function scanOpenStreetMapStores(params: {
  lat: number;
  lng: number;
  radiusKm?: number;
  category?: ScanCategory;
  locationText?: string;
  pincode?: string;
}): Promise<OsmDiscoveredStore[]> {
  const lat = Number(params.lat);
  const lng = Number(params.lng);
  const safeRadiusKm = Math.min(50, Math.max(2, Number(params.radiusKm) || 15));
  const category: ScanCategory = params.category || 'RETAIL_MEDICAL';
  const radiusMeters = Math.round(safeRadiusKm * 1000);

  const cacheKey = `${lat.toFixed(2)},${lng.toFixed(2)}:${safeRadiusKm}:${category}:${(params.locationText || '').trim().toLowerCase()}:${params.pincode || ''}`;
  const cached = scanCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.items;
  }

  const hints: string[] = [];
  if (params.locationText?.trim()) hints.push(params.locationText.trim());
  if (params.pincode?.trim()) hints.push(params.pincode.trim());
  if (hints.length === 0) {
    const rev = await reverseAreaHints(lat, lng);
    if (rev.town) hints.push(rev.town);
    else if (rev.district) hints.push(rev.district);
  }

  // Fast tag-indexed Overpass query (avoids un-indexed full regex scans that cause 502 timeouts)
  let qlBody = '';
  if (category === 'RETAIL_MEDICAL') {
    qlBody = `
      nwr(around:${radiusMeters},${lat},${lng})["amenity"="pharmacy"];
      nwr(around:${radiusMeters},${lat},${lng})["healthcare"="pharmacy"];
      nwr(around:${radiusMeters},${lat},${lng})["shop"="chemist"];
    `;
  } else {
    qlBody = `
      nwr(around:${radiusMeters},${lat},${lng})["wholesale"];
      nwr(around:${radiusMeters},${lat},${lng})["office"="pharmaceutical"];
      nwr(around:${radiusMeters},${lat},${lng})["industrial"="pharmaceutical"];
      nwr(around:${radiusMeters},${lat},${lng})["shop"~"herbalist|cosmetics|perfumery|medical_supply"];
    `;
  }

  const ql = `[out:json][timeout:6];(${qlBody});out center tags 180;`;

  const [overpassElements, geoTextRows] = await Promise.all([
    queryOverpassParallelRace(ql),
    queryNominatimAndPhoton(lat, lng, safeRadiusKm, category, hints),
  ]);

  const seenByKey = new Set<string>();
  const results: OsmDiscoveredStore[] = [];

  const addItem = (item: OsmDiscoveredStore) => {
    const dedupKey = `${item.name.trim().toLowerCase()}::${item.lat.toFixed(3)}::${item.lng.toFixed(3)}`;
    if (seenByKey.has(dedupKey)) return;
    seenByKey.add(dedupKey);
    results.push(item);
  };

  for (const el of overpassElements) {
    const tags: Record<string, string> = el.tags || {};
    const elLat = typeof el.lat === 'number' ? el.lat : el.center?.lat;
    const elLng = typeof el.lon === 'number' ? el.lon : el.center?.lon;
    if (!Number.isFinite(elLat) || !Number.isFinite(elLng)) continue;

    const rawName = (tags.name || tags['name:en'] || tags.brand || tags.operator || '').trim();
    if (!rawName) continue;

    const cat = classifyOsmElement(rawName, tags, category);
    if (!cat) continue;

    const addrInfo = formatOsmAddress(tags, params.locationText || hints[0]);
    const phone =
      tags.phone ||
      tags['contact:phone'] ||
      tags['contact:mobile'] ||
      tags.mobile ||
      '';
    const distanceKm = calcDistKm(lat, lng, elLat, elLng);
    if (distanceKm > safeRadiusKm + 4) continue;

    addItem({
      placeId: `osm_${el.type || 'node'}_${el.id}`,
      name: rawName,
      address: addrInfo.address,
      phone,
      lat: elLat,
      lng: elLng,
      mapsUri: buildDirectionsUri(elLat, elLng, rawName),
      distanceKm,
      city: addrInfo.city,
      district: addrInfo.district,
      state: addrInfo.state,
      pincode: addrInfo.pincode,
      businessCategory: cat,
    });
  }

  for (const item of geoTextRows) {
    addItem(item);
  }

  results.sort((a, b) => a.distanceKm - b.distanceKm);
  const sliced = results.slice(0, 120);

  if (sliced.length > 0) {
    scanCache.set(cacheKey, {
      expiresAt: Date.now() + 20 * 60 * 1000,
      items: sliced,
    });
  }

  return sliced;
}
