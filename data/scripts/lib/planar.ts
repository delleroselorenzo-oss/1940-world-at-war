import type { MultiPolygon, Polygon } from "geojson";
import type { LngLat, MapProjection } from "@waw/shared";

// Geometria sul piano della mappa (km proiettati, come si vede nel gioco): anelli delle province, punto più vicino, vie più
// corte dentro una forma. La usano le strade del mondo (`worldRoads.ts`) e gli approdi (`landings.ts`).

export type Pt = [number, number];
export interface Shape {
  id: string;
  geometry: Polygon | MultiPolygon;
}

/** Quanto una strada gira al largo degli angoli della forma (km): si prova prima il più grande. */
const INSETS = [9, 6, 4, 2, 0.8];
export const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

export function insideRing(p: Pt, ring: Pt[]): boolean {
  let odd = false;
  for (let i = 1; i < ring.length; i++) {
    const [a, b] = [ring[i - 1]!, ring[i]!];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < a[0] + ((p[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) odd = !odd;
  }
  return odd;
}

export function nearestOnRing(p: Pt, ring: Pt[]): { at: Pt; km: number } {
  let best = { at: ring[0]!, km: Infinity };
  for (let i = 1; i < ring.length; i++) {
    const [a, b] = [ring[i - 1]!, ring[i]!];
    const l = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
    const t = l === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l));
    const at: Pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const km = dist(at, p);
    if (km < best.km) best = { at, km };
  }
  return best;
}

export function ringsOf(shape: Shape, proj: MapProjection): Pt[][] {
  const g = shape.geometry;
  return (g.type === "Polygon" ? [g.coordinates] : g.coordinates).map((poly) => poly[0]!.map((p) => proj.project(p as LngLat)));
}

/** Vie più corte dentro una forma a partire dal suo centro (grafo di visibilità sugli angoli rientranti). */
export class Paths {
  private readonly nodes: Pt[];
  private readonly length: number[];
  private readonly prev: number[];
  constructor(
    readonly center: Pt,
    readonly ring: Pt[],
  ) {
    const n = ring.length - 1;
    let area = 0;
    for (let i = 1; i < ring.length; i++) area += ring[i - 1]![0] * ring[i]![1] - ring[i]![0] * ring[i - 1]![1];
    const sign = Math.sign(area);
    this.nodes = [center];
    for (let i = 0; i < n; i++) {
      const [a, b, c] = [ring[(i + n - 1) % n]!, ring[i]!, ring[(i + 1) % n]!];
      if (cross(a, b, c) * sign >= 0) continue;
      const [u, v] = [dist(a, b) || 1, dist(c, b) || 1];
      // Verso l'interno: dalla parte opposta alla bisettrice dei due lati.
      let d: Pt = [-((a[0] - b[0]) / u + (c[0] - b[0]) / v), -((a[1] - b[1]) / u + (c[1] - b[1]) / v)];
      const m = Math.hypot(d[0], d[1]);
      if (m < 0.15) d = [((b[1] - a[1]) / u) * -sign, ((b[0] - a[0]) / u) * sign];
      const k = Math.hypot(d[0], d[1]);
      for (const inset of INSETS) {
        const p: Pt = [b[0] + (d[0] / k) * inset, b[1] + (d[1] / k) * inset];
        if (!insideRing(p, ring) || nearestOnRing(p, ring).km < inset * 0.6) continue;
        this.nodes.push(p);
        break;
      }
    }
    this.length = this.nodes.map(() => Infinity);
    this.prev = this.nodes.map(() => -1);
    this.length[0] = 0;
    const done = new Set<number>();
    for (;;) {
      let k = -1;
      for (let i = 0; i < this.nodes.length; i++) if (!done.has(i) && this.length[i]! < (k < 0 ? Infinity : this.length[k]!)) k = i;
      if (k < 0) break;
      done.add(k);
      for (let i = 0; i < this.nodes.length; i++) {
        if (done.has(i)) continue;
        const l = this.length[k]! + dist(this.nodes[k]!, this.nodes[i]!);
        if (l < this.length[i]! && this.sees(this.nodes[k]!, this.nodes[i]!)) [this.length[i], this.prev[i]] = [l, k];
      }
    }
  }

  /** Il segmento resta dentro la forma? `q` può stare sul bordo. */
  sees(p: Pt, q: Pt): boolean {
    const end: Pt = [q[0] + (p[0] - q[0]) * 1e-4, q[1] + (p[1] - q[1]) * 1e-4];
    const r = this.ring;
    for (let i = 1; i < r.length; i++) {
      const [a, b] = [r[i - 1]!, r[i]!];
      if (cross(p, end, a) > 0 !== cross(p, end, b) > 0 && cross(a, b, p) > 0 !== cross(a, b, end) > 0) return false;
    }
    return insideRing([(p[0] + end[0]) / 2, (p[1] + end[1]) / 2], r);
  }

  /** Via più corta dal centro a `q` (dentro o sul bordo), o null. */
  to(q: Pt): { points: Pt[]; length: number } | null {
    let best = -1;
    let length = Infinity;
    for (let i = 0; i < this.nodes.length; i++) {
      const l = this.length[i]! + dist(this.nodes[i]!, q);
      if (l < length && this.sees(this.nodes[i]!, q)) [best, length] = [i, l];
    }
    if (best < 0) return null;
    const points: Pt[] = [q];
    for (let i = best; i >= 0; i = this.prev[i]!) points.unshift(this.nodes[i]!);
    return { points, length };
  }
}

/** Punti lungo una linea ogni `step` km. */
export function along(points: Pt[], step: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const n = Math.max(1, Math.round(dist(a, b) / step));
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * (k + 0.5)) / n, a[1] + ((b[1] - a[1]) * (k + 0.5)) / n]);
  }
  return out;
}
