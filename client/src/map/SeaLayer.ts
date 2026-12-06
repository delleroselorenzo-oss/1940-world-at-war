import { Container, Graphics, Text } from "pixi.js";
import { cellAt, cellCenter, type LngLat, type NavData } from "@waw/shared";
import type { Camera } from "./camera.js";
import { project } from "./projection.js";

// Zone di mare: confini tratteggiati e nomi in corsivo, sotto le province.
// Le linee hanno una dimensione fissa in pixel e si ridisegnano quando cambia lo zoom. I nomi (6/12/2026), come quelli
// delle nazioni: mai più larghi del mare sullo schermo (lungo la loro riga), con un tetto di grandezza in proporzione alla
// superficie (gli oceani più grandi dei golfi), senza sovrapporsi (prima i mari più grandi); troppo piccoli non si scrivono.

const BORDER_COLOR = "#6f90a6";
const BORDER_PX = 1;
const DASH_PX = 5;
const GAP_PX = 4;
const LABEL_COLOR = "#4f6f86";
/** Corpo del testo disegnato (poi scalato). */
const FONT = 24;
/** Grandezza dei nomi in pixel: il mare più grande arriva a MAX_PX, sotto MIN_PX non si scrivono. */
const MIN_PX = 8;
const MAX_PX = 16;
/** Il nome occupa al massimo questa parte della larghezza del mare lungo la sua riga. */
const FIT_WIDTH = 0.8;

interface SeaLabel {
  text: Text;
  area: number;
  widthKm: number;
  aspect: number;
}

export class SeaLayer {
  readonly container = new Container();
  private readonly borders = new Graphics();
  private readonly labels = new Container();
  private readonly named: SeaLabel[] = [];
  private readonly lines: [number, number][][];
  private drawnScale = 0;

  constructor(nav: NavData) {
    this.lines = (nav.sea?.borders ?? []).map((line) => line.map((p) => project(p as LngLat)));
    this.container.addChild(this.borders, this.labels);
    const sea = nav.sea;
    // Superficie di ogni zona (km²), dalle celle della griglia.
    const area = new Float64Array((sea?.zones.length ?? 0) + 1);
    if (sea) {
      const { step } = nav.grid;
      for (let c = 0; c < sea.zone.length; c++) {
        const z = sea.zone[c]!;
        if (!z) continue;
        const lat = cellCenter(nav, c)[1];
        area[z]! += step * 111 * step * 111 * Math.cos((lat * Math.PI) / 180);
      }
    }
    (sea?.zones ?? []).forEach((zone, i) => {
      const text = new Text({
        text: zone.name,
        resolution: 2,
        style: { fontFamily: "Georgia, 'Times New Roman', serif", fontStyle: "italic", fontSize: FONT, letterSpacing: 2, fill: LABEL_COLOR },
      });
      text.anchor.set(0.5);
      const [x, y] = project(zone.label);
      text.position.set(x, y);
      this.labels.addChild(text);
      this.named.push({ text, area: area[i + 1]!, widthKm: rowWidthKm(nav, zone.label, i + 1), aspect: text.width / FONT });
    });
    this.named.sort((a, b) => b.area - a.area);
  }

  update(cam: Camera): void {
    const largest = Math.max(1, ...this.named.map((l) => l.area));
    const placed: [number, number, number, number][] = [];
    for (const l of this.named) {
      const cap = MIN_PX + (MAX_PX - MIN_PX) * Math.sqrt(l.area / largest);
      const fit = (FIT_WIDTH * l.widthKm * cam.scale) / l.aspect;
      const px = Math.min(cap, fit);
      l.text.scale.set(px / FONT / cam.scale);
      const w = l.text.width;
      const h = l.text.height;
      const box: [number, number, number, number] = [l.text.x - w / 2, l.text.y - h / 2, l.text.x + w / 2, l.text.y + h / 2];
      const free = !placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1]);
      l.text.visible = px >= MIN_PX && free;
      if (l.text.visible) placed.push(box);
    }
    if (Math.abs(cam.scale - this.drawnScale) / cam.scale <= 0.05) return;
    this.drawnScale = cam.scale;
    const g = this.borders.clear();
    const dash = DASH_PX / cam.scale;
    const gap = GAP_PX / cam.scale;
    for (const line of this.lines) {
      // Tratteggio continuo lungo tutta la linea: si avanza di tratto in tratto tenendo il passo.
      let on = true;
      let left = dash;
      for (let i = 1; i < line.length; i++) {
        let [x0, y0] = line[i - 1]!;
        const [x1, y1] = line[i]!;
        let len = Math.hypot(x1 - x0, y1 - y0);
        while (len > 0) {
          const d = Math.min(left, len);
          const x = x0 + ((x1 - x0) * d) / len;
          const y = y0 + ((y1 - y0) * d) / len;
          if (on) g.moveTo(x0, y0).lineTo(x, y);
          [x0, y0] = [x, y];
          len -= d;
          left -= d;
          if (left <= 1e-9) {
            on = !on;
            left = on ? dash : gap;
          }
        }
      }
    }
    g.stroke({ width: BORDER_PX / cam.scale, color: BORDER_COLOR, alpha: 0.8, cap: "round" });
  }
}

/** Larghezza (km proiettati) del mare `zone` lungo la riga della griglia che passa per `at`: le celle di fila della zona. */
function rowWidthKm(nav: NavData, at: LngLat, zone: number): number {
  const sea = nav.sea;
  const home = cellAt(nav, at);
  if (!sea || home < 0) return 0;
  const { width } = nav.grid;
  const row = Math.floor(home / width);
  let left = home;
  let right = home;
  // Si tollera qualche cella d'isola o d'altra zona in mezzo (fino a 3), così le isolette non tagliano il mare.
  const walk = (from: number, dir: number) => {
    let last = from;
    let miss = 0;
    for (let c = from + dir; c >= row * width && c < (row + 1) * width; c += dir) {
      if (sea.zone[c] === zone) {
        last = c;
        miss = 0;
      } else if (++miss > 3) break;
    }
    return last;
  };
  left = walk(home, -1);
  right = walk(home, 1);
  const [x0] = project(cellCenter(nav, left));
  const [x1] = project(cellCenter(nav, right));
  return Math.abs(x1 - x0) + 8;
}
