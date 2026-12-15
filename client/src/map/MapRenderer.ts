import { Application, Assets, Container, Graphics, Sprite, Text, type FillInput, type Texture, type TextStyleOptions } from "pixi.js";
import type { Army, Fleet, Squadron } from "@waw/shared";
import { wrapDeg, type LngLat } from "@waw/shared";
import { LinkLayer } from "./LinkLayer.js";
import { ReliefTiles } from "./ReliefTiles.js";
import { CitySprites } from "./CitySprites.js";
import { RangeLayer, type RangeView } from "./RangeLayer.js";
import { ArmyLayer, type RouteChoice } from "./ArmyLayer.js";
import { CityLayer } from "./CityLayer.js";
import { FleetLayer } from "./FleetLayer.js";
import { SeaLayer } from "./SeaLayer.js";
import { SquadronLayer, type AimMode } from "./SquadronLayer.js";
import { TerrainLayer, type MapWorks } from "./TerrainLayer.js";
import { clampToBounds, centerOn, fitBounds, pan, screenToWorld, zoomAt, type Camera, type Viewport } from "./camera.js";
import { HitIndex, type ProjectedShape } from "./geometry.js";
import { placeLabels, type LabelCandidate } from "./labels.js";
import { NationLabels } from "./NationLabels.js";
import type { LoadedMap } from "./loadMap.js";
import { isNationBorder } from "./nationBorders.js";
import { fillAlpha, moraleColor, STANDING_COLORS, type MapMode, type Standing } from "./mapModes.js";
import { COMPACT_ZOOM, gatherMarkers } from "./tokens.js";
import { nearX, project, unproject, wrapWidthKm } from "./projection.js";

// Disegno della mappa con PixiJS e gestione di mouse, rotella e tocco.
// Non dipende da React: il componente MapView lo crea e gli passa i callback.

/** Cosa serve per colorare le province: modalità della mappa e dati della partita. */
export interface ProvinceStyle {
  mode: MapMode;
  /** Proprietario attuale di ogni provincia; se manca vale la nazione iniziale. */
  owners: Record<string, string>;
  /** Morale di ogni provincia (0–100). */
  morale: Record<string, number>;
  /** Rapporto di ogni nazione con il giocatore. */
  standings: Record<string, Standing>;
  /** Province che il giocatore vede; null = nessuna nebbia di guerra. */
  visible: ReadonlySet<string> | null;
}

export interface MapRendererCallbacks {
  /** Clic sulla mappa: la provincia (null = sul mare) e il punto esatto. */
  onSelect(id: string | null, at: LngLat): void;
  /** Clic su un'armata. */
  onSelectArmy(id: string): void;
  /** Clic su una squadriglia. */
  onSelectSquadron(id: string): void;
  onSelectFleet(id: string): void;
  /** Minuto di gioco attuale, letto a ogni fotogramma per far scorrere le armate. */
  now(): number;
  /** Si sta scegliendo la meta di un ordine? */
  targeting(): boolean;
  onHover(id: string | null): void;
  /** Posizione del puntatore sullo schermo, per il tooltip. */
  onPointerMove(x: number, y: number): void;
}

/** Il mare come esce dalle tessere del terreno (l'AVIF sposta il blu di un livello): con #a9c4d4 si vedevano i riquadri. */
const SEA_COLOR = "#a9c4d5";
const BORDER_COLOR = "#2a2a2a";
/** Spessore in pixel dei confini tra province (e delle coste), uguale a ogni zoom. */
const PROVINCE_BORDER_PX = 1.3;
/** Confini tra stati, sopra quelli delle province. */
const NATION_BORDER_COLOR = "#1c1c1c";
/** Spessore in pixel dei confini tra stati, uguale a ogni zoom. */
const NATION_BORDER_PX = 3;
/** Nebbia di guerra: velo sulle province che non si vedono. */
const FOG_COLOR = "#59626d";
const FOG_ALPHA = 0.3;
const SELECT_COLOR = "#ffd23f";
/** Province evidenziate da un pannello (es. dove si può costruire un porto). */
const HIGHLIGHT_COLOR = "#ffffff";
/** Spostamento in pixel oltre il quale un tocco è un trascinamento e non un clic. */
const DRAG_THRESHOLD = 5;
/**
 * Unità dello zoom delle pedine (pixel per km): con lo zoom delle pedine = scala / unità le soglie (segnalini da lontano,
 * grandezza delle figure) non dipendono dalla grandezza della finestra. 0,2 è circa l'Europa intera su uno schermo da portatile.
 * Si moltiplica per `detail`: sulla mappa del mondo, con le province più grandi, le soglie arrivano prima (14/12/2026).
 */
const TOKEN_ZOOM_UNIT = 0.2;
/** Raggio da toccare di un segnalino che riunisce più unità (pixel). */
const GATHERED_HIT_PX = 11;
/**
 * Sensibilità dello zoom con la rotella: uno scatto di rotella (100) ingrandisce di circa il 35% (prima il 16%, troppo
 * lento); il pizzico del trackpad un po' di più per evento, perché i suoi valori sono piccoli.
 */
const WHEEL_ZOOM = 0.003;
const WHEEL_PINCH_ZOOM = 0.012;
const WHEEL_MAX_DELTA = 120;
/** Limiti di zoom rispetto alla vista d'insieme. */
const MIN_ZOOM = 0.7;
const MAX_ZOOM = 90;
/**
 * Scala (pixel per km) oltre la quale compaiono capitali, città e province rurali.
 * È assoluta e non relativa alla vista d'insieme, così funziona uguale su telefono e computer.
 */
// Livelli di dettaglio (pixel per km), come nel gioco di riferimento: da lontano solo nazioni, confini e pedine; poi le
// capitali, le città, e solo da vicino le strade e i nomi delle province rurali.
const CAPITAL_LABEL_SCALE = 0.4;
const CITY_LABEL_SCALE = 0.55;
const RURAL_LABEL_SCALE = 0.95;
/** Distanza tipica tra province confinanti (km) per cui sono pensate le soglie dei livelli di dettaglio: l'Europa. */
const DETAIL_SPACING_KM = 170;

/**
 * Fattore delle soglie di strade e nomi delle province rurali (6/12/2026): sulla mappa del mondo le province sono più
 * grandi (274 km tra confinanti invece di 170) e le strade servono già da più lontano, altrimenti pianificare è un
 * macello. 1 sull'Europa.
 */
export function mapDetailFactor(provinces: { neighbors: { distanceKm: number }[] }[]): number {
  const d = provinces.flatMap((p) => p.neighbors.map((n) => n.distanceKm)).sort((a, b) => a - b);
  if (!d.length) return 1;
  return Math.min(1, Math.max(0.3, DETAIL_SPACING_KM / d[d.length >> 1]!));
}
/** Il nome di una provincia sta appena sotto il suo nodo, scostato di questa frazione della sua altezza. */
const LABEL_GAP = 0.45;
/** Stella dorata prima del nome delle capitali: raggio e distanza dal nome, in pixel. */
const CAPITAL_STAR_R = 6;
const CAPITAL_STAR_GAP = 3;
/** Su schermi verticali (telefono) la vista iniziale è ingrandita sull'Europa centrale. */
const PORTRAIT_START_ZOOM = 2.2;
const PORTRAIT_START_CENTER: [number, number] = [14, 50];

interface Label {
  text: Text;
  /** Capitali: la stella dorata prima del nome. */
  star: Graphics | null;
  shape: ProjectedShape;
  kind: "capital" | "city" | "rural";
}

export class MapRenderer {
  /** Fattore delle soglie di strade, pedine e nomi rurali per questa mappa (`mapDetailFactor`). */
  private readonly detail: number;
  private readonly app = new Application();
  private readonly world = new Container();
  private readonly overlay = new Graphics();
  /** Mappa base del rilievo, sotto tutto. */
  private readonly relief = new Container();
  private reliefTiles: ReliefTiles | null = null;
  private citySprites: CitySprites | null = null;
  private readonly fills = new Graphics();
  private readonly provinceBorders = new Graphics();
  /** Confini tra stati: lati delle province che toccano una provincia di un'altra nazione. */
  private readonly nationBorders = new Graphics();
  /** Scala a cui sono stati disegnati i confini (si ridisegnano quando cambia lo zoom). */
  private nationBorderScale = 0;
  private readonly fog = new Graphics();
  private style: ProvinceStyle = { mode: "political", owners: {}, morale: {}, standings: {}, visible: null };
  private readonly markers = new Container();
  private readonly labels: Label[] = [];
  private readonly cities: CityLayer;
  private readonly nationLabels: NationLabels;
  private readonly hit: HitIndex;
  private readonly armyLayer: ArmyLayer;
  private readonly links: LinkLayer;
  private readonly ranges = new RangeLayer();
  private readonly squadronLayer: SquadronLayer;
  private readonly fleetLayer: FleetLayer;
  private readonly terrain: TerrainLayer;
  private readonly sea: SeaLayer;
  private view: Viewport = { width: 1, height: 1 };
  private cam: Camera = { x: 0, y: 0, scale: 1 };
  private fitScale = 1;
  /** Punti (km) dei segnalini che da lontano riuniscono più unità. */
  private gathered: [number, number][] = [];
  private hovered: string | null = null;
  private selected: string | null = null;
  private highlighted: ReadonlySet<string> = new Set();
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private dragDistance = 0;
  private animation: { from: Camera; to: Camera; start: number; duration: number } | null = null;
  private mounted = false;
  private destroyed = false;
  private readonly cleanup: (() => void)[] = [];
  /** Mappa che si srotola (il mondo): larghezza di un giro in km proiettati; undefined sulle mappe regionali. */
  private readonly wrapW = wrapWidthKm();

  constructor(
    private readonly map: LoadedMap,
    private readonly callbacks: MapRendererCallbacks,
  ) {
    this.hit = new HitIndex(map.shapes);
    this.cities = new CityLayer(map);
    this.nationLabels = new NationLabels(map);
    this.armyLayer = new ArmyLayer(map);
    this.squadronLayer = new SquadronLayer(map, this.armyLayer);
    this.fleetLayer = new FleetLayer(map);
    this.terrain = new TerrainLayer(map.nav);
    this.detail = mapDetailFactor(map.data.provinces);
    this.links = new LinkLayer(map.links, wrapWidthKm(), this.detail);
    this.sea = new SeaLayer(map.nav);
  }

  async mount(host: HTMLElement): Promise<void> {
    await this.app.init({
      preference: "webgl",
      resizeTo: host,
      background: SEA_COLOR,
      antialias: true,
      autoDensity: true,
      resolution: window.devicePixelRatio || 1,
    });
    if (this.destroyed) {
      this.app.destroy(true);
      return;
    }
    this.mounted = true;
    host.appendChild(this.app.canvas);
    this.app.canvas.style.touchAction = "none";
    this.app.canvas.style.display = "block";

    this.world.addChild(this.relief, this.sea.container);
    void this.loadRelief();
    this.drawProvinces();
    this.world.addChild(this.cities.blocks, this.terrain.container, this.fog, this.nationBorders, this.links.container, this.overlay, this.nationLabels.container, this.markers, this.fleetLayer.path, this.squadronLayer.path, this.armyLayer.arrows, this.armyLayer.path, this.armyLayer.stops, this.fleetLayer.container, this.armyLayer.container, this.squadronLayer.container, this.ranges.container);
    this.drawMarkersAndLabels();
    this.app.stage.addChild(this.world);
    if (this.wrapW) {
      // Il mondo si ripete: al posto del disegno normale, uno per ogni copia del mondo in vista.
      this.app.ticker.remove(this.app.render, this.app);
      this.app.ticker.add(() => this.renderWrapped());
    }

    this.view = { width: this.app.screen.width, height: this.app.screen.height };
    this.fit(false);
    if (this.view.height > this.view.width * 1.2) {
      const [wx, wy] = project(PORTRAIT_START_CENTER);
      this.setCamera(centerOn(this.fitScale * PORTRAIT_START_ZOOM, wx, wy, this.view));
    }
    this.bindInput(this.app.canvas);

    const onResize = () => {
      const [cx, cy] = screenToWorld(this.cam, this.view.width / 2, this.view.height / 2);
      this.view = { width: this.app.screen.width, height: this.app.screen.height };
      this.fitScale = fitBounds(this.map.bounds, this.view).scale;
      this.setCamera(centerOn(this.cam.scale, cx, cy, this.view));
    };
    this.app.renderer.on("resize", onResize);
    this.cleanup.push(() => this.app.renderer.off("resize", onResize));
    this.app.ticker.add(() => {
      this.stepAnimation();
      // Come le strade, le figure arrivano prima sulle mappe con le province grandi (`detail`): si gioca da lì.
      const zoom = this.cam.scale / (TOKEN_ZOOM_UNIT * this.detail);
      this.armyLayer.update(this.cam, this.callbacks.now(), zoom);
      this.squadronLayer.update(this.cam, this.callbacks.now(), zoom);
      this.fleetLayer.update(this.cam, this.callbacks.now(), zoom);
      this.gathered = gatherMarkers([...this.armyLayer.markerSpots(), ...this.fleetLayer.markerSpots(), ...this.squadronLayer.markerSpots()], this.cam.scale);
    });
  }

  destroy(): void {
    this.destroyed = true;
    if (!this.mounted) return; // mount() distruggerà l'app quando init() termina
    for (const fn of this.cleanup) fn();
    this.app.destroy(true, { children: true });
  }

  setSelected(id: string | null): void {
    this.selected = id;
    if (this.mounted) this.drawOverlay();
  }

  setHighlighted(ids: ReadonlySet<string>): void {
    this.highlighted = ids;
    if (this.mounted) this.drawOverlay();
  }

  setArmies(armies: Army[], playerNation: string | null, engaged: ReadonlySet<string>): void {
    this.armyLayer.setArmies(armies, playerNation, engaged);
  }

  setWorks(works: MapWorks): void {
    this.terrain.setWorks(works);
  }

  setSelectedArmy(id: string | null): void {
    this.armyLayer.setSelected(id);
  }

  /** Mostra la rete fissa tra le province (proposta). */
  setShowLinks(show: boolean): void {
    this.terrain.networkShown = show;
    this.terrain.update(this.cam);
    this.links.setVisible(show, this.cam, this.view, this.cam.scale);
  }

  /** Tappe scelte per il prossimo ordine dell'armata selezionata. */
  /** Il punto della mappa (longitudine, latitudine) sotto il punto dello schermo. */
  lngLatAt(x: number, y: number): LngLat {
    return this.lngLatOf(screenToWorld(this.cam, x, y));
  }

  /** Punto della mappa (longitudine riportata in [-180, 180] sulla mappa che si srotola) per un punto in km proiettati. */
  private lngLatOf(xy: [number, number]): LngLat {
    const [lng, lat] = unproject(xy);
    return this.wrapW ? [wrapDeg(lng), lat] : [lng, lat];
  }

  /**
   * Copie del mondo in vista (giri interi da aggiungere a x): la copia principale (0) e, vicino al bordo, quelle accanto.
   * Sulle mappe regionali solo la principale.
   */
  private copiesInView(): number[] {
    const w = this.wrapW;
    if (!w) return [0];
    const x0 = -this.cam.x / this.cam.scale;
    const x1 = x0 + this.view.width / this.cam.scale;
    const out = [0];
    for (const k of [-1, 1, -2, 2]) if (x1 > k * w - w / 2 && x0 < k * w + w / 2) out.push(k);
    return out;
  }

  private renderWrapped(): void {
    const w = this.wrapW!;
    const x = this.world.position.x;
    let first = true;
    for (const k of this.copiesInView()) {
      this.world.position.x = x + k * w * this.cam.scale;
      this.app.renderer.render({ container: this.app.stage, clear: first });
      first = false;
    }
    this.world.position.x = x;
  }

  /** La camera come la vede ogni copia del mondo in vista (la prima è la principale). */
  private copyCams(): Camera[] {
    return this.copiesInView().map((k) => (k === 0 ? this.cam : { ...this.cam, x: this.cam.x + k * this.wrapW! * this.cam.scale }));
  }

  /** Prima cosa trovata da `find` nella copia principale del mondo o in una di quelle in vista. */
  private inCopies<T>(find: (cam: Camera) => T | null): T | null {
    for (const cam of this.copyCams()) {
      const found = find(cam);
      if (found !== null) return found;
    }
    return null;
  }

  setRouteChoices(choices: RouteChoice[]): void {
    this.armyLayer.setRouteChoices(choices);
  }

  setDraftStops(points: LngLat[]): void {
    this.armyLayer.setDraftStops(points);
  }

  setSquadrons(squadrons: Squadron[], playerNation: string | null, fleets: Fleet[]): void {
    this.squadronLayer.setSquadrons(squadrons, playerNation, fleets);
  }

  /** Ordine in scelta per la squadriglia selezionata: la freccia di volo segue il cursore. */
  setSquadronAim(mode: AimMode | null): void {
    this.squadronLayer.setAimMode(mode);
  }

  setSelectedSquadron(id: string | null): void {
    this.squadronLayer.setSelected(id);
  }

  setFleets(fleets: Fleet[], playerNation: string | null): void {
    this.fleetLayer.setFleets(fleets, playerNation);
  }

  /** Cerchi delle gittate e bersagli a tiro (RangeLayer). */
  setRanges(view: RangeView | null): void {
    this.ranges.set(view);
  }

  setSelectedFleet(id: string | null): void {
    this.fleetLayer.setSelected(id);
  }

  zoomBy(factor: number): void {
    const target = zoomAt(this.cam, this.view.width / 2, this.view.height / 2, factor, this.fitScale * MIN_ZOOM, this.fitScale * MAX_ZOOM);
    this.animateTo(target);
  }

  fit(animate = true): void {
    const target = fitBounds(this.map.bounds, this.view);
    this.fitScale = target.scale;
    if (animate) this.animateTo(target);
    else this.setCamera(target);
  }

  /**
   * Centra la vista su una provincia, avvicinandosi se si è troppo lontani.
   * `cover` è lo spazio in pixel coperto da pannelli a destra e in basso: si centra nella parte visibile.
   */
  focus(id: string, cover: { right: number; bottom: number } = { right: 0, bottom: 0 }): void {
    const p = this.map.provinces.get(id);
    if (p) this.focusPoint(p.center, cover);
  }

  /** Centra la vista su un punto [lng, lat] (avvicinandosi se si è lontani), lasciando libera la parte coperta dal pannello. */
  focusPoint(at: LngLat, cover: { right: number; bottom: number } = { right: 0, bottom: 0 }): void {
    const [wx, wy] = project(at);
    const scale = Math.max(this.cam.scale, this.fitScale * 3);
    const centered = centerOn(scale, wx, wy, this.view);
    this.animateTo({ ...centered, x: centered.x - cover.right / 2, y: centered.y - cover.bottom / 2 });
  }

  // --- Disegno ------------------------------------------------------------

  /** Aggiorna i colori quando cambiano modalità, proprietari, morale, rapporti o nebbia. */
  setProvinceStyle(style: ProvinceStyle): void {
    const prev = this.style;
    this.style = style;
    if (!this.mounted) return;
    if (style.mode !== prev.mode || style.owners !== prev.owners || style.morale !== prev.morale || style.standings !== prev.standings) this.drawFills();
    if (style.owners !== prev.owners) {
      this.drawNationBorders();
      this.nationLabels.setOwners(style.owners);
    }
    if (style.visible !== prev.visible) this.drawFog();
  }

  private async loadRelief(): Promise<void> {
    // Il terreno dipinto a tessere, se è stato generato (build-terrain-tiles.ts); altrimenti la mappa base del rilievo.
    const europe = this.map.data.id === "europe-1933";
    const tiles = await ReliefTiles.open(`${import.meta.env.BASE_URL}${europe ? "terrain" : `terrain-${this.map.data.id}`}/`);
    if (this.destroyed) {
      tiles?.destroy();
      return;
    }
    if (tiles) {
      this.reliefTiles = tiles;
      // Le città sono dipinte nelle tessere: niente isolati disegnati sopra.
      this.cities.enabled = false;
      this.cities.update(this.cam.scale);
      // Da vicino le città disegnate, nitide, sopra la stessa città dipinta nelle tessere.
      const sprites = europe ? await CitySprites.open(import.meta.env.BASE_URL) : null;
      if (this.destroyed) {
        sprites?.destroy();
        return;
      }
      if (sprites) {
        this.citySprites = sprites;
        this.relief.addChild(sprites.container);
        this.cleanup.push(() => sprites.destroy());
        sprites.update(this.cam, this.view);
      }
      this.relief.addChild(tiles.container);
      this.cleanup.push(() => tiles.destroy());
      tiles.update(this.copyCams(), this.view);
      return;
    }
    const { url, x, y, width, height } = this.map.relief;
    const texture = await Assets.load<Texture>(url);
    if (this.destroyed) return;
    const sprite = new Sprite(texture);
    sprite.position.set(x, y);
    sprite.width = width;
    sprite.height = height;
    this.relief.addChild(sprite);
  }

  private drawProvinces(): void {
    this.drawFills();
    this.drawNationBorders();
    this.nationLabels.setOwners(this.style.owners);
    this.drawFog();
    this.world.addChild(this.fills, this.provinceBorders);
  }

  private ownerOf(id: string): string | undefined {
    return this.style.owners[id] ?? this.map.provinces.get(id)?.nation;
  }

  /** Dalle più grandi alle più piccole: un'enclave viene disegnata sopra chi la contiene. */
  private ordered(): ProjectedShape[] {
    return [...this.map.shapes].sort((a, b) => b.area - a.area);
  }

  private fillColor(id: string): string {
    const { mode, morale, standings } = this.style;
    const owner = this.ownerOf(id);
    switch (mode) {
      case "morale":
        return moraleColor(morale[id] ?? 100);
      case "diplomacy":
        return STANDING_COLORS[(owner ? standings[owner] : undefined) ?? "neutral"];
      default:
        return (owner && this.map.nations.get(owner)?.color) ?? "#cccccc";
    }
  }

  private drawFills(): void {
    const fills = this.fills.clear();
    // I colori stanno sopra il rilievo, semitrasparenti; nella modalità Rilievo non ci sono.
    fills.alpha = fillAlpha(this.style.mode, this.cam.scale, this.wrapW !== undefined);
    if (this.style.mode === "terrain") return;
    for (const shape of this.ordered()) {
      const color = this.fillColor(shape.id);
      for (const rings of shape.polygons) fillRings(fills, rings, color);
    }
  }

  /**
   * Confini con uno spessore fisso in pixel (si ridisegnano quando cambia lo zoom): sottili tra le province e lungo le
   * coste, spessi tra province di nazioni diverse. Tratti in comune tra le province, quindi senza buchi.
   */
  private drawNationBorders(): void {
    const thin = this.provinceBorders.clear();
    const thick = this.nationBorders.clear();
    const owner = (id: string) => this.ownerOf(id);
    const thinStyle = { width: PROVINCE_BORDER_PX / this.cam.scale, color: BORDER_COLOR, alpha: 0.85, cap: "round", join: "round" } as const;
    const thickStyle = { width: NATION_BORDER_PX / this.cam.scale, color: NATION_BORDER_COLOR, alpha: 0.8, cap: "round", join: "round" } as const;
    // Un tratto alla volta: un solo percorso con decine di migliaia di punti supera il limite dei vertici di un disegno.
    for (const e of this.map.borders) {
      const nation = isNationBorder(e, owner);
      const g = nation ? thick : thin;
      const c = e.coords;
      g.moveTo(c[0]!, c[1]!);
      for (let i = 2; i < c.length; i += 2) g.lineTo(c[i]!, c[i + 1]!);
      g.stroke(nation ? thickStyle : thinStyle);
    }
    this.nationBorderScale = this.cam.scale;
  }

  private drawFog(): void {
    const g = this.fog.clear();
    const visible = this.style.visible;
    if (!visible) return;
    for (const shape of this.ordered()) {
      if (visible.has(shape.id)) continue;
      // Solo il contorno esterno, come i colori: un'enclave visibile dentro una provincia nella nebbia resta velata (caso raro).
      for (const rings of shape.polygons) fillRings(g, rings, { color: FOG_COLOR, alpha: FOG_ALPHA });
    }
  }

  private drawMarkersAndLabels(): void {
    const resolution = (window.devicePixelRatio || 1) * 2;
    const base: TextStyleOptions = {
      fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif",
      fill: "#1b1b1b",
      stroke: { color: "#ffffff", width: 3, join: "round" },
    };
    for (const shape of this.map.shapes) {
      const p = this.map.provinces.get(shape.id)!;
      const [x, y] = project(p.center);
      const kind: Label["kind"] = p.isCapital ? "capital" : p.type === "urban" ? "city" : "rural";

      const text = new Text({
        text: p.name,
        resolution,
        style: {
          ...base,
          fontSize: kind === "rural" ? 11 : kind === "capital" ? 14 : 12.5,
          fontWeight: kind === "rural" ? "400" : kind === "capital" ? "800" : "600",
          fill: kind === "rural" ? "#333333" : "#111111",
        },
      });
      // Il nome sta appena sotto il centro, dove c'è il nodo della rete (le città non hanno più lo stemma).
      text.anchor.set(0.5, -LABEL_GAP);
      text.position.set(x, y);
      this.markers.addChild(text);
      // Capitali: una stella dorata prima del nome.
      let star: Graphics | null = null;
      if (kind === "capital") {
        star = new Graphics()
          .star(0, 0, 5, CAPITAL_STAR_R, CAPITAL_STAR_R * 0.45)
          .fill("#ffd23f")
          .stroke({ width: 1.2, color: "#1b1b1b", join: "round" });
        this.markers.addChild(star);
      }
      this.labels.push({ text, star, shape, kind });
    }
  }

  private drawOverlay(): void {
    const g = this.overlay.clear();
    const px = 1 / this.cam.scale; // un pixel dello schermo in km
    const outline = (id: string, fill: string, alpha: number, stroke?: { color: string; width: number }) => {
      const shape = this.map.shapeById.get(id);
      if (!shape) return;
      for (const rings of shape.polygons) {
        fillRings(g, rings, { color: fill, alpha });
        if (stroke) g.poly(rings[0]!).stroke({ color: stroke.color, width: stroke.width * px, join: "round" });
      }
    };
    for (const id of this.highlighted) if (id !== this.selected) outline(id, HIGHLIGHT_COLOR, 0.4, { color: "#1b1b1b", width: 2 });
    if (this.hovered && this.hovered !== this.selected) outline(this.hovered, "#ffffff", 0.28);
    if (this.selected) outline(this.selected, "#ffffff", 0.3, { color: SELECT_COLOR, width: 3 });
  }

  private updateScaleDependent(): void {
    const scale = this.cam.scale;
    this.fills.alpha = fillAlpha(this.style.mode, scale, this.wrapW !== undefined);
    this.reliefTiles?.update(this.copyCams(), this.view);
    this.citySprites?.update(this.cam, this.view);
    this.terrain.update(this.cam);
    this.links.update(this.cam, this.view, this.cam.scale);
    this.ranges.update(this.cam.scale);
    this.sea.update(this.cam);
    if (Math.abs(scale - this.nationBorderScale) / scale > 0.05) this.drawNationBorders();
    for (const m of this.markers.children) m.scale.set(1 / scale);
    this.cities.update(scale);
    this.nationLabels.update(scale);

    // Candidati: le etichette abbastanza "vicine"; poi si tolgono quelle che si sovrappongono.
    const candidates: LabelCandidate[] = [];
    const owners: Label[] = [];
    for (const l of this.labels) {
      l.text.visible = false;
      if (l.star) l.star.visible = false;
      const w = l.text.width * scale; // dimensioni in pixel (il testo è scalato di 1/scale)
      const h = l.text.height * scale;
      if (l.kind === "capital" && scale < CAPITAL_LABEL_SCALE) continue;
      if (l.kind === "city" && scale < CITY_LABEL_SCALE) continue;
      if (l.kind === "rural") {
        // Il nome di una provincia rurale compare solo se ci sta dentro.
        const widthPx = (l.shape.bounds.maxX - l.shape.bounds.minX) * scale;
        if (scale < RURAL_LABEL_SCALE * this.detail || widthPx < w * 1.3) continue;
      }
      // Sulla mappa che si srotola l'etichetta si cerca nella copia del mondo più vicina al centro dello schermo.
      const sx = this.wrapW ? nearX(l.text.x * scale + this.cam.x, this.view.width / 2) : l.text.x * scale + this.cam.x;
      const sy = l.text.y * scale + this.cam.y;
      if (sx < -w || sx > this.view.width + w || sy < -h || sy > this.view.height + h) continue;
      const top = sy + LABEL_GAP * h;
      // La stella della capitale sta a sinistra del nome e fa parte del suo ingombro.
      const starW = l.star ? 2 * CAPITAL_STAR_R + CAPITAL_STAR_GAP : 0;
      if (l.star) l.star.position.set(l.text.x - (w / 2 + CAPITAL_STAR_GAP + CAPITAL_STAR_R) / scale, l.text.y + (LABEL_GAP * h + h / 2) / scale);
      candidates.push({ priority: l.kind === "capital" ? 0 : l.kind === "city" ? 1 : 2, left: sx - w / 2 - starW, top, width: w + starW, height: h });
      owners.push(l);
    }
    for (const i of placeLabels(candidates)) {
      owners[i]!.text.visible = true;
      if (owners[i]!.star) owners[i]!.star!.visible = true;
    }
    this.drawOverlay();
  }

  // --- Camera -------------------------------------------------------------

  private setCamera(cam: Camera): void {
    const w = this.wrapW;
    if (w) {
      // Il mondo si srotola: in orizzontale nessun limite, il centro si riporta nella copia principale.
      const clamped = clampToBounds(cam, { ...this.map.bounds, minX: -Infinity, maxX: Infinity }, this.view);
      const cx = (this.view.width / 2 - clamped.x) / clamped.scale;
      cam = { ...clamped, x: clamped.x + (cx - nearX(cx, 0)) * clamped.scale };
    } else cam = clampToBounds(cam, this.map.bounds, this.view);
    this.cam = cam;
    this.world.position.set(this.cam.x, this.cam.y);
    this.world.scale.set(this.cam.scale);
    this.updateScaleDependent();
  }

  private animateTo(to: Camera, duration = 280): void {
    this.animation = { from: this.cam, to, start: performance.now(), duration };
  }

  private stepAnimation(): void {
    const a = this.animation;
    if (!a) return;
    const t = Math.min(1, (performance.now() - a.start) / a.duration);
    const e = 1 - (1 - t) ** 3;
    // Interpolazione della scala in logaritmo: lo zoom appare uniforme.
    const scale = Math.exp(Math.log(a.from.scale) + (Math.log(a.to.scale) - Math.log(a.from.scale)) * e);
    const [fx, fy] = screenToWorld(a.from, this.view.width / 2, this.view.height / 2);
    const [tx, ty] = screenToWorld(a.to, this.view.width / 2, this.view.height / 2);
    this.setCamera(centerOn(scale, fx + (tx - fx) * e, fy + (ty - fy) * e, this.view));
    if (t >= 1) this.animation = null;
  }

  // --- Input --------------------------------------------------------------

  private bindInput(canvas: HTMLCanvasElement): void {
    const local = (e: PointerEvent | WheelEvent | MouseEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    // Sulla mappa che si srotola non ci si allontana oltre un giro del mondo sullo schermo.
    const limits = () => [Math.max(this.fitScale * MIN_ZOOM, this.wrapW ? this.view.width / this.wrapW : 0), this.fitScale * MAX_ZOOM] as const;

    const onDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, local(e));
      if (this.pointers.size === 1) this.dragDistance = 0;
      this.animation = null;
    };

    const onMove = (e: PointerEvent) => {
      const pos = local(e);
      this.callbacks.onPointerMove(pos.x, pos.y);
      const prev = this.pointers.get(e.pointerId);
      if (!prev) {
        if (e.pointerType === "mouse") {
          const province = this.provinceAt(pos.x, pos.y);
          this.setHovered(province);
          this.aimSquadron(province, pos.x, pos.y);
        }
        return;
      }
      if (this.pointers.size === 1) {
        const dx = pos.x - prev.x;
        const dy = pos.y - prev.y;
        this.dragDistance += Math.hypot(dx, dy);
        if (this.dragDistance > DRAG_THRESHOLD) {
          this.setCamera(pan(this.cam, dx, dy));
          canvas.style.cursor = "grabbing";
        }
      } else if (this.pointers.size === 2) {
        // Pizzico: zoom sul punto medio e spostamento del punto medio.
        const [a, b] = [...this.pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
        const other = a === prev ? b : a;
        const oldDist = Math.hypot(prev.x - other.x, prev.y - other.y);
        const newDist = Math.hypot(pos.x - other.x, pos.y - other.y);
        const mid = { x: (pos.x + other.x) / 2, y: (pos.y + other.y) / 2 };
        const oldMid = { x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2 };
        const [min, max] = limits();
        const zoomed = zoomAt(this.cam, mid.x, mid.y, oldDist > 0 ? newDist / oldDist : 1, min, max);
        this.setCamera(pan(zoomed, mid.x - oldMid.x, mid.y - oldMid.y));
        this.dragDistance = Infinity; // un pizzico non è mai un clic
      }
      this.pointers.set(e.pointerId, pos);
    };

    const onUp = (e: PointerEvent) => {
      const wasClick = this.pointers.size === 1 && this.dragDistance <= DRAG_THRESHOLD;
      this.pointers.delete(e.pointerId);
      canvas.style.cursor = this.hovered ? "pointer" : "default";
      if (wasClick) {
        const pos = local(e);
        // Un segnalino che riunisce più unità: ci si avvicina finché si separano (non mentre si sceglie una meta).
        const crowd = this.callbacks.targeting() ? null : this.inCopies((cam) => this.gathered.find(([x, y]) => Math.hypot(x * cam.scale + cam.x - pos.x, y * cam.scale + cam.y - pos.y) < GATHERED_HIT_PX) ?? null);
        if (crowd) {
          this.animateTo(centerOn(TOKEN_ZOOM_UNIT * this.detail * COMPACT_ZOOM * 1.3, crowd[0], crowd[1], this.view));
          return;
        }
        // Squadriglie, armate e flotte stanno sopra le province: hanno la precedenza.
        const squadron = this.inCopies((cam) => this.squadronLayer.squadronAt(cam, pos.x, pos.y));
        const army = squadron ? null : this.inCopies((cam) => this.armyLayer.armyAt(cam, pos.x, pos.y));
        const fleet = squadron || army ? null : this.inCopies((cam) => this.fleetLayer.fleetAt(cam, pos.x, pos.y));
        if (squadron) this.callbacks.onSelectSquadron(squadron);
        else if (fleet) this.callbacks.onSelectFleet(fleet);
        else if (army) this.callbacks.onSelectArmy(army);
        else this.callbacks.onSelect(this.provinceAt(pos.x, pos.y), this.lngLatOf(screenToWorld(this.cam, pos.x, pos.y)));
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      this.animation = null;
      const pos = local(e);
      // Le rotelle "a righe" (deltaMode 1) hanno valori molto più piccoli dei trackpad. Ogni evento si limita a
      // `WHEEL_MAX_DELTA`, così una rotella veloce o un mouse con valori enormi non fanno salti.
      const raw = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      const delta = Math.max(-WHEEL_MAX_DELTA, Math.min(WHEEL_MAX_DELTA, raw));
      // Il pizzico del trackpad arriva come rotella con ctrl e valori piccoli: va un po' più svelto.
      const k = e.ctrlKey ? WHEEL_PINCH_ZOOM : WHEEL_ZOOM;
      const [min, max] = limits();
      this.setCamera(zoomAt(this.cam, pos.x, pos.y, Math.exp(-delta * k), min, max));
    };

    const onDoubleClick = (e: MouseEvent) => {
      const pos = local(e);
      const [min, max] = limits();
      this.animateTo(zoomAt(this.cam, pos.x, pos.y, 2, min, max));
    };

    const onLeave = () => this.setHovered(null);

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("dblclick", onDoubleClick);
    this.cleanup.push(() => {
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("dblclick", onDoubleClick);
    });
  }

  /** Freccia di volo verso il cursore: scegliendo la base va al centro della provincia evidenziata sotto il cursore. */
  private aimSquadron(province: string | null, sx: number, sy: number): void {
    const mode = this.squadronLayer.aiming;
    if (!mode) return;
    const base = mode === "fly" && province && this.highlighted.has(province) ? this.map.provinces.get(province)?.center : undefined;
    this.squadronLayer.setAim(base ?? this.lngLatOf(screenToWorld(this.cam, sx, sy)));
  }

  private provinceAt(sx: number, sy: number): string | null {
    const [wx, wy] = screenToWorld(this.cam, sx, sy);
    return this.hit.find(this.wrapW ? nearX(wx, 0) : wx, wy)?.id ?? null;
  }

  private setHovered(id: string | null): void {
    if (id === this.hovered) return;
    this.hovered = id;
    this.app.canvas.style.cursor = id ? "pointer" : "default";
    this.drawOverlay();
    this.callbacks.onHover(id);
  }
}

/**
 * Riempie un poligono con i suoi buchi: la campagna che circonda una città ha un buco dove sta la città, e senza il taglio il
 * colore (o il velo della nebbia) si stendeva due volte sulla città, coprendola con una patina (Roma dentro il Lazio).
 */
function fillRings(g: Graphics, rings: number[][], style: FillInput): void {
  g.poly(rings[0]!).fill(style);
  for (let i = 1; i < rings.length; i++) g.poly(rings[i]!).cut();
}
