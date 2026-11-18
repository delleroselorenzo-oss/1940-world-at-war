import { Graphics } from "pixi.js";
import type { ProvinceLink } from "@waw/shared";
import type { Camera, Viewport } from "./camera.js";
import { project } from "./projection.js";

// Strade della rete fissa tra le province (docs/proposta-rete-strade.md): le armate passano da una provincia all'altra
// solo lungo questi collegamenti. Come nel gioco di riferimento: linee dritte, sottili e tratteggiate color sabbia scuro,
// un pallino grigio su ogni centro di provincia; dalle province sulla costa l'approdo arriva a un puntino chiaro in mare
// (dove si imbarca e si sbarca). Sterrato: trattini più corti; traghetto: trattini blu sul mare.
// Trattini e spessori sono in pixel dello schermo: si ridisegna cambiando zoom, e solo la parte inquadrata (con un margine)
// perché da vicino i trattini sono tantissimi.

const ROAD_COLOR = "#5e4519";
const HALO_COLOR = "#f1e6c8";
const NODE_FILL = "#d8d2c2";
const NODE_EDGE = "#3a2f1c";
const SEA_DOT = "#eef0ea";
const FERRY_COLOR = "#2f78b0";
/** Trattino e spazio in pixel. */
const ROAD_DASH = [10, 6] as const;
const DIRT_DASH = [5, 5] as const;
const FERRY_DASH = [6, 6] as const;
/** Scala (pixel per km) da cui le strade cominciano a comparire, e da cui si vedono del tutto: solo da vicino. */
const FADE_FROM = 0.6;
const FADE_TO = 0.8;
/** Margine intorno alla vista disegnata, in frazioni della vista: spostandosi un po' non serve ridisegnare. */
const MARGIN = 0.6;

interface Projected {
  link: ProvinceLink;
  pts: [number, number][];
  box: [number, number, number, number];
}

export class LinkLayer {
  readonly container = new Graphics();
  private readonly projected: Projected[];
  private drawnScale = 0;
  /** Parte del mondo disegnata (km). */
  private drawn: [number, number, number, number] = [0, 0, 0, 0];

  constructor(links: ProvinceLink[]) {
    this.projected = links.map((link) => {
      const pts = link.points.map(project);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      return { link, pts, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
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
    const alpha = Math.max(0, Math.min(1, (scale - FADE_FROM) / (FADE_TO - FADE_FROM)));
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
    const visible = this.projected.filter(({ box }) => box[2] >= vx0 && box[0] <= vx1 && box[3] >= vy0 && box[1] <= vy1);

    // Prima un alone scuro sotto i trattini, poi i trattini: si leggono sia sui colori chiari sia su quelli scuri.
    for (const pass of ["halo", "dash"] as const) {
      for (const { link, pts } of visible) {
        const dirt = link.road < 0.5;
        const [dash, gap] = dirt ? DIRT_DASH : ROAD_DASH;
        // Il tratteggio continua da un tratto all'altro della linea (i tratti sono spesso più corti di un trattino).
        let phase = 0;
        for (let i = 1; i < pts.length; i++) {
          if (link.sea?.[i - 1]) {
            phase = 0;
            continue;
          }
          phase = dashed(g, pts[i - 1]!, pts[i]!, dash * px, gap * px, phase);
        }
        const width = (dirt ? 1.4 : 1.8) * px;
        // Un filo chiaro appena sotto: la linea resta leggibile anche sui colori scuri.
        if (pass === "halo") g.stroke({ width: width + 1.2 * px, color: HALO_COLOR, alpha: 0.35, cap: "butt" });
        else g.stroke({ width, color: ROAD_COLOR, alpha: 0.9, cap: "butt" });
      }
    }
    for (const { link, pts } of visible) {
      if (!link.sea?.some(Boolean)) continue;
      link.sea.forEach((sea, i) => {
        if (sea) dashed(g, pts[i]!, pts[i + 1]!, FERRY_DASH[0] * px, FERRY_DASH[1] * px, 0);
      });
      g.stroke({ width: (link.harbor ? 1.8 : 2.2) * px, color: link.harbor ? ROAD_COLOR : FERRY_COLOR, alpha: 0.9, cap: "butt" });
    }
    // Pallini: i centri delle province e, in fondo agli approdi, il punto in mare.
    const centers = new Map<string, [number, number]>();
    for (const { link, pts } of visible) {
      centers.set(link.a, pts[0]!);
      if (link.harbor) g.circle(pts[pts.length - 1]![0], pts[pts.length - 1]![1], 2.6 * px).fill(SEA_DOT).stroke({ width: 0.9 * px, color: NODE_EDGE, alpha: 0.8 });
      else centers.set(link.b, pts[pts.length - 1]!);
    }
    for (const [x, y] of centers.values()) g.circle(x, y, 4 * px).fill({ color: NODE_FILL, alpha: 0.95 }).stroke({ width: 1.2 * px, color: NODE_EDGE });
  }
}

/**
 * Linea tratteggiata da a a b. `phase` è quanto del ciclo trattino + spazio è già passato all'inizio (si continua dal tratto
 * precedente); restituisce la fase alla fine.
 */
function dashed(g: Graphics, a: [number, number], b: [number, number], dash: number, gap: number, phase: number): number {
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
