import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePng } from "./png.js";

const RAW = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "raw");

/** Altitudine dalle tessere "terrarium" di uno zoom, scaricate la prima volta in data/raw/elevation/<zoom>/; le ultime usate restano in memoria. */
export class Dem {
  private readonly n: number;
  private readonly cache = new Map<number, Float32Array>();
  constructor(
    private readonly zoom: number,
    private readonly limit: number,
  ) {
    this.n = 2 ** zoom;
  }

  private gx(lng: number) {
    return ((lng + 180) / 360) * this.n * 256;
  }

  private gy(lat: number) {
    return ((1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2) * this.n * 256;
  }

  tileOf(lng: number, lat: number): number {
    return Math.floor(this.gx(lng) / 256) * 100000 + Math.floor(this.gy(lat) / 256);
  }

  async ensure(keys: Set<number>): Promise<void> {
    const missing = [...keys].filter((k) => !this.cache.has(k));
    for (const k of keys) {
      const t = this.cache.get(k);
      if (t) {
        this.cache.delete(k);
        this.cache.set(k, t);
      }
    }
    let next = 0;
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        while (next < missing.length) {
          const key = missing[next++]!;
          this.cache.set(key, await this.load(Math.floor(key / 100000), key % 100000));
        }
      }),
    );
    for (const k of this.cache.keys()) {
      if (this.cache.size <= Math.max(this.limit, keys.size)) break;
      if (!keys.has(k)) this.cache.delete(k);
    }
  }

  private async load(tx: number, ty: number): Promise<Float32Array> {
    const file = join(RAW, "elevation", String(this.zoom), `${tx}-${ty}.png`);
    if (!existsSync(file)) {
      const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${this.zoom}/${tx}/${ty}.png`;
      for (let attempt = 1; ; attempt++) {
        try {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`${res.status} scaricando ${url}`);
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, new Uint8Array(await res.arrayBuffer()));
          break;
        } catch (err) {
          if (attempt >= 4) throw err;
          await new Promise((r) => setTimeout(r, 1000 * attempt));
        }
      }
    }
    const img = decodePng(readFileSync(file));
    const out = new Float32Array(256 * 256);
    for (let i = 0; i < out.length; i++) {
      const o = i * img.channels;
      out[i] = img.data[o]! * 256 + img.data[o + 1]! + img.data[o + 2]! / 256 - 32768;
    }
    return out;
  }

  private value(x: number, y: number): number {
    const t = this.cache.get(Math.floor(x / 256) * 100000 + Math.floor(y / 256));
    if (!t) return 0;
    return t[(y & 255) * 256 + (x & 255)]!;
  }

  at(lng: number, lat: number): number {
    const x = this.gx(lng) - 0.5;
    const y = this.gy(lat) - 0.5;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const a = this.value(ix, iy) + (this.value(ix + 1, iy) - this.value(ix, iy)) * fx;
    const b = this.value(ix, iy + 1) + (this.value(ix + 1, iy + 1) - this.value(ix, iy + 1)) * fx;
    return a + (b - a) * fy;
  }
}
