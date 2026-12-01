import { BusinessCategory, MedicalSource } from '../types';
import { getStateCenter } from '../data/indiaLocations';
import { getDistrictCenter } from '../data/indiaGeoHierarchy';
import { buildGoogleMapsDirectionsUrl, extractCoordsFromMapsUrlClient } from './geo';
import { matchIndianStateName, resolveIndianAreaZeroQuota } from './placesHelpers';

export interface ParsedImportRow {
  name: string;
  ownerName?: string;
  phone: string;
  whatsapp?: string;
  address: string;
  village?: string;
  taluka?: string;
  city: string;
  district: string;
  state: string;
  pincode?: string;
  lat: number;
  lng: number;
  mapsLink?: string;
  notes?: string;
  source?: MedicalSource;
  businessCategory?: BusinessCategory;
}

export function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

export function parseCategoryLabel(
  rawCat: string | undefined,
  fallback: BusinessCategory = 'RETAIL_MEDICAL'
): BusinessCategory {
  if (!rawCat) return fallback;
  const s = rawCat.trim().toLowerCase();
  if (!s) return fallback;
  if (s === 'pharma_wholesale' || s.includes('pharma wholesale') || s.includes('pharma agency')) {
    return 'PHARMA_WHOLESALE';
  }
  if (s === 'cosmetic_wholesale' || s.includes('cosmetic')) {
    return 'COSMETIC_WHOLESALE';
  }
  if (s === 'ayurvedic_wholesale' || s.includes('ayurved') || s.includes('herbal')) {
    return 'AYURVEDIC_WHOLESALE';
  }
  if (s === 'retail_medical' || s.includes('retail') || s.includes('medical store') || s.includes('pharmacy')) {
    return 'RETAIL_MEDICAL';
  }
  if (s.includes('wholesale') || s.includes('distributor') || s.includes('agency') || s.includes('stockist')) {
    return 'PHARMA_WHOLESALE';
  }
  return fallback;
}

function isIndiaFallbackCentroid(lat: number, lng: number): boolean {
  return (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    (lat === 0 && lng === 0) ||
    (Math.abs(lat - 22.5937) < 0.0005 && Math.abs(lng - 78.9629) < 0.0005)
  );
}

function isGoogleMapsDomain(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim());
    const h = u.hostname.toLowerCase();
    return (
      h === 'maps.app.goo.gl' ||
      h === 'goo.gl' ||
      h === 'g.page' ||
      h.endsWith('.google.com') ||
      h === 'google.com' ||
      h.endsWith('.google.co.in') ||
      h === 'google.co.in'
    );
  } catch {
    return false;
  }
}

export async function parseAndResolveImportFile(
  file: File,
  opts: {
    defaultCategory?: BusinessCategory;
    idToken?: string;
    onProgress?: (message: string) => void;
  }
): Promise<{
  rows: ParsedImportRow[];
  isJson: boolean;
  resolvedFromLinks: number;
  resolvedFromArea: number;
}> {
  const defaultCategory = opts.defaultCategory || 'RETAIL_MEDICAL';
  const rawText = (await file.text()).replace(/^\uFEFF/, '');
  const isJson = file.name.toLowerCase().endsWith('.json');

  type DraftRow = ParsedImportRow & { needsGeo: boolean };
  const drafts: DraftRow[] = [];

  if (isJson) {
    const parsed = JSON.parse(rawText);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.medicals) ? parsed.medicals : [];
    for (const r of arr) {
      if (!r || typeof r.name !== 'string' || !r.name.trim()) continue;
      const numLat = Number(r.lat);
      const numLng = Number(r.lng);
      const hasValidCoords =
        Number.isFinite(numLat) &&
        Number.isFinite(numLng) &&
        !isIndiaFallbackCentroid(numLat, numLng);

      drafts.push({
        name: String(r.name).trim(),
        ownerName: r.ownerName ? String(r.ownerName).trim() : '',
        phone: String(r.phone || '').trim() || 'Not listed',
        whatsapp: r.whatsapp ? String(r.whatsapp).trim() : '',
        address: String(r.address || `${r.city || ''}, ${r.state || 'India'}`).trim(),
        village: r.village ? String(r.village).trim() : '',
        taluka: r.taluka ? String(r.taluka).trim() : '',
        district: String(r.district || r.city || 'District').trim(),
        city: String(r.city || r.district || 'City').trim(),
        state: String(r.state || 'India').trim(),
        pincode: r.pincode ? String(r.pincode).trim() : '',
        lat: hasValidCoords ? numLat : 22.5937,
        lng: hasValidCoords ? numLng : 78.9629,
        mapsLink: r.mapsLink ? String(r.mapsLink).trim() : '',
        notes: r.notes ? String(r.notes).trim() : '',
        source: 'IMPORT',
        businessCategory: parseCategoryLabel(r.businessCategory || r.category, defaultCategory),
        needsGeo: !hasValidCoords,
      });
    }
  } else {
    const lines = rawText.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      throw new Error('Excel/CSV file must include a header row and at least one store row.');
    }

    const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase().trim());
    const idx = (keys: string[]) => headers.findIndex((h) => keys.some((k) => h === k || h.includes(k)));

    const iName = idx(['name', 'store', 'agency', 'medical']);
    const iCat = idx(['category', 'type', 'business']);
    const iOwner = idx(['owner', 'contact person']);
    const iPhone = idx(['phone', 'mobile', 'tel', 'contact']);
    const iWa = idx(['whatsapp', 'wa']);
    const iAddr = idx(['address', 'location']);
    const iVillage = idx(['village', 'gam']);
    const iTaluka = idx(['taluka', 'tehsil', 'block']);
    const iCity = idx(['city', 'town']);
    const iDist = idx(['district', 'jilla']);
    const iState = idx(['state', 'rajya']);
    const iPin = idx(['pin', 'postal', 'zip']);
    const iLat = idx(['latitude', 'lat']);
    const iLng = idx(['longitude', 'lng', 'lon']);
    const iLink = idx(['google maps link', 'maps link', 'mapslink', 'map link', 'maps url', 'google map', 'url', 'link']);
    const iNotes = idx(['note', 'remark']);

    if (iName < 0) {
      throw new Error('CSV headers must include at least a "Name" column.');
    }

    for (const line of lines.slice(1)) {
      const cols = parseCsvLine(line);
      const nameVal = (cols[iName] || '').trim();
      if (!nameVal) continue;

      const phoneVal = (iPhone >= 0 ? cols[iPhone] : '').trim() || 'Not listed';
      const cityVal = (iCity >= 0 ? cols[iCity] : '').trim() || '';
      const distVal = (iDist >= 0 ? cols[iDist] : '').trim() || cityVal || 'District';
      const stateRaw = (iState >= 0 ? cols[iState] : '').trim() || 'India';
      const stateVal = matchIndianStateName(stateRaw) || stateRaw;
      const pinRaw = (iPin >= 0 ? cols[iPin] : '').trim();
      const pinClean = pinRaw.match(/\b[1-9]\d{5}\b/)?.[0] || pinRaw;
      const mapsLinkVal = iLink >= 0 ? (cols[iLink] || '').trim() : '';

      const rawLat = iLat >= 0 ? parseFloat(cols[iLat]) : NaN;
      const rawLng = iLng >= 0 ? parseFloat(cols[iLng]) : NaN;
      const hasValidCoords =
        Number.isFinite(rawLat) &&
        Number.isFinite(rawLng) &&
        !isIndiaFallbackCentroid(rawLat, rawLng);

      const addressVal =
        (iAddr >= 0 ? cols[iAddr] : '').trim() ||
        [cityVal || distVal, stateVal, pinClean].filter(Boolean).join(', ');

      drafts.push({
        name: nameVal,
        ownerName: iOwner >= 0 ? (cols[iOwner] || '').trim() : '',
        phone: phoneVal,
        whatsapp: iWa >= 0 ? (cols[iWa] || '').trim() : '',
        address: addressVal || 'India',
        village: iVillage >= 0 ? (cols[iVillage] || '').trim() : '',
        taluka: iTaluka >= 0 ? (cols[iTaluka] || '').trim() : '',
        city: cityVal || distVal || 'City',
        district: distVal,
        state: stateVal,
        pincode: pinClean,
        lat: hasValidCoords ? rawLat : 22.5937,
        lng: hasValidCoords ? rawLng : 78.9629,
        mapsLink: mapsLinkVal,
        notes: iNotes >= 0 ? (cols[iNotes] || '').trim() : '',
        source: mapsLinkVal ? 'MAPS_LINK' : 'IMPORT',
        businessCategory: parseCategoryLabel(iCat >= 0 ? cols[iCat] : undefined, defaultCategory),
        needsGeo: !hasValidCoords,
      });
    }
  }

  if (drafts.length === 0) {
    throw new Error('No valid medical store or wholesale agency rows found in the uploaded file.');
  }

  let resolvedFromLinks = 0;
  let resolvedFromArea = 0;
  const linkCache = new Map<string, { lat: number; lng: number } | null>();
  const areaCache = new Map<string, { lat: number; lng: number } | null>();

  const rowsNeedingGeo = drafts.filter((d) => d.needsGeo);
  if (rowsNeedingGeo.length > 0) {
    opts.onProgress?.(`Resolving map pins from Google Maps links & PIN codes (${rowsNeedingGeo.length} rows)…`);
  }

  let processedGeo = 0;
  for (const row of drafts) {
    if (!row.needsGeo) {
      if (!row.mapsLink) {
        row.mapsLink = buildGoogleMapsDirectionsUrl(row.lat, row.lng, undefined, row.name);
      }
      continue;
    }

    processedGeo++;
    if (rowsNeedingGeo.length >= 5 && processedGeo % 5 === 0) {
      opts.onProgress?.(`Resolving map markers (${processedGeo}/${rowsNeedingGeo.length})…`);
    }

    let placed = false;

    // 1. Try direct client-side extraction from Google Maps Link
    if (row.mapsLink) {
      const clientParsed = extractCoordsFromMapsUrlClient(row.mapsLink);
      if (clientParsed.lat !== null && clientParsed.lng !== null) {
        row.lat = clientParsed.lat;
        row.lng = clientParsed.lng;
        resolvedFromLinks++;
        placed = true;
      } else if (opts.idToken && isGoogleMapsDomain(row.mapsLink)) {
        // 2. Try server-side short link expansion (/api/maps/resolve-link)
        const cached = linkCache.get(row.mapsLink);
        if (cached !== undefined) {
          if (cached) {
            row.lat = cached.lat;
            row.lng = cached.lng;
            resolvedFromLinks++;
            placed = true;
          }
        } else {
          try {
            const resp = await fetch('/api/maps/resolve-link', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${opts.idToken}`,
              },
              body: JSON.stringify({ url: row.mapsLink }),
            });
            if (resp.ok) {
              const data = (await resp.json()) as { lat?: number | null; lng?: number | null; placeName?: string | null };
              if (typeof data.lat === 'number' && typeof data.lng === 'number' && Number.isFinite(data.lat) && Number.isFinite(data.lng)) {
                linkCache.set(row.mapsLink, { lat: data.lat, lng: data.lng });
                row.lat = data.lat;
                row.lng = data.lng;
                resolvedFromLinks++;
                placed = true;
              } else {
                linkCache.set(row.mapsLink, null);
              }
            } else {
              linkCache.set(row.mapsLink, null);
            }
          } catch {
            linkCache.set(row.mapsLink, null);
          }
        }
      }
    }

    // 3. Fallback to Zero-Quota Area / PIN Code / District / State Resolution
    if (!placed) {
      const areaQuery =
        (row.pincode && /^\d{6}$/.test(row.pincode) ? row.pincode : '') ||
        [row.city !== 'City' ? row.city : '', row.district !== 'District' ? row.district : '', row.state !== 'India' ? row.state : '']
          .filter(Boolean)
          .join(', ');

      if (areaQuery) {
        const cacheKey = areaQuery.toLowerCase();
        const cachedArea = areaCache.get(cacheKey);
        if (cachedArea !== undefined) {
          if (cachedArea) {
            row.lat = cachedArea.lat;
            row.lng = cachedArea.lng;
            resolvedFromArea++;
            placed = true;
          }
        } else {
          const resolved = await resolveIndianAreaZeroQuota(areaQuery, opts.idToken);
          if (resolved?.center) {
            areaCache.set(cacheKey, resolved.center);
            row.lat = resolved.center.lat;
            row.lng = resolved.center.lng;
            resolvedFromArea++;
            placed = true;
          } else {
            areaCache.set(cacheKey, null);
          }
        }
      }
    }

    // 4. Local District/State center final fallback (never leave at generic center if state/district known)
    if (!placed) {
      if (row.state && row.state !== 'India' && row.district && row.district !== 'District') {
        const dc = getDistrictCenter(row.state, row.district);
        row.lat = dc.lat;
        row.lng = dc.lng;
        resolvedFromArea++;
      } else if (row.state && row.state !== 'India') {
        const sc = getStateCenter(row.state);
        row.lat = sc.lat;
        row.lng = sc.lng;
        resolvedFromArea++;
      }
    }

    if (!row.mapsLink) {
      row.mapsLink = buildGoogleMapsDirectionsUrl(row.lat, row.lng, undefined, row.name);
    }
  }

  const finalRows: ParsedImportRow[] = drafts.map(({ needsGeo: _n, ...rest }) => rest);
  return {
    rows: finalRows,
    isJson,
    resolvedFromLinks,
    resolvedFromArea,
  };
}
