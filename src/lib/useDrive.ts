import { useEffect, useMemo, useRef, useState } from 'react';
import { advanceTrack, expectedSoc, roadPoints, type Fix, type Track } from '../../shared/tracking';
import type { LatLng, RoutePlanResponse } from '../../shared/types';
import { localized } from './i18n';

export function useDrive(plan: RoutePlanResponse | null, onGpsUpdate: (p: LatLng | null) => void) {
  const road = useMemo(() => (plan ? roadPoints(plan) : null), [plan]);
  const [sample, setSample] = useState<{
    road: NonNullable<typeof road>;
    fix: Fix;
    track?: Track;
  }>();
  const { fix, track } = sample && sample.road === road ? sample : {};
  const active = plan !== null;
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  const report = useRef(onGpsUpdate);
  report.current = onGpsUpdate;
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [active]);
  useEffect(() => {
    setSample(undefined);
    setError('');
    if (!road) return;
    if (!navigator.geolocation) {
      setError(localized('GPS nicht verfügbar', 'GPS not available'));
      return;
    }
    let watching = true;
    const id = navigator.geolocation.watchPosition(
      ({ coords: c, timestamp }) => {
        if (!watching) return;
        if (c.accuracy > 80 || !Number.isFinite(c.accuracy)) {
          setError(localized('GPS zu ungenau', 'GPS too inaccurate'));
          return;
        }
        const next = {
          lat: c.latitude,
          lng: c.longitude,
          accuracy: c.accuracy,
          time: timestamp,
          speedKmh: c.speed !== null && c.speed >= 0 ? Math.round(c.speed * 3.6) : null,
        };
        setNow(Date.now());
        setSample((prev) => {
          const previous = prev?.road === road ? prev : undefined;
          if (previous && next.time <= previous.fix.time) return previous;
          return { road, fix: next, track: advanceTrack(road, next, previous?.track) };
        });
        setError('');
        report.current({ lat: next.lat, lng: next.lng });
      },
      () => {
        if (watching) setError(localized('Kein GPS-Signal', 'No GPS signal'));
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 12000 },
    );
    return () => {
      watching = false;
      navigator.geolocation.clearWatch(id);
      report.current(null);
    };
  }, [road]);
  const valid = fix && !error && now >= fix.time && now - fix.time <= 30000;
  const km = track?.km ?? 0;
  const matchedPosition =
    valid && track?.time === fix.time && !track.misses ? { ...fix, km } : null;
  return {
    now,
    km,
    matchedPosition,
    gpsPos: valid ? fix : null,
    gpsError: error || (fix && !valid ? 'GPS veraltet' : ''),
    offRoute: Boolean(valid && track?.offRoute),
    /** Distance to the route while off it; 0 on the route or when it cannot be told. */
    offRouteKm: track?.misses && Number.isFinite(track.offsetM) ? track.offsetM / 1000 : 0,
    expected: plan && valid && track && !track.misses ? expectedSoc(plan.profile, km) : undefined,
  };
}
