import type { MultiPolygon, Polygon, Position } from "geojson";
import { EMPTY, FOREIGN_LAND, Raster } from "./raster.js";

// Forme delle province con i lati in comune, ricavate da una griglia fine.
//
// Le forme di partenza vengono da due fonti (CShapes e Natural Earth) che non hanno vertici identici, e ogni provincia
// semplificata per conto suo si allontana dalle vicine: lungo i confini restano fessure e triangoli. Qui le province si
// dipingono su una griglia fine, le fessure piccole si riempiono con la provincia più vicina, e i confini si leggono tra
// le celle: ogni tratto di confine (`BorderChain`) separa esattamente due cose (due province, o una provincia e il mare
// o la terra straniera) e si semplifica una volta sola, con gli estremi fissi. Le due province che lo condividono usano
// lo stesso identico tratto, quindi non restano buchi.

/** Fuori dalle province: mare o terra straniera, per i tratti di confine. */
export const OUTSIDE_SEA = 0;
export const OUTSIDE_FOREIGN = -1;

export interface BorderChain {
  /** Provincia a sinistra del tratto (valore della griglia, indice + 1). */
  left: number;
  /** Cosa c'è a destra: un'altra provincia, `OUTSIDE_SEA` o `OUTSIDE_FOREIGN`. */
  right: number;
  points: Position[];
}

export interface TopologyResult {
  /** Forma di ogni provincia, per valore della griglia (indice + 1); manca se la provincia non ha celle. */
  shapes: Map<number, Polygon | MultiPolygon>;
  chains: BorderChain[];
}

export interface TopologyOptions {
  /** Passate di riempimento delle fessure (celle): fessure più larghe del doppio restano vuote (laghi). */
  fillPasses: number;
  /** Pezzi staccati di una provincia più piccoli di così (celle) vanno al vicino che li circonda. */
  minPartCells: number;
  /** Tolleranza della semplificazione (gradi). */
  tolerance: number;
  /**
   * Province in un pezzo solo: ogni pezzo staccato (che tocca altre province, quindi non le isole) passa alla provincia
   * con cui confina di più, se possibile non a una di `avoid` (le città, che restano piccole).
   */
  singlePiece?: { avoid: ReadonlySet<number> };
}

/**
 * La griglia deve avere le province (valori > 0), la terra straniera (`FOREIGN_LAND`) e il mare già segnato
 * (`markSea`); le celle ancora vuote sono fessure o laghi. La griglia viene modificata (fessure riempite).
 */
export function provinceTopology(raster: Raster, options: TopologyOptions): TopologyResult {
  fillGaps(raster, options.fillPasses);
  absorbFragments(raster, options.minPartCells);
  if (options.singlePiece) for (let pass = 0; pass < 3; pass++) if (!mergeDetached(raster, options.singlePiece.avoid)) break;
  const chains = traceChains(raster).map((c) => ({ ...c, points: simplifyChain(c.points, options.tolerance) }));
  return { shapes: assemble(chains), chains };
}

/** Valore di una cella per i confini: provincia, terra straniera o "mare" (mare, laghi, fuori griglia). */
function sideOf(v: number | undefined): number {
  if (v === undefined) return OUTSIDE_SEA;
  if (v > 0) return v;
  return v === FOREIGN_LAND ? OUTSIDE_FOREIGN : OUTSIDE_SEA;
}

function fillGaps(raster: Raster, passes: number): void {
  const { width, height, cells } = raster;
  for (let pass = 0; pass < passes; pass++) {
    const updates: [number, number][] = [];
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] !== EMPTY) continue;
      const col = i % width;
      const row = (i - col) / width;
      // La provincia più presente tra le quattro vicine.
      let best = 0;
      let bestCount = 0;
      const seen: number[] = [];
      for (const n of [col > 0 ? i - 1 : -1, col < width - 1 ? i + 1 : -1, row > 0 ? i - width : -1, row < height - 1 ? i + width : -1]) {
        if (n < 0) continue;
        const v = cells[n]!;
        if (v <= 0) continue;
        seen.push(v);
        const count = seen.filter((s) => s === v).length;
        if (count > bestCount || (count === bestCount && v < best)) {
          best = v;
          bestCount = count;
        }
      }
      if (best > 0) updates.push([i, best]);
    }
    if (!updates.length) break;
    for (const [i, v] of updates) cells[i] = v;
  }
}

/** I pezzi minuscoli di una provincia dentro un'altra (sbavature dei ritagli) passano a chi li circonda. */
function absorbFragments(raster: Raster, minCells: number): void {
  const { width, height, cells } = raster;
  const seen = new Uint8Array(cells.length);
  const stack: number[] = [];
  const part: number[] = [];
  for (let start = 0; start < cells.length; start++) {
    const value = cells[start]!;
    if (seen[start] || value <= 0) continue;
    part.length = 0;
    stack.push(start);
    seen[start] = 1;
    const around = new Map<number, number>();
    while (stack.length) {
      const i = stack.pop()!;
      part.push(i);
      const col = i % width;
      const row = (i - col) / width;
      for (const n of [col > 0 ? i - 1 : -1, col < width - 1 ? i + 1 : -1, row > 0 ? i - width : -1, row < height - 1 ? i + width : -1]) {
        if (n < 0) continue;
        const v = cells[n]!;
        if (v === value) {
          if (!seen[n]) {
            seen[n] = 1;
            stack.push(n);
          }
        } else around.set(v, (around.get(v) ?? 0) + 1);
      }
    }
    if (part.length >= minCells) continue;
    // Solo se tocca un'altra provincia: le isolette in mezzo al mare restano.
    let best = 0;
    let bestCount = 0;
    for (const [v, count] of around) if (v > 0 && count > bestCount) [best, bestCount] = [v, count];
    if (best > 0) for (const i of part) cells[i] = best;
  }
}

/** Pezzi staccati delle province (vedi `TopologyOptions.singlePiece`). Dice se ha spostato qualcosa. */
function mergeDetached(raster: Raster, avoid: ReadonlySet<number>): boolean {
  const { width, height, cells } = raster;
  const seen = new Uint8Array(cells.length);
  const parts: { value: number; cells: number[]; around: Map<number, number> }[] = [];
  const stack: number[] = [];
  for (let start = 0; start < cells.length; start++) {
    const value = cells[start]!;
    if (seen[start] || value <= 0) continue;
    const part = { value, cells: [] as number[], around: new Map<number, number>() };
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      part.cells.push(i);
      const col = i % width;
      const row = (i - col) / width;
      for (const n of [col > 0 ? i - 1 : -1, col < width - 1 ? i + 1 : -1, row > 0 ? i - width : -1, row < height - 1 ? i + width : -1]) {
        if (n < 0) continue;
        const v = cells[n]!;
        if (v === value) {
          if (!seen[n]) {
            seen[n] = 1;
            stack.push(n);
          }
        } else part.around.set(v, (part.around.get(v) ?? 0) + 1);
      }
    }
    parts.push(part);
  }
  const largest = new Map<number, number>();
  for (const p of parts) largest.set(p.value, Math.max(largest.get(p.value) ?? 0, p.cells.length));
  let moved = false;
  for (const p of parts) {
    if (p.cells.length === largest.get(p.value)) continue;
    const others = [...p.around].filter(([v]) => v > 0);
    if (!others.length) continue; // isola: resta
    const pick = (list: [number, number][]) => list.reduce((b, c) => (c[1] > b[1] ? c : b));
    const preferred = others.filter(([v]) => !avoid.has(v));
    const [to] = pick(preferred.length ? preferred : others);
    for (const i of p.cells) cells[i] = to;
    moved = true;
  }
  return moved;
}

/**
 * Tratti di confine tra le celle. I vertici della griglia sono (W+1)×(H+1); un vertice è un nodo quando intorno ci sono
 * tre o più cose diverse (o due a scacchiera). Da ogni nodo si segue il confine fino al nodo successivo; i giri chiusi
 * senza nodi (isole, enclavi) si seguono a parte. I punti sono i centri dei lati delle celle (così le scalette diventano
 * diagonali), più i nodi agli estremi.
 */
function traceChains(raster: Raster): BorderChain[] {
  const { width: W, height: H, cells, step } = raster;
  const [lng0, , , lat1] = raster.bbox;
  const cell = (r: number, c: number) => (r < 0 || c < 0 || r >= H || c >= W ? OUTSIDE_SEA : sideOf(cells[r * W + c]));
  // Lati: orizzontale h(r, c) tra le celle (r-1, c) e (r, c), dal vertice (r, c) a (r, c+1);
  // verticale v(r, c) tra le celle (r, c-1) e (r, c), dal vertice (r, c) a (r+1, c).
  const hIndex = (r: number, c: number) => r * W + c;
  const vIndex = (r: number, c: number) => r * (W + 1) + c;
  const hBoundary = (r: number, c: number) => {
    const a = cell(r - 1, c);
    const b = cell(r, c);
    return a !== b && (a > 0 || b > 0);
  };
  const vBoundary = (r: number, c: number) => {
    const a = cell(r, c - 1);
    const b = cell(r, c);
    return a !== b && (a > 0 || b > 0);
  };
  const hSeen = new Uint8Array((H + 1) * W);
  const vSeen = new Uint8Array(H * (W + 1));
  const isNode = (r: number, c: number) => {
    const nw = cell(r - 1, c - 1);
    const ne = cell(r - 1, c);
    const sw = cell(r, c - 1);
    const se = cell(r, c);
    if (nw === ne && ne === sw && sw === se) return false;
    // Esattamente due cose: è un nodo solo a scacchiera. Con tre o quattro, sempre.
    const others = [ne, sw, se].filter((v) => v !== nw);
    const second = others[0]!;
    if (others.every((v) => v === second)) return others.length === 2 && nw === se;
    return true;
  };
  const vertex = (r: number, c: number): Position => [round(lng0 + c * step), round(lat1 - r * step)];
  const mid = (r1: number, c1: number, r2: number, c2: number): Position => [round(lng0 + ((c1 + c2) / 2) * step), round(lat1 - ((r1 + r2) / 2) * step)];

  /** Lati di confine che escono da un vertice: [direzione, riga d'arrivo, colonna d'arrivo]. */
  type Step = { dr: number; dc: number };
  const exits = (r: number, c: number): Step[] => {
    const out: Step[] = [];
    if (c < W && hBoundary(r, c)) out.push({ dr: 0, dc: 1 });
    if (c > 0 && hBoundary(r, c - 1)) out.push({ dr: 0, dc: -1 });
    if (r < H && vBoundary(r, c)) out.push({ dr: 1, dc: 0 });
    if (r > 0 && vBoundary(r - 1, c)) out.push({ dr: -1, dc: 0 });
    return out;
  };
  const seenOf = (r: number, c: number, s: Step): [Uint8Array, number] =>
    s.dr === 0 ? [hSeen, hIndex(r, s.dc > 0 ? c : c - 1)] : [vSeen, vIndex(s.dr > 0 ? r : r - 1, c)];
  /** Chi sta a sinistra e a destra andando dal vertice (r, c) nella direzione s (nord in alto). */
  const sides = (r: number, c: number, s: Step): [number, number] => {
    if (s.dc === 1) return [cell(r - 1, c), cell(r, c)];
    if (s.dc === -1) return [cell(r, c - 1), cell(r - 1, c - 1)];
    if (s.dr === 1) return [cell(r, c), cell(r, c - 1)];
    return [cell(r - 1, c - 1), cell(r - 1, c)];
  };

  const chains: BorderChain[] = [];
  const follow = (r0: number, c0: number, first: Step, closed: boolean) => {
    const [left, right] = sides(r0, c0, first);
    const points: Position[] = closed ? [] : [vertex(r0, c0)];
    let r = r0;
    let c = c0;
    let s = first;
    for (;;) {
      const [seen, index] = seenOf(r, c, s);
      seen[index] = 1;
      const nr = r + s.dr;
      const nc = c + s.dc;
      points.push(mid(r, c, nr, nc));
      r = nr;
      c = nc;
      if (closed ? r === r0 && c === c0 : isNode(r, c)) break;
      // Al vertice (non nodo) c'è un solo altro lato con le stesse due cose ai lati.
      const next = exits(r, c).find((e) => {
        if (e.dr === -s.dr && e.dc === -s.dc) return false;
        const [l, rt] = sides(r, c, e);
        return l === left && rt === right;
      });
      if (!next) break;
      s = next;
    }
    if (closed) points.push(points[0]!);
    else points.push(vertex(r, c));
    chains.push({ left, right, points });
  };

  for (let r = 0; r <= H; r++)
    for (let c = 0; c <= W; c++) {
      if (!isNode(r, c)) continue;
      for (const s of exits(r, c)) {
        const [seen, index] = seenOf(r, c, s);
        if (!seen[index]) follow(r, c, s, false);
      }
    }
  // Giri chiusi senza nodi.
  for (let r = 0; r <= H; r++)
    for (let c = 0; c < W; c++) {
      if (hSeen[hIndex(r, c)] || !hBoundary(r, c)) continue;
      follow(r, c, { dr: 0, dc: 1 }, true);
    }
  return chains;
}

/** Douglas-Peucker con gli estremi fissi; un giro chiuso tiene almeno quattro punti. */
function simplifyChain(points: Position[], tolerance: number): Position[] {
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const closed = first[0] === last[0] && first[1] === last[1];
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const dp = (a: number, b: number, force: boolean) => {
    let index = -1;
    let max = force ? -1 : tolerance;
    for (let i = a + 1; i < b; i++) {
      const d = segmentDistance(points[i]!, points[a]!, points[b]!);
      if (d > max) {
        max = d;
        index = i;
      }
    }
    if (index < 0) return;
    keep[index] = 1;
    dp(a, index, false);
    dp(index, b, false);
  };
  if (closed) {
    // Il punto più lontano dall'inizio divide il giro in due metà, ognuna con almeno un punto.
    let far = 1;
    for (let i = 1; i < points.length - 1; i++)
      if (dist(points[i]!, first) > dist(points[far]!, first)) far = i;
    keep[far] = 1;
    dp(0, far, true);
    dp(far, points.length - 1, true);
  } else dp(0, points.length - 1, false);
  return points.filter((_, i) => keep[i]);
}

function dist(a: Position, b: Position): number {
  return Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);
}

function segmentDistance(p: Position, a: Position, b: Position): number {
  const dx = b[0]! - a[0]!;
  const dy = b[1]! - a[1]!;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p[0]! - a[0]!) * dx + (p[1]! - a[1]!) * dy) / len2));
  return Math.hypot(p[0]! - (a[0]! + t * dx), p[1]! - (a[1]! + t * dy));
}

/** Ricompone i tratti in anelli per ogni provincia: esterni in senso antiorario, buchi dentro l'esterno che li contiene. */
function assemble(chains: BorderChain[]): Map<number, Polygon | MultiPolygon> {
  const pieces = new Map<number, Position[][]>();
  const add = (p: number, pts: Position[]) => {
    if (p <= 0) return;
    const list = pieces.get(p) ?? [];
    list.push(pts);
    pieces.set(p, list);
  };
  for (const ch of chains) {
    add(ch.left, ch.points);
    add(ch.right, [...ch.points].reverse());
  }
  const key = (p: Position) => `${p[0]},${p[1]}`;
  const shapes = new Map<number, Polygon | MultiPolygon>();
  for (const [province, list] of pieces) {
    const byStart = new Map<string, number[]>();
    list.forEach((pts, i) => {
      const k = key(pts[0]!);
      byStart.set(k, [...(byStart.get(k) ?? []), i]);
    });
    const used = new Uint8Array(list.length);
    const rings: Position[][] = [];
    for (let i = 0; i < list.length; i++) {
      if (used[i]) continue;
      used[i] = 1;
      const ring = [...list[i]!];
      const start = key(ring[0]!);
      for (let guard = 0; guard < list.length && key(ring[ring.length - 1]!) !== start; guard++) {
        const next = (byStart.get(key(ring[ring.length - 1]!)) ?? []).find((j) => !used[j]);
        if (next === undefined) break;
        used[next] = 1;
        ring.push(...list[next]!.slice(1));
      }
      if (ring.length >= 4 && key(ring[ring.length - 1]!) === start) rings.push(ring);
    }
    const outers = rings.filter((r) => ringArea(r) > 0).map((r) => [r]);
    for (const hole of rings.filter((r) => ringArea(r) < 0)) {
      const host = outers.find((o) => pointInRing(hole[0]!, o[0]!)) ?? outers[0];
      host?.push(hole);
    }
    if (!outers.length) continue;
    shapes.set(province, outers.length === 1 ? { type: "Polygon", coordinates: outers[0]! } : { type: "MultiPolygon", coordinates: outers });
  }
  return shapes;
}

/** Area con segno: positiva in senso antiorario (lng a destra, lat in alto). */
function ringArea(ring: Position[]): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += ring[j]![0]! * ring[i]![1]! - ring[i]![0]! * ring[j]![1]!;
  return sum / 2;
}

function pointInRing(p: Position, ring: Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[j] as [number, number];
    if (yi > p[1]! !== yj > p[1]! && p[0]! < ((xj - xi) * (p[1]! - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function round(n: number): number {
  return Math.round(n * 10000) / 10000;
}
