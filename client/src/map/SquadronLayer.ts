import { Container, Graphics, Text } from "pixi.js";
import { AIR, squadronAltitude, squadronHealth, squadronPosition, squadronRangeKm, type Fleet, type LngLat, type Squadron } from "@waw/shared";
import type { Camera } from "./camera.js";
import type { LoadedMap } from "./loadMap.js";
import { project, projectNear } from "./projection.js";
import type { ArmyLayer } from "./ArmyLayer.js";
import { COMPACT_ZOOM, CompactMarker, Figure, leadAircraft, Pin, placeTag, tagBorder, tagIconsReady, tokenScale, tokenTexture, tokenUrl, UnitTag, type MarkerSpot } from "./tokens.js";

// Squadriglie sulla mappa: una pedina dipinta (l'aereo più numeroso, a parità il più costoso, con la sua stazza) voltata
// nel senso del volo, con accanto il cartellino (aerei, salute, colore della nazione); senza la figura, un gettone tondo
// con la sagoma di un aereo. A terra sta dal lato opposto delle armate: a sinistra del centro della base, con i piedi alla stessa altezza e il cartellino a sinistra della figura, senza segnaposto;
// più squadriglie nella stessa base in fila verso sinistra. Da lontano il segnalino sta sul punto; in volo
// scorre lungo la rotta e si alza sopra la sua ombra: sale dopo il decollo, resta in quota verso il bersaglio e sopra
// di lui, scende solo arrivando a una base (`squadronAltitude`).
// Per la squadriglia selezionata (come nel gioco di riferimento): il cerchio bianco del raggio d'azione (metà portata,
// dove può attaccare; con Vola la portata intera) e la freccia ad arco dall'aereo alla meta, spessa all'aereo e sottile
// in fondo, con la sua ombra dritta sul terreno: verde per lo spostamento, rossa per l'attacco, gialla per la pattuglia.
// Mentre si sceglie l'ordine la freccia segue il cursore (`setAim`). A terra durante il rifornimento (o la riparazione)
// accanto al cartellino c'è l'icona della tanica.
// Le dimensioni sono in pixel dello schermo, un po' più grandi avvicinandosi (`tokenScale`).

const RADIUS = 11;
/** Spazio tra la squadriglia e la figura dell'armata accanto, in pixel. */
const GAP_PX = 4;
/** Spazio libero a sinistra del punto per la metà della figura di un'armata ferma lì, in pixel. */
const GROUND_CLEAR = 26;
/** Distanza orizzontale tra più squadriglie a terra nella stessa base (figura e cartellino). */
const ROW_GAP = 98;
/** Altezza in quota della figura sopra la sua ombra. */
const CRUISE_PX = 30;
const SELECT_COLOR = "#ffd23f";
const RANGE_COLOR = "#ffffff";
/** Colori della freccia di volo. */
const ARC_COLOR = { fly: "#3f9a35", strike: "#d23a2c", patrol: "#e8b923" } as const;
export type AimMode = keyof typeof ARC_COLOR;
/** Spessore della freccia all'aereo e in fondo, in pixel. */
const ARC_START_PX = 13;
const ARC_END_PX = 2;
/** Altezza dell'arco rispetto alla sua lunghezza. */
const ARC_RISE = 0.28;
const HIT_RADIUS = 14;

interface Badge {
  container: Container;
  /** Gettone disegnato, se manca la figura. */
  bg: Graphics;
  /** Ciò che vola: figura e cartellino; si alza con la quota. */
  body: Container;
  /** Cartellino accanto all'aereo: numero di aerei e salute. */
  tag: UnitTag;
  label: Text;
  fig: Figure;
  /** Figura, ombra e cartellino (vista da vicino). */
  full: Container;
  /** Segnalino della vista da lontano. */
  marker: CompactMarker;
  /** Segnaposto sul punto esatto e linea fino alla pedina. */
  pin: Pin;
  /** C'è la figura dipinta (altrimenti il gettone disegnato, uguale a ogni zoom). */
  hasFigure: boolean;
  /** Mostra il segnalino piccolo adesso. */
  small: boolean;
  /** Tanica accanto al cartellino durante il rifornimento a terra. */
  fuel: Graphics;
  /** Punto da toccare a terra; in volo si alza con la figura. */
  hitDy: number;
  lift: number;
  look: string;
  x: number;
  y: number;
}

export class SquadronLayer {
  readonly container = new Container();
  readonly path = new Graphics();
  private readonly badges = new Map<string, Badge>();
  private squadrons: Squadron[] = [];
  /** Flotte visibili: le squadriglie a bordo di una portaerei stanno dove sta lei. */
  private fleets: { fleets: Record<string, Fleet> } = { fleets: {} };
  private playerNation: string | null = null;
  private selected: string | null = null;
  private size = 1;
  /** Ordine che si sta scegliendo e punto sotto il cursore (la freccia lo segue). */
  private aimMode: AimMode | null = null;
  private aimAt: LngLat | null = null;

  /** Le armate (aggiornate prima) dicono fin dove arrivano a sinistra della base. */
  constructor(private readonly map: LoadedMap, private readonly armies?: ArmyLayer) {
    this.container.sortableChildren = true;
  }

  setSquadrons(squadrons: Squadron[], playerNation: string | null, fleets: Fleet[] = []): void {
    this.squadrons = squadrons;
    this.fleets = { fleets: Object.fromEntries(fleets.map((f) => [f.id, f])) };
    this.playerNation = playerNation;
    const alive = new Set(squadrons.map((s) => s.id));
    for (const [id, badge] of this.badges) {
      if (alive.has(id)) continue;
      badge.container.destroy({ children: true });
      this.badges.delete(id);
    }
  }

  setSelected(id: string | null): void {
    this.selected = id;
  }

  /** Ordine in scelta per la squadriglia selezionata (null: nessuno). */
  setAimMode(mode: AimMode | null): void {
    this.aimMode = mode;
    if (!mode) this.aimAt = null;
  }

  get aiming(): AimMode | null {
    return this.aimMode;
  }

  /** Punto sotto il cursore mentre si sceglie l'ordine. */
  setAim(at: LngLat | null): void {
    this.aimAt = at;
  }

  /** Da chiamare a ogni fotogramma: aggiorna posizioni, rotta e portata. */
  update(cam: Camera, now: number, zoom: number): void {
    const size = tokenScale(zoom);
    this.size = size;
    const compact = zoom < COMPACT_ZOOM;
    const inv = 1 / cam.scale;
    const stacked = new Map<string, number>(); // base -> squadriglie a terra già piazzate lì
    for (const sq of this.squadrons) {
      const badge = this.badgeFor(sq);
      badge.small = compact;
      badge.container.visible = true;
      badge.full.visible = !badge.small;
      badge.marker.container.visible = badge.small;
      const [x, y] = project(squadronPosition(this.fleets, sq, this.map.data, now));
      let dx = 0;
      const grounded = !sq.flight;
      if (grounded) {
        const k = stacked.get(sq.base) ?? 0;
        stacked.set(sq.base, k + 1);
        // Da lontano il segnalino sta proprio sul punto (`gatherMarkers`).
        if (!badge.small) {
          // A sinistra del punto, dove le armate (che posano i piedi sul punto, col cartellino a destra) non arrivano:
          // la figura appena oltre metà della figura di un'armata, il cartellino ancora più a sinistra.
          const half = badge.hasFigure ? badge.fig.width / 2 : RADIUS;
          // Oltre il bordo sinistro delle armate lì vicino (un camion o un carro sono più larghi di un fante).
          const edge = Math.min(-GROUND_CLEAR * size, (this.armies?.leftEdgeNear(x, y, cam.scale) ?? 0) - GAP_PX * size);
          dx = edge / size - half - k * ROW_GAP;
        }
      }
      placeTagSide(badge, grounded && !badge.small);
      const refuel = grounded && !sq.road && sq.readyAt > now && badge.hasFigure && !badge.small;
      badge.fuel.visible = refuel;
      if (refuel) badge.fuel.position.set(badge.tag.container.x - FUEL_W - 2, badge.tag.container.y);
      badge.x = x + dx * size * inv;
      badge.y = y;
      // Il segnaposto serve solo da lontano: da vicino la figura posa i piedi accanto alla base, come le armate.
      badge.pin.set(-dx, 0, this.map.nations.get(sq.owner)?.color ?? "#888888", sq.owner === this.playerNation);
      badge.pin.graphics.visible = !grounded || badge.small;
      badge.container.position.set(badge.x, badge.y);
      badge.container.scale.set(inv * size);
      const altitude = badge.hasFigure && !badge.small ? squadronAltitude(this.fleets, sq, this.map.data, now) : 0;
      badge.lift = altitude * CRUISE_PX;
      badge.body.y = -badge.lift;
      badge.fig.fadeShadow(1 - 0.45 * altitude);
      badge.fig.setFlip(sq.flight !== null && projectNear(sq.flight.to, project(sq.flight.from)[0])[0] < project(sq.flight.from)[0]);
    }
    this.drawSelected(cam, now);
  }

  /** Segnalini della vista da lontano, da riunire con quelli delle altre unità (`gatherMarkers`). */
  markerSpots(): MarkerSpot[] {
    return this.squadrons.flatMap((s) => {
      const b = this.badges.get(s.id);
      return b?.small ? [{ owner: s.owner, x: b.x, y: b.y, count: s.aircraft.length, rank: b.container.zIndex, container: b.container, marker: b.marker }] : [];
    });
  }

  /** Squadriglia sotto il punto dello schermo (sx, sy), la più vicina. */
  squadronAt(cam: Camera, sx: number, sy: number): string | null {
    let best: string | null = null;
    let bestDist = HIT_RADIUS * this.size;
    for (const [id, b] of this.badges) {
      if (!b.container.visible) continue;
      const d = Math.hypot(b.x * cam.scale + cam.x - sx, b.y * cam.scale + cam.y + (b.small ? 0 : b.hitDy - b.lift) * this.size - sy);
      if (d < bestDist) [best, bestDist] = [id, d];
    }
    return best;
  }

  private badgeFor(sq: Squadron): Badge {
    let badge = this.badges.get(sq.id);
    if (!badge) {
      const container = new Container();
      const bg = new Graphics();
      const label = new Text({
        text: "",
        resolution: (window.devicePixelRatio || 1) * 2,
        style: { fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif", fontSize: 10, fontWeight: "700", fill: "#ffffff" },
      });
      label.anchor.set(0.5);
      const fig = new Figure();
      const tag = new UnitTag();
      const body = new Container();
      const fuel = drawFuel(new Graphics());
      fuel.visible = false;
      body.addChild(fig.outline, fig.sprite, tag.container, label, fuel);
      // L'ombra resta a terra mentre la figura si alza.
      const full = new Container();
      full.addChild(fig.shadow, bg, body);
      const marker = new CompactMarker();
      const pin = new Pin();
      container.addChild(pin.graphics, full, marker.container);
      this.container.addChild(container);
      badge = { container, bg, body, tag, label, fig, full, marker, pin, fuel, hasFigure: false, small: false, hitDy: 0, lift: 0, look: "", x: 0, y: 0 };
      this.badges.set(sq.id, badge);
    }
    const color = this.map.nations.get(sq.owner)?.color ?? "#888888";
    const mine = sq.owner === this.playerNation;
    const selected = sq.id === this.selected;
    const flying = sq.flight !== null;
    const lead = leadAircraft(sq.aircraft);
    const texture = lead ? tokenTexture(tokenUrl(sq.owner, lead)) : null;
    const health = Math.round(squadronHealth(sq) * 20) / 20;
    const look = `${color}|${mine}|${selected}|${flying}|${sq.aircraft.length}|${health}|${lead}|${texture !== null}|${tagIconsReady()}`;
    if (look !== badge.look) {
      badge.look = look;
      const g = badge.bg.clear();
      badge.marker.draw("air", sq.aircraft.length, sq.owner, color, selected ? SELECT_COLOR : null);
      if (texture) {
        badge.fig.show(texture, lead!, "air", selected ? SELECT_COLOR : null);
        badge.hasFigure = true;
        badge.tag.draw([{ icon: "air", count: sq.aircraft.length }], sq.owner, color, health, tagBorder(selected, false, mine));
        placeTag(badge.tag, badge.fig);
        badge.tag.container.visible = true;
        badge.label.visible = false;
        badge.hitDy = -badge.fig.height / 2;
      } else {
        const border = selected ? SELECT_COLOR : mine ? "#ffffff" : "#1b1b1b";
        g.circle(0, 0, RADIUS)
          .fill(color)
          .stroke({ width: selected ? 3 : mine ? 2 : 1.2, color: border });
        drawPlane(g);
        badge.fig.hide();
        badge.hasFigure = false;
        // Anche il gettone disegnato ha accanto il cartellino con la bandiera (al posto del numero).
        badge.tag.draw([{ icon: "air", count: sq.aircraft.length }], sq.owner, color, health, tagBorder(selected, false, mine));
        badge.tag.container.visible = true;
        badge.label.visible = false;
        badge.hitDy = 0;
      }
      badge.label.text = String(sq.aircraft.length);
      badge.container.zIndex = selected ? 3 : flying ? 2 : mine ? 1 : 0;
    }
    return badge;
  }

  /** Squadriglia selezionata: cerchio del raggio d'azione, freccia di volo (o la strada del convoglio), pattuglia. */
  private drawSelected(cam: Camera, now: number): void {
    const g = this.path.clear();
    const sq = this.squadrons.find((s) => s.id === this.selected);
    if (!sq) return;
    const px = 1 / cam.scale;
    const [x, y] = project(squadronPosition(this.fleets, sq, this.map.data, now));
    if (sq.road) {
      // Convoglio a terra: la strada che resta fino alla base.
      const { points, times } = sq.road.move;
      const next = times.findIndex((t) => t > now);
      if (next > 0) {
        g.moveTo(x, y);
        let qx = x;
        for (const p of points.slice(next)) {
          const q = projectNear(p, qx);
          g.lineTo(q[0], q[1]);
          qx = q[0];
        }
        g.stroke({ width: 2.5 * px, color: SELECT_COLOR, alpha: 0.9, cap: "round", join: "round" });
      }
      return;
    }
    // Raggio d'azione (le coordinate proiettate sono in km): dove può attaccare, misurato dalla base (o da dove ha
    // ricevuto l'ordine d'attacco); scegliendo dove volare, la portata intera.
    const full = this.aimMode === "fly";
    const [cx, cy] = sq.mission && !full ? projectNear(sq.mission.anchor, x) : [x, y];
    const radius = squadronRangeKm(sq) / (full ? 1 : 2);
    g.circle(cx, cy, radius).fill({ color: RANGE_COLOR, alpha: 0.05 });
    g.circle(cx, cy, radius - 5 * px).stroke({ width: 10 * px, color: RANGE_COLOR, alpha: 0.22 });
    g.circle(cx, cy, radius).stroke({ width: 2 * px, color: RANGE_COLOR, alpha: 0.75 });

    // La freccia parte dalla figura (a terra sta accanto alla base), alzata quanto l'aereo è in quota.
    const badge = this.badges.get(sq.id);
    const [fx, fy] = badge ? [badge.x, badge.y] : [x, y];
    const lift = badge && !badge.small ? (badge.lift + (badge.hasFigure ? badge.fig.height * 0.4 : 0)) * this.size * px : 0;
    const aiming = this.aimMode && this.aimAt;
    if (this.aimMode === "patrol" && this.aimAt) {
      const [ax, ay] = projectNear(this.aimAt, x);
      drawPatrolCircle(g, ax, ay, px, 0.5);
    }
    if (sq.patrol && !aiming) {
      const [ax, ay] = projectNear(sq.patrol.at, x);
      drawPatrolCircle(g, ax, ay, px, 1);
    }
    if (aiming) {
      const [ex, ey] = projectNear(this.aimAt!, fx);
      drawFlightArc(g, fx, fy, lift, ex, ey, ARC_COLOR[this.aimMode!], px);
    } else if (sq.flight) {
      const [ex, ey] = projectNear(sq.flight.to, fx);
      const kind: AimMode = sq.patrol ? "patrol" : sq.mission ? "strike" : "fly";
      drawFlightArc(g, fx, fy, lift, ex, ey, ARC_COLOR[kind], px);
    }
  }
}

/** Cerchio della pattuglia: dove la squadriglia attacca da sola. */
function drawPatrolCircle(g: Graphics, x: number, y: number, px: number, alpha: number): void {
  g.circle(x, y, AIR.patrolRadiusKm)
    .fill({ color: ARC_COLOR.patrol, alpha: 0.08 * alpha })
    .stroke({ width: 1.5 * px, color: ARC_COLOR.patrol, alpha: 0.8 * alpha });
}

/**
 * Freccia di volo come nel gioco di riferimento: un arco che sale dall'aereo (spesso) e scende sulla meta (sottile),
 * e sotto la sua ombra dritta sul terreno. (x, y): punto a terra dell'aereo; `lift`: quota della figura (unità della mappa).
 */
function drawFlightArc(g: Graphics, x: number, y: number, lift: number, ex: number, ey: number, color: string, px: number): void {
  const len = Math.hypot(ex - x, ey - y);
  if (len < 4 * px) return;
  taperedBand(g, (t) => [x + (ex - x) * t, y + (ey - y) * t], ARC_START_PX * px, ARC_END_PX * px).fill({ color: "#000000", alpha: 0.2 });
  const sy = y - lift;
  // Punto di controllo della curva: a metà strada, alzato verso l'alto dello schermo.
  const mx = (x + ex) / 2;
  const my = (sy + ey) / 2 - len * ARC_RISE;
  const at = (t: number): [number, number] => {
    const u = 1 - t;
    return [u * u * x + 2 * u * t * mx + t * t * ex, u * u * sy + 2 * u * t * my + t * t * ey];
  };
  taperedBand(g, at, ARC_START_PX * px, ARC_END_PX * px)
    .fill({ color, alpha: 0.88 })
    .stroke({ width: 1 * px, color: "#000000", alpha: 0.45, join: "round" });
}

/** Striscia lungo la curva `at` (t da 0 a 1), larga `w0` all'inizio e `w1` in fondo. */
function taperedBand(g: Graphics, at: (t: number) => [number, number], w0: number, w1: number): Graphics {
  const N = 40;
  const left: number[] = [];
  const right: number[] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const [px, py] = at(t);
    const [ax, ay] = at(Math.max(0, t - 0.01));
    const [bx, by] = at(Math.min(1, t + 0.01));
    const dl = Math.hypot(bx - ax, by - ay) || 1;
    const nx = -(by - ay) / dl;
    const ny = (bx - ax) / dl;
    const w = (w0 + (w1 - w0) * t) / 2;
    left.push(px + nx * w, py + ny * w);
    right.push(px - nx * w, py - ny * w);
  }
  const points = [...left];
  for (let i = right.length - 2; i >= 0; i -= 2) points.push(right[i]!, right[i + 1]!);
  return g.poly(points);
}

/** Larghezza dell'icona della tanica. */
const FUEL_W = 12;

/** Icona del rifornimento: una tanica scura su un riquadro chiaro, come il cartellino. */
function drawFuel(g: Graphics): Graphics {
  g.roundRect(1, 1.5, FUEL_W, FUEL_W, 2).fill({ color: "#000000", alpha: 0.28 });
  g.roundRect(0, 0, FUEL_W, FUEL_W, 2).fill({ color: "#e98a2a" }).stroke({ width: 0.8, color: "#2b2b2b", alpha: 0.6 });
  // Tanica: corpo, tappo e beccuccio.
  g.roundRect(3, 3.5, 6, 6.5, 0.8).fill("#2b2b2b");
  g.rect(4, 2, 2.5, 1.5).fill("#2b2b2b");
  g.moveTo(7.5, 3.2).lineTo(9.6, 1.6).stroke({ width: 1, color: "#2b2b2b", cap: "round" });
  g.moveTo(4.2, 5).lineTo(7.8, 8.5).stroke({ width: 0.7, color: "#e98a2a" });
  return g;
}

/** Cartellino a destra della figura (in volo) o a sinistra (a terra, dal lato opposto delle armate). */
function placeTagSide(badge: Badge, left: boolean): void {
  if (badge.hasFigure) placeTag(badge.tag, badge.fig);
  else badge.tag.container.position.set(RADIUS + 2, -badge.tag.height / 2);
  if (left) badge.tag.container.x = -(badge.hasFigure ? badge.fig.width / 2 : RADIUS) - 2 - badge.tag.width;
}

/** Sagoma stilizzata di un aereo visto dall'alto, al centro del gettone. */
function drawPlane(g: Graphics): void {
  g.poly([0, -7, 1.3, -2, 7, 1, 7, 2.5, 1.3, 1.2, 1, 5, 3, 6.5, 3, 7.5, 0, 6.8, -3, 7.5, -3, 6.5, -1, 5, -1.3, 1.2, -7, 2.5, -7, 1, -1.3, -2])
    .fill("#ffffff")
    .stroke({ width: 0.8, color: "#1b1b1b", alpha: 0.6 });
}
