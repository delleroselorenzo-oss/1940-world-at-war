import { Graphics } from "pixi.js";
import type { ProvinceLink } from "@waw/shared";
import type { Camera } from "./camera.js";
import { project } from "./projection.js";

// Rete fissa tra le province (proposta, passo 1: si guarda e basta, il movimento non la usa ancora; vedi
// docs/proposta-rete-strade.md). Un collegamento per ogni coppia di province confinanti, lungo la strada vera tra i centri:
// scuro se è per lo più su strada, chiaro e più sottile se è per lo più fuori strada (sterrato), arancione se per passare
// esce dalle due province (deviazione). Un pallino su ogni centro. Spessori in pixel: si ridisegna cambiando zoom.

const ROAD_COLOR = "#5a3a1a";
const DIRT_COLOR = "#a8875c";
const DETOUR_COLOR = "#e07b1a";
const NODE_COLOR = "#2b1d0e";

export class LinkLayer {
  readonly container = new Graphics();
  private drawnScale = 0;

  constructor(private readonly links: ProvinceLink[]) {
    this.container.visible = false;
  }

  setVisible(visible: boolean, cam: Camera): void {
    this.container.visible = visible;
    if (visible) this.update(cam);
  }

  update(cam: Camera): void {
    if (!this.container.visible) return;
    if (Math.abs(cam.scale - this.drawnScale) / cam.scale <= 0.1) return;
    this.drawnScale = cam.scale;
    const px = 1 / cam.scale;
    const g = this.container.clear();
    const nodes = new Map<string, [number, number]>();
    for (const l of this.links) {
      const pts = l.points.map(project);
      nodes.set(l.a, pts[0]!);
      nodes.set(l.b, pts[pts.length - 1]!);
      const dirt = l.road < 0.5;
      // Bordo chiaro sotto, così la linea si legge su ogni colore di provincia.
      g.moveTo(pts[0]![0], pts[0]![1]);
      for (const [x, y] of pts.slice(1)) g.lineTo(x, y);
      g.stroke({ width: (dirt ? 3 : 4) * px, color: "#f4f0e6", alpha: 0.7, join: "round", cap: "round" });
      g.moveTo(pts[0]![0], pts[0]![1]);
      for (const [x, y] of pts.slice(1)) g.lineTo(x, y);
      g.stroke({ width: (dirt ? 1.5 : 2.2) * px, color: l.detour ? DETOUR_COLOR : dirt ? DIRT_COLOR : ROAD_COLOR, join: "round", cap: "round" });
    }
    for (const [x, y] of nodes.values()) g.circle(x, y, 3 * px).fill(NODE_COLOR).stroke({ width: 1 * px, color: "#f4f0e6" });
  }
}
