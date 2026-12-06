// Geometria dei poligoni convessi per il generatore di città (build-cities.ts): celle di Voronoi, rientri, tagli, inviluppo.
// Coordinate in km, y verso il basso come la mappa proiettata.

export type Pt = [number, number];

export function area(poly: Pt[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i]!;
    const [x2, y2] = poly[(i + 1) % poly.length]!;
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

export function centroid(poly: Pt[]): Pt {
  let cx = 0;
  let cy = 0;
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i]!;
    const [x2, y2] = poly[(i + 1) % poly.length]!;
    const f = x1 * y2 - x2 * y1;
    cx += (x1 + x2) * f;
    cy += (y1 + y2) * f;
    a += f;
  }
  if (Math.abs(a) < 1e-12) return poly[0]!;
  return [cx / (3 * a), cy / (3 * a)];
}

/**
 * Taglia un poligono convesso con la retta per `p` di direzione `dir`: restituisce le due parti (sinistra, destra).
 * `edges[i]` dice se il lato i (da i a i+1) è sul bordo di partenza; i lati nuovi del taglio non lo sono.
 */
export function split(poly: Pt[], edges: boolean[], p: Pt, dir: Pt): [Pt[], boolean[], Pt[], boolean[]] {
  const side = (q: Pt) => (q[0] - p[0]) * dir[1] - (q[1] - p[1]) * dir[0];
  const a: Pt[] = [];
  const ae: boolean[] = [];
  const b: Pt[] = [];
  const be: boolean[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const u = poly[i]!;
    const v = poly[(i + 1) % n]!;
    const su = side(u);
    const sv = side(v);
    if (su <= 0) {
      a.push(u);
      ae.push(edges[i]!);
    }
    if (su >= 0) {
      b.push(u);
      be.push(edges[i]!);
    }
    if ((su < 0 && sv > 0) || (su > 0 && sv < 0)) {
      const t = su / (su - sv);
      const m: Pt = [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t];
      // Il punto di taglio chiude il lato di u e apre quello verso v; il lato lungo il taglio non è di bordo.
      if (su < 0) {
        a.push(m);
        ae.push(false);
        b.push(m);
        be.push(edges[i]!);
      } else {
        b.push(m);
        be.push(false);
        a.push(m);
        ae.push(edges[i]!);
      }
    }
  }
  return [a, ae, b, be];
}

/** Metà di un poligono convesso più vicina ad `a` che a `b` (semipiano della cella di Voronoi di `a`). */
export function clipToward(poly: Pt[], a: Pt, b: Pt): Pt[] {
  const m: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const dir: Pt = [-(b[1] - a[1]), b[0] - a[0]];
  const [left, , right] = split(poly, poly.map(() => false), m, dir);
  const sideA = (a[0] - m[0]) * dir[1] - (a[1] - m[1]) * dir[0];
  return sideA <= 0 ? left : right;
}

/** Poligono convesso rientrato di `d` su ogni lato (le vie intorno all'isolato); null se sparisce. */
export function inset(poly: Pt[], d: number): Pt[] | null {
  const n = poly.length;
  if (n < 3) return null;
  const ccw = area(poly) > 0;
  const lines: [Pt, Pt][] = [];
  for (let i = 0; i < n; i++) {
    const u = poly[i]!;
    const v = poly[(i + 1) % n]!;
    const len = Math.hypot(v[0] - u[0], v[1] - u[1]);
    if (len < 1e-9) continue;
    // Normale verso l'interno.
    let nx = -(v[1] - u[1]) / len;
    let ny = (v[0] - u[0]) / len;
    if (!ccw) [nx, ny] = [-nx, -ny];
    lines.push([[u[0] + nx * d, u[1] + ny * d], [v[0] - u[0], v[1] - u[1]]]);
  }
  const out: Pt[] = [];
  for (let i = 0; i < lines.length; i++) {
    const [p1, d1] = lines[(i + lines.length - 1) % lines.length]!;
    const [p2, d2] = lines[i]!;
    const den = d1[0] * d2[1] - d1[1] * d2[0];
    if (Math.abs(den) < 1e-12) continue;
    const t = ((p2[0] - p1[0]) * d2[1] - (p2[1] - p1[1]) * d2[0]) / den;
    out.push([p1[0] + d1[0] * t, p1[1] + d1[1] * t]);
  }
  if (out.length < 3) return null;
  const a = area(out);
  // Se il rientro ha capovolto il poligono, non c'è spazio.
  if (Math.sign(a) !== Math.sign(area(poly)) || Math.abs(a) < 1e-6) return null;
  // Tutti i punti devono restare dentro l'originale.
  for (const q of out) if (!inside(poly, q)) return null;
  return out;
}

export function inside(poly: Pt[], q: Pt): boolean {
  const s = Math.sign(area(poly));
  for (let i = 0; i < poly.length; i++) {
    const u = poly[i]!;
    const v = poly[(i + 1) % poly.length]!;
    if (s * ((v[0] - u[0]) * (q[1] - u[1]) - (v[1] - u[1]) * (q[0] - u[0])) < -1e-9) return false;
  }
  return true;
}

/** Inviluppo convesso (catena monotona). */
export function hull(points: Pt[]): Pt[] {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Pt[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** Lato più lungo: direzione normalizzata. */
export function longestEdgeDir(poly: Pt[]): Pt {
  let best: Pt = [1, 0];
  let len = -1;
  for (let i = 0; i < poly.length; i++) {
    const u = poly[i]!;
    const v = poly[(i + 1) % poly.length]!;
    const l = Math.hypot(v[0] - u[0], v[1] - u[1]);
    if (l > len) {
      len = l;
      best = [(v[0] - u[0]) / l, (v[1] - u[1]) / l];
    }
  }
  return best;
}
