import React, { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Compass,
  LocateFixed,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import { buildGoogleMapsDirectionsUrl } from '../lib/geo';

export interface FreeMapMarker {
  id: string;
  lat: number;
  lng: number;
  title: string;
  color: string;
  subtitle?: string;
  address?: string;
  phone?: string;
  directionsUrl?: string;
  badgeText?: string;
  isLabelBadge?: boolean;
  zIndexOffset?: number;
}

export interface FreeIndiaMapProps {
  center: { lat: number; lng: number };
  zoom?: number;
  userLocation?: { lat: number; lng: number; label?: string } | null;
  searchCenter?: { lat: number; lng: number; label?: string } | null;
  radiusKm?: number;
  radiusColor?: string;
  routeTarget?: { lat: number; lng: number; name?: string } | null;
  markers?: FreeMapMarker[];
  selectedMarkerId?: string | null;
  geojsonBoundary?: any;
  fitBoundsBbox?: { south: number; west: number; north: number; east: number } | null;
  fitMarkersBounds?: boolean;
  interactivePinMode?: boolean;
  onMapClick?: (lat: number, lng: number) => void;
  onMarkerClick?: (marker: FreeMapMarker) => void;
  className?: string;
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeAngleDelta(deg: number): number {
  let d = deg;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

function buildPopupHtml(m: FreeMapMarker, userLocation?: { lat: number; lng: number } | null): string {
  const dirUrl =
    m.directionsUrl ||
    buildGoogleMapsDirectionsUrl(m.lat, m.lng, undefined, m.title, userLocation || undefined);
  const telHref = m.phone ? `tel:${escapeHtml(m.phone.replace(/[^\d+]/g, ''))}` : '';

  return `
    <div style="font-family:system-ui,-apple-system,sans-serif;min-width:190px;max-width:250px;font-size:12px;line-height:1.4;color:#0f172a;">
      <div style="font-weight:700;font-size:13px;margin-bottom:2px;">${escapeHtml(m.title)}</div>
      ${m.subtitle ? `<div style="font-size:11px;font-weight:600;color:#0f766e;margin-bottom:3px;">${escapeHtml(m.subtitle)}</div>` : ''}
      ${m.address ? `<div style="font-size:11px;color:#475569;margin-bottom:4px;">${escapeHtml(m.address)}</div>` : ''}
      ${m.phone ? `<div style="font-family:monospace;font-size:11px;color:#334155;margin-bottom:6px;">${escapeHtml(m.phone)}</div>` : ''}
      <div style="display:flex;flex-wrap:wrap;gap:6px;padding-top:2px;">
        ${
          telHref
            ? `<a href="${telHref}" style="display:inline-flex;align-items:center;padding:4px 8px;border-radius:6px;background:#0d9488;color:#ffffff;font-weight:600;font-size:11px;text-decoration:none;">Call</a>`
            : ''
        }
        <a href="${escapeHtml(dirUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;padding:4px 8px;border-radius:6px;background:#2563eb;color:#ffffff;font-weight:600;font-size:11px;text-decoration:none;">Directions</a>
      </div>
    </div>
  `;
}

function createCirclePolygonGeoJson(lat: number, lng: number, radiusKm: number, points = 64) {
  const coords: Array<[number, number]> = [];
  const distanceX = radiusKm / (111.32 * Math.cos((lat * Math.PI) / 180));
  const distanceY = radiusKm / 110.574;

  for (let i = 0; i <= points; i++) {
    const theta = (i / points) * (2 * Math.PI);
    const x = distanceX * Math.cos(theta);
    const y = distanceY * Math.sin(theta);
    coords.push([lng + x, lat + y]);
  }

  return {
    type: 'FeatureCollection' as const,
    features: [
      {
        type: 'Feature' as const,
        properties: {},
        geometry: {
          type: 'Polygon' as const,
          coordinates: [coords],
        },
      },
    ],
  };
}

function emptyFeatureCollection() {
  return {
    type: 'FeatureCollection' as const,
    features: [],
  };
}

function detectWebGlSupport(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      canvas.getContext('webgl2') ||
        canvas.getContext('webgl') ||
        canvas.getContext('experimental-webgl')
    );
  } catch {
    return false;
  }
}

export const FreeIndiaMap: React.FC<FreeIndiaMapProps> = ({
  center,
  zoom = 12,
  userLocation,
  searchCenter,
  radiusKm,
  radiusColor = '#0D9488',
  routeTarget,
  markers = [],
  selectedMarkerId,
  geojsonBoundary,
  fitBoundsBbox,
  fitMarkersBounds = false,
  interactivePinMode = false,
  onMapClick,
  onMarkerClick,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [useWebGl, setUseWebGl] = useState<boolean>(() => detectWebGlSupport());
  const [bearingDeg, setBearingDeg] = useState(0);
  const [pitchDeg, setPitchDeg] = useState(0);

  // MapLibre refs
  const glMapRef = useRef<maplibregl.Map | null>(null);
  const glStyleLoadedRef = useRef(false);
  const glMarkersRef = useRef<Map<string, { marker: maplibregl.Marker; popup: maplibregl.Popup }>>(new Map());
  const glExtraMarkersRef = useRef<maplibregl.Marker[]>([]);

  // Leaflet fallback refs (only used if device lacks WebGL)
  const leafletMapRef = useRef<L.Map | null>(null);
  const leafletDynamicLayerRef = useRef<L.LayerGroup | null>(null);
  const leafletBoundaryLayerRef = useRef<L.GeoJSON | null>(null);
  const leafletMarkersRef = useRef<Map<string, L.Marker>>(new Map());

  const onMapClickRef = useRef(onMapClick);
  const onMarkerClickRef = useRef(onMarkerClick);
  const interactivePinModeRef = useRef(interactivePinMode);
  const lastCameraKeyRef = useRef<string>('');
  const latestDataRef = useRef({
    center,
    userLocation,
    searchCenter,
    radiusKm,
    radiusColor,
    routeTarget,
    geojsonBoundary,
  });

  latestDataRef.current = {
    center,
    userLocation,
    searchCenter,
    radiusKm,
    radiusColor,
    routeTarget,
    geojsonBoundary,
  };

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  useEffect(() => {
    onMarkerClickRef.current = onMarkerClick;
  }, [onMarkerClick]);

  useEffect(() => {
    interactivePinModeRef.current = interactivePinMode;
    if (containerRef.current) {
      containerRef.current.style.cursor = interactivePinMode ? 'crosshair' : 'grab';
    }
  }, [interactivePinMode]);

  const syncGlVectorLayers = (map: maplibregl.Map) => {
    if (!glStyleLoadedRef.current) return;
    const {
      center: c,
      userLocation: uLoc,
      searchCenter: sCenter,
      radiusKm: rKm,
      radiusColor: rColor,
      routeTarget: rTarget,
      geojsonBoundary: boundary,
    } = latestDataRef.current;

    const boundarySource = map.getSource('district-boundary') as maplibregl.GeoJSONSource | undefined;
    if (boundarySource) {
      if (boundary) {
        boundarySource.setData(boundary);
      } else {
        boundarySource.setData(emptyFeatureCollection() as any);
      }
    }

    const radiusSource = map.getSource('radius-circle') as maplibregl.GeoJSONSource | undefined;
    if (radiusSource) {
      const circleCenter = sCenter || c || uLoc;
      if (rKm && rKm > 0 && circleCenter) {
        radiusSource.setData(createCirclePolygonGeoJson(circleCenter.lat, circleCenter.lng, rKm) as any);
        if (map.getLayer('radius-circle-fill')) {
          map.setPaintProperty('radius-circle-fill', 'fill-color', rColor);
        }
        if (map.getLayer('radius-circle-line')) {
          map.setPaintProperty('radius-circle-line', 'line-color', rColor);
        }
      } else {
        radiusSource.setData(emptyFeatureCollection() as any);
      }
    }

    const routeSource = map.getSource('route-line') as maplibregl.GeoJSONSource | undefined;
    if (routeSource) {
      const origin = uLoc || sCenter;
      if (origin && rTarget) {
        routeSource.setData({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'LineString',
                coordinates: [
                  [origin.lng, origin.lat],
                  [rTarget.lng, rTarget.lat],
                ],
              },
            },
          ],
        } as any);
      } else {
        routeSource.setData(emptyFeatureCollection() as any);
      }
    }
  };

  // Initialize Primary MapLibre GL Engine (Google Maps-like 60fps zoom, pan, 2-finger twist rotate, 3D tilt)
  useEffect(() => {
    if (!useWebGl) return;
    const el = containerRef.current;
    if (!el || glMapRef.current) return;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: el,
        center: [center.lng, center.lat],
        zoom,
        minZoom: 3,
        maxZoom: 19.5,
        maxPitch: 60,
        bearing: 0,
        pitch: 0,
        bearingSnap: 0,
        dragPan: true,
        dragRotate: true,
        touchZoomRotate: true,
        touchPitch: false,
        scrollZoom: true,
        doubleClickZoom: true,
        boxZoom: true,
        keyboard: true,
        fadeDuration: 150,
        attributionControl: false,
        style: {
          version: 8,
          sources: {
            'osm-tiles': {
              type: 'raster',
              tiles: [
                'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png',
                'https://b.tile.openstreetmap.org/{z}/{x}/{y}.png',
                'https://c.tile.openstreetmap.org/{z}/{x}/{y}.png',
              ],
              tileSize: 256,
              maxzoom: 19,
              attribution: '&copy; OpenStreetMap contributors',
            },
          },
          layers: [
            {
              id: 'osm-tiles-layer',
              type: 'raster',
              source: 'osm-tiles',
              minzoom: 0,
              maxzoom: 22,
            },
          ],
        },
      });

      // Let MapLibre handle crisp fractional pinch-zoom while our passive 2-finger listener handles responsive twist rotation & vertical tilt
      map.touchZoomRotate.enable();
      map.touchZoomRotate.disableRotation();
      map.touchZoomRotate.setZoomThreshold(0.03);
      map.touchZoomRotate.setZoomRate(1.1);
      map.touchPitch.disable();
    } catch {
      setUseWebGl(false);
      return;
    }

    glMapRef.current = map;
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');

    // Direct 2-finger twist rotation (3.5 deg threshold) & vertical 2-finger tilt
    let twoFingerState: {
      startAngle: number;
      prevAngle: number;
      rotating: boolean;
      startAvgY: number;
      prevAvgY: number;
      tilting: boolean;
    } | null = null;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const angle = (Math.atan2(t1.clientY - t0.clientY, t1.clientX - t0.clientX) * 180) / Math.PI;
        const avgY = (t0.clientY + t1.clientY) / 2;
        twoFingerState = {
          startAngle: angle,
          prevAngle: angle,
          rotating: false,
          startAvgY: avgY,
          prevAvgY: avgY,
          tilting: false,
        };
      } else {
        twoFingerState = null;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!twoFingerState || e.touches.length !== 2) return;
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const curAngle = (Math.atan2(t1.clientY - t0.clientY, t1.clientX - t0.clientX) * 180) / Math.PI;
      const curAvgY = (t0.clientY + t1.clientY) / 2;

      const totalTwist = Math.abs(normalizeAngleDelta(curAngle - twoFingerState.startAngle));
      if (!twoFingerState.rotating && totalTwist >= 3.5) {
        twoFingerState.rotating = true;
        twoFingerState.prevAngle = curAngle;
      }

      if (twoFingerState.rotating) {
        const dAngle = normalizeAngleDelta(curAngle - twoFingerState.prevAngle);
        twoFingerState.prevAngle = curAngle;
        if (Math.abs(dAngle) > 0.05 && Math.abs(dAngle) < 45) {
          map.setBearing(map.getBearing() - dAngle);
        }
      } else {
        const totalVertical = Math.abs(curAvgY - twoFingerState.startAvgY);
        if (!twoFingerState.tilting && totalVertical >= 18) {
          twoFingerState.tilting = true;
          twoFingerState.prevAvgY = curAvgY;
        }
        if (twoFingerState.tilting) {
          const dyAvg = curAvgY - twoFingerState.prevAvgY;
          twoFingerState.prevAvgY = curAvgY;
          const nextPitch = Math.max(0, Math.min(55, map.getPitch() - dyAvg * 0.25));
          map.setPitch(nextPitch);
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        twoFingerState = null;
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: true });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });

    const onWebGlLost = () => {
      setUseWebGl(false);
    };
    const canvas = el.querySelector('canvas');
    canvas?.addEventListener('webglcontextlost', onWebGlLost);

    map.on('load', () => {
      glStyleLoadedRef.current = true;
      map.addSource('district-boundary', {
        type: 'geojson',
        data: emptyFeatureCollection() as any,
      });
      map.addLayer({
        id: 'district-boundary-fill',
        type: 'fill',
        source: 'district-boundary',
        paint: { 'fill-color': '#0F766E', 'fill-opacity': 0.08 },
      });
      map.addLayer({
        id: 'district-boundary-line',
        type: 'line',
        source: 'district-boundary',
        paint: { 'line-color': '#0F766E', 'line-width': 2.5, 'line-opacity': 0.9 },
      });

      map.addSource('radius-circle', {
        type: 'geojson',
        data: emptyFeatureCollection() as any,
      });
      map.addLayer({
        id: 'radius-circle-fill',
        type: 'fill',
        source: 'radius-circle',
        paint: { 'fill-color': latestDataRef.current.radiusColor, 'fill-opacity': 0.1 },
      });
      map.addLayer({
        id: 'radius-circle-line',
        type: 'line',
        source: 'radius-circle',
        paint: { 'line-color': latestDataRef.current.radiusColor, 'line-width': 2, 'line-opacity': 0.8 },
      });

      map.addSource('route-line', {
        type: 'geojson',
        data: emptyFeatureCollection() as any,
      });
      map.addLayer({
        id: 'route-line-layer',
        type: 'line',
        source: 'route-line',
        paint: {
          'line-color': '#2563EB',
          'line-width': 3.5,
          'line-opacity': 0.88,
          'line-dasharray': [2, 1.5],
        },
      });

      syncGlVectorLayers(map);
    });

    map.on('rotate', () => {
      setBearingDeg(Math.round(map.getBearing()));
    });
    map.on('pitch', () => {
      setPitchDeg(Math.round(map.getPitch()));
    });

    map.on('click', (ev: maplibregl.MapMouseEvent) => {
      const targetEl = ev.originalEvent?.target as HTMLElement | null;
      if (targetEl && targetEl.closest('.maplibregl-marker')) return;
      if (onMapClickRef.current) {
        onMapClickRef.current(ev.lngLat.lat, ev.lngLat.lng);
      }
    });

    const timer = setTimeout(() => map.resize(), 120);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => map.resize());
      ro.observe(el);
    }

    return () => {
      clearTimeout(timer);
      if (ro) ro.disconnect();
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      canvas?.removeEventListener('webglcontextlost', onWebGlLost);
      glMarkersRef.current.forEach(({ marker }) => marker.remove());
      glMarkersRef.current.clear();
      glExtraMarkersRef.current.forEach((m) => m.remove());
      glExtraMarkersRef.current = [];
      glStyleLoadedRef.current = false;
      map.remove();
      glMapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useWebGl]);

  // Smart Camera Sync (only moves when actual target/bounds change, never hijacks manual zoom/pan!)
  const markersBoundsKey = fitMarkersBounds
    ? markers.map((m) => `${m.lat.toFixed(4)},${m.lng.toFixed(4)}`).join('|')
    : '';
  const bboxKey = fitBoundsBbox
    ? `${fitBoundsBbox.south.toFixed(4)},${fitBoundsBbox.west.toFixed(4)},${fitBoundsBbox.north.toFixed(4)},${fitBoundsBbox.east.toFixed(4)}`
    : '';
  const cameraKey = `${center.lat.toFixed(5)},${center.lng.toFixed(5)}:${zoom}:${bboxKey}:${markersBoundsKey}`;

  useEffect(() => {
    if (lastCameraKeyRef.current === cameraKey) return;
    lastCameraKeyRef.current = cameraKey;

    if (useWebGl) {
      const map = glMapRef.current;
      if (!map) return;

      if (fitBoundsBbox) {
        map.fitBounds(
          [
            [fitBoundsBbox.west, fitBoundsBbox.south],
            [fitBoundsBbox.east, fitBoundsBbox.north],
          ],
          { padding: 28, duration: 450 }
        );
        return;
      }
      if (fitMarkersBounds && markers.length > 1) {
        const bounds = new maplibregl.LngLatBounds();
        for (const m of markers) {
          if (Number.isFinite(m.lat) && Number.isFinite(m.lng)) {
            bounds.extend([m.lng, m.lat]);
          }
        }
        if (!bounds.isEmpty()) {
          map.fitBounds(bounds, { padding: 40, maxZoom: 14, duration: 450 });
          return;
        }
      }
      map.easeTo({
        center: [center.lng, center.lat],
        zoom,
        duration: 420,
      });
    } else {
      const map = leafletMapRef.current;
      if (!map) return;
      if (fitBoundsBbox) {
        map.fitBounds(
          [
            [fitBoundsBbox.south, fitBoundsBbox.west],
            [fitBoundsBbox.north, fitBoundsBbox.east],
          ],
          { padding: [24, 24] }
        );
        return;
      }
      if (fitMarkersBounds && markers.length > 1) {
        const bounds = L.latLngBounds(markers.map((m) => [m.lat, m.lng] as [number, number]));
        if (bounds.isValid()) {
          map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14 });
          return;
        }
      }
      map.setView([center.lat, center.lng], zoom, { animate: true });
    }
  }, [useWebGl, cameraKey, center.lat, center.lng, zoom, fitBoundsBbox, fitMarkersBounds, markers]);

  // Sync MapLibre GeoJSON Vector Layers
  useEffect(() => {
    if (!useWebGl || !glMapRef.current) return;
    syncGlVectorLayers(glMapRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useWebGl, center, userLocation, searchCenter, radiusKm, radiusColor, routeTarget, geojsonBoundary]);

  // Sync MapLibre Markers (Search Center, User Location, Stores)
  useEffect(() => {
    if (!useWebGl) return;
    const map = glMapRef.current;
    if (!map) return;

    glMarkersRef.current.forEach(({ marker }) => marker.remove());
    glMarkersRef.current.clear();
    glExtraMarkersRef.current.forEach((m) => m.remove());
    glExtraMarkersRef.current = [];

    if (
      searchCenter &&
      (!userLocation ||
        Math.abs(searchCenter.lat - userLocation.lat) > 0.0004 ||
        Math.abs(searchCenter.lng - userLocation.lng) > 0.0004)
    ) {
      const el = document.createElement('div');
      el.innerHTML = `<div title="${escapeHtml(searchCenter.label || 'Search Center')}" style="width:14px;height:14px;border-radius:9999px;background:#0F172A;border:2.5px solid #FFFFFF;box-shadow:0 2px 5px rgba(0,0,0,0.35);"></div>`;
      const m = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([searchCenter.lng, searchCenter.lat])
        .addTo(map);
      glExtraMarkersRef.current.push(m);
    }

    if (userLocation) {
      const el = document.createElement('div');
      el.style.zIndex = '20';
      el.innerHTML = `
        <div title="${escapeHtml(userLocation.label || 'Your Location')}" style="display:flex;flex-direction:column;align-items:center;pointer-events:auto;">
          <span style="background:#E11D48;color:#FFFFFF;font-weight:800;font-size:10px;padding:2px 6px;border-radius:6px;border:2px solid #FFFFFF;box-shadow:0 2px 6px rgba(0,0,0,0.3);white-space:nowrap;">YOU</span>
          <span style="width:10px;height:10px;border-radius:9999px;background:#E11D48;border:2px solid #FFFFFF;margin-top:-2px;box-shadow:0 1px 4px rgba(0,0,0,0.3);"></span>
        </div>
      `;
      const m = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([userLocation.lng, userLocation.lat])
        .addTo(map);
      glExtraMarkersRef.current.push(m);
    }

    for (const m of markers) {
      if (!Number.isFinite(m.lat) || !Number.isFinite(m.lng)) continue;

      const el = document.createElement('div');
      el.style.cursor = 'pointer';
      if (m.zIndexOffset) {
        el.style.zIndex = String(Math.min(50, Math.max(1, Math.round(m.zIndexOffset / 20))));
      }
      if (m.isLabelBadge) {
        el.innerHTML = `<div style="border:1.5px solid #0F766E;background:rgba(255,255,255,0.96);padding:2px 5px;border-radius:6px;box-shadow:0 1px 4px rgba(0,0,0,0.18);font-size:10px;line-height:1.15;color:#0F172A;white-space:nowrap;max-width:110px;overflow:hidden;text-overflow:ellipsis;">
          <div style="font-family:monospace;font-weight:700;color:#0F766E;">${escapeHtml(m.badgeText || m.title)}</div>
          ${m.subtitle ? `<div style="font-size:9px;color:#475569;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(m.subtitle)}</div>` : ''}
        </div>`;
      } else {
        el.innerHTML = `<div style="width:16px;height:16px;border-radius:9999px;background:${escapeHtml(m.color)};border:2.5px solid #FFFFFF;box-shadow:0 2px 5px rgba(0,0,0,0.35);"></div>`;
      }

      const popup = new maplibregl.Popup({
        offset: 14,
        closeButton: true,
        maxWidth: '270px',
      }).setHTML(buildPopupHtml(m, userLocation));

      const glMarker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([m.lng, m.lat])
        .setPopup(popup)
        .addTo(map);

      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onMarkerClickRef.current?.(m);
      });

      glMarkersRef.current.set(m.id, { marker: glMarker, popup });
    }
  }, [useWebGl, markers, userLocation, searchCenter]);

  // Open popup when selectedMarkerId changes externally
  useEffect(() => {
    if (!selectedMarkerId) return;
    if (useWebGl) {
      const entry = glMarkersRef.current.get(selectedMarkerId);
      const map = glMapRef.current;
      if (entry && map && !entry.popup.isOpen()) {
        entry.marker.togglePopup();
      }
    } else {
      const instance = leafletMarkersRef.current.get(selectedMarkerId);
      if (instance) {
        instance.openPopup();
      }
    }
  }, [useWebGl, selectedMarkerId]);

  // Fallback Leaflet Engine (only if browser has WebGL completely disabled)
  useEffect(() => {
    if (useWebGl) return;
    const el = containerRef.current;
    if (!el || leafletMapRef.current) return;

    const map = L.map(el, {
      center: [center.lat, center.lng],
      zoom,
      zoomControl: false,
      attributionControl: true,
      zoomSnap: 0,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 60,
      wheelDebounceTime: 25,
      inertia: true,
      inertiaDeceleration: 3000,
      bounceAtZoomLimits: false,
      tapTolerance: 15,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);

    const dynLayer = L.layerGroup().addTo(map);
    leafletMapRef.current = map;
    leafletDynamicLayerRef.current = dynLayer;

    map.on('click', (ev: L.LeafletMouseEvent) => {
      onMapClickRef.current?.(ev.latlng.lat, ev.latlng.lng);
    });

    const timer = setTimeout(() => map.invalidateSize(), 120);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => map.invalidateSize());
      ro.observe(el);
    }

    return () => {
      clearTimeout(timer);
      if (ro) ro.disconnect();
      map.remove();
      leafletMapRef.current = null;
      leafletDynamicLayerRef.current = null;
      leafletBoundaryLayerRef.current = null;
      leafletMarkersRef.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useWebGl]);

  useEffect(() => {
    if (useWebGl) return;
    const map = leafletMapRef.current;
    const layer = leafletDynamicLayerRef.current;
    if (!map || !layer) return;

    if (leafletBoundaryLayerRef.current) {
      map.removeLayer(leafletBoundaryLayerRef.current);
      leafletBoundaryLayerRef.current = null;
    }
    if (geojsonBoundary) {
      try {
        leafletBoundaryLayerRef.current = L.geoJSON(geojsonBoundary, {
          style: { color: '#0F766E', weight: 2.5, opacity: 0.9, fillColor: '#0F766E', fillOpacity: 0.08 },
          interactive: false,
        }).addTo(map);
      } catch {
        // ignore invalid geojson
      }
    }

    layer.clearLayers();
    leafletMarkersRef.current.clear();

    if (radiusKm && radiusKm > 0) {
      const circleCenter = searchCenter || center || userLocation;
      if (circleCenter) {
        L.circle([circleCenter.lat, circleCenter.lng], {
          radius: radiusKm * 1000,
          color: radiusColor,
          weight: 1.8,
          opacity: 0.75,
          fillColor: radiusColor,
          fillOpacity: 0.09,
          interactive: false,
        }).addTo(layer);
      }
    }

    const origin = userLocation || searchCenter;
    if (origin && routeTarget) {
      L.polyline(
        [
          [origin.lat, origin.lng],
          [routeTarget.lat, routeTarget.lng],
        ],
        { color: '#2563EB', weight: 3.5, opacity: 0.85, dashArray: '7, 6', interactive: false }
      ).addTo(layer);
    }

    if (
      searchCenter &&
      (!userLocation ||
        Math.abs(searchCenter.lat - userLocation.lat) > 0.0004 ||
        Math.abs(searchCenter.lng - userLocation.lng) > 0.0004)
    ) {
      const icon = L.divIcon({
        className: '',
        html: `<div style="width:14px;height:14px;border-radius:9999px;background:#0F172A;border:2.5px solid #FFFFFF;box-shadow:0 2px 5px rgba(0,0,0,0.35);"></div>`,
        iconSize: [14, 14],
        iconAnchor: [7, 7],
      });
      L.marker([searchCenter.lat, searchCenter.lng], { icon, zIndexOffset: 200 })
        .bindTooltip(escapeHtml(searchCenter.label || 'Search Center'))
        .addTo(layer);
    }

    if (userLocation) {
      const youIcon = L.divIcon({
        className: '',
        html: `
          <div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);">
            <span style="background:#E11D48;color:#FFFFFF;font-weight:800;font-size:10px;padding:2px 6px;border-radius:6px;border:2px solid #FFFFFF;box-shadow:0 2px 6px rgba(0,0,0,0.3);white-space:nowrap;">YOU</span>
            <span style="width:10px;height:10px;border-radius:9999px;background:#E11D48;border:2px solid #FFFFFF;margin-top:-2px;box-shadow:0 1px 4px rgba(0,0,0,0.3);"></span>
          </div>
        `,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      L.marker([userLocation.lat, userLocation.lng], { icon: youIcon, zIndexOffset: 1000 })
        .bindTooltip(escapeHtml(userLocation.label || 'Your Location'))
        .addTo(layer);
    }

    for (const m of markers) {
      if (!Number.isFinite(m.lat) || !Number.isFinite(m.lng)) continue;
      const icon = m.isLabelBadge
        ? L.divIcon({
            className: '',
            html: `<div style="transform:translate(-50%,-50%);border:1.5px solid #0F766E;background:rgba(255,255,255,0.96);padding:2px 5px;border-radius:6px;box-shadow:0 1px 4px rgba(0,0,0,0.18);font-size:10px;line-height:1.15;color:#0F172A;white-space:nowrap;max-width:110px;overflow:hidden;text-overflow:ellipsis;">
              <div style="font-family:monospace;font-weight:700;color:#0F766E;">${escapeHtml(m.badgeText || m.title)}</div>
              ${m.subtitle ? `<div style="font-size:9px;color:#475569;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(m.subtitle)}</div>` : ''}
            </div>`,
            iconSize: [0, 0],
            iconAnchor: [0, 0],
          })
        : L.divIcon({
            className: '',
            html: `<div style="width:16px;height:16px;border-radius:9999px;background:${escapeHtml(m.color)};border:2.5px solid #FFFFFF;box-shadow:0 2px 5px rgba(0,0,0,0.35);"></div>`,
            iconSize: [16, 16],
            iconAnchor: [8, 8],
          });

      const leafletMarker = L.marker([m.lat, m.lng], {
        icon,
        zIndexOffset: m.zIndexOffset ?? 100,
      }).addTo(layer);
      leafletMarker.bindPopup(buildPopupHtml(m, userLocation));
      leafletMarker.on('click', () => onMarkerClickRef.current?.(m));
      leafletMarkersRef.current.set(m.id, leafletMarker);
    }
  }, [useWebGl, center, userLocation, searchCenter, radiusKm, radiusColor, routeTarget, markers, geojsonBoundary]);

  const handleZoomIn = () => {
    if (useWebGl && glMapRef.current) {
      glMapRef.current.zoomIn({ duration: 220 });
    } else if (leafletMapRef.current) {
      leafletMapRef.current.zoomIn();
    }
  };

  const handleZoomOut = () => {
    if (useWebGl && glMapRef.current) {
      glMapRef.current.zoomOut({ duration: 220 });
    } else if (leafletMapRef.current) {
      leafletMapRef.current.zoomOut();
    }
  };

  const handleRotateStep = (deltaDeg: number) => {
    const map = glMapRef.current;
    if (!map) return;
    map.easeTo({ bearing: map.getBearing() + deltaDeg, duration: 220 });
  };

  const handleToggleTilt = () => {
    const map = glMapRef.current;
    if (!map) return;
    map.easeTo({ pitch: map.getPitch() >= 15 ? 0 : 45, duration: 280 });
  };

  const handleResetNorthAndTilt = () => {
    const map = glMapRef.current;
    if (!map) return;
    map.easeTo({ bearing: 0, pitch: 0, duration: 360 });
  };

  const handleRecenter = () => {
    const target = userLocation || center;
    if (!target) return;
    if (useWebGl && glMapRef.current) {
      glMapRef.current.easeTo({ center: [target.lng, target.lat], zoom: Math.max(zoom, 13), duration: 420 });
    } else if (leafletMapRef.current) {
      leafletMapRef.current.setView([target.lat, target.lng], Math.max(zoom, 13), { animate: true });
    }
  };

  return (
    <div className={`relative w-full h-full select-none ${className}`}>
      <div
        ref={containerRef}
        className="w-full h-full z-0"
        style={{ touchAction: 'none' }}
      />

      {/* Google Maps-style Bottom-Right Controls: Compass Reset, Rotate L/R, 2D/3D, Zoom +/- & Recenter */}
      <div className="absolute bottom-8 right-2.5 z-[420] flex flex-col items-end gap-1.5">
        {useWebGl && (Math.abs(bearingDeg) >= 2 || pitchDeg >= 2) && (
          <button
            type="button"
            onClick={handleResetNorthAndTilt}
            title="Reset Map Rotation (North) & Tilt"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1.5 text-[11px] font-bold text-slate-800 shadow-md hover:bg-white cursor-pointer"
          >
            <Compass
              className="w-3.5 h-3.5 text-rose-600 transition-transform"
              style={{ transform: `rotate(${-bearingDeg}deg)` }}
            />
            <span>{bearingDeg !== 0 ? `${bearingDeg}°` : 'North'}</span>
          </button>
        )}

        {useWebGl && (
          <div className="flex flex-col rounded-lg border border-slate-200 bg-white/95 shadow-md overflow-hidden">
            <button
              type="button"
              onClick={() => handleRotateStep(-30)}
              title="Rotate Map Left (-30°)"
              aria-label="Rotate Map Left"
              className="inline-flex h-8 w-8 items-center justify-center text-slate-700 hover:bg-slate-50 hover:text-teal-700 border-b border-slate-100 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleRotateStep(30)}
              title="Rotate Map Right (+30°)"
              aria-label="Rotate Map Right"
              className="inline-flex h-8 w-8 items-center justify-center text-slate-700 hover:bg-slate-50 hover:text-teal-700 border-b border-slate-100 cursor-pointer"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleToggleTilt}
              title={pitchDeg >= 15 ? 'Switch to 2D Flat View' : 'Switch to 3D Tilted View'}
              className={`inline-flex h-7 w-8 items-center justify-center text-[10px] font-bold cursor-pointer ${
                pitchDeg >= 15 ? 'bg-teal-50 text-teal-700' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              {pitchDeg >= 15 ? '2D' : '3D'}
            </button>
          </div>
        )}

        <div className="flex flex-col rounded-lg border border-slate-200 bg-white/95 shadow-md overflow-hidden">
          <button
            type="button"
            onClick={handleZoomIn}
            title="Zoom In"
            aria-label="Zoom In"
            className="inline-flex h-8 w-8 items-center justify-center text-slate-700 hover:bg-slate-50 hover:text-teal-700 border-b border-slate-100 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            title="Zoom Out"
            aria-label="Zoom Out"
            className="inline-flex h-8 w-8 items-center justify-center text-slate-700 hover:bg-slate-50 hover:text-teal-700 cursor-pointer"
          >
            <Minus className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={handleRecenter}
          title={userLocation ? 'Center on My Location' : 'Recenter Map'}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white/95 text-slate-700 shadow-md hover:bg-white hover:text-teal-700 cursor-pointer"
          aria-label="Recenter Map"
        >
          <LocateFixed className="w-4 h-4" />
        </button>
      </div>

      {interactivePinMode && (
        <div className="pointer-events-none absolute top-14 left-1/2 -translate-x-1/2 z-[450] rounded-lg bg-rose-600 px-3 py-1.5 text-[11px] font-semibold text-white shadow-md whitespace-nowrap">
          Tap anywhere on the map to pin location
        </div>
      )}
    </div>
  );
};
