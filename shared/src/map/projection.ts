import type { LngLat } from "./types.js";

// Proiezione azimutale equivalente di Lambert centrata sull'Europa (la stessa idea
// della EPSG:3035 usata dalle mappe ufficiali europee): conserva le aree, quindi
// la Russia settentrionale non appare gonfiata come in Mercatore.
// Le coordinate "mondo" sono in km, con l'asse y verso il basso come sullo schermo.
// La usano il client (disegno della mappa) e gli script che generano le immagini della mappa (rilievo).

const EARTH_RADIUS_KM = 6371;
const DEG = Math.PI / 180;

export const MAP_PROJECTION_CENTER: LngLat = [10, 52];

const lng0 = MAP_PROJECTION_CENTER[0] * DEG;
const sinLat0 = Math.sin(MAP_PROJECTION_CENTER[1] * DEG);
const cosLat0 = Math.cos(MAP_PROJECTION_CENTER[1] * DEG);

/** Inverso di `mapProject`: da coordinate mondo (km) a [lng, lat]. */
export function mapUnproject([x, yDown]: [number, number]): LngLat {
  const y = -yDown;
  const rho = Math.hypot(x, y);
  if (rho < 1e-9) return [...MAP_PROJECTION_CENTER];
  const c = 2 * Math.asin(rho / (2 * EARTH_RADIUS_KM));
  const sinC = Math.sin(c);
  const cosC = Math.cos(c);
  const lat = Math.asin(cosC * sinLat0 + (y * sinC * cosLat0) / rho);
  const lng = lng0 + Math.atan2(x * sinC, rho * cosLat0 * cosC - y * sinLat0 * sinC);
  return [lng / DEG, lat / DEG];
}

export function mapProject([lng, lat]: LngLat): [number, number] {
  const lambda = lng * DEG - lng0;
  const phi = lat * DEG;
  const cosC = sinLat0 * Math.sin(phi) + cosLat0 * Math.cos(phi) * Math.cos(lambda);
  const k = Math.sqrt(2 / (1 + cosC));
  const x = EARTH_RADIUS_KM * k * Math.cos(phi) * Math.sin(lambda);
  const y = EARTH_RADIUS_KM * k * (cosLat0 * Math.sin(phi) - sinLat0 * Math.cos(phi) * Math.cos(lambda));
  return [x, -y];
}

// Proiezione scelta dalla mappa (6/12/2026, docs/mappa-mondo.md): l'Europa usa la Lambert qui sopra; il mondo una
// cilindrica di Miller, che si srotola: la longitudine va da sinistra a destra in modo uniforme, così `x` si ripete ogni
// `wrapWidthKm` (il giro del mondo all'equatore) e la mappa si disegna più volte una accanto all'altra.

export type ProjectionSpec = { kind: "lambert"; center: LngLat } | { kind: "miller"; centerLng?: number };

export interface MapProjection {
  spec: ProjectionSpec;
  project(p: LngLat): [number, number];
  unproject(xy: [number, number]): LngLat;
  /** Larghezza del mondo in km proiettati se la mappa si srotola (la stessa longitudine ogni `wrapWidthKm`). */
  wrapWidthKm?: number;
}

/** Proiezione azimutale equivalente di Lambert centrata in `center`. */
export function lambertProjection(center: LngLat = MAP_PROJECTION_CENTER): MapProjection {
  if (center[0] === MAP_PROJECTION_CENTER[0] && center[1] === MAP_PROJECTION_CENTER[1])
    return { spec: { kind: "lambert", center }, project: mapProject, unproject: mapUnproject };
  const l0 = center[0] * DEG;
  const s0 = Math.sin(center[1] * DEG);
  const c0 = Math.cos(center[1] * DEG);
  return {
    spec: { kind: "lambert", center },
    project([lng, lat]) {
      const lambda = lng * DEG - l0;
      const phi = lat * DEG;
      const cosC = s0 * Math.sin(phi) + c0 * Math.cos(phi) * Math.cos(lambda);
      const k = Math.sqrt(2 / (1 + cosC));
      return [EARTH_RADIUS_KM * k * Math.cos(phi) * Math.sin(lambda), -EARTH_RADIUS_KM * k * (c0 * Math.sin(phi) - s0 * Math.cos(phi) * Math.cos(lambda))];
    },
    unproject([x, yDown]) {
      const y = -yDown;
      const rho = Math.hypot(x, y);
      if (rho < 1e-9) return [...center];
      const c = 2 * Math.asin(rho / (2 * EARTH_RADIUS_KM));
      const lat = Math.asin(Math.cos(c) * s0 + (y * Math.sin(c) * c0) / rho);
      const lng = l0 + Math.atan2(x * Math.sin(c), rho * c0 * Math.cos(c) - y * s0 * Math.sin(c));
      return [lng / DEG, lat / DEG];
    },
  };
}

/**
 * Proiezione cilindrica di Miller con il meridiano `centerLng` al centro (x = 0). Le longitudini oltre il bordo danno
 * `x` oltre metà della larghezza: chi disegna le riporta nella copia giusta del mondo.
 */
export function millerProjection(centerLng = 0): MapProjection {
  const width = 2 * Math.PI * EARTH_RADIUS_KM;
  return {
    spec: { kind: "miller", centerLng },
    wrapWidthKm: width,
    project([lng, lat]) {
      const phi = lat * DEG;
      return [EARTH_RADIUS_KM * (lng - centerLng) * DEG, -EARTH_RADIUS_KM * 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * phi))];
    },
    unproject([x, yDown]) {
      const lat = 2.5 * Math.atan(Math.exp(-yDown / (EARTH_RADIUS_KM * 1.25))) - (5 * Math.PI) / 8;
      return [centerLng + x / EARTH_RADIUS_KM / DEG, lat / DEG];
    },
  };
}

/** Proiezione di una mappa (senza indicazioni: la Lambert dell'Europa). */
export function projectionFor(spec: ProjectionSpec | undefined): MapProjection {
  if (spec?.kind === "miller") return millerProjection(spec.centerLng);
  return lambertProjection(spec?.center);
}
