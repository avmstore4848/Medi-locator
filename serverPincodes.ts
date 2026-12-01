import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const rawPincodeDb = require('india-pincode-search/db/pincode_db.json') as RawPinRow[];

interface RawPinRow {
  state: string;
  city: string; // In this dataset, `city` holds the District name
  district: string; // In this dataset, `district` holds the Taluka / Sub-district
  village: string;
  office: string;
  pincode: string;
}

export interface AggregatedPincodeEntry {
  pincode: string;
  state: string;
  district: string;
  taluka: string;
  areas: string[];
}

function cleanToken(s: string): string {
  return s
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+(district|dist|city|rural|urban|north|south|east|west|central|mahanagar|metropolitan)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function toTitleCase(s: string): string {
  return s
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function normalizeStateKey(rawState: string): string {
  const k = rawState
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (k === 'chattisgarh' || k === 'chhattisgarh') return 'chhattisgarh';
  if (k === 'pondicherry' || k === 'puducherry') return 'puducherry';
  if (k === 'dadra and nagar haveli' || k === 'daman and diu' || k === 'dadra and nagar haveli and daman and diu') {
    return 'dadra and nagar haveli and daman and diu';
  }
  if (k === 'orissa' || k === 'odisha') return 'odisha';
  if (k === 'uttaranchal' || k === 'uttarakhand') return 'uttarakhand';
  if (k === 'nct of delhi' || k === 'delhi') return 'delhi';
  return k;
}

const DISTRICT_ALIASES: Record<string, string[]> = {
  ahmedabad: ['ahmadabad'],
  ahilyanagar: ['ahmednagar', 'ahmed nagar'],
  ahmednagar: ['ahmed nagar', 'ahilyanagar'],
  chhatrapati_sambhajinagar: ['aurangabad'],
  'chhatrapati sambhajinagar': ['aurangabad'],
  dharashiv: ['osmanabad'],
  osmanabad: ['dharashiv'],
  prayagraj: ['allahabad'],
  ayodhya: ['faizabad'],
  gurugram: ['gurgaon'],
  nuh: ['mewat'],
  'bengaluru urban': ['bangalore', 'bengaluru'],
  'bengaluru rural': ['bangalore rural', 'bangalore', 'bengaluru'],
  belagavi: ['belgaum'],
  ballari: ['bellary'],
  kalaburagi: ['gulbarga'],
  vijayapura: ['bijapur'],
  shivamogga: ['shimoga'],
  mysuru: ['mysore'],
  tumakuru: ['tumkur'],
  mangaluru: ['dakshina kannada', 'mangalore'],
  'dakshina kannada': ['mangalore'],
  'uttara kannada': ['karwar'],
  vadodara: ['baroda'],
  kutch: ['kachchh', 'bhuj'],
  mehsana: ['mahesana'],
  dahod: ['dohad'],
  banaskantha: ['banas kantha'],
  sabarkantha: ['sabar kantha'],
  panchmahal: ['panch mahals', 'panchmahals'],
  dang: ['the dangs', 'dangs'],
  'devbhoomi dwarka': ['khambhalia', 'dwarka', 'jamnagar', 'okhamandal', 'bhanvad', 'kalyanpur'],
  'gir somnath': ['veraval', 'kodinar', 'una', 'talala', 'junagadh'],
  botad: ['gadhada', 'barwala', 'ranpur', 'bhavnagar'],
  morbi: ['wankaner', 'halvad', 'tankara', 'rajkot'],
  aravalli: ['modasa', 'bayad', 'bhiloda', 'dhansura', 'malpur', 'meghraj'],
  mahisagar: ['lunawada', 'santrampur', 'balasinor', 'kadana'],
  'chhota udaipur': ['bodeli', 'jetpur pavi', 'kavant', 'naswadi', 'sankheda'],
  tapi: ['vyara', 'songadh', 'valod', 'uchchhal', 'nizar'],
  narmada: ['rajpipla', 'nandod', 'dediapada', 'sagbara'],
  narmadapuram: ['hoshangabad'],
  khandwa: ['east nimar'],
  khargone: ['west nimar'],
  kendujhar: ['keonjhar'],
  'ysr kadapa': ['cuddapah', 'kadapa'],
  'sri potti sriramulu nellore': ['nellore'],
  ananthapuramu: ['anantapur'],
  ntr: ['vijayawada', 'krishna'],
  'dr br ambedkar konaseema': ['amalapuram', 'east godavari'],
  'sas nagar': ['mohali', 'rupnagar', 'sahibzada ajit singh nagar'],
  rupnagar: ['ropar'],
  'shaheed bhagat singh nagar': ['nawanshahr', 'nawan shehar'],
  'sri muktsar sahib': ['muktsar'],
  kanchipuram: ['kancheepuram'],
  kanniyakumari: ['kanyakumari'],
  thoothukudi: ['tuticorin'],
  chengalpattu: ['kanchipuram', 'chengalpattu'],
  tiruppur: ['coimbatore', 'erode', 'tirupur'],
  'medchal malkajgiri': ['rangareddy', 'hyderabad', 'medchal'],
  rangareddy: ['ranga reddy', 'k v rangareddy'],
  hanumakonda: ['warangal'],
  'purba bardhaman': ['bardhaman', 'burdwan'],
  'paschim bardhaman': ['bardhaman', 'burdwan', 'asansol', 'durgapur'],
  'purba medinipur': ['east midnapore', 'medinipur', 'tamluk', 'haldia'],
  'paschim medinipur': ['west midnapore', 'medinipur', 'kharagpur'],
  alipurduar: ['jalpaiguri', 'alipurduar'],
  kalimpong: ['darjeeling', 'kalimpong'],
  palghar: ['thane', 'palghar', 'vasai', 'dahanu'],
  'mumbai city': ['mumbai', 'greater bombay'],
  'mumbai suburban': ['mumbai', 'andheri', 'borivali', 'kurla'],
  'new delhi': ['delhi', 'new delhi', 'central delhi'],
  'central delhi': ['delhi'],
  'east delhi': ['delhi'],
  'north delhi': ['delhi'],
  'south delhi': ['delhi'],
  'west delhi': ['delhi'],
  'north west delhi': ['delhi'],
  'south west delhi': ['delhi'],
  'north east delhi': ['delhi'],
  'south east delhi': ['delhi'],
  shahdara: ['delhi', 'east delhi'],
  anantnag: ['ananthnag'],
  bandipora: ['bandipur'],
  rajouri: ['rajauri'],
  leh: ['leh ladakh', 'leh'],
  'kamrup metropolitan': ['kamrup', 'guwahati'],
  'gautam buddha nagar': ['gautam budh nagar', 'noida'],
  'sant kabir nagar': ['sant kabir nagar', 'basti'],
  bhadohi: ['sant ravidas nagar', 'bhadohi'],
  hapur: ['ghaziabad', 'hapur'],
  shamli: ['muzaffarnagar', 'shamli'],
  amethi: ['sultanpur', 'raebareli', 'amethi'],
  sambhal: ['moradabad', 'budaun', 'sambhal'],
};

interface IndexedRow extends RawPinRow {
  normState: string;
  normDist: string;
  normTaluka: string;
  normVillage: string;
  normOffice: string;
}

const indexedRows: IndexedRow[] = [];
const byPincode = new Map<string, IndexedRow[]>();

for (const row of rawPincodeDb) {
  if (!row || !row.pincode) continue;
  let normState = normalizeStateKey(row.state || '');
  const normDist = cleanToken(row.city || '');
  // Re-map Leh & Kargil from Jammu & Kashmir to Ladakh so Ladakh districts appear directly
  if (normState === 'jammu and kashmir' && (normDist === 'leh' || normDist === 'kargil')) {
    normState = 'ladakh';
  }
  const item: IndexedRow = {
    ...row,
    normState,
    normDist,
    normTaluka: cleanToken(row.district || ''),
    normVillage: cleanToken(row.village || ''),
    normOffice: cleanToken(row.office || ''),
  };
  indexedRows.push(item);
  const existing = byPincode.get(row.pincode);
  if (existing) existing.push(item);
  else byPincode.set(row.pincode, [item]);
}

const livePinCache = new Map<string, AggregatedPincodeEntry[]>();

function aggregateRows(rows: IndexedRow[], preferredState?: string, preferredDistrict?: string): AggregatedPincodeEntry[] {
  const grouped = new Map<
    string,
    {
      pincode: string;
      state: string;
      district: string;
      taluka: string;
      areas: Set<string>;
    }
  >();

  for (const r of rows) {
    const cleanOffice = (r.office || '').replace(/\s+(S\.O|B\.O|H\.O|G\.P\.O\.?)$/i, '').trim();
    const areaName = [r.village, cleanOffice].find((x) => x && x.trim().length > 1) || '';
    const existing = grouped.get(r.pincode);
    if (!existing) {
      grouped.set(r.pincode, {
        pincode: r.pincode,
        state: preferredState || toTitleCase(r.state || ''),
        district: preferredDistrict || toTitleCase(r.city || ''),
        taluka: r.district ? toTitleCase(r.district) : toTitleCase(r.city || ''),
        areas: new Set(areaName ? [areaName] : []),
      });
    } else if (areaName && existing.areas.size < 8) {
      existing.areas.add(areaName);
    }
  }

  return Array.from(grouped.values())
    .map((entry) => ({
      pincode: entry.pincode,
      state: entry.state,
      district: entry.district,
      taluka: entry.taluka,
      areas: Array.from(entry.areas),
    }))
    .sort((a, b) => a.pincode.localeCompare(b.pincode));
}

function buildDistrictTokens(rawDistrict: string): string[] {
  const tokens = new Set<string>();
  const fullClean = cleanToken(rawDistrict);
  if (fullClean) tokens.add(fullClean);

  const rawLower = rawDistrict.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (rawLower) tokens.add(rawLower);

  // Extract parenthetical alternate name e.g. "Ahilyanagar (Ahmednagar)" -> "ahmednagar"
  const parenMatches = rawDistrict.match(/\(([^)]+)\)/g);
  if (parenMatches) {
    for (const pm of parenMatches) {
      const inner = cleanToken(pm.slice(1, -1));
      if (inner) tokens.add(inner);
    }
  }

  // Expand hyphenated / slashed names
  for (const part of rawDistrict.split(/[-/]/)) {
    const c = cleanToken(part);
    if (c && c.length >= 3) tokens.add(c);
  }

  // Expand alias dictionary
  for (const t of Array.from(tokens)) {
    const al = DISTRICT_ALIASES[t];
    if (al) {
      for (const a of al) tokens.add(a);
    }
  }

  return Array.from(tokens).filter((x) => x.length >= 2);
}

export async function searchAllIndiaPincodes(opts: {
  state?: string;
  district?: string;
  q?: string;
  limit?: number;
}): Promise<{ totalUniquePincodes: number; items: AggregatedPincodeEntry[]; source: 'LOCAL_DB' | 'INDIA_POST_LIVE' }> {
  const stateInput = (opts.state || '').trim();
  const districtInput = (opts.district || '').trim();
  const qInput = (opts.q || '').trim();
  const limit = Math.min(1000, Math.max(20, Number(opts.limit) || 400));

  // Direct 6-digit PIN lookup
  if (/^\d{6}$/.test(qInput)) {
    const localMatches = byPincode.get(qInput);
    if (localMatches && localMatches.length > 0) {
      const agg = aggregateRows(localMatches);
      return { totalUniquePincodes: agg.length, items: agg, source: 'LOCAL_DB' };
    }
    const cached = livePinCache.get(`pin:${qInput}`);
    if (cached) {
      return { totalUniquePincodes: cached.length, items: cached, source: 'INDIA_POST_LIVE' };
    }
    try {
      const resp = await fetch(`https://api.postalpincode.in/pincode/${qInput}`);
      const json = (await resp.json()) as Array<{
        Status?: string;
        PostOffice?: Array<{ Name: string; District: string; Block?: string; State: string; Pincode: string }>;
      }>;
      const offices = json?.[0]?.PostOffice || [];
      if (offices.length > 0) {
        const first = offices[0];
        const entry: AggregatedPincodeEntry = {
          pincode: qInput,
          state: first.State || stateInput || 'India',
          district: first.District || districtInput || '',
          taluka: first.Block && first.Block !== 'NA' ? first.Block : first.District || '',
          areas: Array.from(new Set(offices.map((o) => o.Name).filter(Boolean))).slice(0, 8),
        };
        livePinCache.set(`pin:${qInput}`, [entry]);
        return { totalUniquePincodes: 1, items: [entry], source: 'INDIA_POST_LIVE' };
      }
    } catch {
      // ignore live API timeout
    }
    return { totalUniquePincodes: 0, items: [], source: 'LOCAL_DB' };
  }

  const normTargetState = stateInput ? normalizeStateKey(stateInput) : '';
  const stateFiltered = normTargetState
    ? indexedRows.filter((r) => {
        if (r.normState === normTargetState) return true;
        // Telangana districts created before 2014 split appear under Andhra Pradesh in legacy PIN tables
        if (normTargetState === 'telangana' && r.normState === 'andhra pradesh') return true;
        return false;
      })
    : indexedRows;

  let scoped = stateFiltered;

  if (districtInput) {
    const distTokens = buildDistrictTokens(districtInput);
    // Pass 1: exact district (`city`) match
    let matched = stateFiltered.filter((r) =>
      distTokens.some((tok) => r.normDist === tok || r.normDist.replace(/\s+/g, '') === tok.replace(/\s+/g, ''))
    );

    // Pass 2: match sub-district / taluka / village / office (handles bifurcated new districts like Botad, Morbi, Palghar, Aravalli)
    if (matched.length === 0) {
      matched = stateFiltered.filter((r) =>
        distTokens.some(
          (tok) =>
            r.normDist.includes(tok) ||
            r.normTaluka === tok ||
            r.normTaluka.includes(tok) ||
            r.normVillage === tok ||
            r.normOffice.includes(tok)
        )
      );
    }

    // Pass 3: live India Post API fallback if still empty
    if (matched.length === 0) {
      const cacheKey = `dist:${normTargetState}:${cleanToken(districtInput)}`;
      const cached = livePinCache.get(cacheKey);
      if (cached) {
        return { totalUniquePincodes: cached.length, items: cached.slice(0, limit), source: 'INDIA_POST_LIVE' };
      }
      try {
        const queryTerm = districtInput.replace(/\([^)]*\)/g, '').trim();
        const resp = await fetch(`https://api.postalpincode.in/postoffice/${encodeURIComponent(queryTerm)}`);
        const json = (await resp.json()) as Array<{
          PostOffice?: Array<{ Name: string; District: string; Block?: string; State: string; Pincode: string }>;
        }>;
        const offices = (json?.[0]?.PostOffice || []).filter((o) => {
          if (!normTargetState) return true;
          return normalizeStateKey(o.State || '') === normTargetState;
        });
        if (offices.length > 0) {
          const fakeIndexed: IndexedRow[] = offices.map((o) => ({
            state: o.State,
            city: o.District,
            district: o.Block && o.Block !== 'NA' ? o.Block : o.District,
            village: o.Name,
            office: o.Name,
            pincode: o.Pincode,
            normState: normalizeStateKey(o.State),
            normDist: cleanToken(o.District),
            normTaluka: cleanToken(o.Block || o.District),
            normVillage: cleanToken(o.Name),
            normOffice: cleanToken(o.Name),
          }));
          const agg = aggregateRows(fakeIndexed, stateInput || undefined, districtInput || undefined);
          livePinCache.set(cacheKey, agg);
          return { totalUniquePincodes: agg.length, items: agg.slice(0, limit), source: 'INDIA_POST_LIVE' };
        }
      } catch {
        // ignore network failure
      }
    }

    scoped = matched;
  }

  let aggregated = aggregateRows(
    scoped,
    stateInput || undefined,
    districtInput || undefined
  );

  if (qInput) {
    const ql = qInput.toLowerCase();
    aggregated = aggregated.filter(
      (item) =>
        item.pincode.includes(ql) ||
        item.district.toLowerCase().includes(ql) ||
        item.taluka.toLowerCase().includes(ql) ||
        item.areas.some((a) => a.toLowerCase().includes(ql))
    );
  }

  return {
    totalUniquePincodes: aggregated.length,
    items: aggregated.slice(0, limit),
    source: 'LOCAL_DB',
  };
}

export async function lookupIndiaPlaceHint(query: string): Promise<{
  label: string;
  nominatimQuery: string;
  pincode?: string;
  district?: string;
  state?: string;
} | null> {
  const clean = query.trim();
  if (!clean) return null;

  if (/^\d{6}$/.test(clean)) {
    const res = await searchAllIndiaPincodes({ q: clean, limit: 1 });
    const match = res.items[0];
    if (match) {
      return {
        label: `${clean} (${match.district}, ${match.state})`,
        nominatimQuery: `${clean}, ${match.district}, ${match.state}, India`,
        pincode: clean,
        district: match.district,
        state: match.state,
      };
    }
    return {
      label: `PIN ${clean}, India`,
      nominatimQuery: `${clean}, India`,
      pincode: clean,
    };
  }

  const normQ = cleanToken(clean);
  if (!normQ) return null;
  const rowMatch = indexedRows.find(
    (r) =>
      r.normDist === normQ ||
      r.normTaluka === normQ ||
      r.normVillage === normQ ||
      r.normOffice === normQ
  );
  if (rowMatch) {
    const district = toTitleCase(rowMatch.city || '');
    const state = toTitleCase(rowMatch.state || '');
    const placeName = toTitleCase(rowMatch.village || rowMatch.district || rowMatch.city || clean);
    return {
      label: `${placeName}, ${district}, ${state}`,
      nominatimQuery: `${placeName}, ${district}, ${state}, India`,
      district,
      state,
    };
  }

  return {
    label: `${clean}, India`,
    nominatimQuery: `${clean}, India`,
  };
}
