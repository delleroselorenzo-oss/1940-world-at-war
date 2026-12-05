import { Graphics } from "pixi.js";
import type { LngLat } from "@waw/shared";
import { project } from "./projection.js";

// Gittate leggibili (5/12/2026): il cerchio della gittata di chi è selezionato (artiglieria arancione, navi azzurre) e un
// anello rosso con il mirino su ogni bersaglio a tiro (armate e navi nemiche, centri delle province nemiche da
// bombardare). Un secondo cerchio tratteggiato segue il cursore mentre si sceglie dove andare con Muovi o Naviga.
// Le coordinate proiettate sono in km: il raggio del cerchio è la gittata vera; trattini e spessori in pixel dello schermo.

export interface RangeRing {
  at: LngLat;
  km: number;
  color: string;
  /** Tratteggiato: l'anteprima nel punto sotto il cursore. */
  dashed?: boolean;
}

export interface RangeView {
  rings: RangeRing[];
  /** Bersagli a tiro: punti delle pedine e centri delle province. */
  targets: LngLat[];
  /** Bersagli a tiro solo dall'anteprima (anello tratteggiato). */
  previewTargets: LngLat[];
}

const TARGET = "#e2473b";
const EMPTY: RangeView = { rings: [], targets: [], previewTargets: [] };

export class RangeLayer {
  readonly container = new Graphics();
  private view: RangeView = EMPTY;
  private scale = 0;

  set(view: RangeView | null): void {
    this.view = view ?? EMPTY;
    this.draw();
  }

  update(scale: number): void {
    if (Math.abs(scale - this.scale) / scale <= 0.02) return;
    this.scale = scale;
    this.draw();
  }

  private draw(): void {
    const g = this.container.clear();
    if (!this.scale) return;
    const px = 1 / this.scale;
    for (const ring of this.view.rings) {
      const [x, y] = project(ring.at);
      if (ring.dashed) {
        dashedCircle(g, x, y, ring.km, 9 * px, 6 * px);
        g.stroke({ width: 2 * px, color: ring.color, alpha: 0.9 });
      } else {
        g.circle(x, y, ring.km).fill({ color: ring.color, alpha: 0.07 });
        g.circle(x, y, Math.max(0, ring.km - 4 * px)).stroke({ width: 8 * px, color: ring.color, alpha: 0.2 });
        g.circle(x, y, ring.km).stroke({ width: 2 * px, color: ring.color, alpha: 0.85 });
      }
    }
    const mark = (at: LngLat, dashed: boolean) => {
      const [x, y] = project(at);
      const r = 13 * px;
      if (dashed) {
        dashedCircle(g, x, y, r, 4 * px, 3 * px);
        g.stroke({ width: 2 * px, color: TARGET, alpha: 0.95 });
        return;
      }
      g.circle(x, y, r).stroke({ width: 3 * px, color: "#ffffff", alpha: 0.7 });
      g.circle(x, y, r).stroke({ width: 2 * px, color: TARGET, alpha: 1 });
      // Mirino: quattro tacche.
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const)
        g.moveTo(x + dx * r * 0.6, y + dy * r * 0.6).lineTo(x + dx * r * 1.35, y + dy * r * 1.35);
      g.stroke({ width: 2 * px, color: TARGET, alpha: 1 });
    };
    for (const at of this.view.previewTargets) mark(at, true);
    for (const at of this.view.targets) mark(at, false);
  }
}

function dashedCircle(g: Graphics, x: number, y: number, r: number, dash: number, gap: number): void {
  const length = 2 * Math.PI * r;
  const n = Math.max(8, Math.floor(length / (dash + gap)));
  const step = (2 * Math.PI) / n;
  const on = step * (dash / (dash + gap));
  for (let i = 0; i < n; i++) {
    const a0 = i * step;
    g.moveTo(x + r * Math.cos(a0), y + r * Math.sin(a0)).arc(x, y, r, a0, a0 + on);
  }
}
