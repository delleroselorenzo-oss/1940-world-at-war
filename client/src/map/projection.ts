// Proiezione della mappa in uso: sta in /shared (la usano anche gli script che generano il rilievo). Ogni mappa dice la
// sua (`MapData.projection`): l'Europa la Lambert, il mondo la cilindrica che si srotola. Si carica una mappa alla volta,
// quindi la proiezione attiva è una sola, fissata da `loadMap` prima di proiettare qualsiasi cosa.
import { MAP_PROJECTION_CENTER, projectionFor, type LngLat, type MapProjection, type ProjectionSpec } from "@waw/shared";

export const PROJECTION_CENTER = MAP_PROJECTION_CENTER;

let active: MapProjection = projectionFor(undefined);

/** Fissa la proiezione della mappa caricata. */
export function setProjection(spec: ProjectionSpec | undefined): MapProjection {
  active = projectionFor(spec);
  return active;
}

/** Larghezza del mondo in km proiettati se la mappa si srotola, altrimenti undefined. */
export function wrapWidthKm(): number | undefined {
  return active.wrapWidthKm;
}

export function project(p: LngLat): [number, number] {
  return active.project(p);
}

export function unproject(xy: [number, number]): LngLat {
  return active.unproject(xy);
}

/** `x` spostato di giri interi del mondo per stare il più vicino possibile a `refX` (mappa che si srotola). */
export function nearX(x: number, refX: number): number {
  const w = active.wrapWidthKm;
  return w ? x - w * Math.round((x - refX) / w) : x;
}

/** Proiezione di `p` nella copia del mondo più vicina a `refX` (per disegnare un tratto che passa il bordo). */
export function projectNear(p: LngLat, refX: number): [number, number] {
  const [x, y] = active.project(p);
  return [nearX(x, refX), y];
}

/** Proiezione di una linea senza salti: ogni punto nella copia del mondo più vicina al precedente. */
export function projectPath(points: readonly LngLat[]): [number, number][] {
  const out: [number, number][] = [];
  for (const p of points) out.push(out.length ? projectNear(p, out[out.length - 1]![0]) : active.project(p));
  return out;
}
