// Città disegnate (6/12/2026, prova): per ogni provincia urbana o capitale una pianta generata al computer e dipinta come un
// plastico visto dall'alto, a 40 m per pixel (due volte e mezzo il dettaglio del terreno). Scala esagerata come in un
// plastico (e nel gioco di riferimento): case di 200–300 m, isolati di 0,7–2 km, vie di 100 m, così da vicino si leggono:
//  - isolati irregolari da celle di Voronoi, piccoli nel centro storico e sempre più grandi verso fuori; vie fra gli isolati;
//  - ogni isolato diviso in case a schiera lungo le vie; i pezzi interni sono cortili con alberi; qualche piazza e parco;
//  - in periferia case sparse tra gli orti; niente case in mare né sui pendii ripidi;
//  - tetti a due falde (la falda verso nord-ovest più chiara), facciata visibile sul lato sud, ombra portata verso sud-est,
//    più alte nel centro; qualche cupola nelle città mediterranee e dell'est;
//  - tetti per regione: coppi mediterranei, ardesia e mattone del nord, legno e lamiera dell'est.
// Disegno in SVG e poi immagine con sharp. Tutto ripetibile: niente Math.random.
//
// Scrive client/public/cities/<id>.avif (con la trasparenza, per il gioco: CitySprites.ts) e manifest.json, e una copia PNG
// in data/raw/cities/ per build-terrain-tiles.ts, che dipinge la stessa città rimpicciolita nelle tessere del terreno.
// Opzioni: --only id1,id2 (solo quelle province)   --out cartella   --preview (anche l'anteprima sopra il terreno)

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";
import sharp from "sharp";
import { mapProject, mapUnproject, TERRAIN_RULES, type MapData, type Province } from "@waw/shared";
import { Dem } from "./lib/dem.js";
import { fbm, hash2 } from "./lib/noise.js";
import { area, centroid, clipToward, hull, inset, inside, longestEdgeDir, split, type Pt } from "./lib/polygon.js";
import { Raster } from "./lib/raster.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MAP = join(ROOT, "maps", "europe-1933");
/** Copie PNG delle città per le tessere del terreno. */
export const CITY_CACHE = join(ROOT, "raw", "cities");
/** Qualità AVIF delle immagini delle città. */
const AVIF_QUALITY = 62;
/** Mezza larghezza delle vie principali, in km. */
const AVENUE_HW = 0.09;

/** Km per pixel dell'immagine della città. */
const PX = 0.04;

type RGB = [number, number, number];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const css = (c: RGB, k = 1) => `rgb(${c.map((v) => Math.max(0, Math.min(255, Math.round(v * k)))).join(",")})`;

const PALETTES = {
  med: { roofs: ["#a8634f", "#9a5a4a", "#b06e58", "#8f5444", "#a26a5c", "#b7785f", "#9d6656"], facade: "#d2bf9e", ground: "#8a7e6c", dome: "#a8a59b" },
  north: { roofs: ["#5b5f66", "#666a70", "#4f545b", "#7c4638", "#8a5140", "#6d6560", "#58524f"], facade: "#c5bdaf", ground: "#7c786f", dome: "#6f8f80" },
  east: { roofs: ["#7a6650", "#86745d", "#6a5d4d", "#7f5a42", "#6c8576", "#8f7357", "#74695b"], facade: "#cbbda3", ground: "#827869", dome: "#7d9c8a" },
} as const;
type Region = keyof typeof PALETTES;

/** Raggio dell'abitato (km) dalla popolazione della provincia (migliaia): la città riempie quasi la sua provincia. */
export function townRadius(population: number): number {
  return Math.min(28, 1.3 * (TERRAIN_RULES.cityRadiusKm + 4 * Math.sqrt(population / 1000)));
}

function regionOf([lng, lat]: [number, number]): Region {
  if (lat < 46.5) return "med";
  return lng > 21 ? "east" : "north";
}

interface Cell {
  site: Pt;
  poly: Pt[];
}

async function main() {
  const args = process.argv.slice(2);
  const only = args.includes("--only") ? new Set(args[args.indexOf("--only") + 1]!.split(",")) : null;
  const out = args.includes("--out") ? args[args.indexOf("--out") + 1]! : join(ROOT, "..", "client", "public", "cities");
  const preview = args.includes("--preview");
  const data = JSON.parse(readFileSync(join(MAP, "map.json"), "utf8")) as MapData;
  const shapes = JSON.parse(readFileSync(join(MAP, "provinces.geojson"), "utf8")) as FeatureCollection<Polygon | MultiPolygon, { id: string }>;
  const dem = new Dem(10, 400);
  mkdirSync(out, { recursive: true });
  mkdirSync(CITY_CACHE, { recursive: true });
  const manifestFile = join(out, "manifest.json");
  type Place = { id: string; x: number; y: number; width: number; height: number };
  const places = new Map<string, Place>(
    only && existsSync(manifestFile) ? (JSON.parse(readFileSync(manifestFile, "utf8")) as { cities: Place[] }).cities.map((c) => [c.id, c]) : [],
  );
  const towns = data.provinces.filter((p) => (p.type === "urban" || p.isCapital) && (!only || only.has(p.id)));
  console.log(`· ${towns.length} città`);
  for (const p of towns) {
    const started = Date.now();
    const result = await drawCity(p, shapes, dem);
    writeFileSync(join(CITY_CACHE, `${p.id}.png`), result.png);
    await sharp(result.png).avif({ quality: AVIF_QUALITY, effort: 4 }).toFile(join(out, `${p.id}.avif`));
    places.set(p.id, { id: p.id, ...result.place });
    console.log(`  ${p.name}: ${result.buildings} edifici, ${result.size} px, ${((Date.now() - started) / 1000).toFixed(1)} s`);
    if (preview) await previewOver(p, result, join(out, `${p.id}.preview.jpg`));
  }
  writeFileSync(manifestFile, JSON.stringify({ pixelKm: PX, cities: [...places.values()].sort((a, b) => a.id.localeCompare(b.id)) }) + "\n");
}

async function drawCity(p: Province, shapes: FeatureCollection<Polygon | MultiPolygon, { id: string }>, dem: Dem) {
  const R = townRadius(p.population);
  const [cx, cy] = mapProject(p.center);
  const half = R * 1.15;
  const size = Math.ceil((2 * half) / PX);
  const region = regionOf(p.center);
  const pal = PALETTES[region];
  const seed = hashString(p.id);
  const rnd = (a: number, b: number) => hash2(a, b, seed);

  // Terra (province) e altitudine intorno alla città.
  const corners = [mapUnproject([cx - half, cy - half]), mapUnproject([cx + half, cy + half]), mapUnproject([cx - half, cy + half]), mapUnproject([cx + half, cy - half])];
  const bbox: [number, number, number, number] = [
    Math.min(...corners.map((c) => c[0])) - 0.02,
    Math.min(...corners.map((c) => c[1])) - 0.02,
    Math.max(...corners.map((c) => c[0])) + 0.02,
    Math.max(...corners.map((c) => c[1])) + 0.02,
  ];
  const land = new Raster(bbox, 0.001);
  for (const f of shapes.features) land.fill(f.geometry, 1);
  const lngLat = (q: Pt) => mapUnproject([cx + q[0], cy + q[1]]);
  const isLand = (q: Pt) => {
    const [lng, lat] = lngLat(q);
    return land.valueAt(lng, lat) === 1;
  };
  const need = new Set<number>();
  for (let y = -half; y <= half; y += 1) for (let x = -half; x <= half; x += 1) need.add(dem.tileOf(...lngLat([x, y])));
  await dem.ensure(need);
  const height = (q: Pt) => Math.max(0, dem.at(...lngLat(q)));
  const slope = (q: Pt) => {
    const d = 0.12;
    return Math.hypot(height([q[0] + d, q[1]]) - height([q[0] - d, q[1]]), height([q[0], q[1] + d]) - height([q[0], q[1] - d])) / (2 * d * 1000);
  };
  // Distanza "deformata" dal centro, in frazioni del raggio: il contorno dell'abitato non è un cerchio.
  const reach = (q: Pt) => Math.hypot(q[0], q[1]) / R + 0.22 * fbm((cx + q[0]) / 4, (cy + q[1]) / 4, 2, 0, 500);

  // Vie principali: 5–8 strade un po' curve che escono dal centro; ci passano in mezzo agli isolati e la periferia ci cresce lungo.
  const avenueCount = 5 + Math.floor(rnd(9, 9) * 4);
  const avenues: Pt[][] = [];
  for (let k = 0; k < avenueCount; k++) {
    const a0 = (k / avenueCount) * Math.PI * 2 + (rnd(k, 30) - 0.5) * 0.6;
    const line: Pt[] = [];
    for (let d = 0.3; d <= 1.25 * R; d += 0.4) {
      const a = a0 + 0.35 * fbm(d / 6, k * 3.1, 2, 0, 520);
      line.push([Math.cos(a) * d, Math.sin(a) * d]);
    }
    avenues.push(line);
  }
  const avenueDist = (q: Pt) => {
    let best = Infinity;
    for (const line of avenues)
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1]!, line[i]!];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy)));
        best = Math.min(best, Math.hypot(q[0] - a[0] - dx * t, q[1] - a[1] - dy * t));
      }
    return best;
  };

  // 1. Punti degli isolati: fitti nel centro (circa 700 m), radi fuori (circa 2 km).
  const spacing = (q: Pt) => 0.7 + 1.4 * Math.min(1, Math.max(0, reach(q))) ** 1.4;
  const sites: Pt[] = [];
  const gridKm = 0.6;
  const grid = new Map<string, Pt[]>();
  const key = (x: number, y: number) => `${Math.floor(x / gridKm)},${Math.floor(y / gridKm)}`;
  for (let t = 0; t < 30000; t++) {
    const q: Pt = [(rnd(t, 1) * 2 - 1) * half, (rnd(t, 2) * 2 - 1) * half];
    const s = spacing(q);
    const reachCells = Math.ceil(s / gridKm);
    const gx = Math.floor(q[0] / gridKm);
    const gy = Math.floor(q[1] / gridKm);
    let ok = true;
    for (let j = gy - reachCells; j <= gy + reachCells && ok; j++)
      for (let i = gx - reachCells; i <= gx + reachCells && ok; i++)
        for (const o of grid.get(`${i},${j}`) ?? []) if (Math.hypot(o[0] - q[0], o[1] - q[1]) < s) ok = false;
    if (!ok) continue;
    sites.push(q);
    const k = key(q[0], q[1]);
    grid.set(k, [...(grid.get(k) ?? []), q]);
  }

  // 2. Celle di Voronoi (taglio del quadrato con i semipiani dei vicini).
  const cells: Cell[] = [];
  for (const site of sites) {
    let poly: Pt[] = [
      [site[0] - 5, site[1] - 5],
      [site[0] + 5, site[1] - 5],
      [site[0] + 5, site[1] + 5],
      [site[0] - 5, site[1] + 5],
    ];
    const r = Math.ceil((spacing(site) * 3) / gridKm);
    const gx = Math.floor(site[0] / gridKm);
    const gy = Math.floor(site[1] / gridKm);
    for (let j = gy - r; j <= gy + r; j++)
      for (let i = gx - r; i <= gx + r; i++)
        for (const o of grid.get(`${i},${j}`) ?? []) if (o !== site) poly = clipToward(poly, site, o);
    if (poly.length >= 3) cells.push({ site, poly });
  }

  // 3. Isolati → case, cortili, piazze, parchi.
  interface Building {
    poly: Pt[];
    h: number;
    roof: RGB;
  }
  const buildings: Building[] = [];
  const greens: Pt[][] = [];
  const grounds: { poly: Pt[]; alpha: number }[] = [];
  let n = 0;
  for (const cell of cells) {
    n++;
    const c = centroid(cell.poly);
    const dd = reach(c);
    if (dd > 1.05 || !isLand(c) || slope(c) > 0.3) continue;
    const density = 1 - smoothstep(0.35, 0.95, dd);
    const r = rnd(n, 3);
    if (r > density + 0.08) continue;
    const kind = rnd(n, 4);
    const street = 0.05 + 0.04 * Math.min(1, dd);
    const block = inset(cell.poly, street);
    if (!block) continue;
    // Selciato delle vie: pieno nel centro, sparisce verso la periferia.
    if (dd < 0.55) grounds.push({ poly: cell.poly, alpha: 0.85 * (1 - smoothstep(0.2, 0.55, dd)) });
    if (dd < 0.55 && kind < 0.035) continue; // piazza: solo il selciato
    if (kind < 0.08) {
      greens.push(block); // parco
      continue;
    }
    const roofsBase = pal.roofs.map(hex);
    const pickRoof = (m: number) => roofsBase[Math.floor(rnd(n * 31 + m, 5) * roofsBase.length)]!;
    const floors = (m: number) => (1 + 3.2 * density) * (0.75 + 0.5 * rnd(n * 17 + m, 6));
    if (dd > 0.62) {
      // Periferia: case staccate lungo le vie principali (e poche altre sparse), il resto orti.
      const alongRoad = avenueDist(c) < 1;
      if (!alongRoad && rnd(n, 15) > 0.2) continue;
      const houses = 1 + Math.floor(rnd(n, 7) * (alongRoad ? 4 : 2));
      const [bx, by] = centroid(block);
      for (let m = 0; m < houses; m++) {
        const hx = bx + (rnd(n * 7 + m, 8) - 0.5) * 0.8;
        const hy = by + (rnd(n * 7 + m, 9) - 0.5) * 0.8;
        const w = 0.14 + 0.08 * rnd(n * 7 + m, 10);
        const l = w * (1.2 + 0.8 * rnd(n * 7 + m, 11));
        const a = rnd(n, 12) * Math.PI;
        const poly = rect([hx, hy], l, w, a);
        if (poly.every((q) => inside(block, q)) && isLand([hx, hy]) && avenueDist([hx, hy]) > AVENUE_HW + 0.1) buildings.push({ poly, h: floors(m), roof: pickRoof(m) });
      }
      continue;
    }
    // Centro e quartieri: case a schiera lungo le vie, cortili dentro.
    const target = 0.05 + 0.06 * Math.min(1, dd);
    const stack: { poly: Pt[]; edges: boolean[]; depth: number }[] = [{ poly: block, edges: block.map(() => true), depth: 0 }];
    let m = 0;
    while (stack.length) {
      const piece = stack.pop()!;
      const a = Math.abs(area(piece.poly));
      if (a > target && piece.depth < 9) {
        const dir = longestEdgeDir(piece.poly);
        const cut: Pt = [-dir[1], dir[0]];
        const at = centroid(piece.poly);
        const shift = (rnd(n * 101 + m++, 13) - 0.5) * 0.3 * Math.sqrt(a);
        const p0: Pt = [at[0] + dir[0] * shift, at[1] + dir[1] * shift];
        const [pa, ea, pb, eb] = split(piece.poly, piece.edges, p0, cut);
        if (pa.length >= 3 && pb.length >= 3 && Math.abs(area(pa)) > 1e-5 && Math.abs(area(pb)) > 1e-5) {
          stack.push({ poly: pa, edges: ea, depth: piece.depth + 1 }, { poly: pb, edges: eb, depth: piece.depth + 1 });
          continue;
        }
      }
      // Un pezzo che non tocca la via è un cortile (uno su tre), altrimenti un palazzo interno.
      if (!piece.edges.some(Boolean) && rnd(n * 53 + m, 14) < 0.35) {
        greens.push(piece.poly);
        continue;
      }
      const b = inset(piece.poly, 0.012) ?? piece.poly;
      // Niente case sulle vie principali.
      if (avenueDist(centroid(b)) < AVENUE_HW + 0.45 * Math.sqrt(Math.abs(area(b)))) continue;
      buildings.push({ poly: b, h: floors(m++), roof: pickRoof(m) });
    }
  }

  // 4. Cupole: sugli edifici più grandi del centro (non al nord).
  const domes: { at: Pt; r: number }[] = [];
  if (region !== "north") {
    const central = buildings.filter((b) => reach(centroid(b.poly)) < 0.4).sort((a, b) => Math.abs(area(b.poly)) - Math.abs(area(a.poly)));
    for (const b of central.slice(0, Math.min(6, Math.round(R / 3)))) domes.push({ at: centroid(b.poly), r: Math.max(0.14, Math.sqrt(Math.abs(area(b.poly))) * 0.5) });
  }

  // 5. Disegno.
  const toPx = (q: Pt): string => `${((q[0] + half) / PX).toFixed(1)},${((q[1] + half) / PX).toFixed(1)}`;
  const path = (poly: Pt[]) => `M${poly.map(toPx).join("L")}Z`;
  const ground = hex(pal.ground);
  const facade = hex(pal.facade);
  const parts: string[] = [];
  parts.push(`<g>${grounds.map((g) => `<path d="${path(g.poly)}" fill="${css(ground)}" fill-opacity="${g.alpha.toFixed(2)}"/>`).join("")}</g>`);
  // Vie principali: selciato pieno in città, che sfuma in periferia.
  for (const line of avenues)
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1]!, line[i]!];
      const alpha = 0.85 * (1 - smoothstep(0.55, 1.2, Math.hypot(b[0], b[1]) / R));
      if (alpha <= 0.02) continue;
      parts.push(`<line x1="${toPx(a).split(",")[0]}" y1="${toPx(a).split(",")[1]}" x2="${toPx(b).split(",")[0]}" y2="${toPx(b).split(",")[1]}" stroke="${css(ground, 1.05)}" stroke-opacity="${alpha.toFixed(2)}" stroke-width="${((2 * AVENUE_HW) / PX).toFixed(1)}" stroke-linecap="round"/>`);
    }
  parts.push(`<g fill="#5f6f3e">${greens.map((g) => `<path d="${path(g)}" fill-opacity="0.55"/>`).join("")}</g>`);
  // Alberi nei cortili e nei parchi.
  const trees: string[] = [];
  const treeShadows: string[] = [];
  let t = 0;
  for (const g of greens) {
    const a = Math.abs(area(g));
    const count = Math.min(40, Math.floor(a / 0.012));
    const [gx, gy] = centroid(g);
    const s = Math.sqrt(a);
    for (let k = 0; k < count; k++) {
      const q: Pt = [gx + (rnd(t, 20) - 0.5) * s * 1.4, gy + (rnd(t, 21) - 0.5) * s * 1.4];
      t++;
      if (!inside(g, q)) continue;
      const rr = (0.05 + 0.04 * rnd(t, 22)) / PX;
      const [px, py] = [(q[0] + half) / PX, (q[1] + half) / PX];
      treeShadows.push(`<circle cx="${(px + rr * 0.5).toFixed(1)}" cy="${(py + rr * 0.6).toFixed(1)}" r="${rr.toFixed(1)}"/>`);
      const green = rnd(t, 23) < 0.5 ? "#3f5a35" : "#4b6a3b";
      trees.push(`<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${rr.toFixed(1)}" fill="${green}"/><circle cx="${(px - rr * 0.3).toFixed(1)}" cy="${(py - rr * 0.3).toFixed(1)}" r="${(rr * 0.5).toFixed(1)}" fill="#6d8a55" fill-opacity="0.6"/>`);
    }
  }
  parts.push(`<g fill="#000" fill-opacity="0.3">${treeShadows.join("")}</g>`);
  // Ombre portate verso sud-est, poi facciate sul lato sud, poi tetti.
  const shadowDir: Pt = [0.55, 0.75];
  parts.push(
    `<g fill="#1d150e" fill-opacity="0.38">${buildings
      .map((b) => {
        const l = b.h * 0.035;
        return `<path d="${path(hull([...b.poly, ...b.poly.map((q): Pt => [q[0] + shadowDir[0] * l, q[1] + shadowDir[1] * l])]))}"/>`;
      })
      .join("")}</g>`,
  );
  parts.push(
    `<g>${buildings
      .map((b) => {
        const wall = b.h * 0.018;
        const shape = hull([...b.poly, ...b.poly.map((q): Pt => [q[0], q[1] + wall])]);
        return `<path d="${path(shape)}" fill="${css(facade, 0.78)}"/>`;
      })
      .join("")}</g>`,
  );
  parts.push(
    `<g stroke="#2a1d16" stroke-opacity="0.4" stroke-width="0.6">${buildings
      .map((b) => {
        // Tetto a due falde: il colmo lungo il lato più lungo; la falda verso nord-ovest prende la luce.
        const dir = longestEdgeDir(b.poly);
        const at = centroid(b.poly);
        const [pa, , pb] = split(b.poly, b.poly.map(() => false), at, dir);
        if (pa.length < 3 || pb.length < 3) return `<path d="${path(b.poly)}" fill="${css(b.roof)}"/>`;
        const ca = centroid(pa);
        const litA = ca[0] + ca[1] < at[0] + at[1];
        return `<path d="${path(pa)}" fill="${css(b.roof, litA ? 1.12 : 0.78)}"/><path d="${path(pb)}" fill="${css(b.roof, litA ? 0.78 : 1.12)}"/>`;
      })
      .join("")}</g>`,
  );
  parts.push(`<g fill="#5a7d3e">${trees.join("")}</g>`);
  const domeColor = hex(pal.dome);
  parts.push(
    domes
      .map((d) => {
        const [px, py] = [(d.at[0] + half) / PX, (d.at[1] + half) / PX];
        const r = d.r / PX;
        return `<circle cx="${(px + r * 0.5).toFixed(1)}" cy="${(py + r * 0.6).toFixed(1)}" r="${r.toFixed(1)}" fill="#1d150e" fill-opacity="0.35"/><circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${r.toFixed(1)}" fill="url(#dome)"/>`;
      })
      .join(""),
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
<defs><radialGradient id="dome" cx="0.35" cy="0.35" r="0.75"><stop offset="0" stop-color="${css(domeColor, 1.3)}"/><stop offset="1" stop-color="${css(domeColor, 0.6)}"/></radialGradient></defs>
${parts.join("\n")}
</svg>`;
  // Bordo sfumato: l'immagine si fonde col terreno anche dove arriva il quadrato.
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return { png, size, buildings: buildings.length, place: { x: cx - half, y: cy - half, width: size * PX, height: size * PX } };
}

/** Anteprima: la città sopra le tessere del terreno (livello 0, ingrandite) della cartella principale. */
async function previewOver(p: Province, result: Awaited<ReturnType<typeof drawCity>>, file: string) {
  const { existsSync } = await import("node:fs");
  const tiles = process.env.TERRAIN_BASE ?? join(ROOT, "..", "client", "public", "terrain", "0");
  const x0 = -1842;
  const y0 = -2881;
  const T = 51.2;
  const { x, y, width } = result.place;
  const i0 = Math.floor((x - x0) / T);
  const j0 = Math.floor((y - y0) / T);
  const i1 = Math.floor((x + width - x0) / T);
  const j1 = Math.floor((y + width - y0) / T);
  const comps = [];
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const f = join(tiles, `${i}_${j}.avif`);
      if (existsSync(f)) comps.push({ input: await sharp(f).png().toBuffer(), left: (i - i0) * 512, top: (j - j0) * 512 });
    }
  const big = await sharp({ create: { width: (i1 - i0 + 1) * 512, height: (j1 - j0 + 1) * 512, channels: 3, background: "#a9c4d4" } })
    .composite(comps)
    .png()
    .toBuffer();
  const left = Math.round((x - x0) / 0.1 - i0 * 512);
  const top = Math.round((y - y0) / 0.1 - j0 * 512);
  const span = Math.round(width / 0.1);
  const base = await sharp(big).extract({ left, top, width: span, height: span }).resize(result.size, result.size, { kernel: "lanczos3" }).png().toBuffer();
  await sharp(base).composite([{ input: result.png }]).jpeg({ quality: 88 }).toFile(file);
}

function rect(c: Pt, l: number, w: number, a: number): Pt[] {
  const [cos, sin] = [Math.cos(a), Math.sin(a)];
  return (
    [
      [-l / 2, -w / 2],
      [l / 2, -w / 2],
      [l / 2, w / 2],
      [-l / 2, w / 2],
    ] as Pt[]
  ).map(([u, v]): Pt => [c[0] + u * cos - v * sin, c[1] + u * sin + v * cos]);
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) % 100000;
}

function smoothstep(from: number, to: number, v: number): number {
  const t = Math.max(0, Math.min(1, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

await main();
