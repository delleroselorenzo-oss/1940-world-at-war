import { fbm } from "./noise.js";
import { CLASSES, K, LANDCOVER_CODE, smoothstep, type Kind } from "./terrainPaint.js";

// Il "pennello" della mappa del mondo (12/12/2026): come terrainPaint.ts, ma la stessa copertura MODIS vuol dire cose diverse a
// latitudini diverse (la prateria è savana ai tropici, steppa a metà strada, tundra a nord; il suolo nudo è deserto di
// sabbia nel Sahara e roccia nell'Artico), e il limite degli alberi e delle nevi segue il clima dall'equatore ai poli.

type Shares = Partial<Record<Kind | "water", number>>;
/** Fasce: tropici (fino a 24°), caldo e temperato (fino a 50°), nord (oltre). Tra l'una e l'altra si sfuma. */
type Bands = [Shares, Shares, Shares];
const same = (s: Shares): Bands => [s, s, s];

const COVER: Record<string, Bands> = {
  // Boschi di conifere, misti e di latifoglie.
  "33,138,33": same({ forest: 1 }),
  "152,204,49": same({ forest: 1 }),
  "150,250,150": [{ forest: 0.5, savanna: 0.3, jungle: 0.2 }, { forest: 1 }, { forest: 1 }],
  "141,186,141": [{ jungle: 0.6, forest: 0.4 }, { forest: 1 }, { forest: 1 }],
  // Foresta sempreverde di latifoglie: giungla ai tropici, boschi scuri in Australia e nella Cina del sud.
  "49,204,49": [{ jungle: 1 }, { jungle: 0.45, forest: 0.55 }, { forest: 1 }],
  // Savana alberata e savana; al nord è il bordo della taiga.
  "218,235,157": [{ savanna: 0.5, jungle: 0.3, forest: 0.2 }, { forest: 0.6, meadow: 0.25, crops: 0.15 }, { forest: 0.85, meadow: 0.15 }],
  "255,213,0": [{ savanna: 0.9, forest: 0.1 }, { meadow: 0.5, crops: 0.25, forest: 0.25 }, { forest: 0.55, meadow: 0.45 }],
  // Campi coltivati, e campi misti a vegetazione.
  "250,239,115": same({ crops: 0.92, meadow: 0.08 }),
  "153,147,86": [{ crops: 0.5, jungle: 0.3, savanna: 0.2 }, { crops: 0.6, forest: 0.25, meadow: 0.15 }, { crops: 0.55, forest: 0.3, meadow: 0.15 }],
  // Prateria.
  "240,185,103": [{ savanna: 0.75, scrub: 0.25 }, { meadow: 0.6, savanna: 0.4 }, { meadow: 0.92, rock: 0.08 }],
  "255,0,0": same({ crops: 0.7, meadow: 0.3 }),
  // Cespugli radi e fitti; al nord tundra.
  "245,222,179": [{ scrub: 0.55, desert: 0.45 }, { scrub: 0.6, desert: 0.4 }, { meadow: 0.7, rock: 0.3 }],
  "186,141,141": [{ scrub: 1 }, { scrub: 1 }, { meadow: 0.6, forest: 0.4 }],
  // Suolo nudo.
  "191,191,189": [{ desert: 1 }, { desert: 0.95, rock: 0.05 }, { rock: 0.65, meadow: 0.2, snow: 0.15 }],
  "71,131,181": [{ jungle: 0.6, meadow: 0.4 }, { meadow: 1 }, { meadow: 0.6, forest: 0.4 }],
  "255,255,255": same({ snow: 1 }),
  "134,202,227": same({ water: 1 }),
};
/** Nessun dato (coste semplificate): come i dintorni probabili. */
const UNKNOWN: Bands = [{ savanna: 0.5, jungle: 0.5 }, { crops: 0.5, meadow: 0.5 }, { meadow: 0.6, forest: 0.4 }];

const asArray = (s: Shares) => Float32Array.from([...CLASSES.map((k) => s[k] ?? 0), s.water ?? 0]);
const TABLE: [Float32Array, Float32Array, Float32Array][] = [];
TABLE[0] = UNKNOWN.map(asArray) as [Float32Array, Float32Array, Float32Array];
for (const [color, bands] of Object.entries(COVER)) TABLE[LANDCOVER_CODE.get(color)!] = bands.map(asArray) as [Float32Array, Float32Array, Float32Array];

/** Quote dei tipi di terreno (K, più l'acqua) per il codice della copertura alla latitudine `lat`, scritte in `out`. */
export function worldShares(code: number, lat: number, out: Float32Array): void {
  const [tropics, warm, north] = TABLE[code] ?? TABLE[0]!;
  const a = Math.abs(lat);
  const toWarm = smoothstep(21, 29, a);
  const toNorth = smoothstep(50, 57, a);
  for (let k = 0; k <= K; k++) {
    const s = tropics[k]! + (warm[k]! - tropics[k]!) * toWarm;
    out[k] = s + (north[k]! - s) * toNorth;
  }
}

/** Quota delle nevi perenni (m) alla latitudine: alta ai tropici e nel Tibet, scende verso i poli. */
const SNOW_LINE: [number, number][] = [[0, 4850], [20, 5400], [33, 5300], [40, 4000], [46, 2900], [55, 2300], [62, 1650], [70, 1050], [78, 600], [90, 200]];
export function snowLine(lat: number): number {
  const a = Math.abs(lat);
  for (let i = 1; i < SNOW_LINE.length; i++) {
    const [l0, v0] = SNOW_LINE[i - 1]!;
    const [l1, v1] = SNOW_LINE[i]!;
    if (a <= l1) return v0 + ((v1 - v0) * (a - l0)) / (l1 - l0);
  }
  return 200;
}

const idx = (k: Kind) => CLASSES.indexOf(k);
const [CROPS, MEADOW, FOREST, SCRUB, ROCK, SNOW, DESERT, JUNGLE, SAVANNA] = (["crops", "meadow", "forest", "scrub", "rock", "snow", "desert", "jungle", "savanna"] as const).map(idx) as [number, number, number, number, number, number, number, number, number];

/** Pesi dei tipi di terreno (somma 1) come `terrainWeights`, con i limiti del posto. `X`, `Y` nella scala delle texture. */
export function worldWeights(w: Float64Array, lat: number, e: number, slope: number, X: number, Y: number): void {
  const snow = snowLine(lat);
  const trees = Math.max(150, snow - 1150);
  const below = (from: number, to: number, v: number) => 1 - smoothstep(from, to, v);
  // Altopiani freddi (Tibet, Ande): il suolo nudo è ghiaia e steppa, non dune.
  const cold = smoothstep(1900, 3400, e) * w[DESERT]!;
  w[DESERT]! -= cold * 0.85;
  w[ROCK]! += cold * 0.4;
  w[SAVANNA]! += cold * 0.45;
  const dry = Math.min(1, w[DESERT]! + 0.7 * w[SCRUB]! + 0.45 * w[SAVANNA]!);
  w[CROPS] = w[CROPS]! * below(0.12, 0.3, slope) * below(trees - 500, trees, e);
  const wood = below(trees - 150, trees + 200, e);
  w[FOREST] = (w[FOREST]! + (1 - dry) * 0.5 * smoothstep(0.1, 0.3, slope) * (1 - w[JUNGLE]!)) * wood;
  w[JUNGLE] = w[JUNGLE]! * wood;
  w[MEADOW]! += (1 - dry) * (0.04 + 0.6 * smoothstep(trees - 100, trees + 250, e) * below(snow - 500, snow - 100, e));
  w[SAVANNA] = w[SAVANNA]! * below(trees, trees + 500, e);
  w[ROCK]! += 1.2 * smoothstep(snow - 750, snow - 150, e) * (0.35 + smoothstep(0.15, 0.45, slope)) + (0.5 + 0.7 * dry) * smoothstep(0.22, 0.6, slope);
  w[SNOW]! += 1.7 * smoothstep(snow - 150, snow + 250, e);
  let sum = 0;
  for (let k = 0; k < K; k++) {
    const v = w[k]! <= 0 ? 0 : (w[k]! * Math.exp(1.0 * fbm(X / 6, Y / 6, 3, 0, 200 + k * 17))) ** 2.6;
    w[k] = v;
    sum += v;
  }
  if (sum <= 0) {
    w.fill(0);
    w[MEADOW] = 1;
    return;
  }
  for (let k = 0; k < K; k++) w[k]! /= sum;
}
