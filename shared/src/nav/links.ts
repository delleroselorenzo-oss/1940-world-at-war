import type { LngLat, ProvinceLink } from "../map/types.js";
import { cellAt, cellCenter, flatKm } from "./grid.js";
import { findRoute, type Route } from "./route.js";
import { shorePoint } from "./sea.js";
import type { NavData } from "./types.js";

// Costruzione della rete fissa tra le province (usata da `data/scripts/build-links.ts` e dai test).
//
// Per ogni coppia di province di terra confinanti si calcola il collegamento tra i loro centri lungo le strade vere
// (`findRoute`, a piedi, senza treno), restando dentro le due province. Se lì dentro non c'è passaggio (un fiume senza
// ponte, una lingua di terra) si riprova passando anche dalle province vicine e lo si segna come "deviazione".
// Province confinanti solo per mare (stretti) non hanno collegamento: vanno decise a mano.
//
// Come nel gioco di riferimento le linee sono dritte e pulite: dal percorso vero si tengono solo i ponti (un gomito sul
// ponte, che resta un passaggio da difendere) e i gomiti che servono a non uscire dalle due province e a non passare per
// il mare (`straighten`). I tempi restano quelli della strada vera: ogni collegamento ha il suo `stretch` (km veri / km
// della linea). Ogni provincia sulla costa ha anche il suo approdo (`harbor`): una linea dal centro alla costa e poi al
// punto in mare dove le armate si imbarcano e sbarcano.

/** Confini più corti di così (in lati di cella) non bastano per un collegamento: solo un angolo che si tocca. */
const MIN_BORDER_CELLS = 2;
/** Tolleranza della semplificazione della linea, in gradi (~1 km). */
const SIMPLIFY_DEG = 0.01;
/** Tolleranze provate per raddrizzare (gradi): prima la linea dritta, poi gomiti sempre più fitti. */
const STRAIGHTEN_TOLERANCES = [Infinity, 0.35, 0.2, 0.12, 0.07, 0.04, 0.02];
/** Passo del controllo che una linea resti dove deve (km). */
const CHECK_KM = 1;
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
    // Le province che il percorso vero attraversa (per le deviazioni anche altre): la linea dritta non esce da lì.
    const allowed = new Set<number>([i, j]);
    if (detour) for (const p of pts) allowed.add(province[cellAt(nav, p)]!);
    allowed.delete(0);
    const straight = straighten(nav, pts, flags, (c) => allowed.has(province[c]!), (route.bridges ?? []).map((n) => nav.bridges[n]!.at));
    const { points, onRoad } = straight;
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
      stretch: straight.stretch,
    });
  }
  links.push(...harborLinks(nav, center, terrainFactor));
  for (const f of ferries) {
    const link = ferryLink(nav, center, f, terrainFactor);
    if (link) links.push(link);
    else skipped++;
  }
  links.sort((p, q) => p.a.localeCompare(q.a) || p.b.localeCompare(q.b));
  return { links, skipped };
}

/**
 * Raddrizza una linea (`points`, con `onRoad` per tratto) tra i suoi due estremi: tiene come gomiti fissi i ponti
 * (`bridges`, nel punto del ponte) e, tra un punto fisso e l'altro, la linea più semplice (Douglas–Peucker con la
 * tolleranza più grande) i cui tratti restano tutti su celle `allowed`. Dà anche `onRoad` per i tratti nuovi (per lo più
 * su strada o no) e `stretch`, quanto è più lunga la linea vera di quella dritta.
 */
export function straighten(
  nav: NavData,
  points: LngLat[],
  onRoad: boolean[],
  allowed: (cell: number) => boolean,
  bridges: LngLat[] = [],
): { points: LngLat[]; onRoad: boolean[]; stretch: number } {
  const trueKm = points.slice(1).reduce((km, p, i) => km + flatKm(points[i]!, p), 0);
  // I ponti entrano nella linea come punti (sul tratto più vicino), e restano fissi.
  points = [...points];
  onRoad = [...onRoad];
  const bridgePoints: LngLat[] = [];
  for (const b of bridges) {
    let best = -1;
    let bestKm = Infinity;
    for (let k = 1; k < points.length; k++) {
      const km = segmentKm(b, points[k - 1]!, points[k]!);
      if (km < bestKm) [best, bestKm] = [k, km];
    }
    if (best < 0 || bestKm > 3) continue;
    points.splice(best, 0, b);
    onRoad.splice(best, 0, onRoad[best - 1]!);
    bridgePoints.push(b);
  }
  const n = points.length;
  const segKm = points.slice(1).map((p, i) => flatKm(points[i]!, p));
  const fixed = new Map<number, LngLat>([
    [0, points[0]!],
    [n - 1, points[n - 1]!],
  ]);
  points.forEach((p, k) => {
    if (bridgePoints.includes(p)) fixed.set(k, p);
  });
  const at = (k: number) => fixed.get(k) ?? points[k]!;
  const clear = (a: LngLat, b: LngLat) => {
    const steps = Math.max(1, Math.ceil(flatKm(a, b) / CHECK_KM));
    for (let t = 0; t <= steps; t++) {
      const c = cellAt(nav, [a[0] + ((b[0] - a[0]) * t) / steps, a[1] + ((b[1] - a[1]) * t) / steps]);
      if (c < 0 || nav.grid.province[c] === 0 || !allowed(c)) return false;
    }
    return true;
  };
  const order = [...fixed.keys()].sort((x, y) => x - y);
  const kept: number[] = [0];
  for (let f = 1; f < order.length; f++) {
    const s0 = order[f - 1]!;
    const e0 = order[f]!;
    let piece: number[] | null = null;
    for (const tol of STRAIGHTEN_TOLERANCES) {
      const idx = dpIndexes(points, s0, e0, tol, at);
      if (idx.slice(1).every((k, i) => clear(at(idx[i]!), at(k)))) {
        piece = idx;
        break;
      }
    }
    // Nessuna linea semplice resta dentro: si tiene il percorso vero (appena semplificato).
    piece ??= dpIndexes(points, s0, e0, SIMPLIFY_DEG, at);
    kept.push(...piece.slice(1));
  }
  let lineKm = 0;
  const road = kept.slice(1).map((k, i) => {
    const from = kept[i]!;
    let km = 0;
    let onKm = 0;
    for (let s = from; s < k; s++) {
      km += segKm[s]!;
      if (onRoad[s]) onKm += segKm[s]!;
    }
    lineKm += flatKm(at(from), at(k));
    return onKm >= km / 2;
  });
  return {
    points: kept.map((k) => at(k)).map(([x, y]) => [round(x), round(y)]),
    onRoad: road,
    stretch: Math.round(Math.max(1, trueKm / Math.max(lineKm, 1e-6)) * 1000) / 1000,
  };
}

/** Douglas–Peucker tra gli indici `s` ed `e` (inclusi) con la tolleranza data: gli indici tenuti, in ordine. */
function dpIndexes(points: LngLat[], s: number, e: number, tolerance: number, at: (k: number) => LngLat): number[] {
  const keep = new Set([s, e]);
  const stack: [number, number][] = [[s, e]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let best = -1;
    let dmax = tolerance;
    for (let i = a + 1; i < b; i++) {
      const d = segmentDistance(points[i]!, at(a), at(b));
      if (d > dmax) [dmax, best] = [d, i];
    }
    if (best < 0) continue;
    keep.add(best);
    stack.push([a, best], [best, b]);
  }
  return [...keep].sort((x, y) => x - y);
}

/**
 * Approdi: per ogni provincia sulla costa una linea dal centro alla costa (dritta dove si può) e poi al punto in mare
 * (`nav.sea.harbor`) dove le armate si imbarcano e sbarcano. `b` è vuoto: l'approdo non porta a un'altra provincia.
 */
function harborLinks(nav: NavData, center: Map<string, LngLat>, terrainFactor?: (cell: number) => number): ProvinceLink[] {
  const out: ProvinceLink[] = [];
  const harbor = nav.sea?.harbor;
  if (!harbor) return out;
  nav.provinceIds.forEach((id, i) => {
    const cell = harbor[i]!;
    const from = center.get(id);
    if (cell < 0 || !from) return;
    const index = i + 1;
    const shore = shorePoint(nav, cell, index);
    if (!shore) return;
    const sea = cellCenter(nav, cell);
    const inside = (c: number) => nav.grid.province[c] === index;
    const walk: Route =
      flatKm(from, shore) < 0.01
        ? { points: [from, shore], onRoad: [false], rail: [0], terrain: [1], km: 0 }
        : (findRoute(nav, from, shore, { canEnter: inside, terrainFactor }) ?? { points: [from, shore], onRoad: [false], rail: [0], terrain: [1], km: flatKm(from, shore) });
    const land = walk.km > 0.01 ? straighten(nav, walk.points, walk.onRoad, inside) : { points: [from, shore] as LngLat[], onRoad: [true], stretch: 1 };
    const points = [...land.points, [round(sea[0]), round(sea[1])] as LngLat];
    const km = walk.km + flatKm(shore, sea);
    out.push({
      a: id,
      b: "",
      km: Math.round(km * 10) / 10,
      road: 1,
      detour: false,
      points,
      onRoad: [...land.onRoad, false],
      sea: [...land.onRoad.map(() => false), true],
      bridges: [],
      rail: false,
      harbor: true,
      stretch: land.stretch,
    });
  });
  return out;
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
  const straightA = legA.points.length > 1 && legA.km > 0.01 ? straighten(nav, legA.points, legA.onRoad, (c) => nav.grid.province[c] === ia) : { points: legA.points, onRoad: legA.onRoad, stretch: 1 };
  const straightB = legB.points.length > 1 && legB.km > 0.01 ? straighten(nav, legB.points, legB.onRoad, (c) => nav.grid.province[c] === ib) : { points: legB.points, onRoad: legB.onRoad, stretch: 1 };
  straightA.points.forEach((p, i) => add(p, i > 0 && straightA.onRoad[i - 1]!, false));
  straightB.points.forEach((p, i) => add(p, i > 0 && straightB.onRoad[i - 1]!, i === 0));
  if (pts.length < 2) return null;
  const keep = simplify(pts, road.map((r, i) => `${r}|${sea[i]}`), SIMPLIFY_DEG);
  let km = 0;
  let roadKm = 0;
  let landKm = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = flatKm(pts[i - 1]!, pts[i]!);
    km += d;
    if (road[i - 1]) roadKm += d;
    if (!sea[i - 1]) landKm += d;
  }
  // I tratti a terra durano quanto il percorso vero (che è più lungo delle linee dritte).
  const stretch = Math.round(Math.max(1, (legA.km + legB.km) / Math.max(landKm, 1e-6)) * 1000) / 1000;
  return {
    stretch,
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

/** Distanza in km dal punto al tratto a–b (in gradi, poi in km: va bene per tratti corti). */
function segmentKm(p: LngLat, a: LngLat, b: LngLat): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len));
  return flatKm(p, [a[0] + t * dx, a[1] + t * dy]);
}

function segmentDistance(p: LngLat, a: LngLat, b: LngLat): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
