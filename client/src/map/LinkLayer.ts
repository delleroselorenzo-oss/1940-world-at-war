import { Graphics } from "pixi.js";
import type { ProvinceLink } from "@waw/shared";
import type { Camera, Viewport } from "./camera.js";
import { projectPath } from "./projection.js";

// Strade della rete fissa tra le province (docs/proposta-rete-strade.md): le armate passano da una provincia all'altra
// solo lungo questi collegamenti. Come nel gioco di riferimento: linee dritte, sottili e tratteggiate color ocra,
// un pallino grigio su ogni centro di provincia; dalle province sulla costa l'approdo arriva a un puntino chiaro sulla riga
// della costa (dove si imbarca e si sbarca). Tutte le linee hanno lo stesso colore, spessore e tratteggio (strade, sterrati, traghetti
// e approdi), come nel gioco di riferimento.
// Trattini e spessori sono in pixel dello schermo: si ridisegna cambiando zoom, e solo la parte inquadrata (con un margine)
// perché da vicino i trattini sono tantissimi.

// Ocra chiaro con un bordo scuro: si legge sul terreno dipinto, che è scuro e pieno di dettagli (5/12/2026).
const ROAD_COLOR = "#e2c271";
const HALO_COLOR = "#2e2412";
const NODE_FILL = "#d8d2c2";
const NODE_EDGE = "#3a2f1c";
const LANDING_DOT = "#eef0ea";
/** Trattino e spazio in pixel, e spessore della linea. */
const DASH = [10, 6] as const;
const LINE_PX = 1.8;
/**
 * Scala (pixel per km, per `detail`) da cui le strade cominciano a comparire, e da cui si vedono del tutto: insieme alle
 * figure delle pedine (`COMPACT_ZOOM` × 0,2 = 0,5), lo zoom da cui si gioca davvero (14/12/2026; prima da 0,6 a 0,8).
 */
const FADE_FROM = 0.42;
const FADE_TO = 0.5;
/** Margine intorno alla vista disegnata, in frazioni della vista: spostandosi un po' non serve ridisegnare. */
const MARGIN = 0.6;

type XY = [number, number];

interface Projected {
  link: ProvinceLink;
  pts: XY[];
  /** I pezzi da disegnare (`ownPieces`), con la distanza dall'inizio della linea per continuare il tratteggio. */
  pieces: Piece[];
  box: [number, number, number, number];
}

export interface Piece {
  a: XY;
  b: XY;
  /** Distanza (km) dall'inizio della linea al capo `a`. */
  s: number;
}

/** Due tratti sono sulla stessa linea se i capi dell'uno distano meno di tanto (km) dall'altro. */
const SAME_LINE_KM = 0.05;

/**
 * I pezzi di ogni linea ancora da disegnare: le strade che confluiscono (worldRoads.ts) corrono una sopra l'altra fino al
 * bivio, e due tratteggi sfasati sulla stessa linea sembrerebbero una linea piena. Il tratto in comune lo disegna solo la
 * prima. Si confrontano solo le linee con un centro in comune, le sole che si sovrappongono.
 */
export function ownPieces(lines: { link: ProvinceLink; pts: XY[] }[]): Piece[][] {
  const seen = new Map<string, XY[][]>();
  return lines.map(({ link, pts }) => {
    const ends = link.b ? [link.a, link.b] : [link.a];
    const others = ends.flatMap((id) => seen.get(id) ?? []);
    const out: Piece[] = [];
    let s = 0;
    for (let i = 1; i < pts.length; i++) {
      const [p, q] = [pts[i - 1]!, pts[i]!];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      // Parti del tratto (da 0 a 1) già coperte da un tratto di un'altra linea sulla stessa retta.
      const covered: [number, number][] = [];
      if (len > 0)
        for (const o of others)
          for (let k = 1; k < o.length; k++) {
            const [r, u] = [o[k - 1]!, o[k]!];
            const off = (x: XY) => Math.abs((q[0] - p[0]) * (x[1] - p[1]) - (q[1] - p[1]) * (x[0] - p[0])) / len;
            if (off(r) > SAME_LINE_KM || off(u) > SAME_LINE_KM) continue;
            const t = (x: XY) => ((x[0] - p[0]) * (q[0] - p[0]) + (x[1] - p[1]) * (q[1] - p[1])) / (len * len);
            const [t0, t1] = [Math.max(0, Math.min(t(r), t(u))), Math.min(1, Math.max(t(r), t(u)))];
            if (t1 > t0) covered.push([t0, t1]);
          }
      covered.sort((x, y) => x[0] - y[0]);
      let from = 0;
      const at = (t: number): XY => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      for (const [t0, t1] of [...covered, [1, 1] as [number, number]]) {
        if (t0 > from + 1e-6) out.push({ a: at(from), b: at(t0), s: s + from * len });
        from = Math.max(from, t1);
      }
      s += len;
    }
    for (const id of ends) seen.set(id, [...(seen.get(id) ?? []), pts]);
    return out;
  });
}

export class LinkLayer {
  readonly container = new Graphics();
  private readonly projected: Projected[];
  private drawnScale = 0;
  /** Parte del mondo disegnata (km). */
  private drawn: [number, number, number, number] = [0, 0, 0, 0];

  /** `wrapWidth`: sulla mappa che si srotola, la larghezza di un giro del mondo (le linee si cercano anche nelle copie). */
  constructor(
    links: ProvinceLink[],
    private readonly wrapWidth?: number,
    /** Fattore delle soglie di comparsa (`mapDetailFactor`): sotto 1 le strade compaiono prima (province grandi). */
    private readonly detail = 1,
  ) {
    const lines = links.map((link) => ({ link, pts: projectPath(link.points) as XY[] }));
    const pieces = ownPieces(lines);
    this.projected = lines.map(({ link, pts }, i) => {
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      return { link, pts, pieces: pieces[i]!, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
    });
  }

  setVisible(visible: boolean, cam: Camera, view: Viewport, scale: number): void {
    this.container.visible = visible;
    this.drawnScale = 0;
    this.drawn = [0, 0, 0, 0];
    if (visible) this.update(cam, view, scale);
  }

  update(cam: Camera, view: Viewport, scale: number): void {
    if (!this.container.visible) return;
    // Da lontano niente strade: la mappa resta leggibile (come le pedine, che diventano segnalini).
    const alpha = Math.max(0, Math.min(1, (scale - FADE_FROM * this.detail) / ((FADE_TO - FADE_FROM) * this.detail)));
    this.container.alpha = alpha;
    if (alpha === 0) {
      if (this.drawnScale !== 0) this.container.clear();
      this.drawnScale = 0;
      this.drawn = [0, 0, 0, 0];
      return;
    }
    const [x0, y0] = [-cam.x / cam.scale, -cam.y / cam.scale];
    const [x1, y1] = [(view.width - cam.x) / cam.scale, (view.height - cam.y) / cam.scale];
    const [dx0, dy0, dx1, dy1] = this.drawn;
    const inside = x0 >= dx0 && y0 >= dy0 && x1 <= dx1 && y1 <= dy1;
    if (inside && Math.abs(cam.scale - this.drawnScale) / cam.scale <= 0.1) return;
    this.drawnScale = cam.scale;
    const mx = (x1 - x0) * MARGIN;
    const my = (y1 - y0) * MARGIN;
    this.drawn = [x0 - mx, y0 - my, x1 + mx, y1 + my];
    const [vx0, vy0, vx1, vy1] = this.drawn;
    const px = 1 / cam.scale;
    const g = this.container.clear();
    const w = this.wrapWidth;
    const inX = (b: number[], k: number) => b[2]! + k >= vx0 && b[0]! + k <= vx1;
    const visible = this.projected.filter(({ box }) => (inX(box, 0) || (w !== undefined && (inX(box, w) || inX(box, -w)))) && box[3] >= vy0 && box[1] <= vy1);

    // Prima un alone scuro sotto i trattini, poi i trattini: si leggono sia sui colori chiari sia su quelli scuri.
    for (const pass of ["halo", "dash"] as const) {
      for (const { pieces } of visible) {
        // Il tratteggio continua da un tratto all'altro della linea (i tratti sono spesso più corti di un trattino), anche
        // dopo un pezzo in comune con un'altra strada, che non si ridisegna.
        const cycle = (DASH[0] + DASH[1]) * px;
        for (const { a, b, s } of pieces) dashed(g, a, b, DASH[0] * px, DASH[1] * px, s % cycle);
        // Un bordo scuro appena sotto: la linea chiara resta leggibile anche sulle montagne innevate.
        if (pass === "halo") g.stroke({ width: (LINE_PX + 1.6) * px, color: HALO_COLOR, alpha: 0.55, cap: "butt" });
        else g.stroke({ width: LINE_PX * px, color: ROAD_COLOR, alpha: 0.95, cap: "butt" });
      }
    }
    // Pallini: i centri delle province e, in fondo agli approdi, il punto sulla costa.
    const centers = new Map<string, [number, number]>();
    for (const { link, pts } of visible) {
      centers.set(link.a, pts[0]!);
      if (link.harbor) g.circle(pts[pts.length - 1]![0], pts[pts.length - 1]![1], 2.6 * px).fill(LANDING_DOT).stroke({ width: 0.9 * px, color: NODE_EDGE, alpha: 0.8 });
      else centers.set(link.b, pts[pts.length - 1]!);
    }
    for (const [x, y] of centers.values()) g.circle(x, y, 4 * px).fill({ color: NODE_FILL, alpha: 0.95 }).stroke({ width: 1.2 * px, color: NODE_EDGE });
  }
}

/**
 * Linea tratteggiata da a a b. `phase` è quanto del ciclo trattino + spazio è già passato all'inizio (si continua dal tratto
 * precedente); restituisce la fase alla fine.
 */
export function dashed(g: Graphics, a: [number, number], b: [number, number], dash: number, gap: number, phase: number): number {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const cycle = dash + gap;
  if (len === 0) return phase;
  const ux = (b[0] - a[0]) / len;
  const uy = (b[1] - a[1]) / len;
  // d: posizione lungo il tratto dell'inizio del ciclo in corso (può essere prima di a).
  for (let d = -phase; d < len; d += cycle) {
    const s0 = Math.max(0, d);
    const e = Math.min(len, d + dash);
    if (e > s0) g.moveTo(a[0] + ux * s0, a[1] + uy * s0).lineTo(a[0] + ux * e, a[1] + uy * e);
  }
  return (phase + len) % cycle;
}
