import type { LngLat } from "./map/types.js";

const EARTH_RADIUS_KM = 6371;

/** Distanza ortodromica in km tra due punti [lng, lat]. */
export function haversineKm(a: LngLat, b: LngLat): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(wrapDeg(b[0] - a[0]));
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

// Longitudini sulla mappa che si srotola (6/12/2026, docs/mappa-mondo.md). Ogni differenza di longitudine si prende per
// la via più corta intorno al mondo (`lngDelta`), così un tratto da 179° a -179° è lungo 2° e non 358°; i punti in mezzo
// (`lerpLngLat`) restano in [-180, 180]. Sulle mappe che non arrivano a 180° (l'Europa) i risultati sono identici a prima.

/** Angolo riportato in [-180, 180]. */
export function wrapDeg(d: number): number {
  return d > 180 || d < -180 ? d - 360 * Math.round(d / 360) : d;
}

/** Differenza di longitudine da `a` a `b`, per la via più corta. */
export function lngDelta(a: LngLat, b: LngLat): number {
  return wrapDeg(b[0] - a[0]);
}

/** Punto a frazione `t` del tratto a→b (per la via più corta intorno al mondo). */
export function lerpLngLat(a: LngLat, b: LngLat, t: number): LngLat {
  return [wrapDeg(a[0] + lngDelta(a, b) * t), a[1] + (b[1] - a[1]) * t];
}

/** Spostamento in gradi [longitudine, latitudine] da `ref` a `p`, per la via più corta. */
export function localDelta(ref: LngLat, p: LngLat): [number, number] {
  return [lngDelta(ref, p), p[1] - ref[1]];
}
