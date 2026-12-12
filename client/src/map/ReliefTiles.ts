import { Assets, Container, Sprite, type Texture } from "pixi.js";
import type { Camera, Viewport } from "./camera.js";

// Terreno dipinto a tessere (data/scripts/build-terrain-tiles.ts), come le mappe online: il livello più largo
// (1,6 km per pixel) si carica tutto all'inizio e resta sotto; sopra, del livello adatto allo zoom, solo le tessere
// inquadrate. Le tessere fini che escono dallo schermo si scaricano quando sono troppe. Ogni mappa ha la sua cartella
// (`terrain` l'Europa, `terrain-world-1939` il mondo); sulla mappa che si srotola si guardano tutte le copie in vista.

interface Manifest {
  /** Angolo in alto a sinistra della tessera (0, 0), in km proiettati. */
  x: number;
  y: number;
  tilePx: number;
  /** Estensione dei file delle tessere (AVIF; i manifest vecchi non l'avevano ed erano JPG). */
  format?: string;
  /** Dal più fine al più largo: km per pixel e tessere presenti ("i_j"; quelle di solo mare non ci sono). */
  levels: { km: number; tiles: string[] }[];
}

/** Tessere fini (non del livello più largo) tenute in memoria al massimo: ognuna 1 MB sulla scheda video. */
const MAX_FINE_TILES = 120;
/** Si sceglie il livello più largo i cui pixel non superano questi pixel dello schermo. */
const SHARPNESS = 1;

interface Loaded {
  sprite: Sprite;
  url: string;
  level: number;
  used: number;
}

export class ReliefTiles {
  readonly container = new Container();
  private readonly sets: Set<string>[];
  private readonly layers: Container[];
  private readonly loaded = new Map<string, Loaded>();
  private readonly loading = new Set<string>();
  private frame = 0;
  private destroyed = false;

  private constructor(
    private readonly manifest: Manifest,
    /** Indirizzo della cartella delle tessere, con la barra finale. */
    private readonly base: string,
  ) {
    this.sets = manifest.levels.map((l) => new Set(l.tiles));
    this.layers = manifest.levels.map(() => new Container());
    // Il più largo in fondo, il più fine sopra.
    for (let l = this.layers.length - 1; l >= 0; l--) this.container.addChild(this.layers[l]!);
    const top = manifest.levels.length - 1;
    for (const key of manifest.levels[top]!.tiles) void this.load(top, key);
  }

  /** Le tessere, se sono state generate; altrimenti null (si usa la mappa base del rilievo). */
  static async open(folder: string): Promise<ReliefTiles | null> {
    try {
      const res = await fetch(`${folder}manifest.json`);
      if (!res.ok) return null;
      const manifest = (await res.json()) as Manifest;
      return manifest.levels?.length ? new ReliefTiles(manifest, folder) : null;
    } catch {
      return null;
    }
  }

  /** `cams`: la camera di ogni copia del mondo in vista (una sola se la mappa non si srotola). */
  update(cams: readonly Camera[], view: Viewport): void {
    const cam = cams[0];
    if (this.destroyed || !cam) return;
    this.frame++;
    const { levels } = this.manifest;
    const top = levels.length - 1;
    const kmPerPx = (1 / (cam.scale * (window.devicePixelRatio || 1))) * SHARPNESS;
    let level = 0;
    for (let l = 0; l <= top; l++) if (levels[l]!.km <= kmPerPx) level = l;
    if (level < top) {
      const tileKm = levels[level]!.km * this.manifest.tilePx;
      // Dal centro verso i bordi: si vede prima quello che si guarda.
      const wanted: [number, string][] = [];
      for (const c of cams) {
        const x0 = -c.x / c.scale;
        const y0 = -c.y / c.scale;
        const i0 = Math.floor((x0 - this.manifest.x) / tileKm);
        const j0 = Math.floor((y0 - this.manifest.y) / tileKm);
        const i1 = Math.floor((x0 + view.width / c.scale - this.manifest.x) / tileKm);
        const j1 = Math.floor((y0 + view.height / c.scale - this.manifest.y) / tileKm);
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const key = `${i}_${j}`;
            if (this.sets[level]!.has(key)) wanted.push([Math.hypot(i - (i0 + i1) / 2, j - (j0 + j1) / 2), key]);
          }
      }
      wanted.sort((a, b) => a[0] - b[0]);
      for (const [, key] of wanted) {
        const tile = this.loaded.get(`${level}/${key}`);
        if (tile) tile.used = this.frame;
        else void this.load(level, key);
      }
    }
    this.evict();
  }

  destroy(): void {
    this.destroyed = true;
    for (const t of this.loaded.values()) void Assets.unload(t.url);
    this.loaded.clear();
    this.container.destroy({ children: true });
  }

  private async load(level: number, key: string): Promise<void> {
    const id = `${level}/${key}`;
    if (this.loading.has(id)) return;
    this.loading.add(id);
    const url = `${this.base}${id}.${this.manifest.format ?? "jpg"}`;
    try {
      const texture = await Assets.load<Texture>(url);
      if (this.destroyed) return;
      const [i, j] = key.split("_").map(Number) as [number, number];
      const tileKm = this.manifest.levels[level]!.km * this.manifest.tilePx;
      const sprite = new Sprite(texture);
      sprite.position.set(this.manifest.x + i * tileKm, this.manifest.y + j * tileKm);
      sprite.width = tileKm;
      sprite.height = tileKm;
      this.layers[level]!.addChild(sprite);
      this.loaded.set(id, { sprite, url, level, used: this.frame });
      this.evict();
    } catch {
      // Tessera mancante: resta visibile il livello sotto.
    } finally {
      this.loading.delete(id);
    }
  }

  /** Scarica le tessere fini usate meno di recente, finché sono più di MAX_FINE_TILES. */
  private evict(): void {
    const top = this.manifest.levels.length - 1;
    const fine = [...this.loaded.entries()].filter(([, t]) => t.level < top);
    if (fine.length <= MAX_FINE_TILES) return;
    fine.sort((a, b) => a[1].used - b[1].used);
    for (const [id, t] of fine.slice(0, fine.length - MAX_FINE_TILES)) {
      if (t.used === this.frame) break;
      t.sprite.destroy();
      void Assets.unload(t.url);
      this.loaded.delete(id);
    }
  }
}
