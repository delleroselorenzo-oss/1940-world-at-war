import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { MapData } from "@waw/shared";
import { fbm, hash2 } from "./noise.js";
import { decodePng } from "./png.js";
import { mix, smoothstep, type RGB } from "./terrainPaint.js";

// Città della mappa del mondo (12/12/2026): modulari, come le montagne. Le piante disegnate per l'Europa (build-cities.ts,
// copie in data/raw/cities) fanno da libreria: ogni città del mondo ne prende una della sua famiglia di tetti, ingrandita
// (isolati di qualche km, come in un plastico) e ritagliata dentro la provincia, con un bordo irregolare che sfuma nella
// campagna. Le province con la città si riconoscono così dal terreno stesso, anche da lontano.

type Family = "med" | "north" | "east";

/** Quanto è ingrandita la pianta europea. */
const ENLARGE = 6.5;
/** I tetti da lontano si impastano in un bruno scuro: si schiariscono, e i contrasti si allargano. */
const LIGHTEN = 1.22;
const CONTRAST = 1.35;
const MID = 118;
/** Km per pixel delle piante (build-cities.ts). */
const PLAN_KM = 0.04;
/** Raggio dell'abitato in km sulla mappa: minimo, massimo. */
const MIN_R = 20;
const MAX_R = 62;

interface Plan {
  width: number;
  height: number;
  data: Uint8Array;
}

/** Pianta della libreria, con il raggio (km veri) in cui è tutta costruita: il mare ne taglia alcune. */
export interface LibraryPlan {
  id: string;
  full: number;
}

export interface WorldCity {
  id: string;
  /** Numero della provincia nella griglia fine (da 2 in su). */
  value: number;
  x: number;
  y: number;
  r: number;
  plan: string;
  seed: number;
}

/** Famiglia di tetti: coppi nel Mediterraneo, America latina, Africa e Medio Oriente; legno e lamiera a est; ardesia al nord. */
function familyOf([lng, lat]: [number, number]): Family {
  if (lng > -30 && lng < 65) return lat < 46 ? "med" : lng > 21 ? "east" : "north";
  if (lng <= -30) return lat > 31 ? "north" : "med";
  if (lat < -10) return "north"; // Australia e Nuova Zelanda
  return lat > 48 || (lng > 95 && lat > 18) ? "east" : "med";
}

/** Piante della libreria, per famiglia. Le legge una volta il principale e passa solo i nomi ai worker. */
export function planLibrary(raw: string, europe: MapData): Record<Family, LibraryPlan[]> {
  const out: Record<Family, LibraryPlan[]> = { med: [], north: [], east: [] };
  for (const p of europe.provinces) {
    const file = join(raw, "cities", `${p.id}.png`);
    if (!existsSync(file)) continue;
    const img = decodePng(readFileSync(file));
    let full = 0;
    for (let r = 1; r <= 14; r += 0.5) {
      let on = 0;
      for (let a = 0; a < 64; a++) {
        const x = Math.round(img.width / 2 + (Math.cos((a * Math.PI) / 32) * r) / PLAN_KM);
        const y = Math.round(img.height / 2 + (Math.sin((a * Math.PI) / 32) * r) / PLAN_KM);
        if (x >= 0 && y >= 0 && x < img.width && y < img.height && img.data[(y * img.width + x) * 4 + 3]! > 100) on++;
      }
      if (on < 58) break;
      full = r;
    }
    const [lng, lat] = p.center;
    out[lat < 46.5 ? "med" : lng > 21 ? "east" : "north"].push({ id: p.id, full });
  }
  return out;
}

export function placeCities(map: MapData, library: Record<Family, LibraryPlan[]>, project: (p: [number, number]) => [number, number], areaKm2: (id: string) => number, landBorder: (id: string) => [number, number][], inside: (id: string, x: number, y: number) => boolean): WorldCity[] {
  const out: WorldCity[] = [];
  map.provinces.forEach((p, i) => {
    if (p.type !== "urban" && !p.isCapital) return;
    const [x, y] = project(p.center);
    // Più grande con gli abitanti, ma mai più di una buona parte della provincia (superficie come si vede sulla mappa).
    const people = 24 + 15 * Math.sqrt(p.population / 1000);
    const room = 0.66 * Math.sqrt(areaKm2(p.id) / Math.PI);
    const wanted = Math.max(MIN_R, Math.min(MAX_R, people, Math.max(MIN_R, room)));
    // Vicino a un confine di terra la città si sposta verso l'interno (il centro, dove passano le strade, resta dentro
    // l'abitato), così non viene tagliata dritta; se non basta si rimpicciolisce. Sulla costa invece tocca il mare.
    const line = landBorder(p.id);
    const free = (cx: number, cy: number) => line.reduce((m, q) => Math.min(m, Math.hypot(q[0] - cx, q[1] - cy)), Infinity);
    let best = { x, y, d: free(x, y) };
    for (let k = 1; k <= 6 && best.d < wanted * 1.12; k++)
      for (let a = 0; a < 16; a++) {
        const cx = x + Math.cos((a * Math.PI) / 8) * wanted * 0.13 * k;
        const cy = y + Math.sin((a * Math.PI) / 8) * wanted * 0.13 * k;
        const d = free(cx, cy);
        // Dentro la sua provincia: dall'altra parte del confine verrebbe ritagliata via.
        if (d > best.d && inside(p.id, cx, cy)) best = { x: cx, y: cy, d };
      }
    const r = Math.max(13, Math.min(wanted, best.d / 1.12));
    // Una pianta intera fin dove serve; se nella famiglia sono poche, le più intere.
    const family = [...library[familyOf(p.center)]].sort((a, b) => b.full - a.full || (a.id < b.id ? -1 : 1));
    const enough = family.filter((q) => q.full >= (r * 1.08) / ENLARGE);
    const plans = enough.length >= 3 ? enough : family.slice(0, 3);
    out.push({ id: p.id, value: i + 2, x: best.x, y: best.y, r, plan: plans[Math.floor(hash2(i, 3, 401) * plans.length)]!.id, seed: 500 + i });
  });
  return out;
}

export function cityPainter(raw: string) {
  const cache = new Map<string, Plan>();
  const plan = (id: string): Plan => {
    let img = cache.get(id);
    if (!img) {
      img = decodePng(readFileSync(join(raw, "cities", `${id}.png`)));
      cache.set(id, img);
      if (cache.size > 14) cache.delete(cache.keys().next().value!);
    }
    return img;
  };
  /** Colore `p` del terreno nel punto (X, Y), dentro la provincia `value`, con la città sopra se c'è. `slope` = pendenza vera. */
  return (p: RGB, city: WorldCity, X: number, Y: number, pixelKm: number, shade: number, slope: number): RGB => {
    const dx = X - city.x;
    const dy = Y - city.y;
    const d = Math.hypot(dx, dy);
    if (d > city.r * 1.35) return p;
    // Bordo a frange: quartieri che escono lungo le strade, e qualche sobborgo staccato.
    const edge = city.r * (1 + 0.3 * fbm(X / 17, Y / 17, 3, 0, city.seed));
    const inside = 1 - smoothstep(0.82, 1.02, d / edge);
    const suburb = smoothstep(0.1, 0.3, fbm(X / 5, Y / 5, 2, 0, city.seed + 7)) * (1 - smoothstep(0.95, 1.3, d / edge));
    const a0 = Math.max(inside, suburb * 0.9) * (1 - smoothstep(0.16, 0.34, slope));
    if (a0 <= 0.01) return p;
    const img = plan(city.plan);
    const c: RGB = [0, 0, 0];
    let alpha = 0;
    const s = 1 / (PLAN_KM * ENLARGE);
    const o = pixelKm / 3;
    for (const oy of [-o, 0, o])
      for (const ox of [-o, 0, o]) {
        const u = Math.floor(img.width / 2 + (dx + ox) * s);
        const v = Math.floor(img.height / 2 + (dy + oy) * s);
        if (u < 0 || v < 0 || u >= img.width || v >= img.height) continue;
        const k = (v * img.width + u) * 4;
        const a = img.data[k + 3]! / 255;
        c[0] += img.data[k]! * a;
        c[1] += img.data[k + 1]! * a;
        c[2] += img.data[k + 2]! * a;
        alpha += a;
      }
    if (alpha <= 0) return p;
    const k = 1 / alpha;
    const light = Math.pow(shade, 0.6);
    const tone = (v: number) => Math.max(0, Math.min(255, (MID + (v * k * LIGHTEN - MID) * CONTRAST) * light));
    return mix(p, [tone(c[0]), tone(c[1]), tone(c[2])], (alpha / 9) * a0);
  };
}
