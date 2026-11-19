import { Container, Graphics, Text } from "pixi.js";
import { armyHealth, armyPosition, remainingVia, type Army, type LngLat } from "@waw/shared";
import type { Camera } from "./camera.js";
import type { LoadedMap } from "./loadMap.js";
import { project } from "./projection.js";
import { cityClearance } from "./CityLayer.js";
import { armyTagRows, COMPACT_ZOOM, CompactMarker, Figure, hitsToken, leadUnit, placeTag, tagBorder, tagIconsReady, tokenScale, tokenTexture, tokenUrl, UnitTag, unitTagIcon } from "./tokens.js";

// Armate sulla mappa: una pedina dipinta (la figura dell'unità principale, con la sua stazza, voltata nel senso di marcia)
// con l'ombra morbida e, accanto, il cartellino (truppe per tipo, salute, colore della nazione), che scorre lungo il percorso
// mentre l'armata marcia. Senza la figura per la sua dottrina, un gettone col colore della nazione e sotto la barra della
// salute. Contorno (o bordo) rosso in combattimento, giallo se selezionata. Le dimensioni sono in pixel dello schermo,
// un po' più grandi avvicinandosi (`tokenScale`).
// La figura posa i piedi sul punto dove si trova l'armata (in città appena sopra lo stemma, `cityClearance`): niente
// segnaposto né linea, che la farebbero sembrare sospesa. Più armate ferme nello stesso punto si mettono in fila a terra.

const BADGE_W = 28;
const BADGE_H = 18;
/** Segnalino della vista da lontano: spostamento verso l'alto, per non coprire la città. */
const BADGE_OFFSET_Y = -16;
/** Distanza orizzontale tra più armate ferme nello stesso punto (figura e cartellino). */
const STACK_GAP = 80;
/** Distanza tra i segnalini piccoli impilati (vista da lontano). */
const COMPACT_GAP = 22;
const SELECT_COLOR = "#ffd23f";
const COMBAT_COLOR = "#e5322d";
const HEALTH_H = 3;
const HIT_RADIUS = 16;
/** Raggio del cerchietto numerato di una tappa, in pixel. */
const STOP_R = 8;
/** Frecce di marcia: colori (tue, altrui, selezionata), spessore e punta in pixel dello schermo. */
const ARROW_MINE = "#f2b33d";
const ARROW_OTHER = "#e2574c";
const ARROW_SELECTED_CORE = "#fff7dc";
const ARROW_W = 3.4;
const ARROW_HEAD = 17;
/** Pallino col colore della nazione ai piedi della figura. */
const NATION_DOT_R = 4.2;

interface StopMarker {
  container: Container;
  label: Text;
}

interface Badge {
  container: Container;
  bg: Graphics;
  /** Cartellino accanto alla figura: tipi di truppa, numeri, salute. */
  tag: UnitTag;
  label: Text;
  fig: Figure;
  /** Figura e cartellino (vista da vicino). */
  full: Container;
  /** Segnalino della vista da lontano. */
  marker: CompactMarker;
  /** C'è la figura dipinta (altrimenti il gettone disegnato, uguale a ogni zoom). */
  hasFigure: boolean;
  /** Mostra il segnalino piccolo adesso. */
  small: boolean;
  /** Spostamento verticale del punto da toccare. */
  hitDy: number;
  /** Aspetto disegnato l'ultima volta, per ridisegnare solo quando cambia. */
  look: string;
  /** Posizione nel mondo (km) all'ultimo aggiornamento. */
  x: number;
  y: number;
}

/** Percorso tra cui scegliere prima di dare l'ordine (guado o giro intorno). */
export interface RouteChoice {
  points: LngLat[];
  label: string;
  color: string;
}

export class ArmyLayer {
  readonly container = new Container();
  readonly path = new Graphics();
  /** Frecce di marcia di tutte le armate in movimento (sotto le pedine). */
  readonly arrows = new Graphics();
  /** Tappe dell'armata selezionata: cerchietti numerati sul percorso (anche quelle che si stanno scegliendo). */
  readonly stops = new Container();
  private readonly stopMarkers: StopMarker[] = [];
  /** Tappe scelte per il prossimo ordine (non ancora date). */
  private draft: LngLat[] = [];
  /** Percorsi tra cui scegliere (guado o giro): frecce con l'orario d'arrivo. */
  private choices: RouteChoice[] = [];
  private readonly choiceLabels: Text[] = [];
  private readonly badges = new Map<string, Badge>();
  private armies: Army[] = [];
  private playerNation: string | null = null;
  private engaged: ReadonlySet<string> = new Set();
  private selected: string | null = null;
  private size = 1;
  /**
   * Primo posto libero a terra dopo le armate ferme in ogni punto (chiave `groundKey`), in pixel dello schermo dal
   * punto: lì si posano le squadriglie della base, così non si sovrappongono alle armate. Solo vista da vicino.
   */
  private readonly groundSlots = new Map<string, { dx: number; dy: number }>();
  /** Centri delle città (km) e se sono capitali. */
  private readonly cities: { x: number; y: number; capital: boolean }[];

  constructor(private readonly map: LoadedMap) {
    this.cities = map.data.provinces
      .filter((p) => p.isCapital || p.type === "urban")
      .map((p) => {
        const [x, y] = project(p.center);
        return { x, y, capital: p.isCapital };
      });
  }

  /** Pixel liberi sopra il punto: lo stemma della città che c'è lì, se c'è. */
  private clearanceAt(x: number, y: number): number {
    const city = this.cities.find((c) => Math.abs(c.x - x) < 0.5 && Math.abs(c.y - y) < 0.5);
    return city ? cityClearance(city.capital) : 0;
  }

  setArmies(armies: Army[], playerNation: string | null, engaged: ReadonlySet<string>): void {
    this.armies = armies;
    this.playerNation = playerNation;
    this.engaged = engaged;
    const alive = new Set(armies.map((a) => a.id));
    for (const [id, badge] of this.badges) {
      if (alive.has(id)) continue;
      badge.container.destroy({ children: true });
      this.badges.delete(id);
    }
  }

  setSelected(id: string | null): void {
    this.selected = id;
  }

  setDraftStops(points: LngLat[]): void {
    this.draft = points;
  }

  setRouteChoices(choices: RouteChoice[]): void {
    this.choices = choices;
  }

  /** Frecce dei percorsi tra cui scegliere, con l'etichetta (orario d'arrivo) a metà strada. */
  private drawChoices(g: Graphics, px: number): void {
    while (this.choiceLabels.length < this.choices.length) {
      const t = new Text({
        text: "",
        resolution: 2,
        style: { fontFamily: "system-ui, sans-serif", fontSize: 13, fontWeight: "700", fill: "#ffffff", stroke: { color: "#1c1a16", width: 4, join: "round" } },
      });
      t.anchor.set(0.5, 1.2);
      this.choiceLabels.push(t);
      this.stops.addChild(t);
    }
    this.choiceLabels.forEach((t, i) => {
      const c = this.choices[i];
      t.visible = !!c;
      if (!c) return;
      const pts = c.points.map((p) => project(p));
      drawArrow(g, pts, px, c.color, true, 0.95);
      const mid = pts[Math.floor(pts.length / 2)]!;
      t.text = c.label;
      t.position.set(mid[0], mid[1]);
      t.scale.set(px);
    });
  }

  /** Posto libero a terra dopo le armate ferme nel punto (km proiettati), se ce ne sono; da chiamare dopo `update`. */
  groundSlotAfterArmies(x: number, y: number): { dx: number; dy: number } | null {
    return this.groundSlots.get(groundKey(x, y)) ?? null;
  }

  /** Da chiamare a ogni fotogramma: aggiorna posizioni e percorso. */
  update(cam: Camera, now: number, zoom: number): void {
    const size = tokenScale(zoom);
    this.size = size;
    const compact = zoom < COMPACT_ZOOM;
    const inv = 1 / cam.scale;
    const stacked = new Map<string, number>(); // punto -> armate ferme già piazzate lì
    this.groundSlots.clear();
    for (const army of this.armies) {
      const badge = this.badgeFor(army);
      badge.small = compact && badge.hasFigure;
      badge.full.visible = !badge.small;
      badge.marker.container.visible = badge.small;
      const [x, y] = project(armyPosition(army, now));
      // In città la figura sta in piedi accanto allo stemma, con i piedi alla sua altezza: sullo stesso terreno.
      const clearance = badge.small ? 0 : this.clearanceAt(x, y);
      let dx = clearance > 0 ? clearance + (badge.hasFigure ? badge.fig.width * 0.3 : BADGE_W / 2) * size : 0;
      let dy = badge.small ? BADGE_OFFSET_Y : clearance > 0 ? 3 : 0;
      if (!army.move) {
        const key = `${army.position[0].toFixed(2)},${army.position[1].toFixed(2)}`;
        const k = stacked.get(key) ?? 0;
        stacked.set(key, k + 1);
        if (badge.small) dy -= k * COMPACT_GAP;
        else {
          dx += k * STACK_GAP * size;
          this.groundSlots.set(groundKey(x, y), { dx: dx + STACK_GAP * size, dy });
        }
      }
      badge.x = x + dx * inv;
      badge.y = y + dy * inv;
      badge.container.position.set(badge.x, badge.y);
      badge.container.scale.set(inv * size);
      badge.fig.setFlip(headingWest(army, x, now));
    }
    this.drawPath(cam, now);
    this.drawArrows(cam, now);
  }

  /**
   * Una freccia per ogni armata in marcia, anche non selezionata: dalla sua posizione lungo tutto il percorso che resta,
   * con la punta sulla meta, così si vede sempre dove sta andando. Gialla per le tue, rossa per le altre; quella
   * selezionata più spessa e chiara al centro. Più tenue per chi è fermo in battaglia con la marcia sospesa.
   */
  private drawArrows(cam: Camera, now: number): void {
    const g = this.arrows.clear();
    const px = 1 / cam.scale;
    for (const army of this.armies) {
      const pts: [number, number][] = [project(armyPosition(army, now))];
      let alpha = 1;
      if (army.move) {
        const { points, times } = army.move;
        for (let i = 0; i < points.length; i++) if (times[i]! > now) pts.push(project(points[i]!));
      } else if (army.halted) {
        for (const p of army.halted.points.slice(1)) pts.push(project(p));
        alpha = 0.55;
      } else continue;
      const selected = army.id === this.selected;
      const color = army.owner === this.playerNation ? ARROW_MINE : ARROW_OTHER;
      drawArrow(g, pts, px, color, selected, alpha);
    }
  }

  /** Mette i cerchietti numerati sulle tappe (in pixel dello schermo). */
  private placeStops(points: LngLat[], px: number): void {
    while (this.stopMarkers.length < points.length) {
      const m = newStopMarker();
      this.stopMarkers.push(m);
      this.stops.addChild(m.container);
    }
    this.stopMarkers.forEach((m, i) => {
      const p = points[i];
      m.container.visible = !!p;
      if (!p) return;
      m.container.position.set(...project(p));
      m.container.scale.set(px);
      m.label.text = String(i + 1);
    });
  }

  /** Armata sotto il punto dello schermo (sx, sy): quella di cui si tocca la figura o il cartellino, o la più vicina. */
  armyAt(cam: Camera, sx: number, sy: number): string | null {
    let best: string | null = null;
    let bestDist = HIT_RADIUS * this.size;
    let bestZ = -1;
    for (const [id, b] of this.badges) {
      const bx = b.x * cam.scale + cam.x;
      const by = b.y * cam.scale + cam.y;
      // Figura e cartellino: si tocca direttamente (in cima quella disegnata sopra le altre).
      if (!b.small && b.hasFigure && hitsToken(b.tag, b.fig, (sx - bx) / this.size, (sy - by) / this.size)) {
        if (b.container.zIndex > bestZ || best === null || bestDist > 0) [best, bestDist, bestZ] = [id, 0, b.container.zIndex];
        continue;
      }
      if (bestDist === 0) continue;
      const d = Math.hypot(bx - sx, by + (b.small ? 0 : b.hitDy) * this.size - sy);
      if (d < bestDist) [best, bestDist] = [id, d];
    }
    return best;
  }

  private badgeFor(army: Army): Badge {
    let badge = this.badges.get(army.id);
    if (!badge) {
      const container = new Container();
      const bg = new Graphics();
      const label = new Text({
        text: "",
        resolution: (window.devicePixelRatio || 1) * 2,
        style: { fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif", fontSize: 12, fontWeight: "700", fill: "#ffffff" },
      });
      label.anchor.set(0.5);
      const fig = new Figure();
      const tag = new UnitTag();
      const full = new Container();
      full.addChild(fig.shadow, fig.outline, fig.sprite, tag.container);
      const marker = new CompactMarker();
      container.addChild(bg, full, marker.container, label);
      this.container.addChild(container);
      badge = { container, bg, tag, label, fig, full, marker, hasFigure: false, small: false, hitDy: 0, look: "", x: 0, y: 0 };
      this.badges.set(army.id, badge);
    }
    const color = this.map.nations.get(army.owner)?.color ?? "#888888";
    const mine = army.owner === this.playerNation;
    const selected = army.id === this.selected;
    const fighting = this.engaged.has(army.id);
    const health = Math.round(armyHealth(army) * 20) / 20;
    const lead = leadUnit(army.units);
    const texture = lead ? tokenTexture(tokenUrl(army.owner, lead)) : null;
    const rows = armyTagRows(army.units);
    const look = `${color}|${mine}|${selected}|${fighting}|${health}|${rows.map((r) => `${r.icon}${r.count}`).join()}|${lead}|${texture !== null}|${tagIconsReady()}`;
    if (look !== badge.look) {
      badge.look = look;
      const g = badge.bg.clear();
      if (texture) {
        badge.fig.show(texture, lead!, "land", selected ? SELECT_COLOR : fighting ? COMBAT_COLOR : null);
        badge.marker.draw(unitTagIcon(lead!), army.units.length, color, selected ? SELECT_COLOR : fighting ? COMBAT_COLOR : null);
        badge.hasFigure = true;
        badge.tag.draw(rows, color, health, tagBorder(selected, fighting, mine));
        placeTag(badge.tag, badge.fig);
        badge.tag.container.visible = true;
        badge.label.visible = false;
        badge.hitDy = -badge.fig.height / 2;
        // Colore della nazione: un pallino ai piedi, a sinistra della figura (bordo bianco se è tua).
        g.circle(-badge.fig.width / 2 - 1, -3, NATION_DOT_R)
          .fill(color)
          .stroke({ width: 1.5, color: mine ? "#ffffff" : "#1b1b1b" });
      } else {
        const border = selected ? SELECT_COLOR : fighting ? COMBAT_COLOR : mine ? "#ffffff" : "#1b1b1b";
        g.roundRect(-BADGE_W / 2, -BADGE_H / 2, BADGE_W, BADGE_H, 5)
          .fill(color)
          .stroke({ width: selected || fighting ? 3 : mine ? 2 : 1.2, color: border });
        badge.fig.hide();
        badge.hasFigure = false;
        badge.tag.container.visible = false;
        badge.label.visible = true;
        badge.hitDy = 0;
        const barY = BADGE_H / 2 + 2;
        g.rect(-BADGE_W / 2, barY, BADGE_W, HEALTH_H)
          .fill("#1b1b1b")
          .rect(-BADGE_W / 2, barY, BADGE_W * health, HEALTH_H)
          .fill(health > 0.6 ? "#5fbf4a" : health > 0.3 ? "#e8b730" : COMBAT_COLOR);
      }
      badge.label.text = String(army.units.length);
      badge.label.style.stroke = { color: "#1b1b1b", width: 2.5, join: "round" };
      // In cima le armate selezionate e quelle del giocatore.
      badge.container.zIndex = selected ? 3 : fighting ? 2 : mine ? 1 : 0;
      this.container.sortableChildren = true;
    }
    return badge;
  }

  /** Percorso dell'armata selezionata: linea dalla posizione attuale fino alla destinazione, con le tappe numerate. */
  private drawPath(cam: Camera, now: number): void {
    const g = this.path.clear();
    const army = this.armies.find((a) => a.id === this.selected);
    const px = 1 / cam.scale;
    this.drawChoices(g, px);
    // Tappe che si stanno scegliendo: linea sottile dall'armata a una tappa dopo l'altra (il percorso vero si calcola con l'ordine).
    if (army && this.draft.length > 0) {
      const [sx, sy] = project(armyPosition(army, now));
      g.moveTo(sx, sy);
      for (const p of this.draft) g.lineTo(...project(p));
      g.stroke({ width: 2 * px, color: SELECT_COLOR, alpha: 0.6, join: "round", cap: "round" });
      this.placeStops(this.draft, px);
      return;
    }
    // Il percorso è la freccia (drawArrows); qui solo le tappe che restano, numerate.
    this.placeStops(army?.move ? remainingVia(army, now) : [], px);
  }
}

/**
 * Freccia lungo una linea spezzata (coordinate del mondo, `px` = un pixel dello schermo), con la punta sull'ultimo punto:
 * bordo scuro sottile, corpo colorato; selezionata più spessa con il centro chiaro.
 */
function drawArrow(g: Graphics, pts: [number, number][], px: number, color: string, selected: boolean, alpha: number): void {
  // Via i punti doppi.
  const line = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1]![0], p[1] - pts[i - 1]![1]) > 1e-9);
  if (line.length < 2) return;
  const tip = line[line.length - 1]!;
  const head = (selected ? ARROW_HEAD * 1.25 : ARROW_HEAD) * px;
  // Direzione della punta: dal punto della linea distante almeno una punta dalla meta (le curve strette non la storcono).
  let back = line.length - 2;
  while (back > 0 && Math.hypot(tip[0] - line[back]![0], tip[1] - line[back]![1]) < head) back--;
  const ref = line[back]!;
  const total = Math.hypot(tip[0] - ref[0], tip[1] - ref[1]);
  if (total < 1e-9) return;
  const angle = Math.atan2(tip[1] - ref[1], tip[0] - ref[0]);
  // Il corpo si ferma alla base della punta.
  const baseLen = Math.min(head * 0.75, total);
  const base: [number, number] = [tip[0] - Math.cos(angle) * baseLen, tip[1] - Math.sin(angle) * baseLen];
  const body = [...line.slice(0, back + 1), base];
  const width = (selected ? ARROW_W * 1.5 : ARROW_W) * px;
  const stroke = () => {
    g.moveTo(body[0]![0], body[0]![1]);
    for (const [x, y] of body.slice(1)) g.lineTo(x, y);
  };
  stroke();
  g.stroke({ width: width + 2.4 * px, color: "#2b1d0e", alpha: 0.75 * alpha, cap: "round", join: "round" });
  stroke();
  g.stroke({ width, color, alpha, cap: "round", join: "round" });
  if (selected) {
    stroke();
    g.stroke({ width: width * 0.4, color: ARROW_SELECTED_CORE, alpha, cap: "round", join: "round" });
  }
  const wing = 0.5;
  g.poly([
    tip[0],
    tip[1],
    tip[0] - Math.cos(angle - wing) * head,
    tip[1] - Math.sin(angle - wing) * head,
    tip[0] - Math.cos(angle) * head * 0.62,
    tip[1] - Math.sin(angle) * head * 0.62,
    tip[0] - Math.cos(angle + wing) * head,
    tip[1] - Math.sin(angle + wing) * head,
  ])
    .fill({ color, alpha })
    .stroke({ width: 1.3 * px, color: "#2b1d0e", alpha: 0.85 * alpha, join: "round" });
}

/** Cerchietto numerato di una tappa. */
function newStopMarker(): StopMarker {
  const container = new Container();
  const g = new Graphics()
    .circle(0, 0, STOP_R + 1.5)
    .fill({ color: "#1b1b1b", alpha: 0.35 })
    .circle(0, 0, STOP_R)
    .fill("#f4f0e6")
    .stroke({ width: 2, color: SELECT_COLOR });
  const label = new Text({ text: "1", style: { fontFamily: "system-ui, sans-serif", fontSize: 11, fontWeight: "700", fill: "#1b1b1b" } });
  label.anchor.set(0.5);
  label.resolution = 2;
  container.addChild(g, label);
  return { container, label };
}

/** L'armata marcia verso ovest (la figura, che guarda a destra, va voltata)? */
function headingWest(army: Army, x: number, now: number): boolean {
  const move = army.move;
  if (!move) return false;
  const i = move.times.findIndex((t) => t > now);
  if (i < 0) return false;
  return project(move.points[i]!)[0] < x - 1e-6;
}

/** Chiave di un punto della mappa (km proiettati, al mezzo km) per riconoscere chi sta nello stesso posto. */
export function groundKey(x: number, y: number): string {
  return `${Math.round(x * 2)},${Math.round(y * 2)}`;
}
