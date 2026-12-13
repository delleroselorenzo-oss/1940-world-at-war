import { Container, Graphics } from "pixi.js";
import { armyHealth, fleetHealth, fleetPosition, isSubmerged, type Fleet } from "@waw/shared";
import type { Camera } from "./camera.js";
import type { LoadedMap } from "./loadMap.js";
import { project, projectNear } from "./projection.js";
import { armyTagRows, COMPACT_ZOOM, CompactMarker, Figure, Pin, leadShip, placeTag, tagBorder, tagIconsReady, tokenScale, tokenTexture, tokenUrl, UnitTag, type MarkerSpot, type TagRow } from "./tokens.js";

// Flotte sulla mappa: una pedina dipinta (la nave più grande della flotta; il trasporto truppe o il convoglio
// mercantile, uguali per tutti) con la sua stazza e l'ombra morbida, voltata nel senso di navigazione, e accanto il
// cartellino (navi, o truppe a bordo di un trasporto; salute; colore della nazione). Senza la figura, un gettone allungato
// con la sagoma di una nave (di un sottomarino se la flotta ne ha solo; di un mercantile per un trasporto).
// In immersione la pedina è velata.
// Più flotte nello stesso punto (lo stesso porto) si impilano. Per la flotta selezionata: la rotta che resta.
// Le dimensioni sono in pixel dello schermo (indipendenti dallo zoom).

const HALF_W = 15;
const HALF_H = 9;
/** Distanza verticale tra più flotte nello stesso punto. */
const STACK_GAP = 46;
/** Distanza minima (pixel alla stazza normale) tra il centro della città e la pedina di una flotta nel suo porto. */
const PORT_GAP = 90;
/** Lo stesso per il gettone disegnato (navi senza figura dipinta), che è molto più piccolo. */
const PLAIN_PORT_GAP = 78;
const SELECT_COLOR = "#ffd23f";
const HIT_RADIUS = 16;
/** La nave sta centrata sul suo punto (non appoggiata sopra con la chiglia): scende di questa frazione della sua altezza.
 *  Così una nave vicino alla costa resta in mare. */
const SHIP_SINK = 0.5;

interface Badge {
  container: Container;
  bg: Graphics;
  /** Cartellino accanto alla figura: navi (o truppe a bordo), numeri, salute. */
  tag: UnitTag;
  /** Figura e cartellino (vista da vicino). */
  full: Container;
  /** Segnalino della vista da lontano. */
  marker: CompactMarker;
  /** Segnaposto sul punto esatto e linea fino alla pedina. */
  pin: Pin;
  /** C'è la figura dipinta (altrimenti il gettone disegnato, uguale a ogni zoom). */
  hasFigure: boolean;
  /** Mostra il segnalino piccolo adesso. */
  small: boolean;
  fig: Figure;
  hitDy: number;
  look: string;
  x: number;
  y: number;
}

export class FleetLayer {
  readonly container = new Container();
  readonly path = new Graphics();
  private readonly badges = new Map<string, Badge>();
  private fleets: Fleet[] = [];
  private playerNation: string | null = null;
  private selected: string | null = null;
  private size = 1;

  constructor(private readonly map: LoadedMap) {
    this.container.sortableChildren = true;
  }

  setFleets(fleets: Fleet[], playerNation: string | null): void {
    this.fleets = fleets;
    this.playerNation = playerNation;
    const alive = new Set(fleets.map((f) => f.id));
    for (const [id, badge] of this.badges) {
      if (alive.has(id)) continue;
      badge.container.destroy({ children: true });
      this.badges.delete(id);
    }
  }

  setSelected(id: string | null): void {
    this.selected = id;
  }

  /** Da chiamare a ogni fotogramma: aggiorna posizioni e rotta. */
  update(cam: Camera, now: number, zoom: number): void {
    const size = tokenScale(zoom);
    this.size = size;
    const compact = zoom < COMPACT_ZOOM;
    const inv = 1 / cam.scale;
    const stacked = new Map<string, number>(); // punto -> flotte già piazzate lì
    for (const fleet of this.fleets) {
      const badge = this.badgeFor(fleet);
      // Da lontano il segnalino piccolo per tutte, anche senza la figura dipinta, e proprio sul punto (`gatherMarkers`):
      // sul mondo intero pochi pixel sono centinaia di km (13/12/2026).
      badge.small = compact;
      badge.container.visible = true;
      badge.full.visible = !badge.small;
      badge.marker.container.visible = badge.small;
      badge.bg.visible = !badge.small;
      const at = fleetPosition(fleet, now);
      const [x, y] = project(at);
      const key = fleet.voyage ? fleet.id : `${at[0].toFixed(3)},${at[1].toFixed(3)}`;
      const k = stacked.get(key) ?? 0;
      stacked.set(key, k + 1);
      // In porto la pedina si scosta verso il mare (dal centro della provincia verso l'approdo), così non copre le armate
      // e gli aerei della città: l'approdo può stare a pochi km dal centro (6/12/2026, mappa del mondo).
      const [dx, dy] = fleet.port && !fleet.voyage && !badge.small ? this.portOffset(fleet.port, x, y, cam.scale, (badge.hasFigure ? PORT_GAP : PLAIN_PORT_GAP) * size) : [0, 0];
      badge.x = x + dx;
      const lift = badge.small ? 0 : k * STACK_GAP * size;
      badge.y = y + dy - lift * inv;
      // Le flotte scostate o impilate nello stesso porto restano collegate al loro punto.
      badge.pin.set((-dx * cam.scale) / size, (-dy * cam.scale + lift) / size, this.map.nations.get(fleet.owner)?.color ?? "#888888", fleet.owner === this.playerNation);
      badge.container.position.set(badge.x, badge.y);
      badge.container.scale.set(inv * size);
      badge.fig.setFlip(sailingWest(fleet, x, now));
    }
    this.drawSelected(cam, now);
  }

  /** Di quanto spostare (in km proiettati) la pedina di una flotta ferma nel porto `port` che sta in (x, y). */
  private portOffset(port: string, x: number, y: number, scale: number, gapPx: number): [number, number] {
    const center = this.map.provinces.get(port)?.center;
    if (!center) return [0, 0];
    const [cx, cy] = projectNear(center, x);
    let vx = x - cx;
    let vy = y - cy;
    const len = Math.hypot(vx, vy);
    if (len * scale >= gapPx) return [0, 0];
    if (len < 1e-6) [vx, vy] = [0, 1];
    const n = Math.hypot(vx, vy);
    const want = gapPx / scale;
    return [cx + (vx / n) * want - x, cy + (vy / n) * want - y];
  }

  /** Segnalini della vista da lontano, da riunire con quelli delle altre unità (`gatherMarkers`). */
  markerSpots(): MarkerSpot[] {
    return this.fleets.flatMap((f) => {
      const b = this.badges.get(f.id);
      const count = f.convoy ? null : (f.transport?.army.units.length ?? f.ships.length);
      return b?.small ? [{ owner: f.owner, x: b.x, y: b.y, count, rank: b.container.zIndex, container: b.container, marker: b.marker }] : [];
    });
  }

  /** Flotta sotto il punto dello schermo (sx, sy), la più vicina. */
  fleetAt(cam: Camera, sx: number, sy: number): string | null {
    let best: string | null = null;
    let bestDist = HIT_RADIUS * this.size;
    for (const [id, b] of this.badges) {
      if (!b.container.visible) continue;
      const d = Math.hypot(b.x * cam.scale + cam.x - sx, b.y * cam.scale + cam.y + (b.small ? 0 : b.hitDy) * this.size - sy);
      if (d < bestDist) [best, bestDist] = [id, d];
    }
    return best;
  }

  private badgeFor(fleet: Fleet): Badge {
    let badge = this.badges.get(fleet.id);
    if (!badge) {
      const container = new Container();
      const bg = new Graphics();
      const fig = new Figure();
      const tag = new UnitTag();
      const full = new Container();
      full.addChild(fig.shadow, fig.outline, fig.sprite, tag.container);
      const marker = new CompactMarker();
      const pin = new Pin();
      container.addChild(pin.graphics, bg, full, marker.container);
      this.container.addChild(container);
      badge = { container, bg, tag, fig, full, marker, pin, hasFigure: false, small: false, hitDy: 0, look: "", x: 0, y: 0 };
      this.badges.set(fleet.id, badge);
    }
    const color = this.map.nations.get(fleet.owner)?.color ?? "#888888";
    const mine = fleet.owner === this.playerNation;
    const selected = fleet.id === this.selected;
    const sailing = fleet.voyage !== null;
    const cargo = fleet.transport?.army.units.length;
    const convoy = fleet.convoy !== undefined;
    const subs = !cargo && !convoy && fleet.ships.every((s) => s.type === "submarine");
    const submerged = isSubmerged(fleet);
    const lead = convoy ? "convoy" : fleet.transport ? "transport" : leadShip(fleet.ships);
    const texture = lead ? tokenTexture(tokenUrl(fleet.owner, lead)) : null;
    // Cartellino: le truppe a bordo di un trasporto, le navi di una flotta, solo l'icona per il convoglio.
    const rows: TagRow[] = fleet.transport ? armyTagRows(fleet.transport.army.units) : [{ icon: "navy", count: convoy ? null : fleet.ships.length }];
    const health = Math.round((fleet.transport ? armyHealth(fleet.transport.army) : fleetHealth(fleet)) * 20) / 20;
    const rowsKey = rows.map((r) => `${r.icon}${r.count}`).join();
    const look = `${color}|${mine}|${selected}|${sailing}|${rowsKey}|${health}|${subs}|${submerged}|${cargo}|${convoy}|${lead}|${texture !== null}|${tagIconsReady()}`;
    if (look !== badge.look) {
      badge.look = look;
      const g = badge.bg.clear();
      badge.marker.draw("navy", convoy ? null : (cargo ?? fleet.ships.length), fleet.owner, color, selected ? SELECT_COLOR : null);
      if (texture) {
        badge.fig.show(texture, lead!, "sea", selected ? SELECT_COLOR : null);
        badge.hasFigure = true;
        badge.tag.draw(rows, fleet.owner, color, health, tagBorder(selected, false, mine));
        placeTag(badge.tag, badge.fig);
        badge.tag.container.visible = true;
        badge.full.y = badge.fig.height * SHIP_SINK;
        badge.hitDy = badge.fig.height * (SHIP_SINK - 0.5);
      } else {
        const border = selected ? SELECT_COLOR : mine ? "#ffffff" : "#1b1b1b";
        g.roundRect(-HALF_W, -HALF_H, HALF_W * 2, HALF_H * 2, HALF_H)
          .fill(color)
          .stroke({ width: selected ? 3 : mine ? 2 : 1.2, color: border });
        if (cargo) drawTransport(g);
        else if (convoy) drawConvoy(g);
        else if (subs) drawSubmarine(g);
        else drawShip(g);
        badge.fig.hide();
        badge.hasFigure = false;
        badge.full.y = 0;
        badge.hitDy = 0;
        // Anche il gettone disegnato ha accanto il cartellino (navi, salute) con la bandiera.
        badge.tag.draw(rows, fleet.owner, color, health, tagBorder(selected, false, mine));
        badge.tag.container.position.set(HALF_W + 4, -badge.tag.height / 2);
        badge.tag.container.visible = true;
      }
      badge.container.alpha = submerged ? 0.7 : 1;
      badge.container.zIndex = selected ? 3 : sailing ? 2 : mine ? 1 : 0;
    }
    return badge;
  }

  /** Flotta selezionata in navigazione: la rotta che resta, fino all'arrivo. */
  private drawSelected(cam: Camera, now: number): void {
    const g = this.path.clear();
    const fleet = this.fleets.find((f) => f.id === this.selected);
    if (!fleet?.voyage) return;
    const px = 1 / cam.scale;
    const v = fleet.voyage;
    let i = 1;
    while (i < v.times.length - 1 && v.times[i]! <= now) i++;
    const [x, y] = project(fleetPosition(fleet, now));
    g.moveTo(x, y);
    let ex = x;
    let ey = y;
    for (let k = i; k < v.points.length; k++) {
      [ex, ey] = projectNear(v.points[k]!, ex);
      g.lineTo(ex, ey);
    }
    g.stroke({ width: 2.5 * px, color: SELECT_COLOR, alpha: 0.9, cap: "round", join: "round" });
    g.circle(ex, ey, 6 * px)
      .fill({ color: SELECT_COLOR, alpha: 0.35 })
      .stroke({ width: 2 * px, color: SELECT_COLOR });
  }
}

/** Sagoma stilizzata di una nave vista di fianco: scafo, ponte e fumaiolo. */
function drawShip(g: Graphics): void {
  g.poly([-10, 1, 10, 1, 7, 5, -8, 5])
    .fill("#ffffff")
    .stroke({ width: 0.8, color: "#1b1b1b", alpha: 0.6 });
  g.rect(-4, -3, 8, 4).fill("#ffffff").stroke({ width: 0.8, color: "#1b1b1b", alpha: 0.6 });
  g.rect(-1, -6, 2.5, 3).fill("#ffffff").stroke({ width: 0.8, color: "#1b1b1b", alpha: 0.6 });
}

/** Sagoma stilizzata di un sottomarino: scafo basso e torretta. */
function drawSubmarine(g: Graphics): void {
  g.roundRect(-10, 0, 20, 4.5, 2.2).fill("#ffffff").stroke({ width: 0.8, color: "#1b1b1b", alpha: 0.6 });
  g.rect(-2.5, -3.5, 5, 4).fill("#ffffff").stroke({ width: 0.8, color: "#1b1b1b", alpha: 0.6 });
  g.rect(-0.5, -6, 1, 2.5).fill("#ffffff");
}

/** Convoglio: due piccoli mercantili in fila. */
function drawConvoy(g: Graphics): void {
  for (const [dx, dy] of [[-5, -2.5], [4, 2]] as const) {
    g.poly([dx - 5, dy, dx + 5, dy, dx + 4, dy + 3, dx - 4.5, dy + 3]).fill("#ffffff").stroke({ width: 0.7, color: "#1b1b1b", alpha: 0.6 });
    g.rect(dx - 3, dy - 2.5, 3.5, 2.5).fill("#ffffff").stroke({ width: 0.7, color: "#1b1b1b", alpha: 0.6 });
  }
}

/** Sagoma stilizzata di un mercantile: scafo lungo con il carico a cassoni. */
function drawTransport(g: Graphics): void {
  g.poly([-10, 1, 10, 1, 8, 5, -9, 5]).fill("#ffffff").stroke({ width: 0.8, color: "#1b1b1b", alpha: 0.6 });
  g.rect(-7, -2.5, 4, 3.5).fill("#ffffff").stroke({ width: 0.8, color: "#1b1b1b", alpha: 0.6 });
  g.rect(-2.5, -2.5, 4, 3.5).fill("#ffffff").stroke({ width: 0.8, color: "#1b1b1b", alpha: 0.6 });
  g.rect(4, -5, 3, 6).fill("#ffffff").stroke({ width: 0.8, color: "#1b1b1b", alpha: 0.6 });
}

/** La flotta naviga verso ovest (la figura, con la prua a destra, va voltata)? */
function sailingWest(fleet: Fleet, x: number, now: number): boolean {
  const v = fleet.voyage;
  if (!v) return false;
  const i = v.times.findIndex((t) => t > now);
  if (i < 0) return false;
  return projectNear(v.points[i]!, x)[0] < x - 1e-6;
}
