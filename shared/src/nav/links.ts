import { lerpLngLat, lngDelta } from "../geo.js";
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
/** Punti del percorso vero così vicini ai centri (km) non diventano gomiti. */
const TRIM_KM = 5;
/** C'è una ferrovia se in treno si fa almeno questa parte del collegamento. */
const RAIL_SHARE = 0.6;
/** Il treno può passare anche per altre province, se il suo viaggio non è più lungo di tanto rispetto alla strada. */
const RAIL_DETOUR = 1.5;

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
  /** Con `shapes`: incroci rimasti anche dopo i gomiti, da sistemare a mano. */
  crossings: [ProvinceLink, ProvinceLink][];
  /** Con `shapes`: coppie la cui strada non riesce a restare nelle due province (gomito sul confine scelto per non incrociare). */
  offBorder: string[];
}

export interface LinkBuildOptions {
  /**
   * Coppie di province confinanti (da `map.json`) che devono avere la loro strada: ogni provincia è collegata a tutte le
   * confinanti, anche con un confine corto sulla griglia o un giro lungo; senza nessun passaggio, una linea dritta.
   */
  neighbors?: readonly (readonly [string, string])[];
  /**
   * Province-città che fanno da nodo di passaggio: una strada dalla campagna intorno (C) a una sua confinante (N) che
   * passerebbe comunque vicino alla città (X) diventa la strada N–X, così chi marcia attraversa la città invece di
   * passare dal nodo della campagna e tornare indietro (es. Midlands → Bristol → South West).
   */
  cities?: readonly string[];
  /**
   * Forme vere delle province, per la rete senza incroci: ogni strada va dal centro di una provincia a un punto sul
   * confine in comune (`borderPoints`) e poi al centro dell'altra, e ogni metà resta dentro la sua provincia
   * (`provinceAt`). Mezze strade in province diverse non si incrociano mai, e quelle dritte dallo stesso centro nemmeno.
   */
  shapes?: {
    provinceAt: (p: LngLat) => string | null;
    /** Punti sul confine tra le due province (in qualsiasi ordine). */
    borderPoints: (a: string, b: string) => LngLat[];
  };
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
  options: LinkBuildOptions = {},
): LinkBuildResult {
  const { width, height, province } = nav.grid;
  const ids = nav.provinceIds;
  const center = new Map(
    [...centers].map(([id, at]) => [id, landPoint(nav, id, at)]),
  );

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
  const offBorder: string[] = [];
  /** Strade con il gomito sul confine che escono dalle loro province, con i punti del confine da provare. */
  const loose = new Map<ProvinceLink, LngLat[]>();
  const indexOf = new Map(ids.map((id, n) => [id, n + 1]));
  const required = new Set<string>();
  for (const [a, b] of options.neighbors ?? []) {
    const i = indexOf.get(a);
    const j = indexOf.get(b);
    if (i !== undefined && j !== undefined && i !== j) required.add(key(i, j));
  }
  // Con le forme vere contano solo le confinanti date; senza, anche quelle che si toccano sulla griglia.
  const pairs = options.shapes
    ? required
    : new Set([
        ...[...border]
          .filter(([, cells]) => cells >= MIN_BORDER_CELLS)
          .map(([k]) => k),
        ...required,
      ]);
  for (const k of pairs) {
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
    // Una deviazione lunga più del triplo della distanza in linea d'aria non è un vero collegamento tra le due, a meno
    // che le due province siano confinanti (vanno sempre collegate): senza passaggio, una linea dritta fuori strada.
    const must = required.has(k);
    if (!must && (!route || (detour && route.km > 3 * flatKm(from, to)))) {
      skipped++;
      continue;
    }
    if (!route) {
      route = {
        points: [from, to],
        onRoad: [false],
        rail: [0],
        terrain: [1],
        km: flatKm(from, to),
      };
      detour = true;
      canEnter = anyLand;
    }
    let roadKm = 0;
    for (let s = 1; s < route.points.length; s++)
      if (route.onRoad[s - 1])
        roadKm += flatKm(route.points[s - 1]!, route.points[s]!);

    // Ferrovia: lo stesso viaggio con un treno velocissimo e quasi senza soste; se lo prende per buona parte, c'è.
    const train = findRoute(nav, from, to, {
      canEnter,
      terrainFactor,
      rail: {
        boardMinutes: 1,
        speedAt: (c) => (canEnter(c) ? 1000 : 0),
        maxSpeedKmh: 1000,
      },
    });
    let railKm = 0;
    if (train)
      for (let s = 1; s < train.points.length; s++)
        if (train.rail[s - 1]! > 0)
          railKm += flatKm(train.points[s - 1]!, train.points[s]!);

    // Via i tratti lunghi zero (salita e discesa dalla strada nello stesso punto).
    const pts = [route.points[0]!];
    const flags: boolean[] = [];
    for (let s = 1; s < route.points.length; s++) {
      if (flatKm(route.points[s]!, pts[pts.length - 1]!) < 0.01) continue;
      pts.push(route.points[s]!);
      flags.push(route.onRoad[s - 1]!);
    }
    if (pts.length < 2) continue;
    // Via gli uncini vicino ai centri (la strada vera che esce dalla città e torna indietro): sono i punti a meno di
    // TRIM_KM dagli estremi; la linea dritta parte direttamente dal centro.
    for (let s = pts.length - 2; s >= 1; s--) {
      if (flatKm(pts[s]!, from) >= TRIM_KM && flatKm(pts[s]!, to) >= TRIM_KM)
        continue;
      pts.splice(s, 1);
      flags.splice(s, 1);
    }
    // Le province che il percorso vero attraversa (per le deviazioni anche altre): la linea dritta non esce da lì.
    const allowed = new Set<number>([i, j]);
    if (detour) for (const p of pts) allowed.add(province[cellAt(nav, p)]!);
    allowed.delete(0);
    const bridgeAt = (route.bridges ?? []).map((n) => nav.bridges[n]!.at);
    const inPair = (c: number) => allowed.has(province[c]!);
    let straight = straighten(nav, pts, flags, inPair, bridgeAt);
    const shaped = options.shapes
      ? throughBorder(a, b, from, to, bridgeAt, options.shapes)
      : null;
    if (options.shapes && !shaped?.inside) offBorder.push(`${a} – ${b}`);
    const crossing = shaped?.line;
    if (crossing) {
      const lineKm = crossing
        .slice(1)
        .reduce((km, p, n) => km + flatKm(crossing[n]!, p), 0);
      const onRoadShare = roadKm >= route.km / 2;
      straight = {
        points: crossing.map(([x, y]) => [round(x), round(y)] as LngLat),
        onRoad: crossing.slice(1).map(() => onRoadShare),
        stretch:
          Math.round(Math.max(1, route.km / Math.max(lineKm, 1e-6)) * 1000) /
          1000,
      };
    }
    const { points, onRoad } = straight;
    const link: ProvinceLink = {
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
    };
    links.push(link);
    if (shaped && !shaped.inside) loose.set(link, shaped.candidates);
  }
  links.push(...harborLinks(nav, center, terrainFactor));
  for (const f of ferries) {
    const link = ferryLink(nav, center, f, terrainFactor);
    if (link) links.push(link);
    else skipped++;
  }
  const result = links;
  const crossings: [ProvinceLink, ProvinceLink][] = [];
  if (options.shapes) {
    if (options.cities)
      throughCities(
        nav,
        links,
        loose,
        center,
        options.cities,
        options.shapes,
        terrainFactor,
      );
    harborsThroughCities(nav, links, center, options.cities ?? [], options.shapes);
    placeOnBorder(links, loose, options.shapes);
    secondElbow(links, options.shapes);
    forkFrom(links, options.shapes);
    viaNeighbor(nav, links, center, options.shapes, terrainFactor);
    forkFrom(links, options.shapes);
    alongTheCoast(nav, links, options.shapes, terrainFactor);
    harborsAtTheCoast(links, options.shapes);
    const roads = links.filter((l) => !l.harbor && !l.ferry);
    for (let n = 0; n < roads.length; n++)
      for (let m = n + 1; m < roads.length; m++)
        if (linksCross(roads[n]!, roads[m]!))
          crossings.push([roads[n]!, roads[m]!]);
  }
  railBetweenCenters(nav, links, center, terrainFactor);
  result.sort((p, q) => p.a.localeCompare(q.a) || p.b.localeCompare(q.b));
  return { links: result, skipped, crossings, offBorder };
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
  /** Tratti da evitare (es. perché incrociano un'altra strada). */
  avoid?: (a: LngLat, b: LngLat) => boolean,
): { points: LngLat[]; onRoad: boolean[]; stretch: number } {
  const trueKm = points
    .slice(1)
    .reduce((km, p, i) => km + flatKm(points[i]!, p), 0);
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
    if (avoid?.(a, b)) return false;
    const steps = Math.max(1, Math.ceil(flatKm(a, b) / CHECK_KM));
    for (let t = 0; t <= steps; t++) {
      const c = cellAt(nav, [
        a[0] + (lngDelta(a, b) * t) / steps,
        a[1] + ((b[1] - a[1]) * t) / steps,
      ]);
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
    stretch:
      Math.round(Math.max(1, trueKm / Math.max(lineKm, 1e-6)) * 1000) / 1000,
  };
}

/** Douglas–Peucker tra gli indici `s` ed `e` (inclusi) con la tolleranza data: gli indici tenuti, in ordine. */
function dpIndexes(
  points: LngLat[],
  s: number,
  e: number,
  tolerance: number,
  at: (k: number) => LngLat,
): number[] {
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
function harborLinks(
  nav: NavData,
  center: Map<string, LngLat>,
  terrainFactor?: (cell: number) => number,
): ProvinceLink[] {
  const out: ProvinceLink[] = [];
  const harbor = nav.sea?.harbor;
  if (!harbor) return out;
  nav.provinceIds.forEach((id, i) => {
    const cell = harbor[i]!;
    const from = center.get(id);
    if (cell < 0 || !from) return;
    const index = i + 1;
    // In fondo a un fiordo la cella di mare dell'approdo può non toccare la provincia: la costa è dove la retta dal centro
    // la incontra.
    const shore =
      shorePoint(nav, cell, index) ??
      coastOnLine(nav, from, cellCenter(nav, cell));
    if (!shore) return;
    const sea = cellCenter(nav, cell);
    const inside = (c: number) => nav.grid.province[c] === index;
    const walk: Route =
      flatKm(from, shore) < 0.01
        ? {
            points: [from, shore],
            onRoad: [false],
            rail: [0],
            terrain: [1],
            km: 0,
          }
        : (findRoute(nav, from, shore, { canEnter: inside, terrainFactor }) ?? {
            points: [from, shore],
            onRoad: [false],
            rail: [0],
            terrain: [1],
            km: flatKm(from, shore),
          });
    // Come nel gioco di riferimento la linea è dritta dal centro al punto in mare: il tratto a terra arriva dove la
    // retta tocca la costa (i tempi restano quelli della strada vera, con `stretch`).
    const coast = coastOnLine(nav, from, sea) ?? shore;
    const landKm = Math.max(flatKm(from, coast), 1e-6);
    const land = {
      points: [from, coast].map(([x, y]) => [round(x), round(y)] as LngLat),
      onRoad: [true],
      stretch: Math.round(Math.max(1, walk.km / landKm) * 1000) / 1000,
    };
    const points = [...land.points, [round(sea[0]), round(sea[1])] as LngLat];
    const km = walk.km + flatKm(coast, sea);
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
function ferryLink(
  nav: NavData,
  center: Map<string, LngLat>,
  f: FerrySpec,
  terrainFactor?: (cell: number) => number,
): ProvinceLink | null {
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
    findRoute(nav, from, to, {
      canEnter: (c) => nav.grid.province[c] === index,
      terrainFactor,
    }) ?? {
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
  const straightA =
    legA.points.length > 1 && legA.km > 0.01
      ? straighten(
          nav,
          legA.points,
          legA.onRoad,
          (c) => nav.grid.province[c] === ia,
        )
      : { points: legA.points, onRoad: legA.onRoad, stretch: 1 };
  const straightB =
    legB.points.length > 1 && legB.km > 0.01
      ? straighten(
          nav,
          legB.points,
          legB.onRoad,
          (c) => nav.grid.province[c] === ib,
        )
      : { points: legB.points, onRoad: legB.onRoad, stretch: 1 };
  straightA.points.forEach((p, i) =>
    add(p, i > 0 && straightA.onRoad[i - 1]!, false),
  );
  straightB.points.forEach((p, i) =>
    add(p, i > 0 && straightB.onRoad[i - 1]!, i === 0),
  );
  if (pts.length < 2) return null;
  const keep = simplify(
    pts,
    road.map((r, i) => `${r}|${sea[i]}`),
    SIMPLIFY_DEG,
  );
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
  const stretch =
    Math.round(
      Math.max(1, (legA.km + legB.km) / Math.max(landKm, 1e-6)) * 1000,
    ) / 1000;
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
    bridges: [...(legA.bridges ?? []), ...(legB.bridges ?? [])].map(
      (n) => nav.bridges[n]!.id,
    ),
    rail: false,
    ferry: f.name,
    ...(f.strait ? { strait: f.strait } : {}),
  };
}

/**
 * Ferrovia sui collegamenti finali (dopo gli spostamenti sulle città e sui nodi vicini): c'è se tra i due centri un treno,
 * libero di passare anche per altre province, fa almeno `RAIL_SHARE` del viaggio sui binari e il viaggio non è più lungo
 * di `RAIL_DETOUR` volte la strada. Serve perché la ferrovia vera spesso esce dalle due province (Roma–Napoli passa per la
 * campagna) e perché i collegamenti spostati sulle città prendevano la ferrovia di quelli di prima. Non per traghetti e approdi.
 */
export function railBetweenCenters(
  nav: NavData,
  links: ProvinceLink[],
  center: ReadonlyMap<string, LngLat>,
  terrainFactor?: (cell: number) => number,
): void {
  const anyLand = (c: number) => nav.grid.province[c] !== 0;
  for (const l of links) {
    if (l.rail || l.harbor || l.ferry) continue;
    const from = center.get(l.a);
    const to = center.get(l.b);
    if (!from || !to) continue;
    const train = findRoute(nav, from, to, {
      canEnter: anyLand,
      terrainFactor,
      rail: { boardMinutes: 1, speedAt: (c) => (anyLand(c) ? 1000 : 0), maxSpeedKmh: 1000 },
    });
    if (!train) continue;
    let railKm = 0;
    let km = 0;
    for (let s = 1; s < train.points.length; s++) {
      const d = flatKm(train.points[s - 1]!, train.points[s]!);
      km += d;
      if (train.rail[s - 1]! > 0) railKm += d;
    }
    if (railKm >= RAIL_SHARE * km && km <= RAIL_DETOUR * l.km) l.rail = true;
  }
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
        if (
          x < 0 ||
          y < 0 ||
          x >= width ||
          y >= height ||
          province[y * width + x] !== index
        )
          continue;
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
function simplify(
  points: LngLat[],
  kind: string[],
  tolerance: number,
): number[] {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  for (let i = 1; i < kind.length; i++)
    if (kind[i] !== kind[i - 1]) keep[i] = 1;
  const fixed = [...keep.keys()].filter((i) => keep[i]);
  const stack: [number, number][] = fixed
    .slice(1)
    .map((e, k) => [fixed[k]!, e]);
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
  const dx = lngDelta(a, b);
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t =
    len === 0
      ? 0
      : Math.max(
          0,
          Math.min(1, (lngDelta(a, p) * dx + (p[1] - a[1]) * dy) / len),
        );
  return flatKm(p, [a[0] + t * dx, a[1] + t * dy]);
}

function segmentDistance(p: LngLat, a: LngLat, b: LngLat): number {
  const dx = lngDelta(a, b);
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t =
    len === 0
      ? 0
      : Math.max(
          0,
          Math.min(1, (lngDelta(a, p) * dx + (p[1] - a[1]) * dy) / len),
        );
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Passo (km) dei controlli che una mezza strada resti nella sua provincia, e quanto può uscirne (bordi semplificati). */
const SHAPE_STEP_KM = 0.5;
const SHAPE_SLACK_KM = 1.5;
/** Punti del confine provati al massimo per ogni coppia (dai più vicini alla linea dritta). */
const MAX_BORDER_TRIES = 120;

type Shapes = NonNullable<LinkBuildOptions["shapes"]>;

function samplesOf(p: LngLat, q: LngLat): LngLat[] {
  const steps = Math.max(1, Math.ceil(flatKm(p, q) / SHAPE_STEP_KM));
  const out: LngLat[] = [];
  for (let t = 0; t <= steps; t++)
    out.push([
      p[0] + (lngDelta(p, q) * t) / steps,
      p[1] + ((q[1] - p[1]) * t) / steps,
    ]);
  return out;
}

/** Il tratto da `p` a `q` resta in `id` (a parte qualche campione e vicino agli estremi `ends`, centro e confine)? */
function segmentInside(
  p: LngLat,
  q: LngLat,
  id: string,
  ends: readonly LngLat[],
  shapes: Shapes,
): boolean {
  let misses = 0;
  const slack = Math.ceil(SHAPE_SLACK_KM / SHAPE_STEP_KM);
  for (const x of samplesOf(p, q)) {
    if (ends.some((e) => flatKm(x, e) < SHAPE_SLACK_KM)) continue;
    if (shapes.provinceAt(x) !== id && ++misses > slack) return false;
  }
  return true;
}

/**
 * Linea della strada tra i centri di `a` e `b` senza uscire dalle due province: dritta se passa solo da `a` e poi da
 * `b`, altrimenti con un gomito su un punto del confine in comune (prima i ponti sul confine, poi i punti che allungano
 * meno), con ogni metà dritta dentro la sua provincia (`inside`). Mezze strade dritte dallo stesso centro non si
 * incrociano, e quelle in province diverse nemmeno: così la rete non ha incroci. Null senza confine in comune.
 */
function throughBorder(
  a: string,
  b: string,
  from: LngLat,
  to: LngLat,
  bridges: readonly LngLat[],
  shapes: Shapes,
): { line: LngLat[]; inside: boolean; candidates: LngLat[] } | null {
  // Dritta: prima `a`, poi `b`, una volta sola.
  let phase = 0;
  let misses = 0;
  let straightOk = true;
  const slack = Math.ceil(SHAPE_SLACK_KM / SHAPE_STEP_KM);
  for (const x of samplesOf(from, to)) {
    const here = shapes.provinceAt(x);
    if (phase === 0 && here === b) phase = 1;
    if (here === (phase === 0 ? a : b)) continue;
    if (++misses > slack) {
      straightOk = false;
      break;
    }
  }
  if (straightOk) return { line: [from, to], inside: true, candidates: [] };
  const onBorder = shapes.borderPoints(a, b);
  if (!onBorder.length) return null;
  const nearBorder = (p: LngLat) => onBorder.some((q) => flatKm(p, q) < 3);
  const extra = (p: LngLat) => flatKm(from, p) + flatKm(p, to);
  const byExtra = [...onBorder].sort((p, q) => extra(p) - extra(q));
  const candidates = [
    ...bridges.filter(nearBorder),
    ...byExtra.slice(0, MAX_BORDER_TRIES),
  ];
  // Un gomito solo sul confine, con le due metà dritte dentro le loro province.
  for (const x of candidates)
    if (
      segmentInside(from, x, a, [from, x], shapes) &&
      segmentInside(to, x, b, [to, x], shapes)
    )
      return { line: [from, x, to], inside: true, candidates };
  // Nessun punto tiene tutte e due le metà dentro: per ora il più vicino alla linea dritta, poi si sceglie quello che
  // non incrocia le altre strade (`placeOnBorder`).
  return {
    line: [from, candidates[0]!, to],
    inside: false,
    candidates: [...bridges.filter(nearBorder), ...byExtra],
  };
}

/** La strada passa dalla città se il giro dal suo centro è al massimo questo multiplo della linea tra i due centri. */
const CITY_DETOUR = 1.15;
/** Giro massimo quando la città è più vicina alla confinante del nodo della campagna. */
const CITY_DETOUR_CLOSER = 1.4;

/**
 * Città come nodo di passaggio (`LinkBuildOptions.cities`): ogni strada C–N, con C la campagna intorno alla città X
 * (la confinante con almeno metà del suo confine), che passando da X si allunga al massimo di `CITY_DETOUR` diventa
 * N–X (resta la strada X–C). Si sceglie la città che
 * allunga meno. La nuova linea passa dal confine tra N e C e attraversa C fino alla città.
 */
function throughCities(
  nav: NavData,
  links: ProvinceLink[],
  loose: Map<ProvinceLink, LngLat[]>,
  center: ReadonlyMap<string, LngLat>,
  cities: readonly string[],
  shapes: Shapes,
  terrainFactor?: (cell: number) => number,
): void {
  const isRoad = (l: ProvinceLink) => !l.harbor && !l.ferry;
  const linked = (a: string, b: string) =>
    links.some(
      (l) =>
        isRoad(l) && ((l.a === a && l.b === b) || (l.a === b && l.b === a)),
    );
  const cityList = cities.filter((x) => center.has(x));
  // La campagna di ogni città: la confinante con cui ha almeno metà del suo confine di terra (i punti del confine in
  // comune sono uno ogni pochi km, quindi contarli basta).
  const host = new Map<string, string>();
  for (const x of cityList) {
    const around = links
      .filter((l) => isRoad(l) && (l.a === x || l.b === x))
      .map((l) => (l.a === x ? l.b : l.a));
    const share = around.map(
      (n) => [n, shapes.borderPoints(x, n).length] as const,
    );
    const total = share.reduce((sum, [, k]) => sum + k, 0);
    const [top, k] = share.reduce((b, c) => (c[1] > b[1] ? c : b), [
      "",
      0,
    ] as const);
    if (top && total > 0 && k >= total / 2) host.set(x, top);
  }
  // Più giri: una strada appena spostata su una città (South West–Midlande diventa South West–Bristol… e poi
  // Midlande–Bristol) può a sua volta passare da un'altra città.
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const l of [...links]) {
      // Anche le strade verso un'altra città (Midlande–Bristol passa da Birmingham); la campagna `c` non è mai una città.
      if (!isRoad(l)) continue;
      let best: { city: string; from: string; to: string; ratio: number } | null =
        null;
      for (const [c, n] of [
        [l.a, l.b],
        [l.b, l.a],
      ] as const) {
        const pc = center.get(c)!;
        const pn = center.get(n)!;
        const direct = flatKm(pc, pn);
        if (cityList.includes(c)) continue;
        for (const x of cityList) {
          if (x === n || host.get(x) !== c || linked(x, n)) continue;
          const px = center.get(x)!;
          const ratio =
            (flatKm(pn, px) + flatKm(px, pc)) / Math.max(direct, 1e-6);
          // Passa dalla città se il giro è corto, o anche un po' più lungo quando la città sta più vicina alla confinante del
          // nodo della campagna (Birmingham, nelle Midlande, è sulla strada verso Norfolk e il Galles).
          const closer = flatKm(pn, px) < direct;
          if ((ratio <= CITY_DETOUR || (closer && ratio <= CITY_DETOUR_CLOSER)) && (!best || ratio < best.ratio))
            best = { city: x, from: n, to: c, ratio };
        }
      }
      if (!best) continue;
      const from = center.get(best.from)!;
      const to = center.get(best.city)!;
      const route = findRoute(nav, from, to, {
        canEnter: (c) => nav.grid.province[c] !== 0,
        terrainFactor,
      });
      const km = route?.km ?? flatKm(from, to);
      let roadKm = 0;
      if (route)
        for (let k = 1; k < route.points.length; k++)
          if (route.onRoad[k - 1])
            roadKm += flatKm(route.points[k - 1]!, route.points[k]!);
      // Dritta verso la città, o con un gomito sul confine tra N e la campagna (il più vicino alla linea dritta), senza
      // incrociare le altre strade; se non si può, la strada resta quella di prima.
      const border = [...shapes.borderPoints(best.from, best.to)].sort(
        (p, q) =>
          flatKm(from, p) + flatKm(p, to) - flatKm(from, q) - flatKm(q, to),
      );
      // Le strade ancora da sistemare sul confine (`loose`) si spostano dopo: non contano.
      const others = links.filter((m) => m !== l && isRoad(m) && !loose.has(m));
      const probe = { ...l };
      // Anche con i gomiti della strada di prima (verso la città invece che verso il nodo della campagna): Lazio–Napoli
      // diventa Roma–Napoli col gomito che girava intorno al golfo di Gaeta.
      const inner = l.a === best.from ? l.points.slice(1, -1) : [...l.points].reverse().slice(1, -1);
      const tries: LngLat[][] = [[from, to], ...border.map((x) => [from, x, to]), ...(inner.length ? [[from, ...inner, to]] : [])];
      const line = tries.find((pts) => {
        probe.points = pts;
        return (
          seaKm(pts, shapes) <= SEA_SLACK_KM &&
          !others.some((m) => linksCross(probe, m))
        );
      });
      if (!line) continue;
      const points: LngLat[] = line.map(([x, y]) => [round4(x), round4(y)]);
      const lineKm = points
        .slice(1)
        .reduce((sum, p, k) => sum + flatKm(points[k]!, p), 0);
      const road = Math.round((roadKm / Math.max(km, 1e-6)) * 100) / 100;
      const replaced: ProvinceLink = {
        a: best.from,
        b: best.city,
        km: Math.round(km * 10) / 10,
        road,
        detour: true,
        points,
        onRoad: points.slice(1).map(() => road >= 0.5),
        bridges: (route?.bridges ?? []).map((n) => nav.bridges[n]!.id),
        rail: l.rail,
        stretch:
          Math.round(Math.max(1, km / Math.max(lineKm, 1e-6)) * 1000) / 1000,
      };
      links[links.indexOf(l)] = replaced;
      loose.delete(l);
      if (border.length) loose.set(replaced, border);
      moved = true;
    }
    if (!moved) break;
  }
}

/** Un approdo passa dalla città se la sua linea le passa entro questa distanza. */
const HARBOR_CITY_KM = 12;

/**
 * Approdi che attraversano una città (Lombardia: dal nodo a nord fino al mare ligure passando da Milano): la linea fa un
 * gomito sul centro della città, così si unisce alla strada campagna–città e prosegue da lì. Solo se non incrocia altre
 * strade e non passa sul mare. I tempi restano quelli della strada vera (`stretch`).
 */
function harborsThroughCities(nav: NavData, links: ProvinceLink[], center: ReadonlyMap<string, LngLat>, cities: readonly string[], shapes: Shapes): void {
  const roads = links.filter((l) => !l.harbor && !l.ferry);
  for (const h of links) {
    if (!h.harbor || h.points.length < 3) continue;
    const node = h.points[0]!;
    const coast = h.points[h.points.length - 2]!;
    const sea = h.points[h.points.length - 1]!;
    let best: { at: LngLat; km: number } | null = null;
    for (const x of cities) {
      const at = center.get(x);
      if (!at || x === h.a || flatKm(at, node) < 1) continue;
      const off = segmentKm(at, node, coast);
      const along = flatKm(node, at);
      if (off <= HARBOR_CITY_KM && along < flatKm(node, coast) && (!best || along < best.km)) best = { at, km: along };
    }
    if (!best) continue;
    // Dalla città la linea va dritta al punto in mare: la costa è dove questa retta la tocca.
    const shore = coastOnLine(nav, best.at, sea) ?? coast;
    const pts: LngLat[] = [node, [round4(best.at[0]), round4(best.at[1])], [round4(shore[0]), round4(shore[1])], sea];
    const probe = { ...h, points: pts.slice(0, -1) };
    // Sul mare al massimo quanto l'approdo di prima (le coste frastagliate contano qualche km anche lì).
    if (seaKm(pts.slice(0, -1), shapes) > Math.max(SEA_SLACK_KM, seaKm([node, coast], shapes) + SEA_SLACK_KM) || roads.some((m) => linksCross(probe, m))) continue;
    const oldLand = flatKm(node, coast);
    const newLand = flatKm(node, best.at) + flatKm(best.at, shore);
    h.points = pts;
    h.onRoad = [true, true, false];
    h.sea = [false, false, true];
    h.stretch = Math.round(Math.max(1, ((h.stretch ?? 1) * oldLand) / newLand) * 1000) / 1000;
  }
}

/** Il punto dell'approdo sta a tanti km dalla costa vera, lungo la linea. */
export const HARBOR_OFFSHORE_KM = 1.5;

/**
 * Approdi alla costa vera (6/12/2026): la linea finiva sulla cella di mare della griglia (0,1°), anche 5–8 km al largo.
 * Ora la terra arriva fin dove la linea lascia davvero la provincia (forme vere) e il puntino in mare sta a
 * `HARBOR_OFFSHORE_KM` oltre. Solo disegno della rete: le navi e gli imbarchi usano sempre la cella di mare dell'approdo.
 */
function harborsAtTheCoast(links: ProvinceLink[], shapes: Shapes): void {
  for (const h of links) {
    if (!h.harbor || h.points.length < 2) continue;
    // Ultimo punto della linea ancora sulla terra (passo di 100 m).
    let at: { k: number; p: LngLat } | null = null;
    for (let k = 0; k < h.points.length - 1; k++) {
      const a = h.points[k]!;
      const b = h.points[k + 1]!;
      const steps = Math.max(1, Math.ceil(flatKm(a, b) / 0.1));
      for (let t = 0; t <= steps; t++) {
        const p: LngLat = lerpLngLat(a, b, t / steps);
        if (shapes.provinceAt(p) !== null) at = { k, p };
      }
    }
    if (!at) continue;
    const a = h.points[at.k]!;
    const b = h.points[at.k + 1]!;
    const segKm = flatKm(a, b);
    const left = flatKm(at.p, b);
    if (segKm < 1e-6 || left < 0.05) continue;
    const go = Math.min(HARBOR_OFFSHORE_KM, left) / segKm;
    const dot: LngLat = [round4(at.p[0] + lngDelta(a, b) * go), round4(at.p[1] + (b[1] - a[1]) * go)];
    const coast: LngLat = [round4(at.p[0]), round4(at.p[1])];
    const onRoad = h.onRoad ?? h.points.slice(1).map(() => true);
    const sea = h.sea ?? h.points.slice(1).map(() => false);
    h.points = [...h.points.slice(0, at.k + 1), coast, dot];
    // Il tratto fino alla costa è a terra (anche se prima finiva in mare); l'ultimo è il mare.
    h.onRoad = [...onRoad.slice(0, at.k), sea[at.k] ? true : (onRoad[at.k] ?? true), false];
    h.sea = [...sea.slice(0, at.k).map(() => false), false, true];
  }
}

/** Ogni km fuori dalle due province pesa come questi km di strada in più, nella scelta del gomito sul confine. */
const OUTSIDE_WEIGHT = 4;

/**
 * Strade con un gomito sul confine ma che escono dalle loro province: per ognuna il punto del confine con cui non
 * incrocia nessun'altra strada, preferendo quello che esce meno dalle due province (e poi la linea più corta). Tre giri,
 * perché spostarne una può liberarne un'altra.
 */
function placeOnBorder(
  links: ProvinceLink[],
  loose: ReadonlyMap<ProvinceLink, LngLat[]>,
  shapes: Shapes,
): void {
  const current = new Map([...loose.keys()].map((l) => [l, l]));
  const outsideKm = (p: LngLat, q: LngLat, id: string) => {
    const pts = samplesOf(p, q);
    return (
      (pts.filter((x) => shapes.provinceAt(x) !== id).length * flatKm(p, q)) /
      pts.length
    );
  };
  const ordered = new Map<ProvinceLink, LngLat[]>();
  for (const [l, candidates] of loose) {
    const from = l.points[0]!;
    const to = l.points[l.points.length - 1]!;
    const score = (x: LngLat) =>
      flatKm(from, x) +
      flatKm(x, to) +
      OUTSIDE_WEIGHT * (outsideKm(from, x, l.a) + outsideKm(to, x, l.b));
    const scored = candidates
      .map((x) => [x, score(x)] as const)
      .sort((p, q) => p[1] - q[1]);
    ordered.set(
      l,
      scored.map(([x]) => x),
    );
  }
  for (let pass = 0; pass < 3; pass++)
    for (const [original, candidates] of ordered) {
      const l = current.get(original)!;
      const others = links.filter((m) => m !== l && !m.harbor && !m.ferry);
      const from = l.points[0]!;
      const to = l.points[l.points.length - 1]!;
      for (const x of candidates) {
        const points: LngLat[] = [from, [round4(x[0]), round4(x[1])], to];
        const candidate = {
          ...l,
          points,
          onRoad: [l.road >= 0.5, l.road >= 0.5],
          stretch:
            Math.round(
              Math.max(1, l.km / (flatKm(from, x) + flatKm(x, to))) * 1000,
            ) / 1000,
        };
        // Mai sul mare: una strada che passa sopra un golfo o un estuario non si capisce.
        if (seaKm(points, shapes) > SEA_SLACK_KM) continue;
        if (others.some((m) => linksCross(candidate, m))) continue;
        links[links.indexOf(l)] = candidate;
        current.set(original, candidate);
        break;
      }
    }
}

/** Km di mare (o di terra fuori dal gioco) che una strada può attraversare: estuari stretti, coste semplificate. */
const SEA_SLACK_KM = 2;
/** Una strada spostata su un nodo vicino può allungarsi al massimo di tanto. */
const NEIGHBOR_DETOUR = 2;

/** Km della linea fuori da ogni provincia (mare, laghi, terra fuori dal gioco). */
function seaKm(points: readonly LngLat[], shapes: Shapes): number {
  let km = 0;
  for (let k = 1; k < points.length; k++) {
    const pts = samplesOf(points[k - 1]!, points[k]!);
    const step =
      flatKm(points[k - 1]!, points[k]!) / Math.max(1, pts.length - 1);
    for (const x of pts.slice(1)) if (shapes.provinceAt(x) === null) km += step;
  }
  return km;
}

/** Punti provati lungo una strada da cui diramarsi (frazioni della sua lunghezza). */
const FORK_STEPS = 20;

/**
 * Strade che passano sul mare (C–N): la linea segue per un tratto un'altra strada che parte da C (o da N) e da lì gira
 * verso l'altro capo, come una strada che si biforca (es. Bristol–Powys parte sulla strada Bristol–Midlands e poi piega
 * verso Powys, invece di attraversare l'estuario del Severn). Il collegamento resta C–N; si sceglie la linea più corta
 * senza mare e senza incroci.
 */
function forkFrom(links: ProvinceLink[], shapes: Shapes): void {
  const isRoad = (l: ProvinceLink) => !l.harbor && !l.ferry;
  for (const l of [...links]) {
    if (
      !isRoad(l) ||
      !links.includes(l) ||
      seaKm(l.points, shapes) <= SEA_SLACK_KM
    )
      continue;
    const others = links.filter((m) => m !== l && isRoad(m));
    let best: { points: LngLat[]; km: number } | null = null;
    for (const [c, n] of [
      [l.a, l.b],
      [l.b, l.a],
    ] as const) {
      const start = c === l.a ? l.points[0]! : l.points[l.points.length - 1]!;
      const end = c === l.a ? l.points[l.points.length - 1]! : l.points[0]!;
      for (const m of others) {
        if (m.a !== c && m.b !== c) continue;
        if (m.a === n || m.b === n) continue;
        // La strada da seguire, a partire da C.
        const path = m.a === c ? m.points : [...m.points].reverse();
        const cum = [0];
        for (let k = 1; k < path.length; k++)
          cum.push(cum[k - 1]! + flatKm(path[k - 1]!, path[k]!));
        const total = cum[cum.length - 1]!;
        for (let step = 1; step < FORK_STEPS; step++) {
          const d = (total * step) / FORK_STEPS;
          let k = 1;
          while (k < path.length - 1 && cum[k]! < d) k++;
          const t = (d - cum[k - 1]!) / Math.max(cum[k]! - cum[k - 1]!, 1e-9);
          const fork: LngLat = [
            round4(path[k - 1]![0] + (path[k]![0] - path[k - 1]![0]) * t),
            round4(path[k - 1]![1] + (path[k]![1] - path[k - 1]![1]) * t),
          ];
          const pts: LngLat[] = [start, ...path.slice(1, k), fork, end];
          const km = pts
            .slice(1)
            .reduce((sum, p, i) => sum + flatKm(pts[i]!, p), 0);
          if (best && km >= best.km) continue;
          if (seaKm(pts, shapes) > SEA_SLACK_KM) continue;
          const probe = { ...l, points: c === l.a ? pts : [...pts].reverse() };
          if (others.some((o) => linksCross(probe, o))) continue;
          best = { points: probe.points, km };
        }
      }
    }
    if (!best) continue;
    const trueKm =
      (l.stretch ?? 1) *
      l.points.slice(1).reduce((sum, p, i) => sum + flatKm(l.points[i]!, p), 0);
    links[links.indexOf(l)] = {
      ...l,
      points: best.points,
      onRoad: best.points.slice(1).map(() => l.road >= 0.5),
      stretch:
        Math.round(Math.max(1, trueKm / Math.max(best.km, 1e-6)) * 1000) / 1000,
    };
  }
}

/**
 * Strade che passano ancora sul mare (C–N): si spostano su un nodo vicino M già collegato a C, come se proseguissero la
 * strada C–M e da M girassero verso N (es. South West → Bristol → Powys invece di South West → Powys sopra il canale
 * di Bristol). La nuova strada M–N è dritta o con un gomito su un confine di N, senza mare e senza incroci; si sceglie
 * quella che allunga meno (al massimo `NEIGHBOR_DETOUR`). C resta collegata a N passando da M.
 */
function viaNeighbor(
  nav: NavData,
  links: ProvinceLink[],
  center: ReadonlyMap<string, LngLat>,
  shapes: Shapes,
  terrainFactor?: (cell: number) => number,
): void {
  const isRoad = (l: ProvinceLink) => !l.harbor && !l.ferry;
  const linked = (a: string, b: string) =>
    links.some(
      (l) =>
        isRoad(l) && ((l.a === a && l.b === b) || (l.a === b && l.b === a)),
    );
  for (const l of [...links]) {
    if (
      !isRoad(l) ||
      !links.includes(l) ||
      seaKm(l.points, shapes) <= SEA_SLACK_KM
    )
      continue;
    const others = links.filter((m) => m !== l && isRoad(m));
    // La linea migliore: senza mare (entro il margine) e, a parità, che allunga meno; se nessuna è senza mare, quella con
    // meno mare purché almeno dimezzi quello di adesso.
    const now = seaKm(l.points, shapes);
    let best: {
      points: LngLat[];
      from: string;
      to: string;
      ratio: number;
      sea: number;
    } | null = null;
    const better = (sea: number, ratio: number) => {
      const wet = Math.max(0, sea - SEA_SLACK_KM);
      if (!best) return wet < now / 2;
      const bestWet = Math.max(0, best.sea - SEA_SLACK_KM);
      return wet < bestWet || (wet === bestWet && ratio < best.ratio);
    };
    for (const [c, n] of [
      [l.a, l.b],
      [l.b, l.a],
    ] as const) {
      const pc = center.get(c)!;
      const pn = center.get(n)!;
      const direct = flatKm(pc, pn);
      for (const m of others) {
        const mid = m.a === c ? m.b : m.b === c ? m.a : null;
        if (mid && !isRoad(m)) continue;
        if (!mid || mid === n || linked(mid, n)) continue;
        const pm = center.get(mid);
        if (!pm) continue;
        const elbows = [
          ...shapes.borderPoints(n, c),
          ...shapes.borderPoints(n, mid),
        ];
        const tries: LngLat[][] = [[pm, pn], ...elbows.map((x) => [pm, x, pn])];
        for (const pts of tries) {
          const lineKm = pts
            .slice(1)
            .reduce((sum, p, k) => sum + flatKm(pts[k]!, p), 0);
          const ratio = (flatKm(pc, pm) + lineKm) / Math.max(direct, 1e-6);
          if (ratio > NEIGHBOR_DETOUR) continue;
          const sea = seaKm(pts, shapes);
          if (!better(sea, ratio)) continue;
          const probe = { ...l, points: pts };
          if (others.some((o) => linksCross(probe, o))) continue;
          best = { points: pts, from: mid, to: n, ratio, sea };
        }
      }
    }
    // Se la strada da M a N c'è già (e non passa sul mare) basta togliere C–N: si arriva lo stesso passando da M.
    const dry = (x: string, y: string) =>
      others.some(
        (o) =>
          ((o.a === x && o.b === y) || (o.a === y && o.b === x)) &&
          seaKm(o.points, shapes) <= SEA_SLACK_KM,
      );
    // m = M–(un capo di l) e una strada asciutta tra M e l'altro capo.
    const existing = others.find((m) => {
      const end =
        m.a === l.a || m.a === l.b
          ? m.a
          : m.b === l.a || m.b === l.b
            ? m.b
            : null;
      if (!end) return false;
      const mid = end === m.a ? m.b : m.a;
      const other = end === l.a ? l.b : l.a;
      if (mid === other) return false;
      return (
        seaKm(m.points, shapes) <= SEA_SLACK_KM &&
        dry(mid, other) &&
        twoHopRatio(l, m, center) <= NEIGHBOR_DETOUR
      );
    });
    if (!best && existing) {
      links.splice(links.indexOf(l), 1);
      continue;
    }
    if (!best) continue;
    const from = center.get(best.from)!;
    const to = center.get(best.to)!;
    const route = findRoute(nav, from, to, {
      canEnter: (c) => nav.grid.province[c] !== 0,
      terrainFactor,
    });
    const km = route?.km ?? flatKm(from, to);
    const points = best.points.map(
      ([x, y]) => [round4(x), round4(y)] as LngLat,
    );
    const lineKm = points
      .slice(1)
      .reduce((sum, p, k) => sum + flatKm(points[k]!, p), 0);
    links[links.indexOf(l)] = {
      ...l,
      a: best.from,
      b: best.to,
      km: Math.round(km * 10) / 10,
      detour: true,
      points,
      onRoad: points.slice(1).map(() => l.road >= 0.5),
      bridges: (route?.bridges ?? []).map((n) => nav.bridges[n]!.id),
      stretch:
        Math.round(Math.max(1, km / Math.max(lineKm, 1e-6)) * 1000) / 1000,
    };
  }
}

/**
 * Quanto si allunga andare da un capo all'altro di `l` passando dal nodo che `m` ha in comune con un capo di `l` (e la
 * strada da quel nodo all'altro capo): rapporto tra le distanze dei centri.
 */
function twoHopRatio(
  l: ProvinceLink,
  m: ProvinceLink,
  center: ReadonlyMap<string, LngLat>,
): number {
  const ends = [l.a, l.b];
  const shared = ends.includes(m.a) ? m.a : m.b;
  const mid = shared === m.a ? m.b : m.a;
  const other = ends.find((e) => e !== shared)!;
  const p = (id: string) => center.get(id)!;
  return (
    (flatKm(p(other), p(mid)) + flatKm(p(mid), p(shared))) /
    Math.max(flatKm(p(l.a), p(l.b)), 1e-6)
  );
}

/**
 * Ultima risorsa per le strade ancora sul mare (coste a fiordi, golfi): la linea segue la strada vera via terra,
 * semplificata con i gomiti che servono a restare sulla terra (`straighten`), senza incrociare le altre.
 */
function alongTheCoast(
  nav: NavData,
  links: ProvinceLink[],
  shapes: Shapes,
  terrainFactor?: (cell: number) => number,
): void {
  const isRoad = (l: ProvinceLink) => !l.harbor && !l.ferry;
  const land = (c: number) => nav.grid.province[c] !== 0;
  const wet = (l: ProvinceLink) => seaKm(l.points, shapes) > SEA_SLACK_KM;
  // Due giri: nel primo non contano gli incroci con le strade ancora sul mare (si sistemano anche loro).
  for (let pass = 0; pass < 2; pass++)
    for (const l of [...links]) {
      if (!isRoad(l) || !links.includes(l)) continue;
      const now = seaKm(l.points, shapes);
      if (now <= SEA_SLACK_KM) continue;
      const from = l.points[0]!;
      const to = l.points[l.points.length - 1]!;
      const route = findRoute(nav, from, to, { canEnter: land, terrainFactor });
      if (!route) continue;
      const others = links.filter(
        (m) => m !== l && isRoad(m) && (pass > 0 || !wet(m)),
      );
      const probe = { ...l };
      const avoid = (p: LngLat, q: LngLat) => {
        probe.points = [p, q];
        return others.some((m) => linksCross(probe, m));
      };
      const line = straighten(nav, route.points, route.onRoad, land, [], avoid);
      if (seaKm(line.points, shapes) >= now) continue;
      const candidate = {
        ...l,
        points: line.points,
        onRoad: line.onRoad,
        stretch: line.stretch,
      };
      if (others.some((m) => linksCross(candidate, m))) continue;
      links[links.indexOf(l)] = candidate;
    }
}

/** Passo (gradi) dei punti provati per il secondo gomito. */
const ELBOW_GRID_DEG = 0.1;

/**
 * Ultima risorsa per gli incroci rimasti (province in due pezzi, corridoi): una delle due strade prende un secondo
 * gomito, scelto tra i punti dentro le sue due province, e il gomito sul confine; vince la linea più corta che non
 * incrocia niente.
 */
function secondElbow(links: ProvinceLink[], shapes: Shapes): void {
  const roads = () => links.filter((l) => !l.harbor && !l.ferry);
  for (let pass = 0; pass < 3; pass++) {
    const list = roads();
    const crossing: ProvinceLink[] = [];
    for (let n = 0; n < list.length; n++)
      for (let m = n + 1; m < list.length; m++)
        if (linksCross(list[n]!, list[m]!)) crossing.push(list[n]!, list[m]!);
    if (!crossing.length) return;
    for (const l of [...new Set(crossing)].sort((p, q) => q.km - p.km)) {
      if (!links.includes(l)) continue;
      const others = roads().filter((m) => m !== l);
      if (!others.some((m) => linksCross(l, m))) continue;
      const from = l.points[0]!;
      const to = l.points[l.points.length - 1]!;
      const border = shapes.borderPoints(l.a, l.b);
      if (!border.length) continue;
      const lng = [from[0], to[0], ...border.map((p) => p[0])];
      const lat = [from[1], to[1], ...border.map((p) => p[1])];
      const [x0, x1, y0, y1] = [
        Math.min(...lng) - 0.5,
        Math.max(...lng) + 0.5,
        Math.min(...lat) - 0.5,
        Math.max(...lat) + 0.5,
      ];
      const elbows: LngLat[] = [];
      for (let x = x0; x <= x1; x += ELBOW_GRID_DEG)
        for (let y = y0; y <= y1; y += ELBOW_GRID_DEG) {
          const id = shapes.provinceAt([x, y]);
          if (id === l.a || id === l.b) elbows.push([round4(x), round4(y)]);
        }
      const borderTries = [...border]
        .sort(
          (p, q) =>
            flatKm(from, p) + flatKm(p, to) - flatKm(from, q) - flatKm(q, to),
        )
        .slice(0, 15);
      let best: LngLat[] | null = null;
      let bestKm = Infinity;
      const probe = { ...l };
      for (const x of borderTries)
        for (const y of elbows) {
          const inA = shapes.provinceAt(y) === l.a;
          const pts: LngLat[] = inA
            ? [from, y, [round4(x[0]), round4(x[1])], to]
            : [from, [round4(x[0]), round4(x[1])], y, to];
          const km = pts
            .slice(1)
            .reduce((sum, p, n) => sum + flatKm(pts[n]!, p), 0);
          if (km >= bestKm) continue;
          probe.points = pts;
          if (others.some((m) => linksCross(probe, m))) continue;
          [best, bestKm] = [pts, km];
        }
      if (!best) continue;
      const line = best;
      links[links.indexOf(l)] = {
        ...l,
        points: line,
        onRoad: line.slice(1).map(() => l.road >= 0.5),
        stretch: Math.round(Math.max(1, l.km / bestKm) * 1000) / 1000,
      };
    }
  }
}

function round4(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** Ultimo punto di terra sulla retta da `from` (a terra) a `sea` (in mare), cioè dove la retta tocca la costa. */
function coastOnLine(nav: NavData, from: LngLat, sea: LngLat): LngLat | null {
  const steps = Math.max(1, Math.ceil(flatKm(from, sea) / 0.25));
  let last: LngLat | null = null;
  for (let t = 0; t <= steps; t++) {
    const p: LngLat = [
      from[0] + (lngDelta(from, sea) * t) / steps,
      from[1] + ((sea[1] - from[1]) * t) / steps,
    ];
    const c = cellAt(nav, p);
    if (c >= 0 && nav.grid.province[c] !== 0) last = p;
  }
  return last;
}

/** Le due linee si incrociano (non contano i punti in comune, come i centri delle province)? */
export function linksCross(l: ProvinceLink, m: ProvinceLink): boolean {
  for (let i = 1; i < l.points.length; i++)
    for (let j = 1; j < m.points.length; j++)
      if (
        segmentsCross(
          l.points[i - 1]!,
          l.points[i]!,
          m.points[j - 1]!,
          m.points[j]!,
        )
      )
        return true;
  return false;
}

function segmentsCross(p: LngLat, q: LngLat, r: LngLat, s: LngLat): boolean {
  const same = (x: LngLat, y: LngLat) =>
    Math.abs(lngDelta(y, x)) < 1e-4 && Math.abs(x[1] - y[1]) < 1e-4;
  if (same(p, r) || same(p, s) || same(q, r) || same(q, s)) return false;
  const side = (a: LngLat, b: LngLat, c: LngLat) =>
    Math.sign(lngDelta(a, b) * (c[1] - a[1]) - (b[1] - a[1]) * lngDelta(a, c));
  return side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0;
}
