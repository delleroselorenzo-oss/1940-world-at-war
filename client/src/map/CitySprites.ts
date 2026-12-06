import { Assets, Container, Sprite, type Texture } from "pixi.js";
import type { Camera, Viewport } from "./camera.js";

// Città disegnate da vicino (data/scripts/build-cities.ts, 6/12/2026): un'immagine per città a 40 m per pixel, con la
// trasparenza, sopra il terreno a tessere (dove la stessa città è dipinta più piccola, 100 m per pixel). Compaiono sfumando
// quando lo zoom supera il dettaglio delle tessere; si scaricano solo quelle inquadrate, le altre si tolgono se sono troppe.

interface Place {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Km per pixel dello schermo (fisico) da cui le città cominciano a comparire e da cui si vedono del tutto. */
const FADE_FROM = 0.1;
const FADE_TO = 0.065;
/** Immagini tenute in memoria al massimo. */
const MAX_LOADED = 24;

export class CitySprites {
  readonly container = new Container();
  private readonly loaded = new Map<string, { sprite: Sprite; url: string; used: number }>();
  private readonly loading = new Set<string>();
  private frame = 0;
  private destroyed = false;

  private constructor(
    private readonly places: Place[],
    private readonly base: string,
  ) {
    this.container.visible = false;
  }

  /** Le città disegnate, se sono state generate; altrimenti null. */
  static async open(base: string): Promise<CitySprites | null> {
    try {
      const res = await fetch(`${base}cities/manifest.json`);
      if (!res.ok) return null;
      const manifest = (await res.json()) as { cities?: Place[] };
      return manifest.cities?.length ? new CitySprites(manifest.cities, base) : null;
    } catch {
      return null;
    }
  }

  update(cam: Camera, view: Viewport): void {
    if (this.destroyed) return;
    this.frame++;
    const kmPerPx = 1 / (cam.scale * (window.devicePixelRatio || 1));
    const t = (FADE_FROM - kmPerPx) / (FADE_FROM - FADE_TO);
    this.container.alpha = Math.max(0, Math.min(1, t));
    this.container.visible = t > 0;
    if (t <= 0) return;
    const x0 = -cam.x / cam.scale;
    const y0 = -cam.y / cam.scale;
    const x1 = x0 + view.width / cam.scale;
    const y1 = y0 + view.height / cam.scale;
    for (const p of this.places) {
      if (p.x + p.width < x0 || p.x > x1 || p.y + p.height < y0 || p.y > y1) continue;
      const tile = this.loaded.get(p.id);
      if (tile) tile.used = this.frame;
      else void this.load(p);
    }
    this.evict();
  }

  destroy(): void {
    this.destroyed = true;
    for (const t of this.loaded.values()) void Assets.unload(t.url);
    this.loaded.clear();
    this.container.destroy({ children: true });
  }

  private async load(p: Place): Promise<void> {
    if (this.loading.has(p.id)) return;
    this.loading.add(p.id);
    const url = `${this.base}cities/${p.id}.avif`;
    try {
      const texture = await Assets.load<Texture>(url);
      if (this.destroyed) return;
      const sprite = new Sprite(texture);
      sprite.position.set(p.x, p.y);
      sprite.width = p.width;
      sprite.height = p.height;
      this.container.addChild(sprite);
      this.loaded.set(p.id, { sprite, url, used: this.frame });
      this.evict();
    } catch {
      // Immagine mancante: resta la città dipinta nelle tessere.
    } finally {
      this.loading.delete(p.id);
    }
  }

  private evict(): void {
    if (this.loaded.size <= MAX_LOADED) return;
    const old = [...this.loaded.entries()].sort((a, b) => a[1].used - b[1].used);
    for (const [id, t] of old.slice(0, this.loaded.size - MAX_LOADED)) {
      if (t.used === this.frame) break;
      t.sprite.destroy();
      void Assets.unload(t.url);
      this.loaded.delete(id);
    }
  }
}
