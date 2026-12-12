// Figure dei due tipi di partita nella Nuova partita (client/src/assets/modes): ritagli del terreno dipinto.
// Da rilanciare dopo aver rifatto il terreno: npx tsx data/scripts/build-mode-pictures.ts
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { mapProject, millerProjection, type LngLat } from "@waw/shared";

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "client", "public");
const OUT = join(PUBLIC, "..", "src", "assets", "modes");
mkdirSync(OUT, { recursive: true });

async function picture(name: string, folder: string, project: (p: LngLat) => [number, number], level: number, nw: LngLat, se: LngLat) {
  const file = join(PUBLIC, folder, "manifest.json");
  if (!existsSync(file)) return console.log(`  ${name}: terreno non ancora dipinto`);
  const m = JSON.parse(readFileSync(file, "utf8")) as { x: number; y: number; tilePx: number; format: string; levels: { km: number; tiles: string[] }[] };
  const { km, tiles } = m.levels[level]!;
  const px = (p: LngLat) => project(p).map((v, i) => Math.round((v - (i ? m.y : m.x)) / km)) as [number, number];
  const [x0, y0] = px(nw);
  const [x1, y1] = px(se);
  const i0 = Math.floor(x0 / m.tilePx);
  const j0 = Math.floor(y0 / m.tilePx);
  const i1 = Math.floor(x1 / m.tilePx);
  const j1 = Math.floor(y1 / m.tilePx);
  const parts = tiles.map((k) => k.split("_").map(Number) as [number, number]).filter(([i, j]) => i >= i0 && i <= i1 && j >= j0 && j <= j1);
  const whole = await sharp({ create: { width: (i1 - i0 + 1) * m.tilePx, height: (j1 - j0 + 1) * m.tilePx, channels: 3, background: "#a9c4d4" } })
    .composite(await Promise.all(parts.map(async ([i, j]) => ({ input: await sharp(join(PUBLIC, folder, String(level), `${i}_${j}.${m.format}`)).png().toBuffer(), left: (i - i0) * m.tilePx, top: (j - j0) * m.tilePx }))))
    .png()
    .toBuffer();
  await sharp(whole).extract({ left: x0 - i0 * m.tilePx, top: y0 - j0 * m.tilePx, width: x1 - x0, height: y1 - y0 }).resize(960).jpeg({ quality: 82 }).toFile(join(OUT, `${name}.jpg`));
  console.log(`  ${name}.jpg`);
}

await picture("europe", "terrain", mapProject, 4, [-9, 56], [32, 37]);
await picture("world", "terrain-world-1939", (p) => millerProjection().project(p), 4, [-130, 66], [160, -30]);
