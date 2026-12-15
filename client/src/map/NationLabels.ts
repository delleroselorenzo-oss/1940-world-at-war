import { Container, Text } from "pixi.js";
import type { LoadedMap } from "./loadMap.js";
import { project } from "./projection.js";

// Nomi delle nazioni in grande, scritti sulla mappa come in una carta geografica: si vedono da lontano e spariscono
// avvicinandosi, quando contano le province (come nel gioco di riferimento). Sono nello spazio della mappa (km): crescono
// con lo zoom. Si spostano quando cambiano i confini (conquiste): il nome sta nella provincia della nazione più vicina al
// centro del suo territorio, grande in proporzione alla sua superficie.
// Un nome per ogni zona (15/12/2026): ogni pezzo di territorio collegato (madrepatria, ogni gruppo di colonie confinanti)
// ha il suo nome, grande quanto la zona, invece di un solo nome enorme nel mezzo che per Francia e Regno Unito finiva in
// mezzo all'Africa, sopra i territori degli altri (`nationZones`).
// Inclinati (15/12/2026): ogni nome segue l'asse più lungo della sua zona (Cile, Italia, Africa orientale), fino a 35°,
// così sta dentro i confini; le zone tonde restano dritte.
// Limiti (6/12/2026): il nome non è mai più largo del territorio sullo schermo, e il tetto di grandezza dipende dalla
// superficie (l'Unione Sovietica arriva a MAX_PX, una nazione piccola molto meno), così allontanandosi non si sovrappongono.

/** Scala (pixel per km) fin dove i nomi si vedono del tutto, e da dove sono spariti. */
const FULL_UNTIL = 0.42;
const GONE_FROM = 0.6;
/** Grandezza del nome rispetto al lato del territorio (radice della superficie). */
const SIZE_SHARE = 0.15;
/** Nomi più piccoli di così sullo schermo non si scrivono; il più grande (la nazione più estesa) si ferma a MAX_PX. */
const MIN_PX = 9;
const MAX_PX = 40;
/** Il nome occupa al massimo questa parte della larghezza del territorio. */
const FIT_WIDTH = 0.8;
/** Corpo del testo disegnato (poi scalato): abbastanza grande da restare nitido anche ingrandito. */
const FONT = 64;
/** Inclinazione massima del nome (gradi), e quanto la zona deve essere più lunga che larga perché il nome si inclini. */
const MAX_TILT_DEG = 35;
const MIN_ELONGATION = 1.7;

interface NationLabel {
  text: Text;
  /** Grandezza in km. */
  sizeKm: number;
  /** Larghezza del territorio lungo il nome, in km. */
  widthKm: number;
  /** Superficie, in km². */
  area: number;
  /** Larghezza del nome per pixel di corpo del testo. */
  aspect: number;
}

export class NationLabels {
  readonly container = new Container();
  private readonly labels = new Map<string, NationLabel>();

  constructor(private readonly map: LoadedMap) {
    this.container.eventMode = "none";
  }

  /** Ricalcola posizione e grandezza dei nomi con i proprietari attuali delle province. */
  setOwners(owners: Record<string, string>): void {
    const zones = nationZones(this.map.data.provinces, owners);
    const used = new Set<string>();
    for (const z of zones) {
      // Una zona così piccola non arriva mai a MIN_PX prima che i nomi spariscano: niente testo (isolotti, enclavi).
      if (Math.sqrt(z.area) * SIZE_SHARE * GONE_FROM < MIN_PX) continue;
      const nation = this.map.nations.get(z.owner);
      if (!nation) continue;
      used.add(z.key);
      let label = this.labels.get(z.key);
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
        label = { text, sizeKm: 0, widthKm: 0, area: 0, aspect: text.width / FONT };
        this.labels.set(z.key, label);
      }
      label.text.position.set(z.at[0], z.at[1]);
      label.text.rotation = z.angle;
      label.sizeKm = Math.sqrt(z.area) * SIZE_SHARE;
      label.widthKm = z.widthKm;
      label.area = z.area;
    }
    for (const [key, l] of this.labels)
      if (!used.has(key)) {
        l.text.destroy();
        this.labels.delete(key);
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
    const largest = Math.max(...ordered.map((l) => l.area), 1);
    for (const l of ordered) {
      // Tetto in proporzione alla nazione, e mai più largo del suo territorio sullo schermo.
      const cap = MIN_PX + (MAX_PX - MIN_PX) * Math.sqrt(l.area / largest);
      const fit = (FIT_WIDTH * l.widthKm * scale) / l.aspect;
      const px = Math.min(cap, fit, l.sizeKm * scale);
      l.text.scale.set(px / FONT / scale);
      // Il riquadro del nome inclinato, per non sovrapporsi agli altri.
      const [c, sn] = [Math.abs(Math.cos(l.text.rotation)), Math.abs(Math.sin(l.text.rotation))];
      const w = l.text.width * c + l.text.height * sn;
      const h = l.text.width * sn + l.text.height * c;
      const box: [number, number, number, number] = [l.text.x - w / 2, l.text.y - h / 2, l.text.x + w / 2, l.text.y + h / 2];
      const free = !placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1]);
      l.text.visible = px >= MIN_PX && free;
      if (l.text.visible) placed.push(box);
    }
  }
}

export interface NationZone {
  /** Chiave stabile: padrone e provincia più grande della zona. */
  key: string;
  owner: string;
  area: number;
  /** Dove sta il nome: il centro di provincia più vicino al baricentro della zona (km proiettati). */
  at: [number, number];
  /** Lunghezza della zona lungo il nome (km). */
  widthKm: number;
  /** Inclinazione del nome (radianti, come la rotazione di Pixi): lungo l'asse più lungo della zona, al massimo `MAX_TILT_DEG`. */
  angle: number;
}

/**
 * Le zone di ogni padrone: gruppi di sue province confinanti tra loro. La madrepatria è una zona, ogni gruppo di colonie
 * un'altra; le isole senza confinanti sono zone piccole, che poi restano senza nome perché troppo piccole sullo schermo.
 */
export function nationZones(
  provinces: { id: string; nation: string; center: [number, number]; areaKm2: number; neighbors: { id: string }[] }[],
  owners: Record<string, string>,
  proj: (p: [number, number]) => [number, number] = (p) => project(p) as [number, number],
): NationZone[] {
  const byId = new Map(provinces.map((p) => [p.id, p]));
  const ownerOf = (id: string) => owners[id] ?? byId.get(id)?.nation;
  const seen = new Set<string>();
  const zones: NationZone[] = [];
  for (const start of provinces) {
    if (seen.has(start.id)) continue;
    const owner = ownerOf(start.id)!;
    const members = [start];
    seen.add(start.id);
    for (let i = 0; i < members.length; i++)
      for (const n of members[i]!.neighbors) {
        const q = byId.get(n.id);
        if (!q || seen.has(q.id) || ownerOf(q.id) !== owner) continue;
        seen.add(q.id);
        members.push(q);
      }
    let [area, sx, sy] = [0, 0, 0];
    const centers = members.map((p) => proj(p.center));
    members.forEach((p, i) => {
      const [x, y] = centers[i]!;
      sx += x * p.areaKm2;
      sy += y * p.areaKm2;
      area += p.areaKm2;
    });
    const [cx, cy] = [sx / area, sy / area];
    // Asse più lungo della zona: dalla dispersione dei centri delle province (pesati per superficie).
    let [xx, yy, xy] = [0, 0, 0];
    members.forEach((p, i) => {
      const [dx, dy] = [centers[i]![0] - cx, centers[i]![1] - cy];
      xx += dx * dx * p.areaKm2;
      yy += dy * dy * p.areaKm2;
      xy += dx * dy * p.areaKm2;
    });
    const mid = (xx + yy) / 2;
    const spread = Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
    const [major, minor] = [mid + spread, Math.max(0, mid - spread)];
    let angle = 0;
    if (members.length > 1 && major > minor * MIN_ELONGATION ** 2) {
      angle = 0.5 * Math.atan2(2 * xy, xx - yy);
      // Il nome si legge sempre da sinistra a destra, e mai troppo in piedi.
      if (angle > Math.PI / 2) angle -= Math.PI;
      if (angle < -Math.PI / 2) angle += Math.PI;
      const max = (MAX_TILT_DEG * Math.PI) / 180;
      angle = Math.max(-max, Math.min(max, angle));
    }
    // Lunghezza lungo il nome: dai centri delle province, più mezza provincia per parte.
    const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
    let [lo, hi] = [Infinity, -Infinity];
    members.forEach((p, i) => {
      const t = (centers[i]![0] - cx) * ux + (centers[i]![1] - cy) * uy;
      const half = Math.sqrt(p.areaKm2) / 2;
      lo = Math.min(lo, t - half);
      hi = Math.max(hi, t + half);
    });
    const at = centers.reduce((best, c) => (Math.hypot(c[0] - cx, c[1] - cy) < Math.hypot(best[0] - cx, best[1] - cy) ? c : best));
    const biggest = members.reduce((a, b) => (b.areaKm2 > a.areaKm2 ? b : a));
    zones.push({ key: `${owner}|${biggest.id}`, owner, area, at, widthKm: hi - lo, angle });
  }
  return zones;
}
