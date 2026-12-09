import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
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
  const mapRef = useRef<L.Map | null>(null);
  const dynamicLayerRef = useRef<L.LayerGroup | null>(null);
  const boundaryLayerRef = useRef<L.GeoJSON | null>(null);
  const markerInstancesRef = useRef<Map<string, L.Marker>>(new Map());

  const onMapClickRef = useRef(onMapClick);
  const onMarkerClickRef = useRef(onMarkerClick);
  const interactivePinModeRef = useRef(interactivePinMode);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  useEffect(() => {
    onMarkerClickRef.current = onMarkerClick;
  }, [onMarkerClick]);

  useEffect(() => {
    interactivePinModeRef.current = interactivePinMode;
    if (containerRef.current) {
      containerRef.current.style.cursor = interactivePinMode ? 'crosshair' : '';
    }
  }, [interactivePinMode]);

  // Initialize Leaflet Map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [center.lat, center.lng],
      zoom,
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);

    const dynLayer = L.layerGroup().addTo(map);
    mapRef.current = map;
    dynamicLayerRef.current = dynLayer;

    map.on('click', (ev: L.LeafletMouseEvent) => {
      if (onMapClickRef.current) {
        onMapClickRef.current(ev.latlng.lat, ev.latlng.lng);
      }
    });

    const timer = setTimeout(() => {
      map.invalidateSize();
    }, 120);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        map.invalidateSize();
      });
      ro.observe(el);
    }

    return () => {
      clearTimeout(timer);
      if (ro) ro.disconnect();
      map.remove();
      mapRef.current = null;
      dynamicLayerRef.current = null;
      boundaryLayerRef.current = null;
      markerInstancesRef.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update center / zoom when target changes
  useEffect(() => {
    const map = mapRef.current;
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
  }, [center.lat, center.lng, zoom, fitBoundsBbox, fitMarkersBounds, markers]);

  // Render District GeoJSON Boundary
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (boundaryLayerRef.current) {
      map.removeLayer(boundaryLayerRef.current);
      boundaryLayerRef.current = null;
    }
    if (!geojsonBoundary) return;
    try {
      const layer = L.geoJSON(geojsonBoundary, {
        style: {
          color: '#0F766E',
          weight: 2.5,
          opacity: 0.9,
          fillColor: '#0F766E',
          fillOpacity: 0.08,
        },
        interactive: false,
      }).addTo(map);
      boundaryLayerRef.current = layer;
    } catch {
      // ignore invalid geojson
    }
  }, [geojsonBoundary]);

  // Render Dynamic Layers: Radius Circle, Route Line, User Pin, Search Pin, and Store Markers
  useEffect(() => {
    const layer = dynamicLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    markerInstancesRef.current.clear();

    // 1. Radius Circle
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

    // 2. Route Line between userLocation (or searchCenter) and routeTarget
    const origin = userLocation || searchCenter;
    if (origin && routeTarget) {
      L.polyline(
        [
          [origin.lat, origin.lng],
          [routeTarget.lat, routeTarget.lng],
        ],
        {
          color: '#2563EB',
          weight: 3.5,
          opacity: 0.85,
          dashArray: '7, 6',
          interactive: false,
        }
      ).addTo(layer);
    }

    // 3. Search Center Marker (if different from userLocation)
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

    // 4. Prominent "YOU" User Location Marker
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

    // 5. Store / PIN Markers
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
      leafletMarker.on('click', () => {
        onMarkerClickRef.current?.(m);
      });
      markerInstancesRef.current.set(m.id, leafletMarker);
    }
  }, [center, userLocation, searchCenter, radiusKm, radiusColor, routeTarget, markers]);

  // Open popup when selectedMarkerId changes externally
  useEffect(() => {
    if (!selectedMarkerId) return;
    const instance = markerInstancesRef.current.get(selectedMarkerId);
    if (instance) {
      instance.openPopup();
    }
  }, [selectedMarkerId]);

  return (
    <div className={`relative w-full h-full ${className}`}>
      <div ref={containerRef} className="w-full h-full z-0" />
      {interactivePinMode && (
        <div className="pointer-events-none absolute top-2.5 left-1/2 -translate-x-1/2 z-[450] rounded-lg bg-rose-600 px-3 py-1.5 text-[11px] font-semibold text-white shadow-md whitespace-nowrap">
          Tap anywhere on the map to pin location
        </div>
      )}
    </div>
  );
};
