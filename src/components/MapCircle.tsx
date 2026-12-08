import React, { useEffect, useRef } from 'react';
import { useMap, useMapsLibrary } from '@vis.gl/react-google-maps';

interface MapCircleProps {
  mapId?: string;
  center: { lat: number; lng: number };
  radiusMeters: number;
  editable?: boolean;
  draggable?: boolean;
  strokeColor?: string;
  fillColor?: string;
  fillOpacity?: number;
  strokeOpacity?: number;
  strokeWeight?: number;
  clickable?: boolean;
  onRadiusMetersChange?: (meters: number) => void;
  onCenterChange?: (center: { lat: number; lng: number }) => void;
}

export const MapCircle: React.FC<MapCircleProps> = ({
  mapId,
  center,
  radiusMeters,
  editable = true,
  draggable = false,
  strokeColor = '#0D9488',
  fillColor = '#14B8A6',
  fillOpacity = 0.12,
  strokeOpacity = 0.85,
  strokeWeight = 2,
  clickable,
  onRadiusMetersChange,
  onCenterChange,
}) => {
  const map = useMap(mapId);
  const mapsLib = useMapsLibrary('maps');

  const circleRef = useRef<google.maps.Circle | null>(null);
  const syncingRef = useRef(false);
  const radiusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onRadiusRef = useRef(onRadiusMetersChange);
  const onCenterRef = useRef(onCenterChange);

  useEffect(() => {
    onRadiusRef.current = onRadiusMetersChange;
  }, [onRadiusMetersChange]);

  useEffect(() => {
    onCenterRef.current = onCenterChange;
  }, [onCenterChange]);

  useEffect(() => {
    if (!map || !mapsLib) return;

    const circle = new mapsLib.Circle({
      map,
      center,
      radius: Math.max(100, radiusMeters),
      editable,
      draggable,
      strokeColor,
      strokeOpacity,
      strokeWeight,
      fillColor,
      fillOpacity,
      clickable: clickable ?? (draggable || editable),
    });

    circleRef.current = circle;

    const radiusListener = circle.addListener('radius_changed', () => {
      if (syncingRef.current) return;
      const nextRadius = circle.getRadius();
      if (!Number.isFinite(nextRadius) || nextRadius <= 0) return;

      if (radiusTimerRef.current) clearTimeout(radiusTimerRef.current);
      radiusTimerRef.current = setTimeout(() => {
        onRadiusRef.current?.(Math.round(nextRadius));
      }, 350);
    });

    const dragEndListener = circle.addListener('dragend', () => {
      if (syncingRef.current) return;
      const nextCenter = circle.getCenter();
      if (nextCenter) {
        onCenterRef.current?.({ lat: nextCenter.lat(), lng: nextCenter.lng() });
      }
    });

    return () => {
      if (radiusTimerRef.current) clearTimeout(radiusTimerRef.current);
      radiusListener.remove();
      dragEndListener.remove();
      circle.setMap(null);
      circleRef.current = null;
    };
    // Create/destroy only when map or library instance changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, mapsLib]);

  useEffect(() => {
    const circle = circleRef.current;
    if (!circle) return;

    syncingRef.current = true;
    try {
      const currentCenter = circle.getCenter();
      if (
        !currentCenter ||
        Math.abs(currentCenter.lat() - center.lat) > 1e-6 ||
        Math.abs(currentCenter.lng() - center.lng) > 1e-6
      ) {
        circle.setCenter(center);
      }

      const targetRadius = Math.max(100, radiusMeters);
      if (Math.abs(circle.getRadius() - targetRadius) > 5) {
        circle.setRadius(targetRadius);
      }

      circle.setOptions({
        editable,
        draggable,
        strokeColor,
        fillColor,
        fillOpacity,
        strokeOpacity,
        strokeWeight,
        clickable: clickable ?? (draggable || editable),
      });
    } finally {
      syncingRef.current = false;
    }
  }, [center, radiusMeters, editable, draggable, strokeColor, fillColor, fillOpacity, strokeOpacity, strokeWeight, clickable]);

  return null;
};
