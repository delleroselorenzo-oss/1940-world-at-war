import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";
import { cellAt, cellCenter, flatKm, landingPoint, linksCross, shoreOf, type LngLat, type MapData, type MapProjection, type NavData, type ProvinceLink } from "@waw/shared";
import { along, dist, insideRing, nearestOnRing, Paths, ringsOf, type Pt, type Shape } from "./planar.js";

// Approdi sulla costa disegnata (13/12/2026), uguale per tutte le mappe. Il puntino dove ci si imbarca e si sbarca è un
// punto della riga della costa che il giocatore vede: la forma semplificata della provincia (`provinces.geojson`,
// `borders.json`), proiettata come nel gioco. Mai un punto della griglia di movimento, che ha celle di 8–14 km e una costa
// sua, né un punto "un po' al largo". La strada che ci arriva resta a terra.

/** Tratto di confine di `borders.json`: con `b` vuoto è costa. */
export interface RawBorder {
  a: string;
  b: string;
  points: LngLat[];
}

/** Un puntino a meno di tanto (km) dallo spigolo con la provincia vicina non si capisce di chi è: si sta più in là. */
const CORNER_KM = 25;
/** Quanto costa, in km di strada, ogni km troppo vicino allo spigolo. */
const CORNER_WEIGHT = 2;

/** Le coste di ogni provincia, proiettate. */
export function coastsOf(borders: RawBorder[], proj: MapProjection): Map<string, Pt[][]> {
  const out = new Map<string, Pt[][]>();
  for (const { a, b, points } of borders) {
    if (a && b) continue;
    const id = a || b;
    out.set(id, [...(out.get(id) ?? []), points.map((p) => proj.project(p))]);
  }
  return out;
}

/**
 * La via più conveniente dal centro a un punto della costa, tutta dentro la forma: la più corta, ma lontana dagli spigoli
 * con le province vicine se la costa è lunga. `ok` dice se il punto va bene (`out` è la direzione del largo), `extra` aggiunge
 * altri km alla scelta (per esempio la distanza dalle navi).
 */
export function wayToCoast(
  from: Paths,
  chains: Pt[][],
  ok: (q: Pt, out: Pt) => boolean,
  extra: (q: Pt) => number = () => 0,
): { points: Pt[]; length: number } | null {
  let best: { points: Pt[]; length: number; cost: number } | null = null;
  for (const c of chains) {
    const total = c.slice(1).reduce((s, q, i) => s + dist(c[i]!, q), 0);
    const [first, last] = [c[0]!, c[c.length - 1]!];
    // Un'isola non ha spigoli: la sua costa è un giro chiuso.
    const corner = dist(first, last) < 0.01 ? 0 : Math.min(CORNER_KM, total / 4);
    for (let i = 1; i < c.length; i++) {
      const [a, b] = [c[i - 1]!, c[i]!];
      const l = dist(a, b);
      if (l < 1e-6) continue;
      for (const q of along([a, b], 4)) {
        const cost = Math.max(0, corner - Math.min(dist(q, first), dist(q, last))) * CORNER_WEIGHT + extra(q);
        if (dist(q, from.center) + cost >= (best?.cost ?? Infinity)) continue;
        const normals: Pt[] = [[(b[1] - a[1]) / l, -(b[0] - a[0]) / l], [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]];
        const out = normals.find((n) => !insideRing([q[0] + n[0] * 0.5, q[1] + n[1] * 0.5], from.ring));
        if (!out || !ok(q, out)) continue;
        const way = from.to(q);
        if (!way || way.length + cost >= (best?.cost ?? Infinity)) continue;
        best = { ...way, cost: way.length + cost };
      }
    }
  }
  return best;
}

/** Oltre questa distanza dalla cella delle navi il punto trovato sulla linea dritta non va: si cerca la costa lì davanti. */
const NEAR_SHIPS_KM = 25;
/** Quanto pesa, nella scelta, ogni km tra il puntino e la cella delle navi. */
const SHIPS_WEIGHT = 3;

/**
 * Porta la fine di ogni approdo di `links` sulla costa disegnata (mappe con le strade di `buildProvinceLinks`, l'Europa). La
 * linea prosegue dritta verso la cella delle navi e si ferma dove incontra la costa della provincia; se così non la incontra,
 * o prima passa sull'acqua, va a un altro punto della costa davanti alle navi, restando a terra. Modifica `links`; restituisce gli
 * approdi rifatti così e quelli che non hanno nessuna costa.
 */
export function landOnCoast(links: ProvinceLink[], nav: NavData, shapes: Shape[], borders: RawBorder[], proj: MapProjection): { rerouted: string[]; missing: string[] } {
  const coasts = coastsOf(borders, proj);
  const ringsById = new Map(shapes.map((s) => [s.id, ringsOf(s, proj)]));
  const all = [...ringsById.values()].flat();
  const onLand = (p: Pt) => all.some((r) => insideRing(p, r));
  const back = (p: Pt) => proj.unproject(p).map((v) => Math.round(v * 1e4) / 1e4) as LngLat;
  const roads = links.filter((l) => !l.harbor && !l.ferry);
  const rerouted: string[] = [];
  const missing: string[] = [];
  for (const h of links) {
    if (!h.harbor) continue;
    const index = nav.provinceIds.indexOf(h.a);
    const chains = coasts.get(h.a) ?? [];
    const ships = cellCenter(nav, nav.sea!.harbor[index]!);
    const oldKm = lineKm(h.points);
    /** La cella del punto non è di un'altra provincia: chi sbarca lì deve risultare in questa. */
    const free = (q: Pt) => [0, index + 1].includes(nav.grid.province[cellAt(nav, proj.unproject(q))] ?? -1);
    // L'ultimo punto è la costa della griglia, sulla stessa retta: si toglie, conta quella disegnata.
    const path = [...h.points.slice(0, -1), ships].map((p) => proj.project(p));
    let points = untilCoast(path, chains);
    const end = points?.at(-1);
    const dry = points && along(points, 0.5).every(onLand);
    if (!points || !end || !dry || !free(end) || flatKm(proj.unproject(end), ships) > NEAR_SHIPS_KM) {
      const rings = ringsById.get(h.a)!;
      const toShips = (q: Pt) => flatKm(proj.unproject(q), ships) * SHIPS_WEIGHT;
      // Prima un'altra linea dritta verso la costa, dall'ultimo gomito (la città da cui passa: Milano per la Lombardia) o dal
      // nodo, dentro la provincia e la città, davanti alle navi e senza incrociare strade; se non c'è, la via più corta dentro la forma.
      const start = path[path.length - 2]!;
      const ground = [...rings, ...all.filter((r) => insideRing(start, r))];
      const crosses = (q: Pt) => roads.some((m) => linksCross({ ...h, points: [back(start), back(q)] }, m));
      const straight = chains
        .flatMap((c) => along(c, 4))
        .filter((q) => toShips(q) <= NEAR_SHIPS_KM * SHIPS_WEIGHT && free(q) && along([start, q], 0.5).every((x) => ground.some((r) => insideRing(x, r))))
        .map((q) => ({ q, cost: dist(start, q) + toShips(q) }))
        .sort((x, y) => x.cost - y.cost)
        .find(({ q }) => !crosses(q));
      if (straight) points = [...path.slice(0, -1), straight.q];
      else {
        const ring = rings.find((r) => insideRing(path[0]!, r)) ?? [...rings].sort((r, s) => nearestOnRing(path[0]!, r).km - nearestOnRing(path[0]!, s).km)[0]!;
        points = wayToCoast(new Paths(path[0]!, ring), chains, free, toShips)?.points ?? null;
      }
      (points ? rerouted : missing).push(h.a);
    }
    if (!points) continue;
    // Il nodo resta quello delle altre strade della provincia, senza arrotondarlo di nuovo.
    h.points = [h.points[0]!, ...points.slice(1).map(back)];
    h.onRoad = h.points.slice(1).map(() => true);
    delete h.sea;
    // I tempi restano quelli della strada vera, se la linea è quella di prima; altrimenti contano i km della nuova.
    const km = lineKm(h.points);
    if (rerouted.includes(h.a)) h.stretch = Math.min(h.stretch ?? 1, 1.5);
    else h.stretch = Math.round(Math.max(1, ((h.stretch ?? 1) * oldKm) / Math.max(km, 1e-6)) * 1000) / 1000;
    h.km = Math.round(km * (h.stretch ?? 1) * 10) / 10;
  }
  return { rerouted, missing };
}

const lineKm = (pts: LngLat[]) => pts.slice(1).reduce((s, q, i) => s + flatKm(pts[i]!, q), 0);

/** La linea `path` fino al primo punto in cui incontra una delle coste, o null. */
function untilCoast(path: Pt[], coasts: Pt[][]): Pt[] | null {
  for (let i = 1; i < path.length; i++) {
    const [p, q] = [path[i - 1]!, path[i]!];
    let best = Infinity;
    for (const c of coasts)
      for (let k = 1; k < c.length; k++) {
        const [r, s] = [c[k - 1]!, c[k]!];
        const d = (q[0] - p[0]) * (s[1] - r[1]) - (q[1] - p[1]) * (s[0] - r[0]);
        if (d === 0) continue;
        const t = ((r[0] - p[0]) * (s[1] - r[1]) - (r[1] - p[1]) * (s[0] - r[0])) / d;
        const u = ((r[0] - p[0]) * (q[1] - p[1]) - (r[1] - p[1]) * (q[0] - p[0])) / d;
        if (t > 1e-9 && t <= 1 && u >= 0 && u <= 1 && t < best) best = t;
      }
    if (best < Infinity) return [...path.slice(0, i), [p[0] + (q[0] - p[0]) * best, p[1] + (q[1] - p[1]) * best]];
  }
  return null;
}

// --- Misura --------------------------------------------------------------------------------------------------------

/** Un puntino più lontano di così (km) dalla costa disegnata è fuori posto: 50 m, gli arrotondamenti delle coordinate. */
export const LANDING_TOLERANCE_KM = 0.05;

export interface LandingCheck {
  province: string;
  /** Distanza del puntino disegnato dalla costa della sua provincia (km veri). */
  offCoastKm: number;
  /** Km della strada dell'approdo fuori da ogni provincia, cioè sull'acqua. */
  wetKm: number;
  /** Distanza tra il puntino disegnato e il punto dove il motore fa salire e scendere le armate. */
  engineKm: number;
  /** Il motore considera il puntino dentro la sua provincia. */
  inProvince: boolean;
  /** Distanza tra il puntino e la cella dove attraccano le navi. */
  shipsKm: number;
}

/**
 * Misura gli approdi di una mappa contro la costa che si vede: `shapes` e `borders` sono i file che disegna il client, `nav`
 * la rete come la carica il gioco (`attachLinks`).
 */
export function checkLandings(map: Pick<MapData, "provinces">, nav: NavData, geo: FeatureCollection<Polygon | MultiPolygon, { id: string }>, borders: RawBorder[], proj: MapProjection): LandingCheck[] {
  const coasts = coastsOf(borders, proj);
  const rings = geo.features.flatMap((f) =>
    ringsOf({ id: f.properties.id, geometry: f.geometry }, proj).map((ring) => {
      const [xs, ys] = [ring.map((p) => p[0]), ring.map((p) => p[1])];
      return { ring, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as const };
    }),
  );
  const onLand = (p: Pt) => rings.some(({ ring, box }) => p[0] >= box[0] && p[1] >= box[1] && p[0] <= box[2] && p[1] <= box[3] && insideRing(p, ring));
  const known = new Set(map.provinces.map((p) => p.id));
  return nav.links!.filter((l) => l.harbor && known.has(l.a)).map((l) => {
    const index = nav.provinceIds.indexOf(l.a);
    const dot = l.points[l.points.length - 1]!;
    const p = proj.project(dot);
    const near = (coasts.get(l.a) ?? []).map((c) => nearestOnRing(p, c)).sort((x, y) => x.km - y.km)[0];
    const line = l.points.map((q) => proj.project(q));
    // L'ultimo tratto finisce esattamente sulla riga: si prova fino a un soffio prima.
    const samples = along(line, 0.5);
    const stepKm = lineKm(l.points) / Math.max(1, samples.length);
    const cell = nav.sea!.harbor[index]!;
    const engine = landingPoint(nav, index + 1) ? shoreOf(nav, cell, l.a) : null;
    return {
      province: l.a,
      offCoastKm: near ? flatKm(dot, proj.unproject(near.at)) : Infinity,
      wetKm: samples.filter((q) => !onLand(q)).length * stepKm,
      engineKm: engine ? flatKm(engine, dot) : Infinity,
      inProvince: nav.grid.province[cellAt(nav, dot)] === index + 1,
      shipsKm: flatKm(dot, cellCenter(nav, cell)),
    };
  });
}
