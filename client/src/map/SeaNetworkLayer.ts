import { Graphics } from "pixi.js";
import type { SeaNetwork } from "@waw/shared";
import type { Camera, Viewport } from "./camera.js";
import { dashed } from "./LinkLayer.js";
import { project } from "./projection.js";

// Rotte della rete fissa del mare (shared/src/nav/seaNetwork.ts): le navi, i trasporti e i convogli vanno solo lungo queste
// linee. Come le strade a terra: linee dritte tratteggiate, chiare sul mare, con un pallino sugli incroci al largo, sugli
// stretti e sulle porte dei convogli (gli approdi hanno già il loro puntino, disegnato con le strade).
// Compaiono prima delle strade (le rotte sono lunghe) e si ridisegnano solo nella parte inquadrata.

const LINE_COLOR = "#f4f8fb";
const HALO_COLOR = "#1d3b55";
const NODE_FILL = "#e6eef4";
const NODE_EDGE = "#1d3b55";
const STRAIT_FILL = "#f0c75e";
const DASH = [8, 6] as const;
const LINE_PX = 1.4;
const FADE_FROM = 0.25;
const FADE_TO = 0.4;
const MARGIN = 0.6;

interface Projected {
  pts: [number, number][];
  box: [number, number, number, number];
}

export class SeaNetworkLayer {
  readonly container = new Graphics();
  private readonly edges: Projected[];
  private readonly nodes: { at: [number, number]; kind: string }[];
  private drawnScale = 0;
  private drawn: [number, number, number, number] = [0, 0, 0, 0];

  constructor(network: SeaNetwork | undefined) {
    this.edges = (network?.edges ?? []).map((e) => {
      const pts = e.points.map(project);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      return { pts, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
    });
    this.nodes = (network?.nodes ?? []).filter((n) => n.kind !== "harbor" && n.kind !== "coast").map((n) => ({ at: project(n.at), kind: n.kind }));
  }

  update(cam: Camera, view: Viewport, scale: number): void {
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
    const visible = this.edges.filter(({ box }) => box[2] >= vx0 && box[0] <= vx1 && box[3] >= vy0 && box[1] <= vy1);
    for (const pass of ["halo", "dash"] as const)
      for (const { pts } of visible) {
        let phase = 0;
        for (let i = 1; i < pts.length; i++) phase = dashed(g, pts[i - 1]!, pts[i]!, DASH[0] * px, DASH[1] * px, phase);
        if (pass === "halo") g.stroke({ width: (LINE_PX + 1.4) * px, color: HALO_COLOR, alpha: 0.35, cap: "butt" });
        else g.stroke({ width: LINE_PX * px, color: LINE_COLOR, alpha: 0.85, cap: "butt" });
      }
    for (const { at, kind } of this.nodes) {
      if (at[0] < vx0 || at[0] > vx1 || at[1] < vy0 || at[1] > vy1) continue;
      const r = (kind === "open" ? 2.2 : 3.2) * px;
      g.circle(at[0], at[1], r).fill({ color: kind === "strait" ? STRAIT_FILL : NODE_FILL, alpha: 0.95 }).stroke({ width: 0.9 * px, color: NODE_EDGE, alpha: 0.8 });
    }
  }
}
