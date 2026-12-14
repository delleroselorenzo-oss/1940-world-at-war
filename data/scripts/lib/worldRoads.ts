import { flatKm, type LngLat, type MapProjection, type Province, type ProvinceLink } from "@waw/shared";
import { coastsOf, wayToCoast } from "./landings.js";
import { along, cross, dist, insideRing, nearestOnRing, Paths, ringsOf, type Pt, type Shape } from "./planar.js";

// Strade della mappa del mondo (13/12/2026, docs/mappa-mondo.md fase 3): una regola sola, niente correzioni a mano.
//  - Ogni strada va dal centro di una provincia a un punto del confine in comune e da lì al centro dell'altra, per la via più
//    corta che resta dentro le due province: mai in mare né in un paese terzo. Le metà che partono dallo stesso centro sono
//    vie più corte dentro la stessa forma, quindi non si incrociano.
//  - Si tolgono le strade doppie: se passando da un'altra provincia (della stessa nazione di una delle due) il giro è quasi
//    uguale, basta quello. Meno linee, e si capisce dove si va.
//  - Ogni provincia sul mare ha l'approdo: la linea più corta dal centro a un puntino sulla costa (`landings.ts`).
//  - Le terre separate da uno stretto corto hanno un traghetto (Messina, Øresund, Shimonoseki…).
// I conti si fanno in km proiettati, come si vede sulla mappa.

/** Passo dei punti provati sul confine (km), e parte del confine scartata a ogni capo (niente strade sugli spigoli). */
const BORDER_STEP = 5;
const BORDER_TRIM = 0.16;
/** Una strada si toglie se il giro da una provincia vicina non è più lungo di tanto; di più se il confine è uno spigolo. */
const DETOUR = 1.22;
const CORNER_DETOUR = 1.7;
const CORNER_KM = 22;
/** Traghetti: larghezza massima dello stretto (km veri). */
const FERRY_KM = 24;
/** Distanze dalla costa (km) a cui si prova se davanti a un approdo c'è il mare aperto. */
const SEAWARD_KM = [14, 25, 35, 49, 63];

const ringArea = (r: Pt[]) => Math.abs(r.reduce((s, p, i) => (i ? s + r[i - 1]![0] * p[1] - p[0] * r[i - 1]![1] : 0), 0)) / 2;

/** Il centro dentro la forma, a qualche km dal bordo: le coste semplificate lasciano certe città in mare. */
export function centerInside(center: LngLat, shape: Shape, proj: MapProjection, city: boolean): LngLat {
  const rings = ringsOf(shape, proj);
  const c = proj.project(center);
  const home = rings.find((r) => insideRing(c, r));
  const main = [...rings].sort((a, b) => ringArea(b) - ringArea(a))[0]!;
  // Il centro di una provincia di campagna finito su un isolotto (Alaska) torna sulla terra principale.
  if (home && !city && home !== main && ringArea(home) < ringArea(main) * 0.25) return proj.unproject(innerPoint(main, nearestOnRing(c, main).at));
  if (home) return center;
  // Il pezzo più vicino, ma non un isolotto se c'è la terra grande lì accanto.
  const ring = [...rings].sort((a, b) => nearestOnRing(c, a).km - Math.min(40, Math.sqrt(ringArea(a)) / 3) - (nearestOnRing(c, b).km - Math.min(40, Math.sqrt(ringArea(b)) / 3)))[0]!;
  const { at } = nearestOnRing(c, ring);
  for (const r of [6, 4, 2.5, 1.2, 0.5]) {
    let best: { p: Pt; km: number } | null = null;
    for (let k = 0; k < 32; k++) {
      const p: Pt = [at[0] + Math.cos((k * Math.PI) / 16) * r, at[1] + Math.sin((k * Math.PI) / 16) * r];
      if (!insideRing(p, ring)) continue;
      const km = nearestOnRing(p, ring).km;
      if (!best || km > best.km) best = { p, km };
    }
    if (best && best.km > r * 0.45) return proj.unproject(best.p);
  }
  return center;
}

/** Un punto ben dentro la forma, il più vicino possibile a `near`. */
function innerPoint(ring: Pt[], near: Pt): Pt {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let best: { p: Pt; score: number } = { p: near, score: -Infinity };
  for (let i = 1; i < 40; i++)
    for (let j = 1; j < 40; j++) {
      const p: Pt = [x0 + ((x1 - x0) * i) / 40, y0 + ((y1 - y0) * j) / 40];
      if (!insideRing(p, ring)) continue;
      const score = Math.min(40, nearestOnRing(p, ring).km) * 3 - dist(p, near) * 0.5;
      if (score > best.score) best = { p, score };
    }
  return best.p;
}

export interface WorldRoads {
  links: ProvinceLink[];
  /** Coppie confinanti senza una via di terra dentro le loro forme (confine su un altro pezzo della provincia). */
  noWay: string[];
  pruned: number;
  /** Strade affiancate fatte confluire (`mergeSideBySide`). */
  merged: number;
  ferries: string[];
  crossings: string[];
}

export function buildWorldRoads(
  provinces: Province[],
  shapes: Shape[],
  borders: { a: string; b: string; points: LngLat[] }[],
  proj: MapProjection,
  /** Il punto è in mare aperto, dove arrivano le navi? (per gli approdi) */
  openSea: (p: LngLat) => boolean,
  /** La cella del punto è della provincia o di nessuno? (per gli approdi) */
  free: (p: LngLat, id: string) => boolean,
  /** Stretti senza traghetto: coppie di nazioni o di province. */
  noFerry: (a: Province, b: Province) => boolean,
): WorldRoads {
  const byId = new Map(provinces.map((p) => [p.id, p]));
  const paths = new Map<string, Paths>();
  for (const s of shapes) {
    const p = byId.get(s.id);
    if (!p) continue;
    const c = proj.project(p.center);
    const rings = ringsOf(s, proj);
    const ring = rings.find((r) => insideRing(c, r)) ?? rings.sort((a, b) => ringArea(b) - ringArea(a))[0]!;
    paths.set(s.id, new Paths(c, ring));
  }
  const back = (pts: Pt[]) => pts.map((p) => proj.unproject(p).map((v) => Math.round(v * 1e4) / 1e4) as LngLat);

  // Confini in comune: i tratti di ogni coppia, e le coste.
  const shared = new Map<string, Pt[][]>();
  const coasts = coastsOf(borders, proj);
  for (const { a, b, points } of borders) {
    if (a && b) {
      const pts = points.map((p) => proj.project(p));
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      shared.set(key, [...(shared.get(key) ?? []), pts]);
    }
  }

  interface Road {
    a: string;
    b: string;
    points: Pt[];
    length: number;
    border: number;
  }
  const roads: Road[] = [];
  const noWay: string[] = [];
  for (const p of provinces)
    for (const { id } of p.neighbors) {
      if (id < p.id) continue;
      const [A, B] = [paths.get(p.id)!, paths.get(id)!];
      let best: { points: Pt[]; length: number } | null = null;
      let total = 0;
      for (const chain of shared.get(`${p.id}|${id}`) ?? []) {
        const all = along(chain, BORDER_STEP);
        const km = chain.slice(1).reduce((s, q, i) => s + dist(chain[i]!, q), 0);
        total += km;
        const cut = all.length >= 6 ? Math.floor(all.length * BORDER_TRIM) : 0;
        for (const q of all.slice(cut, all.length - cut)) {
          const u = A.to(q);
          const v = u && B.to(q);
          if (!u || !v) continue;
          const length = u.length + v.length;
          if (!best || length < best.length) best = { points: [...u.points, ...v.points.reverse().slice(1)], length };
        }
      }
      if (best) roads.push({ a: p.id, b: id, points: best.points, length: best.length, border: total });
      else noWay.push(`${p.id} – ${id}`);
    }

  // Una provincia senza nessuna strada perché la vicina è spezzata in due da un altro paese (Dublino e Derry, con l'Ulster
  // in mezzo): la strada lo attraversa, se è tutta su terra, e si usa solo potendo entrare anche lì.
  const roaded = new Set(roads.flatMap((r) => [r.a, r.b]));
  const rings = shapes.flatMap((s) => ringsOf(s, proj));
  for (const pair of [...noWay]) {
    const [a, b] = pair.split(" – ") as [string, string];
    const [x, y] = !roaded.has(a) ? [a, b] : [b, a];
    if (roaded.has(x) || byId.get(a)!.nation !== byId.get(b)!.nation) continue;
    const [X, Y] = [paths.get(x)!, paths.get(y)!];
    let best: { points: Pt[]; length: number } | null = null;
    for (const chain of shared.get(a < b ? `${a}|${b}` : `${b}|${a}`) ?? [])
      for (const q of along(chain, BORDER_STEP)) {
        const u = X.to(q);
        const leg = dist(q, Y.center);
        if (!u || leg > 420 || (best && u.length + leg >= best.length)) continue;
        const dry = Array.from({ length: 30 }, (_, i): Pt => [q[0] + ((Y.center[0] - q[0]) * (i + 0.5)) / 30, q[1] + ((Y.center[1] - q[1]) * (i + 0.5)) / 30]);
        if (dry.some((p) => !rings.some((r) => insideRing(p, r)))) continue;
        best = { points: [...u.points, Y.center], length: u.length + leg };
      }
    if (!best) continue;
    roads.push({ a: x, b: y, points: best.points, length: best.length, border: 1e6 });
    roaded.add(x);
    noWay.splice(noWay.indexOf(pair), 1);
  }

  // Strade doppie: via, dalle più lunghe.
  const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const kept = new Map(roads.map((r) => [key(r.a, r.b), r]));
  const next = new Map<string, Set<string>>();
  for (const r of roads) for (const [x, y] of [[r.a, r.b], [r.b, r.a]] as const) next.set(x, (next.get(x) ?? new Set()).add(y));
  let pruned = 0;
  for (const r of [...roads].sort((x, y) => y.length - x.length)) {
    const [na, nb] = [byId.get(r.a)!.nation, byId.get(r.b)!.nation];
    const limit = r.length * (r.border < CORNER_KM ? CORNER_DETOUR : DETOUR);
    const around = [...next.get(r.a)!].some((c) => {
      if (c === r.b || !next.get(r.b)!.has(c)) return false;
      const n = byId.get(c)!.nation;
      return (n === na || n === nb) && kept.get(key(r.a, c))!.length + kept.get(key(c, r.b))!.length <= limit;
    });
    if (!around) continue;
    kept.delete(key(r.a, r.b));
    next.get(r.a)!.delete(r.b);
    next.get(r.b)!.delete(r.a);
    pruned++;
  }

  const links: ProvinceLink[] = [];
  const trueKm = (pts: LngLat[]) => pts.slice(1).reduce((s, q, i) => s + flatKm(pts[i]!, q), 0);
  for (const r of kept.values()) {
    const points = back(r.points);
    links.push({ a: r.a, b: r.b, km: Math.round(trueKm(points)), road: 1, detour: false, points, onRoad: points.slice(1).map(() => true) });
  }

  // Traghetti: tra terre non collegate, il passaggio più corto per ogni coppia di terre (poi le terre diventano una).
  const root = new Map(provinces.map((p) => [p.id, p.id]));
  const find = (x: string): string => {
    while (root.get(x) !== x) x = root.get(x)!;
    return x;
  };
  for (const l of links) root.set(find(l.a), find(l.b));
  const land = new Map(provinces.map((p) => [p.id, find(p.id)]));
  const shores = new Map([...coasts].filter(([id]) => paths.has(id)).map(([id, cs]) => [id, cs.flatMap((c) => [...along(c, 4), ...c])]));
  const bucket = new Map<string, { id: string; p: Pt }[]>();
  const CELL = 60;
  for (const [id, pts] of shores) for (const p of pts) {
    const k = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`;
    bucket.set(k, [...(bucket.get(k) ?? []), { id, p }]);
  }
  const straits = new Map<string, { a: string; b: string; p: Pt; q: Pt; km: number }[]>();
  for (const [id, pts] of shores)
    for (const p of pts) {
      const [cx, cy] = [Math.floor(p[0] / CELL), Math.floor(p[1] / CELL)];
      const at = proj.unproject(p);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const o of bucket.get(`${cx + dx},${cy + dy}`) ?? []) {
            if (o.id <= id || land.get(o.id) === land.get(id) || dist(p, o.p) > CELL) continue;
            const km = flatKm(at, proj.unproject(o.p));
            if (km > FERRY_KM || noFerry(byId.get(id)!, byId.get(o.id)!)) continue;
            const k = key(id, o.id);
            straits.set(k, [...(straits.get(k) ?? []), { a: id, b: o.id, p, q: o.p, km }]);
          }
    }
  const options = [...straits.values()].flatMap((list) => {
    let best: { a: string; b: string; points: Pt[]; sea: number; length: number } | null = null;
    for (const s of list.sort((x, y) => x.km - y.km).slice(0, 60)) {
      const u = paths.get(s.a)!.to(s.p);
      const v = u && paths.get(s.b)!.to(s.q);
      if (!u || !v) continue;
      const length = u.length + v.length + dist(s.p, s.q) * 3;
      if (!best || length < best.length) best = { a: s.a, b: s.b, points: [...u.points, ...v.points.reverse()], sea: u.points.length - 1, length };
    }
    return best ? [best] : [];
  });
  const ferries: string[] = [];
  for (const o of options.sort((x, y) => x.length - y.length)) {
    if (find(o.a) === find(o.b)) continue;
    root.set(find(o.a), find(o.b));
    const points = back(o.points);
    const name = `${byId.get(o.a)!.name} – ${byId.get(o.b)!.name}`;
    const sea = points.slice(1).map((_, i) => i === o.sea);
    links.push({ a: o.a, b: o.b, km: Math.round(trueKm(points)), road: 1, detour: false, points, onRoad: sea.map((s) => !s), ferry: name, sea });
    ferries.push(name);
  }

  // Approdi: dal centro alla costa più vicina con il mare aperto davanti; il puntino sta sulla riga della costa.
  for (const [id, chains] of coasts) {
    const p = byId.get(id);
    const from = paths.get(id);
    if (!p?.coastal || !from) continue;
    // Mare aperto lì davanti; in fondo a una baia stretta (Tokyo) basta trovarlo un po' più al largo.
    const facing = (q: Pt, out: Pt) => SEAWARD_KM.some((k) => openSea(proj.unproject([q[0] + out[0] * k, q[1] + out[1] * k])));
    const best = wayToCoast(from, chains, (q, out) => facing(q, out) && free(proj.unproject(q), id));
    if (!best) continue;
    const points = back(best.points);
    links.push({ a: id, b: "", km: Math.round(trueKm(points)), road: 1, detour: false, points, onRoad: points.slice(1).map(() => true), harbor: true });
  }
  joinHeads(links, proj);
  const merged = mergeSideBySide(links, proj, paths, free);
  // Un bivio nuovo può tagliare un'altra strada dallo stesso centro: si uniscono anche quelle.
  if (merged) joinHeads(links, proj);
  return { links, noWay, pruned, merged, ferries, crossings: crossingsOf(links, proj) };
}

/**
 * Due strade dallo stesso centro che si incrociano (gli angoli si aggirano con larghezze diverse): fino all'incrocio
 * corrono insieme sulla più corta delle due, poi si dividono. Modifica `links`.
 */
function joinHeads(links: ProvinceLink[], proj: MapProjection): void {
  const of = new Map<string, ProvinceLink[]>();
  for (const l of links) for (const id of l.b ? [l.a, l.b] : [l.a]) of.set(id, [...(of.get(id) ?? []), l]);
  const round = (p: Pt) => proj.unproject(p).map((v) => Math.round(v * 1e4) / 1e4) as LngLat;
  for (let pass = 0; pass < 14; pass++)
    for (const [id, list] of of)
      for (let i = 0; i < list.length; i++)
        for (let j = i + 1; j < list.length; j++) {
          const [l, m] = [list[i]!, list[j]!];
          // Tutte e due dal centro comune in fuori.
          const out = (x: ProvinceLink) => (x.a === id ? x.points : [...x.points].reverse()).map((p) => proj.project(p));
          const [P, Q] = [out(l), out(m)];
          let hit: { i: number; j: number; at: Pt } | null = null;
          for (let a = 1; a < P.length; a++)
            for (let b = 1; b < Q.length; b++) {
              const [p, q, r, s] = [P[a - 1]!, P[a]!, Q[b - 1]!, Q[b]!];
              if (!(cross(p, q, r) * cross(p, q, s) < -1 && cross(r, s, p) * cross(r, s, q) < -1)) continue;
              const t = cross(r, s, p) / (cross(r, s, p) - cross(r, s, q));
              hit = { i: a, j: b, at: [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t] };
            }
          if (!hit) continue;
          const len = (pts: Pt[]) => pts.slice(1).reduce((s, q, k) => s + dist(pts[k]!, q), 0);
          const headP = [...P.slice(0, hit.i), hit.at];
          const headQ = [...Q.slice(0, hit.j), hit.at];
          const [loser, tail, head] = len(headP) <= len(headQ) ? [m, Q.slice(hit.j), headP] : [l, P.slice(hit.i), headQ];
          if (loser.sea?.some(Boolean)) continue;
          const points = [...head, ...tail].map(round);
          if (loser.b === id) points.reverse();
          loser.points = points;
          loser.km = Math.round(points.slice(1).reduce((s, q, k) => s + flatKm(points[k]!, q), 0));
          loser.onRoad = points.slice(1).map((_, k) => !loser.sea?.[k]);
        }
}

/** Strade affiancate: si confluisce se due strade dallo stesso centro restano più vicine di così (km) per almeno tanto. */
const SIDE_KM = 14;
const SIDE_SHARE = 0.18;
const SIDE_MIN_KM = 40;
const SIDE_STEP = 5;

/** Il punto a `d` km dall'inizio della linea, o null se è più corta. */
function pointAt(pts: Pt[], d: number): Pt | null {
  for (let i = 1; i < pts.length; i++) {
    const s = dist(pts[i - 1]!, pts[i]!);
    if (d <= s) return s === 0 ? pts[i]! : [pts[i - 1]![0] + ((pts[i]![0] - pts[i - 1]![0]) * d) / s, pts[i - 1]![1] + ((pts[i]![1] - pts[i - 1]![1]) * d) / s];
    d -= s;
  }
  return null;
}

/** La linea dall'inizio fino a `d` km (compreso il punto lì), e da `d` km alla fine. */
function cutAt(pts: Pt[], d: number): { head: Pt[]; tail: Pt[] } {
  let left = d;
  for (let i = 1; i < pts.length; i++) {
    const s = dist(pts[i - 1]!, pts[i]!);
    if (left <= s) {
      const p = pointAt([pts[i - 1]!, pts[i]!], left)!;
      return { head: [...pts.slice(0, i), p], tail: [p, ...pts.slice(i)] };
    }
    left -= s;
  }
  return { head: pts, tail: [pts[pts.length - 1]!] };
}

/**
 * Strade dallo stesso centro che partono quasi nella stessa direzione e corrono affiancate per decine di km (le linee doppie
 * sui grandi spazi vuoti, Tibet, Sinkiang, Canada): confluiscono. La più corta resta com'è, l'altra la segue fino al bivio,
 * dove le due si sono allontanate, e da lì riprende la sua via; solo se resta dentro le sue due province (forme e celle).
 * Modifica `links`.
 */
function mergeSideBySide(links: ProvinceLink[], proj: MapProjection, paths: Map<string, Paths>, free: (p: LngLat, id: string) => boolean): number {
  const roads = links.filter((l) => l.b && !l.sea?.some(Boolean));
  const of = new Map<string, ProvinceLink[]>();
  for (const l of roads) for (const id of [l.a, l.b]) of.set(id, [...(of.get(id) ?? []), l]);
  const round = (p: Pt) => proj.unproject(p).map((v) => Math.round(v * 1e4) / 1e4) as LngLat;
  const len = (pts: Pt[]) => pts.slice(1).reduce((s, q, k) => s + dist(pts[k]!, q), 0);
  // Dentro (o sul bordo) della provincia di partenza o di quella d'arrivo, ogni 2 km, sia nelle forme sia nelle celle della
  // griglia, che sono più grosse: una cella di un'altra nazione sul tronco in comune chiuderebbe la strada (Zulia, Siam).
  const fits = (pts: Pt[], l: ProvinceLink) => {
    const rings = [paths.get(l.a)?.ring, paths.get(l.b)?.ring].filter((r): r is Pt[] => !!r);
    return pts.slice(1).every((q, k) => {
      const p = pts[k]!;
      const n = Math.max(1, Math.ceil(dist(p, q) / 2));
      for (let i = 0; i <= n; i++) {
        const x: Pt = [p[0] + ((q[0] - p[0]) * i) / n, p[1] + ((q[1] - p[1]) * i) / n];
        if (!rings.some((r) => insideRing(x, r) || nearestOnRing(x, r).km < 0.4)) return false;
        const at = proj.unproject(x);
        if (!free(at, l.a) && !free(at, l.b)) return false;
      }
      return true;
    });
  };
  let merged = 0;
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (const [id, list] of of)
      for (let i = 0; i < list.length; i++)
        for (let j = i + 1; j < list.length; j++) {
          const [l, m] = [list[i]!, list[j]!];
          const out = (x: ProvinceLink) => (x.a === id ? x.points : [...x.points].reverse()).map((p) => proj.project(p));
          const [P, Q] = [out(l), out(m)];
          // Il tratto già in comune, poi quanto restano vicine.
          let d = 0;
          for (;;) {
            const [p, q] = [pointAt(P, d + SIDE_STEP), pointAt(Q, d + SIDE_STEP)];
            if (!p || !q || dist(p, q) > 0.5) break;
            d += SIDE_STEP;
          }
          const start = d;
          let fork = start;
          for (;;) {
            const [p, q] = [pointAt(P, d + SIDE_STEP), pointAt(Q, d + SIDE_STEP)];
            if (!p || !q || dist(p, q) > SIDE_KM + SIDE_SHARE * (d + SIDE_STEP)) break;
            d += SIDE_STEP;
            fork = d;
          }
          if (fork - start < SIDE_MIN_KM) continue;
          const [W, loser, L] = len(P) <= len(Q) ? [P, m, Q] : [Q, l, P];
          // Il bivio più lontano da cui la strada che cede resta nelle sue province.
          for (let at = fork; at >= start + SIDE_MIN_KM / 2; at -= SIDE_STEP) {
            const gap = dist(pointAt(W, at)!, pointAt(L, at)!);
            const { head } = cutAt(W, at);
            const { tail } = cutAt(L, at + Math.max(10, gap * 2));
            const pts = [...head, ...tail];
            if (!fits(pts, loser)) continue;
            const points = pts.map(round);
            if (loser.b === id) points.reverse();
            loser.points = points;
            loser.km = Math.round(points.slice(1).reduce((s, q, k) => s + flatKm(points[k]!, q), 0));
            loser.onRoad = points.slice(1).map(() => true);
            merged++;
            changed = true;
            break;
          }
        }
    if (!changed) break;
  }
  return merged;
}

/** Coppie di strade che si incrociano (non ai centri in comune). */
function crossingsOf(links: ProvinceLink[], proj: MapProjection): string[] {
  const segs = links.flatMap((l) => {
    const pts = l.points.map((p) => proj.project(p));
    return pts.slice(1).map((q, i) => ({ l, a: pts[i]!, b: q }));
  });
  const C = 150;
  const grid = new Map<string, number[]>();
  segs.forEach((s, i) => {
    for (let x = Math.floor(Math.min(s.a[0], s.b[0]) / C); x <= Math.floor(Math.max(s.a[0], s.b[0]) / C); x++)
      for (let y = Math.floor(Math.min(s.a[1], s.b[1]) / C); y <= Math.floor(Math.max(s.a[1], s.b[1]) / C); y++) {
        const k = `${x},${y}`;
        const list = grid.get(k);
        if (list) list.push(i);
        else grid.set(k, [i]);
      }
  });
  const out = new Set<string>();
  for (const list of grid.values())
    for (const i of list)
      for (const j of list) {
        if (j <= i) continue;
        const [s, t] = [segs[i]!, segs[j]!];
        if (s.l === t.l) continue;
        // Un incrocio vero: lontano dai capi di tutti e due i tratti (le strade che partono insieme si toccano ai gomiti).
        const u = cross(s.a, s.b, t.a) * cross(s.a, s.b, t.b);
        const v = cross(t.a, t.b, s.a) * cross(t.a, t.b, s.b);
        // Le strade che corrono insieme si sfiorano di qualche centinaio di metri: conta solo chi sporge davvero di là.
        const off = (p: Pt, q: Pt, r: Pt) => Math.abs(cross(p, q, r)) / (dist(p, q) || 1);
        const beyond = Math.min(off(s.a, s.b, t.a), off(s.a, s.b, t.b), off(t.a, t.b, s.a), off(t.a, t.b, s.b));
        if (u < 0 && v < 0 && beyond > 2.5) out.add(`${s.l.a}–${s.l.b || "mare"} × ${t.l.a}–${t.l.b || "mare"}`);
      }
  return [...out];
}
