import type { LngLat, ProvinceLink } from "../map/types.js";
import { cellAt, cellCenter, flatKm } from "./grid.js";
import { findRoute } from "./route.js";
import type { NavData } from "./types.js";

// Costruzione della rete fissa tra le province (usata da `data/scripts/build-links.ts` e dai test).
//
// Per ogni coppia di province di terra confinanti si calcola il collegamento tra i loro centri lungo le strade vere
// (`findRoute`, a piedi, senza treno), restando dentro le due province. Se lì dentro non c'è passaggio (un fiume senza
// ponte, una lingua di terra) si riprova passando anche dalle province vicine e lo si segna come "deviazione".
// Province confinanti solo per mare (stretti) non hanno collegamento: vanno decise a mano.

/** Confini più corti di così (in lati di cella) non bastano per un collegamento: solo un angolo che si tocca. */
const MIN_BORDER_CELLS = 2;
/** Tolleranza della semplificazione della linea, in gradi (~1 km). */
const SIMPLIFY_DEG = 0.01;
/** C'è una ferrovia se in treno si fa almeno questa parte del collegamento. */
const RAIL_SHARE = 0.6;

/** Traghetto da aggiungere alla rete: due province separate da un tratto di mare stretto. */
export interface FerrySpec {
  a: string;
  b: string;
  name: string;
  /** Stretto attraversato (id di `nav.sea.straits`). */
  strait?: string;
}

export interface LinkBuildResult {
  links: ProvinceLink[];
  /** Confini senza un passaggio ragionevole. */
  skipped: number;
}

/**
 * Collegamenti tra le province confinanti. `centers` dà il centro di ogni provincia (se cade in mare si usa la cella
 * della provincia più vicina); `terrainFactor` rallenta il fuori strada come per la fanteria.
 */
export function buildProvinceLinks(
  nav: NavData,
  centers: ReadonlyMap<string, LngLat>,
  terrainFactor?: (cell: number) => number,
  ferries: readonly FerrySpec[] = [],
): LinkBuildResult {
  const { width, height, province } = nav.grid;
  const ids = nav.provinceIds;
  const center = new Map([...centers].map(([id, at]) => [id, landPoint(nav, id, at)]));

  // Province confinanti via terra e quanti lati di cella hanno in comune.
  const border = new Map<string, number>();
  const key = (i: number, j: number) => (i < j ? `${i}|${j}` : `${j}|${i}`);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const here = province[y * width + x]!;
      if (here === 0) continue;
      for (const [nx, ny] of [
        [x + 1, y],
        [x, y + 1],
      ] as const) {
        if (nx >= width || ny >= height) continue;
        const there = province[ny * width + nx]!;
        if (there === 0 || there === here) continue;
        const k = key(here, there);
        border.set(k, (border.get(k) ?? 0) + 1);
      }
    }

  const links: ProvinceLink[] = [];
  let skipped = 0;
  for (const [k, cells] of border) {
    if (cells < MIN_BORDER_CELLS) continue;
    const [i, j] = k.split("|").map(Number) as [number, number];
    const a = ids[i - 1]!;
    const b = ids[j - 1]!;
    const from = center.get(a);
    const to = center.get(b);
    if (!from || !to) continue;
    const pair = (c: number) => province[c] === i || province[c] === j;
    const anyLand = (c: number) => province[c] !== 0;
    let detour = false;
    let canEnter = pair;
    let route = findRoute(nav, from, to, { canEnter, terrainFactor });
    if (!route) {
      detour = true;
      canEnter = anyLand;
      route = findRoute(nav, from, to, { canEnter, terrainFactor });
    }
    // Una deviazione lunga più del triplo della distanza in linea d'aria non è un vero collegamento tra le due.
    if (!route || (detour && route.km > 3 * flatKm(from, to))) {
      skipped++;
      continue;
    }
    let roadKm = 0;
    for (let s = 1; s < route.points.length; s++) if (route.onRoad[s - 1]) roadKm += flatKm(route.points[s - 1]!, route.points[s]!);

    // Ferrovia: lo stesso viaggio con un treno velocissimo e quasi senza soste; se lo prende per buona parte, c'è.
    const train = findRoute(nav, from, to, { canEnter, terrainFactor, rail: { boardMinutes: 1, speedAt: (c) => (canEnter(c) ? 1000 : 0), maxSpeedKmh: 1000 } });
    let railKm = 0;
    if (train) for (let s = 1; s < train.points.length; s++) if (train.rail[s - 1]! > 0) railKm += flatKm(train.points[s - 1]!, train.points[s]!);

    // Via i tratti lunghi zero (salita e discesa dalla strada nello stesso punto).
    const pts = [route.points[0]!];
    const flags: boolean[] = [];
    for (let s = 1; s < route.points.length; s++) {
      if (flatKm(route.points[s]!, pts[pts.length - 1]!) < 0.01) continue;
      pts.push(route.points[s]!);
      flags.push(route.onRoad[s - 1]!);
    }
    if (pts.length < 2) continue;
    const keep = simplify(pts, flags.map(String), SIMPLIFY_DEG);
    const points = keep.map((p) => pts[p]!);
    const onRoad = keep.slice(1).map((p) => flags[p - 1]!);
    links.push({
      a,
      b,
      km: Math.round(route.km * 10) / 10,
      road: Math.round((roadKm / Math.max(route.km, 1e-6)) * 100) / 100,
      detour,
      points: points.map(([x, y]) => [round(x), round(y)]),
      onRoad,
      bridges: (route.bridges ?? []).map((n) => nav.bridges[n]!.id),
      rail: train !== null && railKm >= RAIL_SHARE * train.km,
    });
  }
  for (const f of ferries) {
    const link = ferryLink(nav, center, f, terrainFactor);
    if (link) links.push(link);
    else skipped++;
  }
  links.sort((p, q) => p.a.localeCompare(q.a) || p.b.localeCompare(q.b));
  return { links, skipped };
}

/**
 * Collegamento in traghetto: dal centro di `a` alla sua costa più vicina a `b` (per strada, dentro `a`), la traversata in
 * linea retta fino alla costa di `b`, poi al centro di `b`.
 */
function ferryLink(nav: NavData, center: Map<string, LngLat>, f: FerrySpec, terrainFactor?: (cell: number) => number): ProvinceLink | null {
  const ia = nav.provinceIds.indexOf(f.a) + 1;
  const ib = nav.provinceIds.indexOf(f.b) + 1;
  const ca = center.get(f.a);
  const cb = center.get(f.b);
  if (!ia || !ib || !ca || !cb) return null;
  const landA = nearestCell(nav, ia, cb);
  if (!landA) return null;
  const landB = nearestCell(nav, ib, landA);
  if (!landB) return null;
  const leg = (from: LngLat, to: LngLat, index: number) =>
    findRoute(nav, from, to, { canEnter: (c) => nav.grid.province[c] === index, terrainFactor }) ?? {
      points: [from, to],
      onRoad: [false],
      rail: [0],
      terrain: [1],
      km: flatKm(from, to),
      bridges: [],
    };
  const legA = leg(ca, landA, ia);
  const legB = leg(landB, cb, ib);
  const pts: LngLat[] = [];
  const road: boolean[] = [];
  const sea: boolean[] = [];
  const add = (p: LngLat, onRoad: boolean, isSea: boolean) => {
    if (pts.length > 0 && flatKm(p, pts[pts.length - 1]!) < 0.01) return;
    if (pts.length > 0) {
      road.push(onRoad);
      sea.push(isSea);
    }
    pts.push(p);
  };
  legA.points.forEach((p, i) => add(p, i > 0 && legA.onRoad[i - 1]!, false));
  legB.points.forEach((p, i) => add(p, i > 0 && legB.onRoad[i - 1]!, i === 0));
  if (pts.length < 2) return null;
  const keep = simplify(pts, road.map((r, i) => `${r}|${sea[i]}`), SIMPLIFY_DEG);
  let km = 0;
  let roadKm = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = flatKm(pts[i - 1]!, pts[i]!);
    km += d;
    if (road[i - 1]) roadKm += d;
  }
  return {
    a: f.a,
    b: f.b,
    km: Math.round(km * 10) / 10,
    road: Math.round((roadKm / Math.max(km, 1e-6)) * 100) / 100,
    detour: false,
    points: keep.map((p) => pts[p]!).map(([x, y]) => [round(x), round(y)]),
    onRoad: keep.slice(1).map((p) => road[p - 1]!),
    sea: keep.slice(1).map((p) => sea[p - 1]!),
    bridges: [...(legA.bridges ?? []), ...(legB.bridges ?? [])].map((n) => nav.bridges[n]!.id),
    rail: false,
    ferry: f.name,
    ...(f.strait ? { strait: f.strait } : {}),
  };
}

/** Centro della cella della provincia (indice + 1) più vicina al punto. */
function nearestCell(nav: NavData, index: number, to: LngLat): LngLat | null {
  let best: LngLat | null = null;
  let bestKm = Infinity;
  const { province } = nav.grid;
  for (let c = 0; c < province.length; c++) {
    if (province[c] !== index) continue;
    const p = cellCenter(nav, c);
    const km = flatKm(p, to);
    if (km < bestKm) [best, bestKm] = [p, km];
  }
  return best;
}

/** Il centro della provincia, o la cella della provincia più vicina se il centro cade in mare (città sulla costa). */
export function landPoint(nav: NavData, id: string, at: LngLat): LngLat {
  const { width, height, province } = nav.grid;
  const index = nav.provinceIds.indexOf(id) + 1;
  const c = cellAt(nav, at);
  if (c >= 0 && province[c] === index) return at;
  const cx = c % width;
  const cy = Math.floor(c / width);
  for (let r = 1; r < 20; r++) {
    let best = -1;
    let bestKm = Infinity;
    for (let y = cy - r; y <= cy + r; y++)
      for (let x = cx - r; x <= cx + r; x++) {
        if (x < 0 || y < 0 || x >= width || y >= height || province[y * width + x] !== index) continue;
        const km = flatKm(at, cellCenter(nav, y * width + x));
        if (km < bestKm) [best, bestKm] = [y * width + x, km];
      }
    if (best >= 0) return cellCenter(nav, best);
  }
  return at;
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * Semplificazione di Douglas–Peucker (in gradi: va bene per togliere i punti superflui). Restano sempre i punti dove si
 * passa dalla strada allo sterrato, così ogni tratto rimasto è tutto su strada o tutto sterrato. Dà gli indici tenuti.
 */
function simplify(points: LngLat[], kind: string[], tolerance: number): number[] {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  for (let i = 1; i < kind.length; i++) if (kind[i] !== kind[i - 1]) keep[i] = 1;
  const fixed = [...keep.keys()].filter((i) => keep[i]);
  const stack: [number, number][] = fixed.slice(1).map((e, k) => [fixed[k]!, e]);
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let best = -1;
    let dmax = tolerance;
    for (let i = s + 1; i < e; i++) {
      const d = segmentDistance(points[i]!, points[s]!, points[e]!);
      if (d > dmax) [dmax, best] = [d, i];
    }
    if (best < 0) continue;
    keep[best] = 1;
    stack.push([s, best], [best, e]);
  }
  return [...keep.keys()].filter((i) => keep[i]);
}

function segmentDistance(p: LngLat, a: LngLat, b: LngLat): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
