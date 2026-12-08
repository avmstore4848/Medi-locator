import fs from 'fs';
import path from 'path';
import { searchAllIndiaPincodes } from './serverPincodes.ts';

export interface GeoBoundsBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface DistrictBoundaryResult {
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

export interface AtlasVillageItem {
  name: string;
  branchType: string;
  pincode: string;
  taluka: string;
  deliveryStatus: string;
}

export interface AtlasPincodeEntry {
  pincode: string;
  taluka: string;
  officeCount: number;
  areas: string[];
  villages: AtlasVillageItem[];
  center?: { lat: number; lng: number };
  coordSource?: 'NOMINATIM_PIN' | 'OPEN_METEO' | 'TALUKA_HIERARCHY';
}

export interface AtlasTalukaSummary {
  taluka: string;
  pincodeCount: number;
  villageCount: number;
  pincodes: string[];
  villages: string[];
  center?: { lat: number; lng: number };
}

export interface DistrictAtlasResult {
  state: string;
  district: string;
  totalPincodes: number;
  totalTalukas: number;
  totalVillages: number;
  enrichedPincodes: number;
  pincodes: AtlasPincodeEntry[];
  talukas: AtlasTalukaSummary[];
}

function slugKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 96);
}

function isInIndia(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= 6 && lat <= 38 && lng >= 67 && lng <= 98;
}

function isNearBbox(lat: number, lng: number, bbox?: GeoBoundsBox, marginDeg = 0.65): boolean {
  if (!isInIndia(lat, lng)) return false;
  if (!bbox) return true;
  return (
    lat >= bbox.south - marginDeg &&
    lat <= bbox.north + marginDeg &&
    lng >= bbox.west - marginDeg &&
    lng <= bbox.east + marginDeg
  );
}

function extractBboxFromGeometry(geometry: { type: string; coordinates: any }): GeoBoundsBox | null {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;

  const visit = (coords: any) => {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      const lng = coords[0];
      const lat = coords[1];
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      return;
    }
    for (const child of coords) visit(child);
  };

  visit(geometry.coordinates);
  if (!Number.isFinite(minLat) || !Number.isFinite(minLng)) return null;
  return { south: minLat, west: minLng, north: maxLat, east: maxLng };
}

function stateMatchesName(haystack: string, state: string): boolean {
  if (!state) return true;
  const h = haystack.toLowerCase().replace(/&/g, 'and');
  const s = state.toLowerCase().replace(/&/g, 'and').trim();
  if (h.includes(s)) return true;
  if (s === 'gujarat' && h.includes('gujrat')) return true;
  if (s === 'odisha' && h.includes('orissa')) return true;
  if (s === 'uttarakhand' && h.includes('uttaranchal')) return true;
  if (s.includes('dadra') && (h.includes('dadra') || h.includes('daman'))) return true;
  return false;
}

const boundaryMemCache = new Map<string, DistrictBoundaryResult>();
const atlasMemCache = new Map<string, DistrictAtlasResult>();
let pinCoordsMemCache: Record<string, { lat: number; lng: number; source: 'NOMINATIM_PIN' | 'OPEN_METEO' }> | null = null;

function getPinCoordsFile(cacheDir: string): string {
  return path.resolve(cacheDir, 'pin_coords_cache.json');
}

function loadPinCoordsCache(cacheDir: string): Record<string, { lat: number; lng: number; source: 'NOMINATIM_PIN' | 'OPEN_METEO' }> {
  if (pinCoordsMemCache) return pinCoordsMemCache;
  const filePath = getPinCoordsFile(cacheDir);
  try {
    if (fs.existsSync(filePath)) {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      if (raw && typeof raw === 'object') {
        pinCoordsMemCache = raw;
        return pinCoordsMemCache!;
      }
    }
  } catch {
    // start fresh on corrupt cache
  }
  pinCoordsMemCache = {};
  return pinCoordsMemCache;
}

function savePinCoordsCache(cacheDir: string): void {
  if (!pinCoordsMemCache) return;
  try {
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(getPinCoordsFile(cacheDir), JSON.stringify(pinCoordsMemCache));
  } catch {
    // non-fatal disk cache write failure
  }
}

export async function fetchDistrictBoundaryGeoJson(opts: {
  state?: string;
  district: string;
  cacheDir: string;
}): Promise<DistrictBoundaryResult | null> {
  const districtClean = opts.district.replace(/\([^)]*\)/g, '').trim();
  const stateClean = (opts.state || '').trim();
  if (!districtClean) return null;

  const cacheKey = `${slugKey(stateClean || 'india')}__${slugKey(districtClean)}`;
  if (boundaryMemCache.has(cacheKey)) {
    return boundaryMemCache.get(cacheKey)!;
  }

  const boundaryDir = path.resolve(opts.cacheDir, 'boundaries');
  const diskFile = path.resolve(boundaryDir, `${cacheKey}.json`);
  try {
    if (fs.existsSync(diskFile)) {
      const parsed = JSON.parse(fs.readFileSync(diskFile, 'utf-8')) as DistrictBoundaryResult;
      if (parsed?.geojson?.features?.length) {
        boundaryMemCache.set(cacheKey, parsed);
        return parsed;
      }
    }
  } catch {
    // ignore corrupt disk cache
  }

  const queries = Array.from(
    new Set(
      [
        stateClean ? `${districtClean} district, ${stateClean}, India` : `${districtClean} district, India`,
        stateClean ? `${districtClean}, ${stateClean}, India` : `${districtClean}, India`,
        stateClean ? `${districtClean} Municipal Corporation, ${stateClean}, India` : '',
        `${districtClean} taluka, ${stateClean || 'India'}`,
      ].filter(Boolean)
    )
  );

  let fallbackCandidate: {
    label: string;
    bbox: GeoBoundsBox;
    center: { lat: number; lng: number };
  } | null = null;

  for (const q of queries) {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=geojson&polygon_geojson=1&polygon_threshold=0.004&countrycodes=in&limit=4&q=${encodeURIComponent(q)}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const resp = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'MediLocator-AllIndia/2.1 (contact@medilocator.in)',
          Accept: 'application/json',
        },
      });
      clearTimeout(timer);
      if (!resp.ok) continue;

      const data = (await resp.json()) as {
        features?: Array<{
          bbox?: [number, number, number, number];
          geometry?: { type: string; coordinates: any };
          properties?: {
            display_name?: string;
            name?: string;
            addresstype?: string;
            category?: string;
            type?: string;
          };
        }>;
      };

      const features = data.features || [];
      // Prefer administrative polygon/multipolygon matching state
      const polyMatch = features.find((f) => {
        const gType = f.geometry?.type;
        if (gType !== 'Polygon' && gType !== 'MultiPolygon') return false;
        const disp = f.properties?.display_name || '';
        return stateMatchesName(disp, stateClean);
      }) || features.find((f) => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon');

      if (polyMatch?.geometry && (polyMatch.geometry.type === 'Polygon' || polyMatch.geometry.type === 'MultiPolygon')) {
        const bboxArr = polyMatch.bbox;
        const bbox: GeoBoundsBox =
          bboxArr && bboxArr.length === 4
            ? { west: bboxArr[0], south: bboxArr[1], east: bboxArr[2], north: bboxArr[3] }
            : extractBboxFromGeometry(polyMatch.geometry) || { south: 20, west: 70, north: 24, east: 75 };

        const center = {
          lat: (bbox.south + bbox.north) / 2,
          lng: (bbox.west + bbox.east) / 2,
        };

        if (isInIndia(center.lat, center.lng)) {
          const result: DistrictBoundaryResult = {
            district: districtClean,
            state: stateClean || 'India',
            label: polyMatch.properties?.display_name || `${districtClean}, ${stateClean}`,
            source: 'OSM_POLYGON',
            center,
            bbox,
            geojson: {
              type: 'FeatureCollection',
              features: [
                {
                  type: 'Feature',
                  properties: {
                    name: polyMatch.properties?.name || districtClean,
                    state: stateClean,
                    addresstype: polyMatch.properties?.addresstype || 'district',
                  },
                  geometry: {
                    type: polyMatch.geometry.type,
                    coordinates: polyMatch.geometry.coordinates,
                  },
                },
              ],
            },
          };

          boundaryMemCache.set(cacheKey, result);
          try {
            fs.mkdirSync(boundaryDir, { recursive: true });
            fs.writeFileSync(diskFile, JSON.stringify(result));
          } catch {
            // non-fatal
          }
          return result;
        }
      }

      // Capture bbox candidate in case no polygon exists for this query
      if (!fallbackCandidate) {
        const first = features.find((f) => stateMatchesName(f.properties?.display_name || '', stateClean)) || features[0];
        if (first?.bbox && first.bbox.length === 4) {
          const [west, south, east, north] = first.bbox;
          const center = { lat: (south + north) / 2, lng: (west + east) / 2 };
          if (isInIndia(center.lat, center.lng)) {
            fallbackCandidate = {
              label: first.properties?.display_name || `${districtClean}, ${stateClean}`,
              bbox: { south, west, north, east },
              center,
            };
          }
        } else if (first?.geometry?.type === 'Point' && Array.isArray(first.geometry.coordinates)) {
          const [lng, lat] = first.geometry.coordinates;
          if (isInIndia(lat, lng)) {
            fallbackCandidate = {
              label: first.properties?.display_name || `${districtClean}, ${stateClean}`,
              bbox: {
                south: lat - 0.22,
                north: lat + 0.22,
                west: lng - 0.24,
                east: lng + 0.24,
              },
              center: { lat, lng },
            };
          }
        }
      }
    } catch {
      // try next query
    }
  }

  if (fallbackCandidate) {
    const { south, west, north, east } = fallbackCandidate.bbox;
    const padLat = Math.max(0.08, north - south);
    const padLng = Math.max(0.08, east - west);
    const s = fallbackCandidate.center.lat - padLat / 2;
    const n = fallbackCandidate.center.lat + padLat / 2;
    const w = fallbackCandidate.center.lng - padLng / 2;
    const e = fallbackCandidate.center.lng + padLng / 2;

    const fallbackResult: DistrictBoundaryResult = {
      district: districtClean,
      state: stateClean || 'India',
      label: fallbackCandidate.label,
      source: 'BBOX_FALLBACK',
      center: fallbackCandidate.center,
      bbox: { south: s, west: w, north: n, east: e },
      geojson: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {
              name: districtClean,
              state: stateClean,
              addresstype: 'bbox_approx',
            },
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [w, s],
                  [e, s],
                  [e, n],
                  [w, n],
                  [w, s],
                ],
              ],
            },
          },
        ],
      },
    };
    boundaryMemCache.set(cacheKey, fallbackResult);
    return fallbackResult;
  }

  return null;
}

interface IndiaPostOfficeRaw {
  Name: string;
  BranchType?: string;
  DeliveryStatus?: string;
  District?: string;
  Block?: string;
  State?: string;
  Pincode?: string;
}

async function fetchIndiaPostOfficesForPincode(
  pincode: string,
  cacheDir: string
): Promise<IndiaPostOfficeRaw[] | null> {
  const cleanPin = pincode.trim();
  if (!/^\d{6}$/.test(cleanPin)) return null;

  const pinDir = path.resolve(cacheDir, 'pin_postoffices');
  const pinFile = path.resolve(pinDir, `${cleanPin}.json`);
  try {
    if (fs.existsSync(pinFile)) {
      const parsed = JSON.parse(fs.readFileSync(pinFile, 'utf-8')) as IndiaPostOfficeRaw[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore corrupt pin file
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3200);
    const resp = await fetch(`https://api.postalpincode.in/pincode/${cleanPin}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const json = (await resp.json()) as Array<{
      Status?: string;
      PostOffice?: IndiaPostOfficeRaw[];
    }>;
    const offices = json?.[0]?.PostOffice;
    if (Array.isArray(offices) && offices.length > 0) {
      try {
        fs.mkdirSync(pinDir, { recursive: true });
        fs.writeFileSync(pinFile, JSON.stringify(offices));
      } catch {
        // non-fatal
      }
      return offices;
    }
  } catch {
    // ignore network timeout
  }
  return null;
}

async function geocodeTownOpenMeteo(
  name: string,
  state: string,
  bbox?: GeoBoundsBox
): Promise<{ lat: number; lng: number } | null> {
  const cleanName = name.replace(/\([^)]*\)/g, '').trim();
  if (!cleanName || cleanName.length < 2) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cleanName)}&countryCode=IN&count=5&format=json`;
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const json = (await resp.json()) as {
      results?: Array<{
        latitude?: number;
        longitude?: number;
        admin1?: string;
        admin2?: string;
      }>;
    };
    const rows = json.results || [];
    const hit =
      rows.find(
        (r) =>
          typeof r.latitude === 'number' &&
          typeof r.longitude === 'number' &&
          stateMatchesName(r.admin1 || '', state) &&
          isNearBbox(r.latitude, r.longitude, bbox, 0.5)
      ) ||
      rows.find(
        (r) =>
          typeof r.latitude === 'number' &&
          typeof r.longitude === 'number' &&
          isNearBbox(r.latitude, r.longitude, bbox, 0.45)
      );
    if (hit && typeof hit.latitude === 'number' && typeof hit.longitude === 'number') {
      return { lat: hit.latitude, lng: hit.longitude };
    }
  } catch {
    // ignore Open-Meteo error
  }
  return null;
}

async function geocodePincodeNominatim(
  pincode: string,
  bbox?: GeoBoundsBox
): Promise<{ lat: number; lng: number } | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const url = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=in&postalcode=${encodeURIComponent(pincode)}&limit=2`;
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'MediLocator-AllIndia/2.1 (contact@medilocator.in)',
        Accept: 'application/json',
      },
    });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const rows = (await resp.json()) as Array<{ lat?: string; lon?: string }>;
    for (const r of rows || []) {
      const lat = Number(r.lat);
      const lng = Number(r.lon);
      if (isNearBbox(lat, lng, bbox, 0.7)) {
        return { lat, lng };
      }
    }
  } catch {
    // ignore
  }
  return null;
}

async function runPool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

function normalizeTalukaLabel(rawBlock: string | undefined, fallbackTaluka: string): string {
  const b = (rawBlock || '').trim();
  if (!b || b.toUpperCase() === 'NA' || b === '-' || b.toLowerCase() === 'unknown') {
    return fallbackTaluka.trim();
  }
  const low = b.toLowerCase();
  if (low === 'anklesvar') return 'Ankleshwar';
  if (low === 'bahruch') return 'Bharuch';
  if (low === 'mahesana') return 'Mehsana';
  if (low === 'choryasi') return 'Chorasi';
  if (low === 'mawal') return 'Maval';
  return b;
}

export async function buildDistrictAtlas(opts: {
  state: string;
  district: string;
  cacheDir: string;
  bbox?: GeoBoundsBox;
}): Promise<DistrictAtlasResult> {
  const stateClean = opts.state.trim();
  const districtClean = opts.district.trim();
  const cacheKey = `${slugKey(stateClean || 'india')}__${slugKey(districtClean)}`;

  if (atlasMemCache.has(cacheKey)) {
    return atlasMemCache.get(cacheKey)!;
  }

  const atlasDir = path.resolve(opts.cacheDir, 'atlas');
  const atlasFile = path.resolve(atlasDir, `${cacheKey}.json`);
  try {
    if (fs.existsSync(atlasFile)) {
      const cached = JSON.parse(fs.readFileSync(atlasFile, 'utf-8')) as DistrictAtlasResult;
      if (cached && Array.isArray(cached.pincodes) && cached.pincodes.length > 0) {
        // Hydrate any newly cached PIN coordinates from disk
        const pinCoords = loadPinCoordsCache(opts.cacheDir);
        for (const p of cached.pincodes) {
          if (!p.center && pinCoords[p.pincode]) {
            p.center = { lat: pinCoords[p.pincode].lat, lng: pinCoords[p.pincode].lng };
            p.coordSource = pinCoords[p.pincode].source;
          }
        }
        atlasMemCache.set(cacheKey, cached);
        return cached;
      }
    }
  } catch {
    // rebuild on corrupt cache
  }

  const basePins = await searchAllIndiaPincodes({
    state: stateClean,
    district: districtClean,
    limit: 3000,
  });

  const pinItems = basePins.items;
  // Enrich up to 55 PINs in fast pooled calls; if district has >55 PINs, still preserve all base PIN entries cleanly
  const toEnrich = pinItems.slice(0, 55);
  const enrichedMap = new Map<string, IndiaPostOfficeRaw[]>();
  let enrichedCount = 0;

  await runPool(toEnrich, 6, async (entry) => {
    const offices = await fetchIndiaPostOfficesForPincode(entry.pincode, opts.cacheDir);
    if (offices && offices.length > 0) {
      enrichedMap.set(entry.pincode, offices);
      enrichedCount += 1;
    }
  });

  const pinCoords = loadPinCoordsCache(opts.cacheDir);
  let coordsUpdated = false;

  // Resolve Taluka coordinates first using Open-Meteo (fast, 0 Google quota)
  const rawTalukaNames = new Set<string>();
  const pincodeEntries: AtlasPincodeEntry[] = pinItems.map((item) => {
    const offices = enrichedMap.get(item.pincode);
    if (offices && offices.length > 0) {
      const firstRealBlock = offices.find((o) => o.Block && o.Block.toUpperCase() !== 'NA')?.Block;
      const talukaName = normalizeTalukaLabel(firstRealBlock, item.taluka || districtClean);
      rawTalukaNames.add(talukaName);

      const villages: AtlasVillageItem[] = offices.map((o) => ({
        name: (o.Name || '').replace(/\s+(B\.O|S\.O|H\.O|G\.P\.O\.?)$/i, '').trim() || o.Name,
        branchType: o.BranchType || 'Post Office',
        pincode: item.pincode,
        taluka: normalizeTalukaLabel(o.Block, talukaName),
        deliveryStatus: o.DeliveryStatus || 'Delivery',
      }));

      const areas = Array.from(new Set([...item.areas, ...villages.map((v) => v.name)])).filter(Boolean);
      const cachedCoord = pinCoords[item.pincode];
      return {
        pincode: item.pincode,
        taluka: talukaName,
        officeCount: villages.length,
        areas,
        villages,
        ...(cachedCoord ? { center: { lat: cachedCoord.lat, lng: cachedCoord.lng }, coordSource: cachedCoord.source } : {}),
      };
    }

    const fallbackTaluka = normalizeTalukaLabel(item.taluka, districtClean);
    rawTalukaNames.add(fallbackTaluka);
    const villages: AtlasVillageItem[] = item.areas.map((a) => ({
      name: a,
      branchType: 'Post Office',
      pincode: item.pincode,
      taluka: fallbackTaluka,
      deliveryStatus: 'Delivery',
    }));
    const cachedCoord = pinCoords[item.pincode];
    return {
      pincode: item.pincode,
      taluka: fallbackTaluka,
      officeCount: Math.max(1, villages.length),
      areas: item.areas,
      villages,
      ...(cachedCoord ? { center: { lat: cachedCoord.lat, lng: cachedCoord.lng }, coordSource: cachedCoord.source } : {}),
    };
  });

  // Geocode uncached Taluka & primary PIN centroids via Open-Meteo (fast 5-concurrent)
  const talukaCoordMap = new Map<string, { lat: number; lng: number }>();
  await runPool(Array.from(rawTalukaNames), 5, async (tName) => {
    const hit = await geocodeTownOpenMeteo(tName, stateClean, opts.bbox);
    if (hit) talukaCoordMap.set(tName.toLowerCase(), hit);
  });

  // Resolve up to 45 uncached PINs via Open-Meteo (trying up to 3 area/village candidates) + up to 12 via Nominatim postalcode
  const uncachedPins = pincodeEntries.filter((p) => !p.center);
  await runPool(uncachedPins.slice(0, 45), 8, async (p) => {
    const candidates = Array.from(
      new Set([
        p.areas[0] || '',
        p.villages[0]?.name || '',
        p.villages[1]?.name || '',
        p.villages[2]?.name || '',
      ])
    )
      .map((s) => s.trim())
      .filter((s) => s.length >= 3)
      .slice(0, 3);

    for (const candidate of candidates) {
      const hit = await geocodeTownOpenMeteo(candidate, stateClean, opts.bbox);
      if (hit) {
        p.center = hit;
        p.coordSource = 'OPEN_METEO';
        pinCoords[p.pincode] = { lat: hit.lat, lng: hit.lng, source: 'OPEN_METEO' };
        coordsUpdated = true;
        break;
      }
    }
  });

  const stillUncachedPins = pincodeEntries.filter((p) => !p.center).slice(0, 12);
  for (const p of stillUncachedPins) {
    const hit = await geocodePincodeNominatim(p.pincode, opts.bbox);
    if (hit) {
      p.center = hit;
      p.coordSource = 'NOMINATIM_PIN';
      pinCoords[p.pincode] = { lat: hit.lat, lng: hit.lng, source: 'NOMINATIM_PIN' };
      coordsUpdated = true;
    }
  }

  if (coordsUpdated) {
    savePinCoordsCache(opts.cacheDir);
  }

  // Group clean Taluka Summaries
  const talukaGroup = new Map<
    string,
    {
      taluka: string;
      pincodes: Set<string>;
      villages: Set<string>;
      center?: { lat: number; lng: number };
    }
  >();

  for (const entry of pincodeEntries) {
    const key = entry.taluka.toLowerCase();
    let bucket = talukaGroup.get(key);
    if (!bucket) {
      bucket = {
        taluka: entry.taluka,
        pincodes: new Set(),
        villages: new Set(),
        center: talukaCoordMap.get(key) || entry.center,
      };
      talukaGroup.set(key, bucket);
    }
    bucket.pincodes.add(entry.pincode);
    for (const v of entry.villages) {
      if (v.name) bucket.villages.add(v.name);
    }
    if (!bucket.center && entry.center) {
      bucket.center = entry.center;
    }
  }

  const talukas: AtlasTalukaSummary[] = Array.from(talukaGroup.values())
    .map((g) => ({
      taluka: g.taluka,
      pincodeCount: g.pincodes.size,
      villageCount: g.villages.size,
      pincodes: Array.from(g.pincodes).sort(),
      villages: Array.from(g.villages).sort((a, b) => a.localeCompare(b)),
      ...(g.center ? { center: g.center } : {}),
    }))
    .sort((a, b) => a.taluka.localeCompare(b.taluka));

  const allVillageNames = new Set<string>();
  for (const p of pincodeEntries) {
    for (const v of p.villages) allVillageNames.add(`${p.pincode}:${v.name.toLowerCase()}`);
  }

  const result: DistrictAtlasResult = {
    state: stateClean,
    district: districtClean,
    totalPincodes: pincodeEntries.length,
    totalTalukas: talukas.length,
    totalVillages: allVillageNames.size,
    enrichedPincodes: enrichedCount,
    pincodes: pincodeEntries,
    talukas,
  };

  atlasMemCache.set(cacheKey, result);
  try {
    fs.mkdirSync(atlasDir, { recursive: true });
    fs.writeFileSync(atlasFile, JSON.stringify(result));
  } catch {
    // non-fatal
  }
  return result;
}

export async function resolvePincodeBatchCoords(opts: {
  pins: Array<{ pincode: string; placeName?: string }>;
  state: string;
  district: string;
  cacheDir: string;
  bbox?: GeoBoundsBox;
}): Promise<Record<string, { lat: number; lng: number; source: 'NOMINATIM_PIN' | 'OPEN_METEO' }>> {
  const pinCoords = loadPinCoordsCache(opts.cacheDir);
  const out: Record<string, { lat: number; lng: number; source: 'NOMINATIM_PIN' | 'OPEN_METEO' }> = {};
  const todo: Array<{ pincode: string; placeName?: string }> = [];

  for (const item of opts.pins.slice(0, 24)) {
    const cleanPin = item.pincode.trim();
    if (!/^\d{6}$/.test(cleanPin)) continue;
    if (pinCoords[cleanPin]) {
      out[cleanPin] = pinCoords[cleanPin];
    } else {
      todo.push({ pincode: cleanPin, placeName: item.placeName });
    }
  }

  let dirty = false;
  await runPool(todo, 4, async (item) => {
    let hit: { lat: number; lng: number } | null = null;
    let source: 'NOMINATIM_PIN' | 'OPEN_METEO' = 'NOMINATIM_PIN';

    if (item.placeName) {
      hit = await geocodeTownOpenMeteo(item.placeName, opts.state, opts.bbox);
      if (hit) source = 'OPEN_METEO';
    }
    if (!hit) {
      hit = await geocodePincodeNominatim(item.pincode, opts.bbox);
      source = 'NOMINATIM_PIN';
    }
    if (hit) {
      const val = { lat: hit.lat, lng: hit.lng, source };
      pinCoords[item.pincode] = val;
      out[item.pincode] = val;
      dirty = true;
    }
  });

  if (dirty) {
    savePinCoordsCache(opts.cacheDir);
    // Invalidate in-memory atlas cache entry so next request picks up new coordinates
    const cacheKey = `${slugKey(opts.state || 'india')}__${slugKey(opts.district)}`;
    atlasMemCache.delete(cacheKey);
  }

  return out;
}
