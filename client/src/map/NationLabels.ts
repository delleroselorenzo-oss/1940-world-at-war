import { Container, Text } from "pixi.js";
import type { LoadedMap } from "./loadMap.js";
import { project } from "./projection.js";

// Nomi delle nazioni in grande, scritti sulla mappa come in una carta geografica: si vedono da lontano e spariscono
// avvicinandosi, quando contano le province (come nel gioco di riferimento). Sono nello spazio della mappa (km): crescono
// con lo zoom. Si spostano quando cambiano i confini (conquiste): il nome sta nella provincia della nazione più vicina al
// centro del suo territorio, grande in proporzione alla sua superficie.

/** Scala (pixel per km) fin dove i nomi si vedono del tutto, e da dove sono spariti. */
const FULL_UNTIL = 0.42;
const GONE_FROM = 0.6;
/** Grandezza del nome rispetto al lato del territorio (radice della superficie). */
const SIZE_SHARE = 0.15;
/** Nomi più piccoli di così sullo schermo non si scrivono; più grandi si fermano qui. */
const MIN_PX = 9;
const MAX_PX = 40;
/** Corpo del testo disegnato (poi scalato): abbastanza grande da restare nitido anche ingrandito. */
const FONT = 64;

interface NationLabel {
  text: Text;
  /** Grandezza in km. */
  sizeKm: number;
}

export class NationLabels {
  readonly container = new Container();
  private readonly labels = new Map<string, NationLabel>();

  constructor(private readonly map: LoadedMap) {
    this.container.eventMode = "none";
  }

  /** Ricalcola posizione e grandezza dei nomi con i proprietari attuali delle province. */
  setOwners(owners: Record<string, string>): void {
    const groups = new Map<string, { area: number; x: number; y: number; centers: [number, number][] }>();
    for (const p of this.map.data.provinces) {
      const owner = owners[p.id] ?? p.nation;
      const [x, y] = project(p.center);
      const g = groups.get(owner) ?? { area: 0, x: 0, y: 0, centers: [] };
      g.area += p.areaKm2;
      g.x += x * p.areaKm2;
      g.y += y * p.areaKm2;
      g.centers.push([x, y]);
      groups.set(owner, g);
    }
    for (const [id, l] of this.labels)
      if (!groups.has(id)) {
        l.text.destroy();
        this.labels.delete(id);
      }
    for (const [id, g] of groups) {
      const nation = this.map.nations.get(id);
      if (!nation) continue;
      let label = this.labels.get(id);
      if (!label) {
        const text = new Text({
          text: nation.name.toUpperCase(),
          resolution: 2,
          style: {
            fontFamily: "Georgia, 'Times New Roman', serif",
            fontSize: FONT,
            fontWeight: "700",
            letterSpacing: FONT * 0.18,
            fill: "#2e2414",
            stroke: { color: "#f4ecd6", width: FONT * 0.08, join: "round" },
          },
        });
        text.anchor.set(0.5);
        text.alpha = 0.72;
        this.container.addChild(text);
        label = { text, sizeKm: 0 };
        this.labels.set(id, label);
      }
      // Il centro del territorio, spostato sul centro di provincia più vicino (così sta sempre sulla nazione).
      const cx = g.x / g.area;
      const cy = g.y / g.area;
      const [ax, ay] = g.centers.reduce((best, c) => (Math.hypot(c[0] - cx, c[1] - cy) < Math.hypot(best[0] - cx, best[1] - cy) ? c : best));
      label.text.position.set(ax, ay);
      label.sizeKm = Math.sqrt(g.area) * SIZE_SHARE;
    }
  }

  /** Da chiamare quando cambia lo zoom (`scale` = pixel per km). */
  update(scale: number): void {
    const fade = Math.max(0, Math.min(1, (GONE_FROM - scale) / (GONE_FROM - FULL_UNTIL)));
    this.container.visible = fade > 0;
    if (!this.container.visible) return;
    this.container.alpha = fade;
    // Dal più grande al più piccolo: un nome che si sovrappone a uno già scritto non si scrive.
    const placed: [number, number, number, number][] = [];
    const ordered = [...this.labels.values()].sort((a, b) => b.sizeKm - a.sizeKm);
    for (const l of ordered) {
      const px = Math.min(MAX_PX, l.sizeKm * scale);
      l.text.scale.set(px / FONT / scale);
      const w = l.text.width;
      const h = l.text.height;
      const box: [number, number, number, number] = [l.text.x - w / 2, l.text.y - h / 2, l.text.x + w / 2, l.text.y + h / 2];
      const free = !placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1]);
      l.text.visible = px >= MIN_PX && free;
      if (l.text.visible) placed.push(box);
    }
  }
}
