import { Container, Text } from "pixi.js";
import type { LoadedMap } from "./loadMap.js";
import { project } from "./projection.js";
import { pointInShape, unionBounds, type ProjectedShape } from "./geometry.js";

// Nomi delle nazioni in grande, scritti sulla mappa come in una carta geografica: si vedono da lontano e spariscono
// avvicinandosi, quando contano le province (come nel gioco di riferimento). Sono nello spazio della mappa (km): crescono
// con lo zoom. Si spostano quando cambiano i confini (conquiste): il nome sta nella provincia della nazione più vicina al
// centro del suo territorio, grande in proporzione alla sua superficie.
// Un nome per ogni zona (15/12/2026): ogni pezzo di territorio collegato (madrepatria, ogni gruppo di colonie confinanti)
// ha il suo nome, grande quanto la zona, invece di un solo nome enorme nel mezzo che per Francia e Regno Unito finiva in
// mezzo all'Africa, sopra i territori degli altri (`nationZones`).
// Dentro i confini (15/12/2026): per ogni zona si provano inclinazioni (fino a 40°) e posizioni, e si tiene quella dove il
// nome più grande sta tutto dentro le sue province (`fitLabel`); a parità si preferisce dritto e vicino al centro.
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
/** Corpo del testo disegnato (poi scalato): abbastanza grande da restare nitido anche ingrandito. */
const FONT = 64;
/** Inclinazioni provate (gradi) e quanto conta restare dritti: un nome inclinato vince solo se è più grande di tanto. */
const TILTS_DEG = [0, -10, 10, -20, 20, -30, 30, -40, 40];
const TILT_COST = 0.004;
/** Posizioni provate per zona, e lato della griglia che descrive la zona (frazione del lato del territorio). */
const MAX_CANDIDATES = 50;
const GRID_SHARE = 1 / 36;

interface NationLabel {
  text: Text;
  /** Grandezza in km. */
  sizeKm: number;
  /** Superficie, in km². */
  area: number;
  /** Larghezza e altezza del nome per pixel di corpo del testo. */
  aspect: number;
  tall: number;
}

export class NationLabels {
  readonly container = new Container();
  private readonly labels = new Map<string, NationLabel>();
  /** Posto trovato per ogni zona, finché la zona ha le stesse province (si ricalcola solo quella che cambia). */
  private readonly fits = new Map<string, { members: string; fit: LabelFit }>();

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
        label = { text, sizeKm: 0, area: 0, aspect: text.width / FONT, tall: text.height / FONT };
        this.labels.set(z.key, label);
      }
      // Il rettangolo del nome: le maiuscole occupano circa il 75% dell'altezza del testo disegnato.
      const members = z.members.join(",");
      let fit = this.fits.get(z.key)?.members === members ? this.fits.get(z.key)!.fit : null;
      if (!fit) {
        const shapes = z.members.map((id) => this.map.shapeById.get(id)).filter((x): x is ProjectedShape => !!x);
        fit = fitLabel(insideZone(shapes, (Math.sqrt(z.area) * GRID_SHARE) / 2), z, label.aspect, label.tall * 0.75);
        this.fits.set(z.key, { members, fit });
      }
      label.text.position.set(fit.at[0], fit.at[1]);
      label.text.rotation = fit.angle;
      label.sizeKm = Math.min(Math.sqrt(z.area) * SIZE_SHARE, fit.sizeKm);
      label.area = z.area;
    }
    for (const [key, l] of this.labels)
      if (!used.has(key)) {
        l.text.destroy();
        this.labels.delete(key);
        this.fits.delete(key);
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
      // Tetto in proporzione alla nazione; la grandezza in km l'ha già fatta stare dentro i confini (`fitLabel`).
      const cap = MIN_PX + (MAX_PX - MIN_PX) * Math.sqrt(l.area / largest);
      const px = Math.min(cap, l.sizeKm * scale);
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
  members: string[];
  area: number;
  /** Baricentro della zona (km proiettati, pesato per superficie). */
  center: [number, number];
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
    const biggest = members.reduce((a, b) => (b.areaKm2 > a.areaKm2 ? b : a));
    zones.push({ key: `${owner}|${biggest.id}`, owner, members: members.map((p) => p.id), area, center: [sx / area, sy / area] });
  }
  return zones;
}

/**
 * Il punto (km proiettati) è dentro una delle forme? Si risponde da una griglia preparata una volta (lato `cell` km): i
 * nomi si provano in migliaia di punti, e l'Unione Sovietica ha 170 province.
 */
export function insideZone(shapes: ProjectedShape[], cell: number): (x: number, y: number) => boolean {
  if (!shapes.length) return () => false;
  const b = unionBounds(shapes.map((s) => s.bounds));
  const [cols, rows] = [Math.ceil((b.maxX - b.minX) / cell) + 1, Math.ceil((b.maxY - b.minY) / cell) + 1];
  if (cols * rows > 400_000) return (x, y) => shapes.some((s) => pointInShape(s, x, y));
  const mask = new Uint8Array(cols * rows);
  // Ogni forma prova solo le celle dentro il suo rettangolo.
  for (const s of shapes)
    for (let i = Math.floor((s.bounds.minX - b.minX) / cell); i <= Math.floor((s.bounds.maxX - b.minX) / cell); i++)
      for (let j = Math.floor((s.bounds.minY - b.minY) / cell); j <= Math.floor((s.bounds.maxY - b.minY) / cell); j++)
        if (!mask[j * cols + i] && pointInShape(s, b.minX + (i + 0.5) * cell, b.minY + (j + 0.5) * cell)) mask[j * cols + i] = 1;
  return (x, y) => {
    const [i, j] = [Math.floor((x - b.minX) / cell), Math.floor((y - b.minY) / cell)];
    return i >= 0 && j >= 0 && i < cols && j < rows && mask[j * cols + i] === 1;
  };
}

export interface LabelFit {
  at: [number, number];
  /** Radianti, come la rotazione di Pixi (y verso il basso). */
  angle: number;
  /** Corpo del testo (km) più grande che sta tutto dentro la zona. */
  sizeKm: number;
}

/**
 * Dove scrivere il nome di una zona perché stia dentro i suoi confini: la zona si descrive con una griglia di punti dentro,
 * e per ogni punto candidato (i più vicini al centro) e ogni inclinazione si cerca il corpo più grande per cui il
 * rettangolo del nome (`aspect` = larghezza, `heightRatio` = altezza, per km di corpo) ha tutti i suoi punti dentro.
 * Vince il nome più grande, un po' penalizzato se inclinato o lontano dal centro.
 */
export function fitLabel(inside: (x: number, y: number) => boolean, zone: Pick<NationZone, "area" | "center">, aspect: number, heightRatio: number): LabelFit {
  const side = Math.sqrt(zone.area);
  const step = Math.max(1, side * GRID_SHARE);
  const [cx, cy] = zone.center;
  // Punti della griglia dentro la zona, cercati in un quadrato largo il doppio del lato intorno al centro (le zone lunghe
  // e sottili, come il Cile, ci stanno perché il lato è la radice della superficie: si allarga finché se ne trovano).
  let points: [number, number][] = [];
  for (let reach = side; points.length < 12 && reach < side * 40; reach *= 2) {
    points = [];
    const n = Math.ceil(reach / step);
    const g = reach / n;
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) if (inside(cx + i * g, cy + j * g)) points.push([cx + i * g, cy + j * g]);
  }
  if (!points.length) return { at: [cx, cy], angle: 0, sizeKm: 0 };
  const near = points.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
  const stride = Math.max(1, Math.floor(near.length / MAX_CANDIDATES));
  const candidates = near.filter((_, i) => i % stride === 0).slice(0, MAX_CANDIDATES);
  const fits = (x: number, y: number, ux: number, uy: number, size: number) => {
    const [hw, hh] = [(aspect * size) / 2, (heightRatio * size) / 2];
    const n = Math.max(4, Math.ceil((2 * hw) / step));
    for (const v of [-hh, 0, hh])
      for (let k = 0; k <= n; k++) {
        const t = -hw + (2 * hw * k) / n;
        if (!inside(x + ux * t - uy * v, y + uy * t + ux * v)) return false;
      }
    return true;
  };
  const hi = side * SIZE_SHARE;
  let best: LabelFit & { score: number } = { at: candidates[0]!, angle: 0, sizeKm: 0, score: 0 };
  for (const deg of TILTS_DEG) {
    const angle = (deg * Math.PI) / 180;
    const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
    const penalty = (1 - TILT_COST * Math.abs(deg));
    for (const [x, y] of candidates) {
      const away = 1 - 0.15 * Math.min(1, Math.hypot(x - cx, y - cy) / side);
      const factor = penalty * away;
      // Serve almeno il corpo che batte il migliore finora, altrimenti inutile cercare.
      const need = best.score / factor;
      if (need > hi || (need > 0 && !fits(x, y, ux, uy, need))) continue;
      let [lo, top] = [need, hi];
      if (fits(x, y, ux, uy, hi)) lo = hi;
      else for (let k = 0; k < 7; k++) {
        const mid = (lo + top) / 2;
        if (fits(x, y, ux, uy, mid)) lo = mid;
        else top = mid;
      }
      if (lo * factor > best.score) best = { at: [x, y], angle, sizeKm: lo, score: lo * factor };
    }
  }
  return { at: best.at, angle: best.angle, sizeKm: best.sizeKm };
}
