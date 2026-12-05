import type { LngLat, ProvinceId } from "../map/types.js";
import { cellAt, cellCenter, flatKm } from "./grid.js";
import { MinHeap } from "./heap.js";
import type { NavData } from "./types.js";

// Rete fissa del mare (5/12/2026, docs/game-design.md §8), come le strade a terra: punti fissi e rotte dritte tra i punti.
//  - Punti: gli approdi delle province, gli stretti (i punti del canale, o il centro), le porte dei convogli, i punti
//    costieri (uno ogni `coastSpacingKm` sulla fascia di mare accanto alla terra: le navi arrivano vicino a ogni tratto di
//    costa, per sbarcare e per bombardare) e gli incroci al largo (una maglia di punti in mare aperto, lontani dalla costa).
//  - Rotte: tra due punti che si vedono per mare (linea dritta senza terra), non troppo lunghe, sfoltite come un grafo dei
//    vicini relativi (si toglie la rotta u–v se c'è un punto w più vicino a tutti e due, collegato a entrambi). Una rotta
//    che attraversa uno stretto deve avere un estremo nello stretto: così chi chiude lo stretto chiude le sue rotte.
//  - Gli approdi in fondo ai fiordi che non vedono nessun punto si collegano lungo la rotta per celle.
// Le navi stanno sempre su una rotta o su un punto; si fermano anche a metà di una rotta.

export type SeaNodeKind = "harbor" | "strait" | "gate" | "coast" | "open";

export interface SeaNode {
  at: LngLat;
  kind: SeaNodeKind;
  /** Province (approdi), stretto o porta del punto. */
  refs?: string[];
}

export interface SeaEdge {
  a: number;
  b: number;
  /** Punti della rotta da `a` a `b` (di solito solo i due estremi). */
  points: LngLat[];
  km: number;
  /** Stretto attraversato (indice in `nav.sea.straits`): se è chiuso la rotta non si usa. */
  strait?: number;
}

export interface SeaNetwork {
  nodes: SeaNode[];
  edges: SeaEdge[];
}

export interface SeaNetworkOptions {
  /** Distanza tra i punti al largo. */
  spacingKm?: number;
  /** I punti al largo stanno almeno a tanto dalla costa. */
  coastKm?: number;
  /** Distanza tra i punti costieri (0 = niente punti costieri). */
  coastSpacingKm?: number;
  /** Rotta più lunga che tocca un punto costiero. */
  coastLinkKm?: number;
  /** I punti costieri stanno sulle celle di mare a questa distanza dalla terra, in celle (1 = accanto alla terra). */
  coastCells?: number;
  /** Rotta più lunga ammessa tra due punti. */
  maxEdgeKm?: number;
  /** Una rotta si tiene se senza di lei il giro sulla rete sarebbe più lungo di tante volte. */
  stretch?: number;
  /** Approdi entro tanti km: se sulla rete il giro è più lungo di `coastStretch` volte il mare vero, rotta lungo la costa. */
  coastPairKm?: number;
  coastStretch?: number;
  /** Canali degli stretti (id dello stretto → punti del canale, in ordine). */
  channels?: Record<string, LngLat[]>;
  /** Correzioni a mano: rotte da togliere e da aggiungere, tra punti indicati con le coordinate (il punto più vicino). */
  remove?: [LngLat, LngLat][];
  add?: [LngLat, LngLat][];
}

const DEFAULTS = { spacingKm: 130, coastKm: 25, coastSpacingKm: 40, coastCells: 1, maxEdgeKm: 320, stretch: 1.35, coastPairKm: 450, coastNearKm: 0, coastLinkKm: 90, coastStretch: 1.3 };

const isWater = (nav: NavData, cell: number) => cell >= 0 && (nav.sea?.zone[cell] ?? 0) > 0;

/** Stretti (indici) delle celle che la linea a→b attraversa, e se resta tutta in mare (estremi esclusi). */
function lineAlong(nav: NavData, a: LngLat, b: LngLat): { clear: boolean; straits: Set<number> } {
  const sea = nav.sea!;
  const { width } = nav.grid;
  const straits = new Set<number>();
  const samples = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (nav.grid.step / 4)));
  const ca = cellAt(nav, a);
  const cb = cellAt(nav, b);
  let prev = -1;
  for (let k = 0; k <= samples; k++) {
    const t = k / samples;
    const cell = cellAt(nav, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    if (cell === prev) continue;
    const endpoint = cell === ca || cell === cb;
    if (cell < 0 || (!endpoint && !isWater(nav, cell))) return { clear: false, straits };
    if (prev >= 0) {
      const dc = (cell % width) - (prev % width);
      const dr = Math.floor(cell / width) - Math.floor(prev / width);
      // In diagonale solo senza tagliare un angolo di terra.
      if (dc && dr && !endpoint && (!isWater(nav, prev + dc) || !isWater(nav, prev + dr * width))) return { clear: false, straits };
    }
    const s = sea.strait[cell] ?? 0;
    if (s > 0) straits.add(s - 1);
    prev = cell;
  }
  return { clear: true, straits };
}

/** Distanza dalla terra in celle (0 sulla terra), per ogni cella. */
function cellsFromLand(nav: NavData): Int32Array {
  const { width, height } = nav.grid;
  const n = width * height;
  const dist = new Int32Array(n).fill(-1);
  const queue: number[] = [];
  for (let c = 0; c < n; c++)
    if (!isWater(nav, c)) {
      dist[c] = 0;
      queue.push(c);
    }
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i]!;
    const x = c % width;
    const y = Math.floor(c / width);
    for (const [nx, ny] of [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ] as const) {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const m = ny * width + nx;
      if (dist[m]! >= 0) continue;
      dist[m] = dist[c]! + 1;
      queue.push(m);
    }
  }
  return dist;
}

/** Rotta per celle (A* in km) tra due celle di mare, raddrizzata: per gli approdi nei fiordi. */
function cellPath(nav: NavData, from: number, to: number): LngLat[] | null {
  const { width, height } = nav.grid;
  const goalAt = cellCenter(nav, to);
  const cost = new Float64Array(width * height).fill(Infinity);
  const prev = new Int32Array(width * height).fill(-1);
  const done = new Uint8Array(width * height);
  const heap = new MinHeap();
  cost[from] = 0;
  heap.push(from, 0);
  while (heap.size) {
    const cell = heap.pop();
    if (done[cell]) continue;
    done[cell] = 1;
    if (cell === to) break;
    const c = cell % width;
    const r = Math.floor(cell / width);
    for (let dr = -1; dr <= 1; dr++)
      for (let dc = -1; dc <= 1; dc++) {
        if (!dc && !dr) continue;
        const nc = c + dc;
        const nr = r + dr;
        if (nc < 0 || nr < 0 || nc >= width || nr >= height) continue;
        const next = nr * width + nc;
        if (done[next] || !isWater(nav, next)) continue;
        if (dc && dr && (!isWater(nav, r * width + nc) || !isWater(nav, nr * width + c))) continue;
        const g = cost[cell]! + flatKm(cellCenter(nav, cell), cellCenter(nav, next));
        if (g >= cost[next]!) continue;
        cost[next] = g;
        prev[next] = cell;
        heap.push(next, g + flatKm(cellCenter(nav, next), goalAt));
      }
  }
  if (!done[to]) return null;
  const cells: number[] = [];
  for (let c = to; c >= 0; c = prev[c]!) cells.push(c);
  const raw = cells.reverse().map((c) => cellCenter(nav, c));
  const points: LngLat[] = [raw[0]!];
  let i = 0;
  while (i < raw.length - 1) {
    let j = i + 1;
    while (j + 1 < raw.length && lineAlong(nav, raw[i]!, raw[j + 1]!).clear) j++;
    points.push(raw[j]!);
    i = j;
  }
  return points;
}

const polylineKm = (points: readonly LngLat[]) => points.slice(1).reduce((sum, p, i) => sum + flatKm(points[i]!, p), 0);
const round = ([x, y]: LngLat): LngLat => [Math.round(x * 1e4) / 1e4, Math.round(y * 1e4) / 1e4];

/** Costruisce la rete del mare per `nav` (che deve avere `nav.sea`). */
export function buildSeaNetwork(nav: NavData, options: SeaNetworkOptions = {}): { network: SeaNetwork; log: string[] } {
  const sea = nav.sea!;
  const { spacingKm, coastKm, coastSpacingKm, coastCells, maxEdgeKm, stretch, coastPairKm, coastNearKm, coastLinkKm, coastStretch } = { ...DEFAULTS, ...options };
  const log: string[] = [];
  const nodes: SeaNode[] = [];
  const byCell = new Map<number, number>();
  const addNode = (cell: number, kind: SeaNodeKind, ref?: string): number => {
    const known = byCell.get(cell);
    if (known !== undefined) {
      const n = nodes[known]!;
      // Un approdo o uno stretto vale più di un punto al largo.
      if (n.kind === "open" && kind !== "open") n.kind = kind;
      if (ref) n.refs = [...(n.refs ?? []), ref];
      return known;
    }
    nodes.push({ at: round(cellCenter(nav, cell)), kind, ...(ref ? { refs: [ref] } : {}) });
    byCell.set(cell, nodes.length - 1);
    return nodes.length - 1;
  };
  const nearestWater = (at: LngLat): number => {
    const home = cellAt(nav, at);
    if (isWater(nav, home)) return home;
    let best = -1;
    let bestKm = Infinity;
    const { width, height } = nav.grid;
    const c0 = home % width;
    const r0 = Math.floor(home / width);
    for (let dr = -3; dr <= 3; dr++)
      for (let dc = -3; dc <= 3; dc++) {
        const c = c0 + dc;
        const r = r0 + dr;
        if (home < 0 || c < 0 || r < 0 || c >= width || r >= height || !isWater(nav, r * width + c)) continue;
        const km = flatKm(at, cellCenter(nav, r * width + c));
        if (km < bestKm) [best, bestKm] = [r * width + c, km];
      }
    return best;
  };

  // Approdi.
  nav.provinceIds.forEach((id, i) => {
    const cell = sea.harbor[i]!;
    if (cell >= 0) addNode(cell, "harbor", id);
  });
  // Stretti: i punti del canale (collegati in fila), o il centro.
  const forced: [number, number][] = [];
  sea.straits.forEach((s) => {
    const channel = options.channels?.[s.id];
    const points = channel && channel.length > 0 ? channel : [s.at];
    let prev = -1;
    for (const p of points) {
      const cell = nearestWater(p);
      if (cell < 0) continue;
      const n = addNode(cell, "strait", s.id);
      if (prev >= 0 && prev !== n) forced.push([prev, n]);
      prev = n;
    }
  });
  // Porte dei convogli.
  for (const g of sea.gates ?? []) {
    const cell = nearestWater(g.at);
    if (cell >= 0) addNode(cell, "gate", g.id);
  }
  // Al largo: una maglia di punti lontani dalla costa.
  const fromLand = cellsFromLand(nav);
  const cellKm = nav.grid.step * 111;
  const [west, south, east, north] = nav.grid.bbox;
  const dLat = spacingKm / 111;
  let row = 0;
  for (let lat = south + dLat / 2; lat < north; lat += dLat, row++) {
    const dLng = spacingKm / (111 * Math.cos((lat * Math.PI) / 180));
    // Righe sfalsate (maglia a triangoli): le rotte vengono più dritte in tutte le direzioni.
    for (let lng = west + (row % 2 ? dLng / 2 : dLng / 4); lng < east; lng += dLng) {
      const cell = cellAt(nav, [lng, lat]);
      if (!isWater(nav, cell) || (sea.strait[cell] ?? 0) > 0 || fromLand[cell]! * cellKm < coastKm) continue;
      addNode(cell, "open");
    }
  }

  // Lungo la costa: sulle celle di mare accanto alla terra, uno ogni `coastSpacingKm` (lontano dagli altri punti).
  if (coastSpacingKm > 0) {
    const placed = nodes.map((n) => n.at);
    const bucket = new Map<string, LngLat[]>();
    const size = coastSpacingKm / 111;
    const keyOf = ([x, y]: LngLat) => `${Math.floor(x / size)},${Math.floor(y / size)}`;
    const addPlaced = (p: LngLat) => {
      const k = keyOf(p);
      bucket.set(k, [...(bucket.get(k) ?? []), p]);
    };
    placed.forEach(addPlaced);
    const tooClose = (p: LngLat) => {
      const [bx, by] = [Math.floor(p[0] / size), Math.floor(p[1] / size)];
      for (let dx = -3; dx <= 3; dx++)
        for (let dy = -2; dy <= 2; dy++) for (const q of bucket.get(`${bx + dx},${by + dy}`) ?? []) if (flatKm(p, q) < coastSpacingKm) return true;
      return false;
    };
    const total = nav.grid.width * nav.grid.height;
    for (let cell = 0; cell < total; cell++) {
      if (fromLand[cell] !== coastCells || (sea.strait[cell] ?? 0) > 0) continue;
      const p = cellCenter(nav, cell);
      if (tooClose(p)) continue;
      addNode(cell, "coast");
      addPlaced(p);
    }
  }

  // Stretti a cui appartiene ogni punto (per la regola: una rotta che attraversa uno stretto ha un estremo nello stretto).
  const nodeStrait = nodes.map((n) => (sea.strait[cellAt(nav, n.at)] ?? 0) - 1);
  const key = (a: number, b: number) => (a < b ? `${a}|${b}` : `${b}|${a}`);

  // Rotte possibili: punti che si vedono, non troppo lontani.
  const candidates = new Map<string, SeaEdge>();
  const link = (a: number, b: number, points: LngLat[], strait: number | undefined) => {
    const k = key(a, b);
    if (a === b || candidates.has(k)) return;
    candidates.set(k, { a, b, points, km: polylineKm(points), ...(strait !== undefined && strait >= 0 ? { strait } : {}) });
  };
  for (let a = 0; a < nodes.length; a++)
    for (let b = a + 1; b < nodes.length; b++) {
      const pa = nodes[a]!.at;
      const pb = nodes[b]!.at;
      // I punti costieri fanno da fila lungo la costa: solo rotte corte, verso i punti vicini.
      const coastal = nodes[a]!.kind === "coast" || nodes[b]!.kind === "coast";
      if (flatKm(pa, pb) > (coastal ? coastLinkKm : maxEdgeKm)) continue;
      const line = lineAlong(nav, pa, pb);
      if (!line.clear) continue;
      // Ogni stretto attraversato deve contenere un estremo.
      if ([...line.straits].some((s) => nodeStrait[a] !== s && nodeStrait[b] !== s)) continue;
      if (line.straits.size > 1) continue;
      link(a, b, [pa, pb], line.straits.size ? [...line.straits][0] : undefined);
    }

  // Sfoltire (grafo "spanner" goloso): dalle rotte più corte alle più lunghe, si tiene una rotta solo se senza di lei il
  // giro sulla rete già fatta sarebbe più lungo di `stretch` volte. Si parte dai canali degli stretti.
  const kept = new Map<string, SeaEdge>();
  const graph: { to: number; km: number }[][] = nodes.map(() => []);
  const keep = (e: SeaEdge) => {
    kept.set(key(e.a, e.b), e);
    graph[e.a]!.push({ to: e.b, km: e.km });
    graph[e.b]!.push({ to: e.a, km: e.km });
  };
  for (const [a, b] of forced) {
    const s = nodeStrait[a]! >= 0 ? nodeStrait[a] : nodeStrait[b];
    keep(candidates.get(key(a, b)) ?? { a, b, points: [nodes[a]!.at, nodes[b]!.at], km: flatKm(nodes[a]!.at, nodes[b]!.at), ...(s! >= 0 ? { strait: s } : {}) });
  }
  /** Distanza sulla rete già fatta tra a e b, fermandosi oltre `limit`. */
  const along = (a: number, b: number, limit: number): number => {
    const dist = new Map<number, number>([[a, 0]]);
    const heap = new MinHeap();
    heap.push(a, 0);
    const done = new Set<number>();
    while (heap.size) {
      const u = heap.pop();
      if (done.has(u)) continue;
      done.add(u);
      const du = dist.get(u)!;
      if (u === b) return du;
      if (du > limit) return Infinity;
      for (const x of graph[u]!) {
        const d = du + x.km;
        if (d < (dist.get(x.to) ?? Infinity)) {
          dist.set(x.to, d);
          heap.push(x.to, d);
        }
      }
    }
    return Infinity;
  };
  for (const e of [...candidates.values()].sort((x, y) => x.km - y.km)) {
    if (kept.has(key(e.a, e.b))) continue;
    if (along(e.a, e.b, stretch * e.km) > stretch * e.km) keep(e);
  }

  // Approdi vicini che sulla rete fanno un giro troppo lungo (mari stretti come il Kattegat o il Mare d'Irlanda, dove i
  // punti al largo non ci stanno e la costa nasconde la linea dritta): una rotta lungo il mare vero, se accorcia davvero.
  // Anche tra punti costieri vicini (entro `coastNearKm`): la fila lungo la costa resta continua.
  const shore = nodes.map((n, i) => (n.kind === "harbor" || n.kind === "coast" ? i : -1)).filter((i) => i >= 0);
  const pairs: [number, number, number][] = [];
  for (let i = 0; i < shore.length; i++)
    for (let j = i + 1; j < shore.length; j++) {
      const a = shore[i]!;
      const b = shore[j]!;
      const d = flatKm(nodes[a]!.at, nodes[b]!.at);
      const both = nodes[a]!.kind === "harbor" && nodes[b]!.kind === "harbor";
      if (d <= (both ? coastPairKm : coastNearKm)) pairs.push([a, b, d]);
    }
  pairs.sort((x, y) => x[2] - y[2]);
  let coastal = 0;
  for (const [a, b, d] of pairs) {
    if (kept.has(key(a, b)) || along(a, b, coastStretch * d) <= coastStretch * d) continue;
    const path = cellPath(nav, cellAt(nav, nodes[a]!.at), cellAt(nav, nodes[b]!.at));
    if (!path) continue;
    const pts: LngLat[] = [nodes[a]!.at, ...path.slice(1, -1), nodes[b]!.at].map(round);
    const km = polylineKm(pts);
    if (along(a, b, coastStretch * km) <= coastStretch * km) continue;
    const straits = new Set<number>();
    for (let i = 1; i < pts.length; i++) for (const x of lineAlong(nav, pts[i - 1]!, pts[i]!).straits) straits.add(x);
    if (straits.size > 1) continue;
    keep({ a, b, points: pts, km, ...(straits.size ? { strait: [...straits][0] } : {}) });
    coastal++;
  }
  log.push(`${coastal} rotte lungo la costa tra approdi vicini`);

  // Correzioni a mano.
  const nearestNode = (p: LngLat) => nodes.reduce((best, n, i) => (flatKm(n.at, p) < flatKm(nodes[best]!.at, p) ? i : best), 0);
  for (const [p, q] of options.remove ?? []) kept.delete(key(nearestNode(p), nearestNode(q)));
  for (const [p, q] of options.add ?? []) {
    const a = nearestNode(p);
    const b = nearestNode(q);
    const points = cellPath(nav, cellAt(nav, nodes[a]!.at), cellAt(nav, nodes[b]!.at));
    if (points) kept.set(key(a, b), { a, b, points: [nodes[a]!.at, ...points.slice(1, -1), nodes[b]!.at], km: polylineKm(points) });
  }

  // Collegare i pezzi staccati (approdi nei fiordi, mari chiusi da uno stretto stretto): lungo la rotta per celle fino al
  // punto più vicino di un altro pezzo, se il mare li unisce.
  const edges = () => [...kept.values()];
  for (let pass = 0; pass < 20; pass++) {
    const parent = nodes.map((_, i) => i);
    const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
    for (const e of edges()) parent[find(e.a)] = find(e.b);
    const groups = new Map<number, number[]>();
    nodes.forEach((_, i) => {
      const r = find(i);
      groups.set(r, [...(groups.get(r) ?? []), i]);
    });
    if (groups.size <= 1) break;
    // Ogni pezzo (tranne il più grande) si collega al punto più vicino fuori da sé, se il mare li unisce.
    const sorted = [...groups.values()].sort((x, y) => x.length - y.length);
    let merged = 0;
    for (const group of sorted.slice(0, -1)) {
      const inGroup = new Set(group);
      const pairs: [number, number, number][] = [];
      for (const a of group)
        for (let b = 0; b < nodes.length; b++) if (!inGroup.has(b)) pairs.push([a, b, flatKm(nodes[a]!.at, nodes[b]!.at)]);
      pairs.sort((x, y) => x[2] - y[2]);
      for (const [a, b] of pairs.slice(0, 4)) {
        const points = cellPath(nav, cellAt(nav, nodes[a]!.at), cellAt(nav, nodes[b]!.at));
        if (!points) continue;
        const pts: LngLat[] = [nodes[a]!.at, ...points.slice(1, -1), nodes[b]!.at];
        const straits = new Set<number>();
        for (let i = 1; i < pts.length; i++) for (const s of lineAlong(nav, pts[i - 1]!, pts[i]!).straits) straits.add(s);
        kept.set(key(a, b), { a, b, points: pts.map(round), km: polylineKm(pts), ...(straits.size ? { strait: [...straits][0] } : {}) });
        merged++;
        break;
      }
    }
    if (merged === 0) {
      log.push(`${groups.size} pezzi di rete non collegabili (mari separati)`);
      break;
    }
  }

  const out = edges().sort((x, y) => x.a - y.a || x.b - y.b);
  const kinds = (k: SeaNodeKind) => nodes.filter((n) => n.kind === k).length;
  log.unshift(
    `${nodes.length} punti (${kinds("harbor")} approdi, ${kinds("strait")} negli stretti, ${kinds("gate")} porte, ${kinds("coast")} sulla costa, ${kinds("open")} al largo), ` +
      `${out.length} rotte (da ${candidates.size} possibili)`,
  );
  return { network: { nodes, edges: out.map((e) => ({ ...e, km: Math.round(e.km * 10) / 10 })) }, log };
}

// ---------------------------------------------------------------------------
// Rotte sulla rete.

/** Punto della rete più vicino a `at`: sulla rotta `edge`, a `km` dal suo estremo `a`. */
export interface SeaAttach {
  edge: number;
  km: number;
  at: LngLat;
  /** Distanza da `at` al punto della rete. */
  offKm: number;
}

/** Il punto della rete più vicino a `at` (null senza rete). `usable` esclude le rotte chiuse. */
export function attachToSeaNetwork(net: SeaNetwork, at: LngLat, usable: (e: SeaEdge) => boolean = () => true): SeaAttach | null {
  let best: SeaAttach | null = null;
  net.edges.forEach((e, i) => {
    if (!usable(e)) return;
    let along = 0;
    for (let s = 1; s < e.points.length; s++) {
      const p = e.points[s - 1]!;
      const q = e.points[s]!;
      const seg = flatKm(p, q);
      const dx = q[0] - p[0];
      const dy = q[1] - p[1];
      const len2 = dx * dx + dy * dy;
      const u = len2 > 0 ? Math.max(0, Math.min(1, ((at[0] - p[0]) * dx + (at[1] - p[1]) * dy) / len2)) : 0;
      const point: LngLat = [p[0] + dx * u, p[1] + dy * u];
      const off = flatKm(at, point);
      if (!best || off < best.offKm) best = { edge: i, km: along + seg * u, at: point, offKm: off };
      along += seg;
    }
  });
  return best;
}

/** Punti della rotta `e` tra i km `from` e `to` (da `a`, anche all'indietro). */
function slice(e: SeaEdge, from: number, to: number): LngLat[] {
  const at = (km: number): LngLat => {
    let along = 0;
    for (let s = 1; s < e.points.length; s++) {
      const p = e.points[s - 1]!;
      const q = e.points[s]!;
      const seg = flatKm(p, q);
      if (along + seg >= km || s === e.points.length - 1) {
        const u = seg > 0 ? Math.max(0, Math.min(1, (km - along) / seg)) : 0;
        return [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u];
      }
      along += seg;
    }
    return e.points[0]!;
  };
  // I punti intermedi della rotta tra i due km, in ordine di marcia.
  const inner: { km: number; p: LngLat }[] = [];
  let along = 0;
  for (let s = 1; s < e.points.length - 1; s++) {
    along += flatKm(e.points[s - 1]!, e.points[s]!);
    inner.push({ km: along, p: e.points[s]! });
  }
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const mid = inner.filter((x) => x.km > lo && x.km < hi).map((x) => x.p);
  if (from > to) mid.reverse();
  return [at(from), ...mid, at(to)];
}

/**
 * Rotta più breve sulla rete da `from` a `to`: si sale sulla rete nel punto più vicino a `from` (se `from` è fuori, con un
 * tratto dritto) e si arriva nel punto della rete più vicino a `to`. `closed` sono gli stretti chiusi. Null se non c'è.
 */
export function findSeaNetworkRoute(net: SeaNetwork, from: LngLat, to: LngLat, closed?: ReadonlySet<number>): { points: LngLat[]; km: number } | null {
  const usable = (e: SeaEdge) => e.strait === undefined || !closed?.has(e.strait);
  // Chi è già su una rotta chiusa (dentro uno stretto chiuso) può uscirne.
  const start = attachToSeaNetwork(net, from);
  const goal = attachToSeaNetwork(net, to, usable);
  if (!start || !goal) return null;
  const n = net.nodes.length;
  const S = n;
  const G = n + 1;
  const adj: { to: number; km: number; edge: number; reverse: boolean }[][] = Array.from({ length: n + 2 }, () => []);
  net.edges.forEach((e, i) => {
    if (!usable(e) && i !== start.edge) return;
    adj[e.a]!.push({ to: e.b, km: e.km, edge: i, reverse: false });
    adj[e.b]!.push({ to: e.a, km: e.km, edge: i, reverse: true });
  });
  const se = net.edges[start.edge]!;
  const ge = net.edges[goal.edge]!;
  const len = (e: SeaEdge) => polylineKm(e.points);
  adj[S]!.push({ to: se.a, km: start.km, edge: -1, reverse: false }, { to: se.b, km: len(se) - start.km, edge: -2, reverse: false });
  adj[ge.a]!.push({ to: G, km: goal.km, edge: -3, reverse: false });
  adj[ge.b]!.push({ to: G, km: len(ge) - goal.km, edge: -4, reverse: false });
  if (start.edge === goal.edge) adj[S]!.push({ to: G, km: Math.abs(goal.km - start.km), edge: -5, reverse: false });

  const dist = new Float64Array(n + 2).fill(Infinity);
  const prev = new Int32Array(n + 2).fill(-1);
  const via = new Array<{ edge: number; reverse: boolean } | null>(n + 2).fill(null);
  const heap = new MinHeap();
  dist[S] = 0;
  heap.push(S, 0);
  const done = new Uint8Array(n + 2);
  while (heap.size) {
    const u = heap.pop();
    if (done[u]) continue;
    done[u] = 1;
    if (u === G) break;
    for (const x of adj[u]!) {
      const d = dist[u]! + x.km;
      if (d >= dist[x.to]!) continue;
      dist[x.to] = d;
      prev[x.to] = u;
      via[x.to] = { edge: x.edge, reverse: x.reverse };
      heap.push(x.to, d);
    }
  }
  if (!done[G]) return null;

  // Ricostruzione: dal traguardo indietro.
  const hops: { from: number; to: number; edge: number; reverse: boolean }[] = [];
  for (let v = G; v !== S; v = prev[v]!) hops.push({ from: prev[v]!, to: v, ...via[v]! });
  hops.reverse();
  const points: LngLat[] = [];
  const push = (pts: LngLat[]) => {
    for (const p of pts) if (points.length === 0 || flatKm(points[points.length - 1]!, p) > 1e-3) points.push(p);
  };
  if (start.offKm > 1e-3) push([from]);
  for (const h of hops) {
    if (h.edge === -1) push(slice(se, start.km, 0));
    else if (h.edge === -2) push(slice(se, start.km, len(se)));
    else if (h.edge === -3) push(slice(ge, 0, goal.km));
    else if (h.edge === -4) push(slice(ge, len(ge), goal.km));
    else if (h.edge === -5) push(slice(se, start.km, goal.km));
    else {
      const e = net.edges[h.edge]!;
      push(h.reverse ? [...e.points].reverse() : e.points);
    }
  }
  if (points.length === 1) points.push(points[0]!);
  return { points, km: polylineKm(points) };
}

/** Provincia di un approdo della rete (per l'interfaccia). */
export function harborNodeOf(net: SeaNetwork, province: ProvinceId): number {
  return net.nodes.findIndex((n) => n.kind === "harbor" && n.refs?.includes(province));
}
