import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { lookupIndiaPlaceHint, searchAllIndiaPincodes } from './serverPincodes.ts';
import {
  buildDistrictAtlas,
  fetchDistrictBoundaryGeoJson,
  resolvePincodeBatchCoords,
} from './serverDistrictAtlas.ts';
import { scanOpenStreetMapStores, type ScanCategory } from './serverOsmScanner.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveWritableDataDir(): string {
  // On Vercel/read-only serverless filesystems, prefer /tmp immediately
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  if (!isServerless) {
    const preferred = path.resolve(__dirname, '.data');
    try {
      fs.mkdirSync(path.resolve(preferred, 'backups'), { recursive: true });
      return preferred;
    } catch {
      // fall through to os.tmpdir()
    }
  }
  const fallback = path.resolve(os.tmpdir(), 'medilocator-data');
  fs.mkdirSync(path.resolve(fallback, 'backups'), { recursive: true });
  return fallback;
}

const DATA_DIR = resolveWritableDataDir();
const BACKUPS_DIR = path.resolve(DATA_DIR, 'backups');
const SUPER_ADMIN_CLAIM_FILE = path.resolve(DATA_DIR, 'super_admin_claim.json');
const SESSION_SECRET = process.env.SUPER_ADMIN_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

function resolveFirebaseProjectId(): string {
  const candidateConfigPaths = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(__dirname, 'firebase-applet-config.json'),
    path.resolve(__dirname, '..', 'firebase-applet-config.json'),
  ];
  for (const cfgPath of candidateConfigPaths) {
    try {
      if (fs.existsSync(cfgPath)) {
        const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as { projectId?: string };
        if (raw.projectId) return raw.projectId;
      }
    } catch {
      // continue checking fallbacks
    }
  }
  return process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '';
}

const firebaseProjectId = resolveFirebaseProjectId();
if (firebaseProjectId && firebaseProjectId !== 'remixed-project-id') {
  if (!getApps().length) {
    initializeApp({ projectId: firebaseProjectId });
  } else {
    getApp();
  }
}

export interface AuthenticatedRequest extends Request {
  user?: DecodedIdToken;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const ALLOWED_MAPS_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'maps.google.com',
  'www.google.com',
  'google.com',
  'maps.google.co.in',
  'www.google.co.in',
]);

function isSafePath(baseDir: string, targetPath: string): boolean {
  const resolvedBase = path.resolve(baseDir) + path.sep;
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget.startsWith(resolvedBase);
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing Authorization Bearer token' });
      return;
    }
    const idToken = authHeader.slice('Bearer '.length).trim();
    if (!idToken) {
      res.status(401).json({ error: 'Empty ID token' });
      return;
    }
    const decoded = await getAuth().verifyIdToken(idToken);
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'Email verification is required' });
      return;
    }
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired authentication token' });
  }
}

function hashPasscode(passcode: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPasscode(passcode: string, salt: string, expectedHash: string): boolean {
  const derived = crypto.scryptSync(passcode, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

function signSuperAdminSession(uid: string, email: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      uid,
      email,
      exp: Date.now() + 1000 * 60 * 60 * 4,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySuperAdminSession(token: string, expectedUid: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as { uid: string; exp: number };
    return data.uid === expectedUid && data.exp > Date.now();
  } catch {
    return false;
  }
}

function parseCoordinatesFromMapsUrl(rawUrl: string): { lat: number | null; lng: number | null; placeName: string | null } {
  let lat: number | null = null;
  let lng: number | null = null;
  let placeName: string | null = null;

  const atMatch = rawUrl.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (atMatch) {
    lat = parseFloat(atMatch[1]);
    lng = parseFloat(atMatch[2]);
  }

  const bangMatch = rawUrl.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (bangMatch) {
    lat = parseFloat(bangMatch[1]);
    lng = parseFloat(bangMatch[2]);
  }

  try {
    const parsed = new URL(rawUrl);
    const q = parsed.searchParams.get('q') || parsed.searchParams.get('query') || parsed.searchParams.get('ll');
    if (q) {
      const coordMatch = q.match(/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/);
      if (coordMatch && lat === null) {
        lat = parseFloat(coordMatch[1]);
        lng = parseFloat(coordMatch[2]);
      } else if (!placeName) {
        placeName = q;
      }
    }
    const placeMatch = parsed.pathname.match(/\/maps\/place\/([^/]+)/);
    if (placeMatch && placeMatch[1]) {
      placeName = decodeURIComponent(placeMatch[1].replace(/\+/g, ' '));
    }
  } catch {
    // ignore URL parse error
  }

  if (lat !== null && (Number.isNaN(lat) || lat < -90 || lat > 90)) lat = null;
  if (lng !== null && (Number.isNaN(lng) || lng < -180 || lng > 180)) lng = null;

  return { lat, lng, placeName };
}

export function createApiApp(): express.Express {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '8mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  app.get('/api/config/public', (_req, res) => {
    const mapsApiKey = process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '';
    res.json({ mapsApiKey });
  });

  const geoRateMap = new Map<string, { count: number; resetAt: number }>();
  function checkGeoRateLimit(req: Request, res: Response, next: NextFunction) {
    const ip = req.ip || 'unknown';
    const now = Date.now();
    const entry = geoRateMap.get(ip);
    if (!entry || now > entry.resetAt) {
      geoRateMap.set(ip, { count: 1, resetAt: now + 60_000 });
      next();
      return;
    }
    if (entry.count >= 90) {
      res.status(429).json({ error: 'Too many geographic lookups. Please wait a moment.' });
      return;
    }
    entry.count++;
    next();
  }

  const geoResolveCache = new Map<
    string,
    { lat: number; lng: number; label: string; pincode?: string; district?: string; state?: string } | null
  >();

  app.get('/api/geo/resolve', checkGeoRateLimit, async (req: Request, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      if (!q || q.length < 2) {
        res.status(400).json({ error: 'Query is required' });
        return;
      }
      const cacheKey = q.toLowerCase();
      if (geoResolveCache.has(cacheKey)) {
        const cached = geoResolveCache.get(cacheKey);
        if (cached) res.json(cached);
        else res.status(404).json({ error: 'Location not found' });
        return;
      }

      const hint = await lookupIndiaPlaceHint(q);
      const isPin = /^\d{6}$/.test(q);
      const urlsToTry: string[] = [];
      if (isPin) {
        urlsToTry.push(
          `https://nominatim.openstreetmap.org/search?format=json&countrycodes=in&postalcode=${encodeURIComponent(q)}&limit=1`
        );
      }
      const queries = Array.from(
        new Set(
          [
            hint?.nominatimQuery,
            hint?.pincode ? `${hint.pincode}, India` : '',
            hint?.district && hint?.state ? `${hint.district}, ${hint.state}, India` : '',
            `${q}, India`,
          ].filter((x): x is string => Boolean(x))
        )
      );
      for (const candidate of queries) {
        urlsToTry.push(
          `https://nominatim.openstreetmap.org/search?format=json&countrycodes=in&limit=1&q=${encodeURIComponent(candidate)}`
        );
      }

      for (const url of urlsToTry) {
        try {
          const resp = await fetch(url, {
            headers: {
              'User-Agent': 'MediLocator-AllIndia/2.1 (contact@medilocator.in)',
              Accept: 'application/json',
            },
          });
          if (!resp.ok) continue;
          const rows = (await resp.json()) as Array<{ lat?: string; lon?: string; display_name?: string }>;
          const first = rows?.[0];
          if (first?.lat && first?.lon) {
            const lat = Number(first.lat);
            const lng = Number(first.lon);
            if (Number.isFinite(lat) && Number.isFinite(lng)) {
              const payload = {
                lat,
                lng,
                label: hint?.label || first.display_name?.split(',').slice(0, 2).join(', ') || q,
                pincode: hint?.pincode,
                district: hint?.district,
                state: hint?.state,
              };
              geoResolveCache.set(cacheKey, payload);
              res.json(payload);
              return;
            }
          }
        } catch {
          // try next fallback URL
        }
      }

      for (const candidate of queries.slice(0, 2)) {
        try {
          const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(candidate)}&limit=3&lat=22.5937&lon=78.9629`;
          const resp = await fetch(photonUrl, {
            headers: { 'User-Agent': 'MediLocator-AllIndia/2.1', Accept: 'application/json' },
          });
          if (!resp.ok) continue;
          const data = (await resp.json()) as {
            features?: Array<{
              geometry?: { coordinates?: [number, number] };
              properties?: { countrycode?: string; name?: string; city?: string; state?: string };
            }>;
          };
          const hit = (data.features || []).find((f) => {
            const coords = f.geometry?.coordinates;
            if (!coords || coords.length < 2) return false;
            const [lng, lat] = coords;
            const cc = (f.properties?.countrycode || '').toUpperCase();
            const inIndiaBox = lat >= 6 && lat <= 38 && lng >= 67 && lng <= 98;
            return (cc === 'IN' || !cc) && inIndiaBox;
          });
          if (hit?.geometry?.coordinates) {
            const [lng, lat] = hit.geometry.coordinates;
            const payload = {
              lat,
              lng,
              label: hint?.label || hit.properties?.name || hit.properties?.city || q,
              pincode: hint?.pincode,
              district: hint?.district,
              state: hint?.state || hit.properties?.state,
            };
            geoResolveCache.set(cacheKey, payload);
            res.json(payload);
            return;
          }
        } catch {
          // fall through cleanly
        }
      }

      geoResolveCache.set(cacheKey, null);
      res.status(404).json({ error: 'Location coordinates not found' });
    } catch {
      res.status(500).json({ error: 'Unable to resolve location' });
    }
  });

  const geoReverseCache = new Map<
    string,
    { label: string; city?: string; district?: string; state?: string; pincode?: string } | null
  >();

  app.get('/api/geo/reverse', checkGeoRateLimit, async (req: Request, res) => {
    try {
      const lat = Number(req.query.lat);
      const lng = Number(req.query.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        res.status(400).json({ error: 'Valid lat and lng are required' });
        return;
      }
      const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
      if (geoReverseCache.has(key)) {
        const cached = geoReverseCache.get(key);
        if (cached) res.json(cached);
        else res.status(404).json({ error: 'Area not found' });
        return;
      }

      try {
        const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=14&addressdetails=1`;
        const resp = await fetch(nomUrl, {
          headers: {
            'User-Agent': 'MediLocator-AllIndia/2.1 (contact@medilocator.in)',
            Accept: 'application/json',
          },
        });
        if (resp.ok) {
          const data = (await resp.json()) as {
            address?: {
              suburb?: string;
              city?: string;
              town?: string;
              village?: string;
              county?: string;
              state_district?: string;
              state?: string;
              postcode?: string;
            };
            display_name?: string;
          };
          const addr = data.address;
          if (addr) {
            const city = addr.city || addr.town || addr.village || addr.suburb || '';
            const district = (addr.state_district || addr.county || city || '').replace(/\s+district$/i, '').trim();
            const state = addr.state || '';
            const pincode = addr.postcode || '';
            const label = [city || district, state].filter(Boolean).join(', ') || `${lat.toFixed(3)}, ${lng.toFixed(3)}`;
            const payload = { label, city, district, state, pincode };
            geoReverseCache.set(key, payload);
            res.json(payload);
            return;
          }
        }
      } catch {
        // try Photon fallback
      }

      try {
        const photonUrl = `https://photon.komoot.io/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`;
        const resp = await fetch(photonUrl, {
          headers: { 'User-Agent': 'MediLocator-AllIndia/2.1', Accept: 'application/json' },
        });
        if (resp.ok) {
          const data = (await resp.json()) as {
            features?: Array<{
              properties?: { city?: string; town?: string; district?: string; county?: string; state?: string; postcode?: string; name?: string };
            }>;
          };
          const props = data.features?.[0]?.properties;
          if (props) {
            const city = props.city || props.town || props.name || '';
            const district = (props.county || props.district || city || '').replace(/\s+district$/i, '').trim();
            const state = props.state || '';
            const pincode = props.postcode || '';
            const label = [city || district, state].filter(Boolean).join(', ') || `${lat.toFixed(3)}, ${lng.toFixed(3)}`;
            const payload = { label, city, district, state, pincode };
            geoReverseCache.set(key, payload);
            res.json(payload);
            return;
          }
        }
      } catch {
        // ignore fallback failure
      }

      geoReverseCache.set(key, null);
      res.status(404).json({ error: 'Unable to reverse-geocode coordinates' });
    } catch {
      res.status(500).json({ error: 'Reverse geocode failed' });
    }
  });

  app.get('/api/pincodes/search', checkGeoRateLimit, async (req: Request, res) => {
    try {
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      const district = typeof req.query.district === 'string' ? req.query.district : '';
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 400;
      const result = await searchAllIndiaPincodes({ state, district, q, limit });
      res.json(result);
    } catch {
      res.status(500).json({ error: 'Unable to query All-India PIN code directory' });
    }
  });

  const GEO_CACHE_DIR = path.resolve(DATA_DIR, 'geo_cache');

  app.get('/api/geo/boundary', checkGeoRateLimit, async (req: Request, res) => {
    try {
      const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
      const district = typeof req.query.district === 'string' ? req.query.district.trim() : '';
      if (!district) {
        res.status(400).json({ error: 'District or city name is required' });
        return;
      }
      const boundary = await fetchDistrictBoundaryGeoJson({
        state,
        district,
        cacheDir: GEO_CACHE_DIR,
      });
      if (!boundary) {
        res.status(404).json({ error: 'District boundary polygon not available' });
        return;
      }
      res.json(boundary);
    } catch {
      res.status(500).json({ error: 'Failed to load district boundary GeoJSON' });
    }
  });

  app.get('/api/geo/district-atlas', checkGeoRateLimit, async (req: Request, res) => {
    try {
      const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
      const district = typeof req.query.district === 'string' ? req.query.district.trim() : '';
      if (!district) {
        res.status(400).json({ error: 'District name is required' });
        return;
      }
      const boundary = await fetchDistrictBoundaryGeoJson({
        state,
        district,
        cacheDir: GEO_CACHE_DIR,
      }).catch(() => null);

      const atlas = await buildDistrictAtlas({
        state,
        district,
        cacheDir: GEO_CACHE_DIR,
        bbox: boundary?.bbox,
      });
      res.json({ boundary, atlas });
    } catch {
      res.status(500).json({ error: 'Unable to build district village & PIN code atlas' });
    }
  });

  app.post('/api/geo/resolve-pins', checkGeoRateLimit, async (req: Request, res) => {
    try {
      const state = typeof req.body?.state === 'string' ? req.body.state.trim() : '';
      const district = typeof req.body?.district === 'string' ? req.body.district.trim() : '';
      const rawPins = Array.isArray(req.body?.pins) ? req.body.pins : [];
      const pins = rawPins
        .map((p: any) => ({
          pincode: typeof p?.pincode === 'string' ? p.pincode.trim() : '',
          placeName: typeof p?.placeName === 'string' ? p.placeName.trim() : undefined,
        }))
        .filter((p: { pincode: string }) => /^\d{6}$/.test(p.pincode));

      if (!district || pins.length === 0) {
        res.json({ resolved: {} });
        return;
      }

      const boundary = await fetchDistrictBoundaryGeoJson({
        state,
        district,
        cacheDir: GEO_CACHE_DIR,
      }).catch(() => null);

      const resolved = await resolvePincodeBatchCoords({
        pins,
        state,
        district,
        cacheDir: GEO_CACHE_DIR,
        bbox: boundary?.bbox,
      });
      res.json({ resolved });
    } catch {
      res.status(500).json({ error: 'Unable to resolve PIN code coordinates' });
    }
  });

  app.post('/api/geo/scan-stores', checkGeoRateLimit, async (req: Request, res) => {
    try {
      const lat = Number(req.body?.lat);
      const lng = Number(req.body?.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        res.status(400).json({ error: 'Valid lat and lng are required' });
        return;
      }
      const radiusKm = Number(req.body?.radiusKm) || 15;
      const categoryRaw = typeof req.body?.category === 'string' ? req.body.category.trim().toUpperCase() : 'RETAIL_MEDICAL';
      const allowedCategories = new Set<ScanCategory>([
        'ALL',
        'ALL_WHOLESALE',
        'RETAIL_MEDICAL',
        'PHARMA_WHOLESALE',
        'COSMETIC_WHOLESALE',
        'AYURVEDIC_WHOLESALE',
      ]);
      const category: ScanCategory = allowedCategories.has(categoryRaw as ScanCategory)
        ? (categoryRaw as ScanCategory)
        : 'RETAIL_MEDICAL';
      const locationText = typeof req.body?.locationText === 'string' ? req.body.locationText.trim().slice(0, 120) : undefined;
      const pincode = typeof req.body?.pincode === 'string' ? req.body.pincode.trim().slice(0, 10) : undefined;

      const items = await scanOpenStreetMapStores({
        lat,
        lng,
        radiusKm,
        category,
        locationText,
        pincode,
      });
      res.json({ items, source: 'OSM_LIVE' });
    } catch {
      res.status(500).json({ error: 'Unable to scan nearby open map data right now' });
    }
  });

  app.get('/api/super-admin/status', requireAuth, (req: AuthenticatedRequest, res) => {
    const email = (req.user?.email || '').toLowerCase();
    const envConfigured = Boolean(process.env.SUPER_ADMIN_PASSCODE && process.env.SUPER_ADMIN_PASSCODE.trim().length > 0);
    const claimed = fs.existsSync(SUPER_ADMIN_CLAIM_FILE);
    const sessionToken = req.headers['x-super-admin-session'];
    const sessionValid = typeof sessionToken === 'string' && req.user ? verifySuperAdminSession(sessionToken, req.user.uid) : false;

    res.json({
      isSuperAdminEmail: email === 'avmstore4848@gmail.com',
      envConfigured,
      claimed,
      sessionValid,
    });
  });

  app.post('/api/super-admin/claim', requireAuth, (req: AuthenticatedRequest, res) => {
    const email = (req.user?.email || '').toLowerCase();
    if (email !== 'avmstore4848@gmail.com') {
      res.status(403).json({ error: 'Only the designated Platform Owner account can claim Super Admin setup' });
      return;
    }
    if (process.env.SUPER_ADMIN_PASSCODE && process.env.SUPER_ADMIN_PASSCODE.trim().length > 0) {
      res.status(409).json({ error: 'Super Admin passcode is already configured in environment secrets' });
      return;
    }
    if (fs.existsSync(SUPER_ADMIN_CLAIM_FILE)) {
      res.status(409).json({ error: 'Super Admin passcode has already been claimed' });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 8 || passcode.length > 128) {
      res.status(400).json({ error: 'Passcode must be between 8 and 128 characters' });
      return;
    }
    const { salt, hash } = hashPasscode(passcode);
    fs.writeFileSync(
      SUPER_ADMIN_CLAIM_FILE,
      JSON.stringify({ salt, hash, claimedBy: email, claimedAt: new Date().toISOString() }),
      { mode: 0o600 }
    );
    const sessionToken = signSuperAdminSession(req.user!.uid, email);
    res.json({ ok: true, sessionToken });
  });

  app.post('/api/super-admin/verify', requireAuth, (req: AuthenticatedRequest, res) => {
    const email = (req.user?.email || '').toLowerCase();
    if (email !== 'avmstore4848@gmail.com') {
      res.status(403).json({ error: 'Unauthorized Super Admin account' });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode) {
      res.status(400).json({ error: 'Passcode is required' });
      return;
    }

    const envPass = process.env.SUPER_ADMIN_PASSCODE?.trim();
    if (envPass) {
      const a = Buffer.from(passcode);
      const b = Buffer.from(envPass);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(403).json({ error: 'Invalid Super Admin passcode' });
        return;
      }
      const sessionToken = signSuperAdminSession(req.user!.uid, email);
      res.json({ ok: true, sessionToken });
      return;
    }

    if (!fs.existsSync(SUPER_ADMIN_CLAIM_FILE)) {
      res.status(412).json({ error: 'Super Admin passcode has not been claimed yet' });
      return;
    }
    const stored = JSON.parse(fs.readFileSync(SUPER_ADMIN_CLAIM_FILE, 'utf-8')) as { salt: string; hash: string };
    if (!verifyPasscode(passcode, stored.salt, stored.hash)) {
      res.status(403).json({ error: 'Invalid Super Admin passcode' });
      return;
    }
    const sessionToken = signSuperAdminSession(req.user!.uid, email);
    res.json({ ok: true, sessionToken });
  });

  app.post('/api/super-admin/reset-passcode', requireAuth, (req: AuthenticatedRequest, res) => {
    const email = (req.user?.email || '').toLowerCase();
    if (email !== 'avmstore4848@gmail.com') {
      res.status(403).json({ error: 'Only the designated Platform Owner account can reset the Master Passcode' });
      return;
    }
    if (!req.user?.email_verified) {
      res.status(403).json({ error: 'Verify your Gmail address before resetting the Master Passcode' });
      return;
    }
    if (process.env.SUPER_ADMIN_PASSCODE && process.env.SUPER_ADMIN_PASSCODE.trim().length > 0) {
      res.status(409).json({
        error: 'Super Admin passcode is locked by the server SUPER_ADMIN_PASSCODE environment variable. Update it in Cloud Run / Vercel Environment Settings.',
      });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 8 || passcode.length > 128) {
      res.status(400).json({ error: 'New Master Passcode must be between 8 and 128 characters' });
      return;
    }
    const { salt, hash } = hashPasscode(passcode);
    fs.writeFileSync(
      SUPER_ADMIN_CLAIM_FILE,
      JSON.stringify({ salt, hash, claimedBy: email, resetAt: new Date().toISOString() }),
      { mode: 0o600 }
    );
    const sessionToken = signSuperAdminSession(req.user!.uid, email);
    res.json({ ok: true, sessionToken });
  });

  app.post('/api/maps/resolve-link', requireAuth, async (req: AuthenticatedRequest, res) => {
    const rawInput = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawInput || rawInput.length > 1000) {
      res.status(400).json({ error: 'Valid Google Maps URL is required' });
      return;
    }

    let currentUrl: URL;
    try {
      currentUrl = new URL(rawInput);
    } catch {
      res.status(400).json({ error: 'Malformed URL' });
      return;
    }

    if (currentUrl.protocol !== 'https:' && currentUrl.protocol !== 'http:') {
      res.status(400).json({ error: 'Only HTTP/HTTPS Google Maps links are permitted' });
      return;
    }

    if (!ALLOWED_MAPS_HOSTS.has(currentUrl.hostname.toLowerCase())) {
      res.status(400).json({ error: 'Only official Google Maps domains are permitted' });
      return;
    }

    let resolvedUrl = currentUrl.toString();
    try {
      for (let i = 0; i < 5; i++) {
        const hopUrl = new URL(resolvedUrl);
        if (!ALLOWED_MAPS_HOSTS.has(hopUrl.hostname.toLowerCase())) {
          break;
        }
        const resp = await fetch(resolvedUrl, { method: 'GET', redirect: 'manual' });
        const location = resp.headers.get('location');
        if (resp.status >= 300 && resp.status < 400 && location) {
          const nextUrl = new URL(location, resolvedUrl);
          if (!ALLOWED_MAPS_HOSTS.has(nextUrl.hostname.toLowerCase())) {
            break;
          }
          resolvedUrl = nextUrl.toString();
        } else {
          break;
        }
      }
    } catch {
      // If network redirect resolution fails, still parse the original URL
    }

    const parsed = parseCoordinatesFromMapsUrl(resolvedUrl);
    res.json({
      resolvedUrl,
      lat: parsed.lat,
      lng: parsed.lng,
      placeName: parsed.placeName,
    });
  });

  app.post('/api/maps/reverse-geocode', requireAuth, async (req: AuthenticatedRequest, res) => {
    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      res.status(400).json({ error: 'Valid latitude and longitude are required' });
      return;
    }

    const mapsApiKey = process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '';
    if (!mapsApiKey) {
      res.status(503).json({ error: 'Google Maps API key not configured on server' });
      return;
    }

    try {
      const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(`${lat},${lng}`)}&region=in&key=${encodeURIComponent(mapsApiKey)}`;
      const response = await fetch(url);
      if (response.status === 429) {
        res.status(429).json({ error: 'Google Maps quota exceeded', status: 'RESOURCE_EXHAUSTED' });
        return;
      }
      const data = (await response.json()) as {
        status?: string;
        results?: Array<{
          formatted_address?: string;
          address_components?: Array<{ long_name: string; types: string[] }>;
          place_id?: string;
        }>;
      };
      if (data.status === 'OVER_QUERY_LIMIT') {
        res.status(429).json({ error: 'Google Maps quota exceeded', status: 'RESOURCE_EXHAUSTED' });
        return;
      }
      const first = data.results?.[0];
      if (!first) {
        res.json({ found: false });
        return;
      }

      const components = first.address_components || [];
      const getComp = (type: string) => components.find((c) => c.types.includes(type))?.long_name || '';
      const state = getComp('administrative_area_level_1');
      const district = getComp('administrative_area_level_3') || getComp('administrative_area_level_2');
      const city = getComp('locality') || getComp('sublocality_level_1') || district;
      const pincode = getComp('postal_code');

      res.json({
        found: true,
        formattedAddress: first.formatted_address || '',
        placeId: first.place_id || '',
        state,
        district,
        city,
        pincode,
      });
    } catch {
      res.status(502).json({ error: 'Unable to reach Geocoding service' });
    }
  });

  app.post('/api/backups/save', requireAuth, (req: AuthenticatedRequest, res) => {
    const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId.trim() : '';
    const backupId = typeof req.body?.backupId === 'string' ? req.body.backupId.trim() : '';
    const payload = req.body?.payload;

    if (!VALID_ID_RE.test(workspaceId) || !VALID_ID_RE.test(backupId) || !payload || typeof payload !== 'object') {
      res.status(400).json({ error: 'Invalid workspaceId, backupId, or payload' });
      return;
    }

    if (workspaceId !== `ws_${req.user!.uid}`) {
      res.status(403).json({ error: 'Workspace ownership mismatch' });
      return;
    }

    const wsBackupDir = path.resolve(BACKUPS_DIR, workspaceId);
    if (!isSafePath(BACKUPS_DIR, wsBackupDir)) {
      res.status(400).json({ error: 'Invalid workspace path' });
      return;
    }
    fs.mkdirSync(wsBackupDir, { recursive: true });

    const targetFile = path.resolve(wsBackupDir, `${backupId}.json`);
    if (!isSafePath(wsBackupDir, targetFile)) {
      res.status(400).json({ error: 'Invalid backup file path' });
      return;
    }

    const serialized = JSON.stringify(payload, null, 2);
    const checksum = crypto.createHash('sha256').update(serialized).digest('hex');
    const envelope = {
      backupId,
      workspaceId,
      ownerUid: req.user!.uid,
      checksum,
      savedAt: new Date().toISOString(),
      payload,
    };
    fs.writeFileSync(targetFile, JSON.stringify(envelope, null, 2), { mode: 0o600 });

    const files = fs
      .readdirSync(wsBackupDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        const full = path.resolve(wsBackupDir, f);
        return { name: f, full, mtime: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);

    for (const stale of files.slice(30)) {
      if (isSafePath(wsBackupDir, stale.full)) {
        fs.unlinkSync(stale.full);
      }
    }

    res.json({ ok: true, checksum, savedAt: envelope.savedAt });
  });

  app.get('/api/backups/list/:workspaceId', requireAuth, (req: AuthenticatedRequest, res) => {
    const workspaceId = String(req.params.workspaceId || '').trim();
    if (!VALID_ID_RE.test(workspaceId) || workspaceId !== `ws_${req.user!.uid}`) {
      res.status(403).json({ error: 'Unauthorized workspace backup access' });
      return;
    }

    const wsBackupDir = path.resolve(BACKUPS_DIR, workspaceId);
    if (!isSafePath(BACKUPS_DIR, wsBackupDir) || !fs.existsSync(wsBackupDir)) {
      res.json({ backups: [] });
      return;
    }

    const backups = fs
      .readdirSync(wsBackupDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        const full = path.resolve(wsBackupDir, f);
        const stat = fs.statSync(full);
        return {
          backupId: f.replace(/\.json$/, ''),
          sizeBytes: stat.size,
          savedAt: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt));

    res.json({ backups });
  });

  app.get('/api/backups/download/:workspaceId/:backupId', requireAuth, (req: AuthenticatedRequest, res) => {
    const workspaceId = String(req.params.workspaceId || '').trim();
    const backupId = String(req.params.backupId || '').trim();

    if (!VALID_ID_RE.test(workspaceId) || !VALID_ID_RE.test(backupId) || workspaceId !== `ws_${req.user!.uid}`) {
      res.status(403).json({ error: 'Unauthorized backup download' });
      return;
    }

    const targetFile = path.resolve(BACKUPS_DIR, workspaceId, `${backupId}.json`);
    if (!isSafePath(BACKUPS_DIR, targetFile) || !fs.existsSync(targetFile)) {
      res.status(404).json({ error: 'Backup archive not found' });
      return;
    }

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="medilocator_${workspaceId}_${backupId}.json"`);
    res.send(fs.readFileSync(targetFile));
  });

  return app;
}
