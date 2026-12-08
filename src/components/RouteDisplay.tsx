// Pattern adapted from Google Maps Platform React Routes Guide
import React, { useEffect, useRef } from 'react';
import { useMap, useMapsLibrary } from '@vis.gl/react-google-maps';
import { calculateDistanceKm } from '../lib/geo';
import { triggerQuotaEventIfNeeded } from '../lib/placesHelpers';

export interface RouteSummaryInfo {
  distanceMeters: number;
  durationMillis: number;
  isRoadRoute: boolean;
}

interface RouteDisplayProps {
  mapId?: string;
  origin: google.maps.LatLngLiteral | null;
  destination: google.maps.LatLngLiteral | null;
  travelMode?: google.maps.TravelModeString;
  onRouteSummary?: (summary: RouteSummaryInfo | null) => void;
}

type ComputeRoutesPromise = ReturnType<typeof google.maps.routes.Route.computeRoutes>;

function serializePoint(pt: google.maps.LatLngLiteral | null): string {
  if (!pt || !Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) return '';
  return `${pt.lat.toFixed(6)},${pt.lng.toFixed(6)}`;
}

export const RouteDisplay: React.FC<RouteDisplayProps> = ({
  mapId,
  origin,
  destination,
  travelMode = 'DRIVING',
  onRouteSummary,
}) => {
  const map = useMap(mapId);
  const routesLib = useMapsLibrary('routes');
  const mapsLib = useMapsLibrary('maps');

  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{ key: string; promise: ComputeRoutesPromise } | null>(null);
  const originRef = useRef(origin);
  const destinationRef = useRef(destination);
  const onSummaryRef = useRef(onRouteSummary);

  useEffect(() => {
    originRef.current = origin;
    destinationRef.current = destination;
    onSummaryRef.current = onRouteSummary;
  });

  const originKey = serializePoint(origin);
  const destinationKey = serializePoint(destination);

  useEffect(() => {
    const clearPolylines = () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };

    if (!originKey || !destinationKey || originKey === destinationKey) {
      clearPolylines();
      lastFetchedKeyRef.current = null;
      inFlightRef.current = null;
      onSummaryRef.current?.(null);
      return;
    }

    if (!map) {
      clearPolylines();
      return;
    }

    const requestKey = `${originKey}->${destinationKey}:${travelMode}`;
    if (lastFetchedKeyRef.current === requestKey) {
      polylinesRef.current.forEach((p) => {
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    const drawStraightFallback = () => {
      const o = originRef.current;
      const d = destinationRef.current;
      if (!o || !d) return;
      clearPolylines();
      const approxMeters = Math.round(calculateDistanceKm(o.lat, o.lng, d.lat, d.lng) * 1000);
      const fallbackLine = new google.maps.Polyline({
        path: [o, d],
        geodesic: true,
        strokeColor: '#2563EB',
        strokeOpacity: 0,
        icons: [
          {
            icon: {
              path: 'M 0,-1 0,1',
              strokeOpacity: 0.9,
              strokeWeight: 3,
              scale: 3,
            },
            offset: '0',
            repeat: '14px',
          },
        ],
      });
      fallbackLine.setMap(map);
      polylinesRef.current = [fallbackLine];

      const bounds = new google.maps.LatLngBounds();
      bounds.extend(o);
      bounds.extend(d);
      map.fitBounds(bounds, 56);

      onSummaryRef.current?.({
        distanceMeters: approxMeters,
        durationMillis: Math.round((approxMeters / 1000 / 32) * 3600 * 1000),
        isRoadRoute: false,
      });
    };

    if (!routesLib?.Route?.computeRoutes) {
      if (mapsLib) {
        drawStraightFallback();
      }
      return;
    }

    let cancelled = false;
    const reusesInFlight = inFlightRef.current?.key === requestKey;
    let activePromise: ComputeRoutesPromise;

    if (reusesInFlight && inFlightRef.current) {
      activePromise = inFlightRef.current.promise;
    } else {
      clearPolylines();
      lastFetchedKeyRef.current = null;
      const request: google.maps.routes.ComputeRoutesRequest = {
        origin: originRef.current!,
        destination: destinationRef.current!,
        travelMode,
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
      };
      activePromise = routesLib.Route.computeRoutes(request);
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    activePromise
      .then(({ routes }) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;
        if (!routes || routes.length === 0) {
          drawStraightFallback();
          return;
        }

        const primaryRoute = routes[0];
        const newPolylines = primaryRoute.createPolylines();
        newPolylines.forEach((polyline: google.maps.Polyline) => {
          polyline.setOptions({
            strokeColor: '#2563EB',
            strokeWeight: 5,
            strokeOpacity: 0.9,
          });
          polyline.setMap(map);
        });
        polylinesRef.current = newPolylines;

        if (primaryRoute.viewport) {
          map.fitBounds(primaryRoute.viewport, 48);
        }

        const o = originRef.current!;
        const d = destinationRef.current!;
        const fallbackMeters = Math.round(calculateDistanceKm(o.lat, o.lng, d.lat, d.lng) * 1000);
        onSummaryRef.current?.({
          distanceMeters: primaryRoute.distanceMeters ?? fallbackMeters,
          durationMillis: primaryRoute.durationMillis ?? 0,
          isRoadRoute: true,
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;
        triggerQuotaEventIfNeeded(err);
        drawStraightFallback();
      });

    return () => {
      cancelled = true;
    };
  }, [routesLib, mapsLib, map, originKey, destinationKey, travelMode]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  return null;
};
