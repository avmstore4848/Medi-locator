import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { lookupIndiaPlaceHint, searchAllIndiaPincodes } from './serverPincodes.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveWritableDataDir(): string {
  const preferred = path.resolve(__dirname, '.data');
  try {
    fs.mkdirSync(path.resolve(preferred, 'backups'), { recursive: true });
    return preferred;
  } catch {
    const fallback = path.resolve(os.tmpdir(), 'medilocator-data');
    fs.mkdirSync(path.resolve(fallback, 'backups'), { recursive: true });
    return fallback;
  }
}

const DATA_DIR = resolveWritableDataDir();
const BACKUPS_DIR = path.resolve(DATA_DIR, 'backups');
const SUPER_ADMIN_CLAIM_FILE = path.resolve(DATA_DIR, 'super_admin_claim.json');
const SESSION_SECRET = process.env.SUPER_ADMIN_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

// Load Firebase projectId from firebase-applet-config.json (verifyIdToken needs no IAM)
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
let firebaseProjectId = '';
if (fs.existsSync(firebaseConfigPath)) {
  const raw = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as { projectId?: string };
  firebaseProjectId = raw.projectId || '';
}

if (firebaseProjectId && firebaseProjectId !== 'remixed-project-id') {
  if (!getApps().length) {
    initializeApp({ projectId: firebaseProjectId });
  } else {
    getApp();
  }
}

interface AuthenticatedRequest extends Request {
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
  } catch (err) {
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

  // Pattern 1: /@lat,lng,zoom
  const atMatch = rawUrl.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (atMatch) {
    lat = parseFloat(atMatch[1]);
    lng = parseFloat(atMatch[2]);
  }

  // Pattern 2: !3dlat!4dlng (more precise pin location)
  const bangMatch = rawUrl.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (bangMatch) {
    lat = parseFloat(bangMatch[1]);
    lng = parseFloat(bangMatch[2]);
  }

  // Pattern 3: ?q=lat,lng or ll=lat,lng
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

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', true);
  app.use(express.json({ limit: '8mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  app.get('/api/config/public', (_req, res) => {
    const mapsApiKey = process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '';
    res.json({ mapsApiKey });
  });

  const geoResolveCache = new Map<
    string,
    { lat: number; lng: number; label: string; pincode?: string; district?: string; state?: string } | null
  >();

  app.get('/api/geo/resolve', requireAuth, async (req: AuthenticatedRequest, res) => {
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
        try {
          const url = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=in&limit=1&q=${encodeURIComponent(
            candidate
          )}`;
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
          // try next fallback query
        }
      }

      geoResolveCache.set(cacheKey, null);
      res.status(404).json({ error: 'Location coordinates not found' });
    } catch {
      res.status(500).json({ error: 'Unable to resolve location' });
    }
  });

  app.get('/api/pincodes/search', requireAuth, async (req: AuthenticatedRequest, res) => {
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

  // Super Admin status & server-side verification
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

  // SSRF-safe Google Maps link resolver (supports short links like maps.app.goo.gl)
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
      // Safely follow up to 5 redirects, checking every hop against the allowlist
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

  // Server-side Geocoding proxy (avoids browser CORS trap)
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

  // Server-side Workspace-Isolated Backup Vault
  app.post('/api/backups/save', requireAuth, (req: AuthenticatedRequest, res) => {
    const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId.trim() : '';
    const backupId = typeof req.body?.backupId === 'string' ? req.body.backupId.trim() : '';
    const payload = req.body?.payload;

    if (!VALID_ID_RE.test(workspaceId) || !VALID_ID_RE.test(backupId) || !payload || typeof payload !== 'object') {
      res.status(400).json({ error: 'Invalid workspaceId, backupId, or payload' });
      return;
    }

    // Strict tenant check: Workspace Owner's workspaceId is always ws_<uid>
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

    // Retention policy: keep latest 30 backups per workspace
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

  // Vite dev middleware or production static assets
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`MEDI LOCATOR server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
