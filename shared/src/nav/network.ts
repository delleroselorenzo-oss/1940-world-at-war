import { lerpLngLat, lngDelta } from "../geo.js";
import { landShare, MOVEMENT, travelKmh } from "../data/movement.js";
import { NAVAL } from "../data/naval.js";
import { roadSpeedFactor } from "../data/terrain.js";
import type { LngLat, ProvinceLink } from "../map/types.js";
import { cellAt, flatKm } from "./grid.js";
import { MinHeap } from "./heap.js";
import { findRoute, joinRoutes, type Route } from "./route.js";
import { isNavigable } from "./sea.js";
import type { Bridge, NavData } from "./types.js";

// Marcia sulla rete fissa tra le province (`nav.links`, passo 2 di docs/proposta-rete-strade.md).
//
//  - Da una provincia all'altra si passa solo lungo i collegamenti: la strada vera tra i due centri, o uno sterrato.
//  - Dentro la provincia di partenza e in quella d'arrivo ci si muove liberamente (fuori strada, sulla griglia): serve
//    per salire sulla rete da dove si è (un punto di sbarco, il posto dove si è divisa l'armata) e per scendere dove si
//    va (un ponte da distruggere, un'armata nemica fuori dalla strada).
//  - Chi è fermo su un collegamento (fermato a metà strada, o dal combattimento) riparte lungo quel collegamento.
//  - Un ponte distrutto interrompe il collegamento che lo attraversa, finché vicino non c'è un ponte di barche.
//  - Negli stretti (Messina, Øresund…) il collegamento è un traghetto: sosta per imbarcarsi e traversata alla velocità
//    dei trasporti; è chiuso se lo stretto è chiuso o se ci sono navi nemiche (`ferryOpen`).
//  - Le province sulla costa hanno l'approdo (`harbor`): un collegamento che dal centro va a un punto della costa disegnata,
//    dove ci si imbarca e si sbarca (`landingPoint`); finisce lì, tutto a terra, e non porta a un'altra provincia (`b` = 0).
//  - Le linee sono dritte ma i tempi sono quelli della strada vera: `stretch` allunga i tratti a terra.
//  - Il treno si prende sui collegamenti con la ferrovia, alla velocità più bassa tra le due province; salire e
//    scendere si fa nei centri delle province, o nel punto del collegamento dove la marcia parte o finisce (chi va a metà
//    di una strada con la ferrovia scende lì, invece di arrivare al centro dopo e tornare indietro a piedi).
//
// Il grafo è piccolo (un nodo per provincia, ~850 collegamenti): Dijkstra sul tempo di viaggio, con ogni nodo
// "a piedi" e "in treno" come in `findRoute`.

export interface NetworkOptions {
  /** La provincia (indice in `nav.provinceIds` + 1) si può attraversare? */
  canEnterProvince(index: number): boolean;
  /** Ponti distrutti (indici in `nav.bridges`). */
  closedBridges?: ReadonlySet<number>;
  /** Passaggi aperti dai ponti di barche (per i tratti fuori rete, come in `findRoute`). */
  openPassages?: ReadonlySet<number>;
  /** Dove sono i ponti di barche: uno vicino a un ponte distrutto (o a un fiume senza ponte) riapre il collegamento. */
  pontoons?: readonly LngLat[];
  /**
   * Passare a guado i fiumi senza ponte (ponte mai esistito, `Bridge.historic` falso, o distrutto) con una sosta di
   * `MOVEMENT.fordMinutes`; senza, lì il collegamento è chiuso e si gira intorno.
   */
  ford?: boolean;
  /**
   * Il genio costruisce un ponte di barche dove il fiume non ha ponte: la sosta dura questi minuti (al posto del guado)
   * e alla fine il ponte resta.
   */
  build?: number;
  speedKmh: number;
  /** Moltiplicatore della velocità fuori strada nella cella (il terreno). */
  terrainFactor?(cell: number): number;
  /** Moltiplicatore della velocità a piedi per cella che vale per intero anche su strada (territorio nemico); il treno no. */
  territoryFactor?(cell: number): number;
  rail?: { boardMinutes: number; speedAt(cell: number): number; maxSpeedKmh: number };
  /** Il traghetto si può prendere? (`strait`: id dello stretto o null; `at`: metà della traversata). Predefinito: sì. */
  ferryOpen?(strait: string | null, at: LngLat): boolean;
}

/** Un'armata entro questa distanza da un collegamento ci sta sopra. */
const ON_LINK_KM = 0.5;
/** Un ponte di barche entro questa distanza da un ponte distrutto riapre il collegamento. */
const PONTOON_KM = 15;
/** Se il tratto fuori rete non trova un percorso (centro sulla costa, celle strette) si va in linea retta fin qui. */
const STRAIGHT_KM = 15;
/** Campione del terreno lungo i collegamenti, in km. */
const SAMPLE_KM = 2;

interface NetLink {
  /** Province agli estremi (indice + 1). */
  a: number;
  b: number;
  points: LngLat[];
  /** Km dall'inizio a ogni punto. */
  cum: number[];
  onRoad: boolean[];
  /** Per ogni tratto: celle campione del terreno (una per tipo) e quante volte compare. */
  samples: { cells: number[]; counts: number[] }[];
  /** Province attraversate (indice + 1). */
  provinces: number[];
  /** Ponti attraversati, con la distanza dall'inizio. */
  bridges: { index: number; along: number }[];
  rail: boolean;
  /** Km veri / km della linea: i tratti a terra durano di più (le linee sono dritte, le strade no). */
  stretch: number;
  /** Per ogni tratto: in mare (traghetto). */
  sea: boolean[];
  /** Traghetto: stretto attraversato (o null) e metà della traversata; null se il collegamento è tutto via terra. */
  ferry: { strait: string | null; at: LngLat } | null;
  /** Riquadro [lng0, lat0, lng1, lat1]. */
  box: [number, number, number, number];
}

interface Net {
  links: NetLink[];
  /** Centro (nodo) di ogni provincia che ha almeno un collegamento. */
  node: Map<number, LngLat>;
  /** Punto di imbarco e sbarco di ogni provincia con un approdo: la fine della sua linea, sulla costa. */
  landing: Map<number, LngLat>;
  adj: Map<number, number[]>;
}

const nets = new WeakMap<NavData, Net | null>();

function networkOf(nav: NavData): Net | null {
  if (nets.has(nav)) return nets.get(nav)!;
  let net: Net | null = null;
  if (nav.links && nav.links.length > 0) {
    const indexOf = new Map(nav.provinceIds.map((id, i) => [id, i + 1]));
    const bridgeOf = new Map(nav.bridges.map((b, i) => [b.id, i]));
    const links: NetLink[] = [];
    const node = new Map<number, LngLat>();
    const landing = new Map<number, LngLat>();
    const adj = new Map<number, number[]>();
    for (const l of nav.links) {
      const a = indexOf.get(l.a);
      // Un approdo non porta a un'altra provincia: b = 0.
      const b = l.harbor ? 0 : indexOf.get(l.b);
      if (!a || b === undefined || (b === 0 && !l.harbor) || l.points.length < 2) continue;
      const cum = [0];
      for (let i = 1; i < l.points.length; i++) cum.push(cum[i - 1]! + flatKm(l.points[i - 1]!, l.points[i]!));
      const provinces = new Set<number>(b > 0 ? [a, b] : [a]);
      const samples = l.points.slice(1).map((p, i) => {
        const q = l.points[i]!;
        const n = Math.max(1, Math.ceil((cum[i + 1]! - cum[i]!) / SAMPLE_KM));
        const byKind = new Map<number, { cell: number; count: number }>();
        for (let k = 0; k < n; k++) {
          const t = (k + 0.5) / n;
          const cell = cellAt(nav, lerpLngLat(q, p, t));
          if (cell < 0) continue;
          if (nav.grid.province[cell]! > 0) provinces.add(nav.grid.province[cell]!);
          // Una cella per terreno e provincia: la velocità dipende da tutti e due (il terreno e chi la tiene).
          const kind = (nav.grid.terrain?.[cell] ?? 0) * 100_000 + nav.grid.province[cell]!;
          const entry = byKind.get(kind);
          if (entry) entry.count++;
          else byKind.set(kind, { cell, count: 1 });
        }
        return { cells: [...byKind.values()].map((e) => e.cell), counts: [...byKind.values()].map((e) => e.count) };
      });
      const bridges = (l.bridges ?? [])
        .map((id) => bridgeOf.get(id))
        .filter((i): i is number => i !== undefined)
        .map((index) => ({ index, along: project(l.points, cum, nav.bridges[index]!.at).along }));
      const k = links.length;
      links.push({ a, b, points: l.points, cum, onRoad: l.onRoad ?? l.points.slice(1).map(() => l.road >= 0.5), samples, provinces: [...provinces], bridges, rail: (l.rail ?? false) && !l.ferry, stretch: l.stretch ?? 1, sea: l.sea ?? l.points.slice(1).map(() => false), ferry: ferryOf(l), box: [Math.min(...l.points.map((q) => q[0])), Math.min(...l.points.map((q) => q[1])), Math.max(...l.points.map((q) => q[0])), Math.max(...l.points.map((q) => q[1]))] });
      if (!node.has(a)) node.set(a, l.points[0]!);
      if (l.harbor) landing.set(a, l.points[l.points.length - 1]!);
      if (b > 0 && !node.has(b)) node.set(b, l.points[l.points.length - 1]!);
      for (const p of b > 0 ? [a, b] : [a]) adj.set(p, [...(adj.get(p) ?? []), k]);
    }
    net = { links, node, landing, adj };
  }
  nets.set(nav, net);
  return net;
}

/** Provincia sotto il punto come indice + 1 (0 = mare o fuori mappa), come nella griglia. */
function provinceAt(nav: NavData, p: LngLat): number {
  const c = cellAt(nav, p);
  return c < 0 ? 0 : nav.grid.province[c]!;
}

/** Traghetto del collegamento: lo stretto e il punto a metà della traversata. */
function ferryOf(l: { ferry?: string; strait?: string; sea?: boolean[]; points: LngLat[] }): NetLink["ferry"] {
  const i = l.ferry ? (l.sea ?? []).indexOf(true) : -1;
  if (i < 0) return null;
  const [a, b] = [l.points[i]!, l.points[i + 1]!];
  return { strait: l.strait ?? null, at: lerpLngLat(a, b, 0.5) };
}

/** La mappa ha la rete fissa tra le province? */
export function hasNetwork(nav: NavData): boolean {
  return networkOf(nav) !== null;
}

/** Centro della provincia sulla rete (il nodo dove arrivano i suoi collegamenti), o null se non ne ha. `provinceIndex` è l'indice in `nav.provinceIds` + 1. */
export function networkNode(nav: NavData, provinceIndex: number): LngLat | null {
  return networkOf(nav)?.node.get(provinceIndex) ?? null;
}

/**
 * Dove le armate della provincia si imbarcano e sbarcano: il puntino dell'approdo sulla costa, lo stesso disegnato sulla
 * mappa (13/12/2026). Null se la provincia non ha un approdo sulla rete. `provinceIndex` è l'indice in `nav.provinceIds` + 1.
 */
export function landingPoint(nav: NavData, provinceIndex: number): LngLat | null {
  return networkOf(nav)?.landing.get(provinceIndex) ?? null;
}

/**
 * Unisce la rete fissa (`links.json`: collegamenti e ponti dove le linee passano i fiumi) alla rete di movimento. Da usare
 * sempre quando si carica una mappa. Il puntino dell'approdo sta sulla riga della costa, quindi a metà tra terra e mare: se
 * la sua cella della griglia risulta tutta mare passa alla provincia (le navi ci entrano lo stesso), così chi è sul puntino
 * è in quella provincia e non "in mare". Non modifica `nav`.
 */
export function attachLinks(nav: NavData, file: { links: ProvinceLink[]; bridges?: Bridge[] }): NavData {
  const province = nav.grid.province.slice();
  const indexOf = new Map(nav.provinceIds.map((id, i) => [id, i + 1]));
  for (const l of file.links) {
    if (!l.harbor) continue;
    const cell = cellAt(nav, l.points[l.points.length - 1]!);
    if (cell >= 0 && province[cell] === 0) province[cell] = indexOf.get(l.a) ?? 0;
  }
  return { ...nav, grid: { ...nav.grid, province }, links: file.links, bridges: [...nav.bridges.filter((b) => !b.network), ...(file.bridges ?? [])] };
}

/**
 * Le armate stanno sempre sulla rete (deciso il 19/11/2026): il punto stesso se è già su un centro o su una strada,
 * altrimenti il centro della provincia (o, in mare, il punto di strada più vicino; in una provincia senza strade resta lì).
 * Senza rete (mappe di prova) il punto resta quello.
 */
export function networkPoint(nav: NavData, p: LngLat): LngLat {
  const net = networkOf(nav);
  if (!net) return p;
  const here = provinceAt(nav, p);
  const node = net.node.get(here);
  if (node && flatKm(node, p) < ON_LINK_KM) return node;
  if (nearestLink(net, p, ON_LINK_KM, true)) return p;
  if (node) return node;
  // Un'isola senza strade né approdo: l'armata resta dov'è (la guarnigione di Malta finiva a Catania, 13/12/2026).
  if (here > 0) return p;
  return nearestLink(net, p, 1000, true)?.at ?? p;
}

/** Punto più vicino di una polilinea, con la distanza dall'inizio. */
function project(points: LngLat[], cum: number[], p: LngLat): { at: LngLat; along: number; km: number; seg: number } {
  let best = { at: points[0]!, along: 0, km: Infinity, seg: 0 };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    // In gradi con la longitudine accorciata dalla latitudine: basta per trovare il punto più vicino.
    const k = Math.cos((p[1] * Math.PI) / 180);
    const dx = lngDelta(a, b) * k;
    const dy = b[1] - a[1];
    const len = dx * dx + dy * dy;
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((lngDelta(a, p) * k) * dx + (p[1] - a[1]) * dy) / len));
    const at: LngLat = lerpLngLat(a, b, t);
    const km = flatKm(at, p);
    if (km < best.km) best = { at, along: cum[i - 1]! + (cum[i]! - cum[i - 1]!) * t, km, seg: i - 1 };
  }
  return best;
}

/** Collegamento più vicino al punto entro `maxKm`, con il punto sul collegamento. */
function nearestLink(net: Net, p: LngLat, maxKm: number, landOnly = false): { link: number; at: LngLat; along: number; km: number; seg: number } | null {
  let best: { link: number; at: LngLat; along: number; km: number; seg: number } | null = null;
  // Margine in gradi (generoso: un grado di longitudine è più corto di uno di latitudine) per scartare in fretta.
  const pad = maxKm / 40;
  for (let link = 0; link < net.links.length; link++) {
    const [x0, y0, x1, y1] = net.links[link]!.box;
    if (Math.abs(lngDelta([(x0 + x1) / 2, 0], p)) > (x1 - x0) / 2 + pad || p[1] < y0 - pad || p[1] > y1 + pad) continue;
    const l = net.links[link]!;
    const r = project(l.points, l.cum, p);
    if (landOnly && l.sea[r.seg]) continue;
    if (r.km <= maxKm && (!best || r.km < best.km)) best = { link, ...r };
  }
  return best;
}

/**
 * Il collegamento `l` è una strada della provincia `index` e dal suo centro fino a `along` resta dentro la provincia
 * (o sull'acqua)? Una linea dritta verso un vicino può uscire e rientrare lungo un confine frastagliato.
 */
function insideFromNode(nav: NavData, l: NetLink, index: number, along: number): boolean {
  if (l.a !== index && l.b !== index) return false;
  const start = l.a === index ? 0 : l.cum[l.cum.length - 1]!;
  const n = Math.max(1, Math.ceil(Math.abs(along - start) / (SAMPLE_KM / 2)));
  for (let k = 0; k <= n; k++) {
    const p = provinceAt(nav, pointAlong(l, start + ((along - start) * k) / n));
    if (p !== 0 && p !== index) return false;
  }
  return true;
}

/** Tocco sulla mappa vicino alla rete: entro questa distanza da un centro si va al centro… */
const SNAP_NODE_KM = 8;
/** …entro questa da un collegamento si va su quel punto della strada. */
const SNAP_LINK_KM = 3;

/**
 * Dove va un'armata se il giocatore tocca `at`: il centro della provincia toccata, o il punto della strada se ha toccato
 * un collegamento. Mai un punto fuori dalla rete. Senza rete (mappe di prova) il punto resta quello.
 */
export function snapToNetwork(nav: NavData, from: LngLat, at: LngLat): LngLat {
  const net = networkOf(nav);
  if (!net) return at;
  const index = provinceAt(nav, at);
  const node = net.node.get(index) ?? null;
  if (node && flatKm(node, at) <= SNAP_NODE_KM) return node;
  if (index === 0) {
    // In mare: il punto stesso (10/12/2026, come nel gioco di riferimento): l'armata si imbarca e ci va col trasporto,
    // e lì resta in attesa di ordini. Non il punto di strada più vicino, che può essere un ponte sull'acqua.
    const cell = cellAt(nav, at);
    if (nav.sea && cell >= 0 && isNavigable(nav, cell)) return at;
    // Acqua non navigabile (un lago) davanti a una città: il centro più vicino.
    for (const n of net.node.values()) if (flatKm(n, at) <= SNAP_NODE_KM) return n;
  }
  // Solo un punto di una strada della provincia toccata, e dentro la provincia: vicino al confine la strada più vicina
  // può essere quella tra due vicini, o un collegamento verso il vicino nel tratto di là dal confine (Hedmark–Värmland).
  const near = nearestLink(net, at, SNAP_LINK_KM, true);
  if (near && provinceAt(nav, near.at) === index && insideFromNode(nav, net.links[near.link]!, index, near.along)) {
    const l = net.links[near.link]!;
    const total = l.cum[l.cum.length - 1]!;
    if (near.along <= SNAP_NODE_KM) return l.points[0]!;
    if (total - near.along <= SNAP_NODE_KM) return l.points[l.points.length - 1]!;
    return near.at;
  }
  void from;
  return node ?? nearestLink(net, at, 1000, true)?.at ?? at;
}

/**
 * Il pezzo di collegamento `c` (da `from` a `to` lungo `l`) spezzato nei punti dei guadi (distanze dall'inizio del
 * collegamento): `fordAfter` dice quali tratti cominciano su un guado.
 */
function splitAt(c: { points: LngLat[]; onRoad: boolean[]; seg: number[] }, l: NetLink, from: number, to: number, fords: number[]) {
  const out = { points: [c.points[0]!], onRoad: [] as boolean[], seg: [] as number[], fordAfter: [] as number[] };
  if (!fords.length) return { ...c, fordAfter: [] as number[] };
  const dir = to >= from ? 1 : -1;
  // Distanza lungo il collegamento di ogni punto del pezzo.
  let along = from;
  const pending = [...fords].sort((x, y) => (x - y) * dir);
  for (let i = 1; i < c.points.length; i++) {
    const p = c.points[i - 1]!;
    const q = c.points[i]!;
    const len = flatKm(p, q);
    const end = along + dir * len;
    while (pending.length && (pending[0]! - along) * dir >= 0 && (end - pending[0]!) * dir > 0) {
      const d = pending.shift()!;
      const t = len === 0 ? 0 : Math.abs(d - along) / len;
      const at: LngLat = lerpLngLat(p, q, t);
      out.points.push(at);
      out.onRoad.push(c.onRoad[i - 1]!);
      out.seg.push(c.seg[i - 1]!);
      out.fordAfter.push(out.seg.length);
    }
    out.points.push(q);
    out.onRoad.push(c.onRoad[i - 1]!);
    out.seg.push(c.seg[i - 1]!);
    along = end;
  }
  void l;
  return out;
}

/** Punto del collegamento a `d` km dall'inizio. */
function pointAlong(l: NetLink, d: number): LngLat {
  let i = 1;
  while (i < l.points.length - 1 && l.cum[i]! < d) i++;
  const a = l.points[i - 1]!;
  const b = l.points[i]!;
  const len = l.cum[i]! - l.cum[i - 1]!;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, (d - l.cum[i - 1]!) / len));
  return lerpLngLat(a, b, t);
}

/** Pezzo di collegamento tra due distanze dall'inizio (al contrario se `from` > `to`). */
function cut(l: NetLink, from: number, to: number): { points: LngLat[]; onRoad: boolean[]; seg: number[] } {
  const reverse = from > to;
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const at = (d: number): LngLat => pointAlong(l, d);
  const points: LngLat[] = [at(lo)];
  const seg: number[] = [];
  for (let i = 1; i < l.points.length; i++) {
    if (l.cum[i]! <= lo) continue;
    if (l.cum[i]! >= hi) {
      points.push(at(hi));
      seg.push(i - 1);
      break;
    }
    points.push(l.points[i]!);
    seg.push(i - 1);
  }
  if (points.length < 2) {
    points.push(at(hi));
    seg.push(0);
  }
  const onRoad = seg.map((s) => l.onRoad[s] ?? false);
  if (reverse) {
    points.reverse();
    onRoad.reverse();
    seg.reverse();
  }
  return { points, onRoad, seg };
}

/**
 * Percorso più rapido da `from` a `to` sulla rete (vedi in cima). Null se la mappa non ha la rete o se non si arriva.
 */
export function findNetworkRoute(nav: NavData, from: LngLat, to: LngLat, options: NetworkOptions): Route | null {
  const net = networkOf(nav);
  if (!net) return null;
  const { speedKmh: speed, rail } = options;
  const terrainOf = options.terrainFactor ?? (() => 1);
  const territoryOf = options.territoryFactor ?? (() => 1);
  const province = nav.grid.province;
  const minutes = (km: number, kmh: number) => (km / kmh) * 60;

  // Tempo e terreno di ogni tratto di un collegamento (a piedi), calcolati una volta per percorso.
  const segCache = new Map<number, number[]>();
  const segTerrain = (link: number): number[] => {
    let out = segCache.get(link);
    if (!out) {
      const l = net.links[link]!;
      out = l.samples.map((s, i) => {
        let n = 0;
        let time = 0;
        s.cells.forEach((cell, k) => {
          const f = terrainOf(cell);
          time += s.counts[k]! / ((l.onRoad[i] ? roadSpeedFactor(f) : f) * territoryOf(cell));
          n += s.counts[k]!;
        });
        return n > 0 ? n / time : 1;
      });
      segCache.set(link, out);
    }
    return out;
  };
  const footKmh = (road: boolean, terrain: number) => speed * landShare(road, terrain);
  const ferryKmh = travelKmh(NAVAL.transportKmh);
  const ferryBoard = MOVEMENT.ferryBoardMinutes / MOVEMENT.speedFactor;

  /** Il collegamento si può percorrere tra le due distanze (territorio e ponti)? */
  /** Si passa il fiume: sul ponte ("open"), a guado ("ford") o no ("closed"). */
  const crossingOf = (b: { index: number }): "open" | "ford" | "closed" => {
    const bridge = nav.bridges[b.index]!;
    if (bridge.historic !== false && !options.closedBridges?.has(b.index)) return "open";
    if ((options.pontoons ?? []).some((p) => flatKm(p, bridge.at) <= PONTOON_KM)) return "open";
    return options.ford || options.build ? "ford" : "closed";
  };
  const bridgeOpen = (b: { index: number }) => crossingOf(b) !== "closed";
  const fordMinutes = options.build ?? MOVEMENT.fordMinutes / MOVEMENT.speedFactor;
  const linkOpen = (link: number, lo = 0, hi = Infinity) => {
    const l = net.links[link]!;
    if (!l.provinces.every((p) => options.canEnterProvince(p))) return false;
    if (l.ferry && options.ferryOpen && !options.ferryOpen(l.ferry.strait, l.ferry.at)) return false;
    return l.bridges.every((b) => b.along < lo || b.along > hi || bridgeOpen(b));
  };
  /**
   * Il pezzo del collegamento tra le distanze `lo` e `hi` si può percorrere? Conta solo il territorio di quel pezzo:
   * per arrivare a metà di una strada verso un vicino dove non si può entrare basta la parte di qua dal confine.
   */
  const pieceOpen = (link: number, lo: number, hi: number) => {
    const l = net.links[link]!;
    if (l.ferry && options.ferryOpen && !options.ferryOpen(l.ferry.strait, l.ferry.at)) return false;
    if (!l.bridges.every((b) => b.along < lo || b.along > hi || bridgeOpen(b))) return false;
    if (l.provinces.every((p) => options.canEnterProvince(p))) return true;
    const n = Math.max(1, Math.ceil((hi - lo) / (SAMPLE_KM / 2)));
    for (let k = 0; k <= n; k++) {
      const p = provinceAt(nav, pointAlong(l, lo + ((hi - lo) * k) / n));
      if (p > 0 && !options.canEnterProvince(p)) return false;
    }
    return true;
  };
  const trainKmh = (link: number) => {
    const l = net.links[link]!;
    if (!rail || !l.rail) return 0;
    return Math.min(rail.speedAt(cellAt(nav, l.points[0]!)), rail.speedAt(cellAt(nav, l.points[l.points.length - 1]!)));
  };

  /** Pezzo di collegamento come percorso, a piedi o in treno; i guadi diventano soste sulla riva. */
  const piece = (link: number, a: number, b: number, train = 0): { route: Route; minutes: number } => {
    const l = net.links[link]!;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const fords = l.bridges.filter((br) => br.along > lo && br.along < hi && crossingOf(br) === "ford").map((br) => br.along);
    const c = splitAt(cut(l, a, b), l, a, b, fords);
    const terr = segTerrain(link);
    const sea = c.seg.map((s) => l.sea[s] ?? false);
    // Linee dritte, tempi della strada vera: a terra si va più piano di `stretch` (anche in treno), in mare no.
    const k = l.stretch;
    const route: Route = {
      points: c.points,
      onRoad: c.onRoad,
      rail: c.seg.map(() => train / k),
      terrain: c.seg.map((s, i) => (sea[i] ? 1 : train ? 1 : terr[s]! / k)),
      km: 0,
    };
    if (sea.some(Boolean)) route.sea = sea;
    if (c.fordAfter.length) route.waits = c.seg.map((_, i) => (c.fordAfter.includes(i) ? fordMinutes : 0));
    let time = c.fordAfter.length * fordMinutes;
    for (let i = 1; i < c.points.length; i++) {
      const km = flatKm(c.points[i - 1]!, c.points[i]!);
      route.km += km;
      if (sea[i - 1] && !sea[i - 2]) time += ferryBoard;
      time += minutes(km, sea[i - 1] ? ferryKmh : train ? train / k : footKmh(route.onRoad[i - 1]!, route.terrain[i - 1]!));
    }
    return { route, minutes: time };
  };

  /** Tratto fuori rete dentro una provincia (salire o scendere dalla rete). */
  const offNetwork = (a: LngLat, b: LngLat, index: number): { route: Route; minutes: number } | null => {
    if (flatKm(a, b) < 0.01) return { route: { points: [a, b], onRoad: [false], rail: [0], terrain: [1], km: 0 }, minutes: 0 };
    if (!options.canEnterProvince(index)) return null;
    const r = findRoute(nav, a, b, {
      canEnter: (c) => province[c] === index,
      closedBridges: options.closedBridges,
      openPassages: options.openPassages,
      speedKmh: speed,
      terrainFactor: options.terrainFactor,
      territoryFactor: options.territoryFactor,
    });
    const route = r ?? (flatKm(a, b) <= STRAIGHT_KM ? { points: [a, b], onRoad: [false], rail: [0], terrain: [terrainOf(cellAt(nav, b)) * territoryOf(cellAt(nav, b))], km: flatKm(a, b) } : null);
    if (!route) return null;
    let time = 0;
    for (let i = 1; i < route.points.length; i++) time += minutes(flatKm(route.points[i - 1]!, route.points[i]!), footKmh(route.onRoad[i - 1]!, route.terrain[i - 1]!));
    return { route, minutes: time };
  };

  /** Modi di salire sulla rete da un punto (o di scenderne, con `reverse`): nodo raggiunto, tempo e percorso. */
  type Access = { node: number; minutes: number; route: Route; train?: boolean };
  const access = (p: LngLat, reverse: boolean): Access[] => {
    const index = provinceAt(nav, p);
    const node = net.node.get(index);
    if (node && flatKm(node, p) < ON_LINK_KM) return [{ node: index, minutes: 0, route: { points: [p, node], onRoad: [true], rail: [0], terrain: [1], km: 0 } }];
    const on = nearestLink(net, p, ON_LINK_KM);
    if (on) {
      const l = net.links[on.link]!;
      const total = l.cum[l.cum.length - 1]!;
      const out: Access[] = [];
      for (const [end, d] of [
        [l.a, 0],
        [l.b, total],
      ] as const) {
        if (end === 0) continue; // la costa in fondo a un approdo
        if (!pieceOpen(on.link, Math.min(on.along, d), Math.max(on.along, d))) continue;
        const pc = reverse ? piece(on.link, d, on.along) : piece(on.link, on.along, d);
        out.push({ node: end, minutes: pc.minutes, route: pc.route });
        // Sulla ferrovia si sale (o si scende) anche qui, a metà strada.
        const kmh = trainKmh(on.link);
        if (kmh > 0) {
          const tc = reverse ? piece(on.link, d, on.along, kmh) : piece(on.link, on.along, d, kmh);
          out.push({ node: end, minutes: tc.minutes + rail!.boardMinutes, route: tc.route, train: true });
        }
      }
      return out;
    }
    if (!node) return [];
    const leg = reverse ? offNetwork(node, p, index) : offNetwork(p, node, index);
    return leg ? [{ node: index, minutes: leg.minutes, route: leg.route }] : [];
  };

  const candidates: { minutes: number; legs: Route[] }[] = [];
  // Sullo stesso collegamento: lungo la strada.
  const onFrom = nearestLink(net, from, ON_LINK_KM);
  const onTo = nearestLink(net, to, ON_LINK_KM);
  if (onFrom && onTo && onFrom.link === onTo.link && pieceOpen(onFrom.link, Math.min(onFrom.along, onTo.along), Math.max(onFrom.along, onTo.along))) {
    const pc = piece(onFrom.link, onFrom.along, onTo.along);
    candidates.push({ minutes: pc.minutes, legs: [pc.route] });
    const kmh = trainKmh(onFrom.link);
    if (kmh > 0) {
      const tc = piece(onFrom.link, onFrom.along, onTo.along, kmh);
      candidates.push({ minutes: tc.minutes + 2 * rail!.boardMinutes, legs: [tc.route] });
    }
  }

  // Dijkstra sui nodi della rete: stato = provincia * 2 (+1 in treno).
  const starts = access(from, false);
  const ends = access(to, true);
  if (starts.length > 0 && ends.length > 0) {
    const dist = new Map<number, number>();
    const prev = new Map<number, { state: number; link: number; train: number } | { start: Access }>();
    const heap = new MinHeap();
    for (const s of starts) {
      const id = s.node * 2 + (s.train ? 1 : 0);
      if (s.minutes < (dist.get(id) ?? Infinity)) {
        dist.set(id, s.minutes);
        prev.set(id, { start: s });
        heap.push(id, s.minutes);
      }
    }
    const done = new Set<number>();
    const relax = (fromState: number, to: number, cost: number, link: number, train: number) => {
      const c = dist.get(fromState)! + cost;
      if (c >= (dist.get(to) ?? Infinity)) return;
      dist.set(to, c);
      prev.set(to, { state: fromState, link, train });
      heap.push(to, c);
    };
    while (heap.size > 0) {
      const state = heap.pop();
      if (done.has(state)) continue;
      done.add(state);
      const p = state >> 1;
      const onTrain = (state & 1) === 1;
      // Salire o scendere dal treno nel centro della provincia.
      if (rail && rail.speedAt(cellAt(nav, net.node.get(p)!)) > 0) relax(state, onTrain ? p * 2 : p * 2 + 1, rail.boardMinutes, -1, 0);
      for (const link of net.adj.get(p) ?? []) {
        if (!linkOpen(link)) continue;
        const l = net.links[link]!;
        const forward = l.a === p;
        const other = forward ? l.b : l.a;
        if (other === 0) continue; // approdo: non porta a un'altra provincia
        const total = l.cum[l.cum.length - 1]!;
        if (onTrain) {
          const kmh = trainKmh(link);
          if (kmh > 0) relax(state, other * 2 + 1, minutes(total * l.stretch, kmh), link, kmh);
        } else {
          const pc = piece(link, forward ? 0 : total, forward ? total : 0);
          relax(state, other * 2, pc.minutes, link, 0);
        }
      }
    }
    for (const e of ends) {
      const reached = dist.get(e.node * 2 + (e.train ? 1 : 0));
      if (reached === undefined) continue;
      // Ricostruzione all'indietro fino al tratto di partenza.
      const legs: Route[] = [e.route];
      let state = e.node * 2 + (e.train ? 1 : 0);
      for (;;) {
        const step = prev.get(state)!;
        if ("start" in step) {
          legs.unshift(step.start.route);
          break;
        }
        if (step.link >= 0) {
          const l = net.links[step.link]!;
          const total = l.cum[l.cum.length - 1]!;
          const forward = l.a === step.state >> 1;
          legs.unshift(piece(step.link, forward ? 0 : total, forward ? total : 0, step.train).route);
        }
        state = step.state;
      }
      candidates.push({ minutes: reached + e.minutes, legs });
    }
  }

  if (candidates.length === 0) return null;
  const best = candidates.reduce((x, y) => (y.minutes < x.minutes ? y : x));
  const legs = best.legs.filter((r) => r.km > 0);
  if (legs.length === 0) return { points: [from, to], onRoad: [false], rail: [0], terrain: [1], km: flatKm(from, to) };
  const route = joinRoutes(legs);
  route.points[0] = from;
  route.points[route.points.length - 1] = to;
  return route;
}
