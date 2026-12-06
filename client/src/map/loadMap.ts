import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";
import { decodeNav, type Bridge, type MapData, type Nation, type NavData, type NavFile, type Province, type ProvinceLink, type Scenario } from "@waw/shared";
import type { Bounds } from "./camera.js";
import { projectShape, unionBounds, type ProjectedShape } from "./geometry.js";
import { projectBorders, type BorderEdge, type RawBorder } from "./nationBorders.js";
import { project, setProjection } from "./projection.js";

export interface LoadedMap {
  data: MapData;
  /** Rete di movimento: griglia, strade, fiumi e ponti. */
  nav: NavData;
  /** Rete fissa tra le province: le armate passano da una all'altra lungo questi collegamenti (anche in `nav.links`). */
  links: ProvinceLink[];
  provinces: Map<string, Province>;
  nations: Map<string, Nation>;
  shapes: ProjectedShape[];
  shapeById: Map<string, ProjectedShape>;
  /** Tratti di confine in comune tra le province (e con mare e terra straniera). */
  borders: BorderEdge[];
  bounds: Bounds;
  /** Mappa base del rilievo (immagine di `npm run map:build`) e dove va, in km proiettati. */
  relief: { url: string; x: number; y: number; width: number; height: number };
}

// File delle mappe in `data/maps/<id>/` (6/12/2026: più mappe, l'Europa per la fiction e il mondo per la storica).
const FILES = import.meta.glob<string>("../../../data/maps/*/{map.json,provinces.geojson,nav.json,links.json,borders.json,relief.jpg}", {
  query: "?url",
  import: "default",
  eager: true,
});
const RELIEF = import.meta.glob<{ x: number; y: number; width: number; height: number }>("../../../data/maps/*/relief.json", {
  import: "default",
  eager: true,
});

// Scenario di partenza della partita storica (6/12/2026, `game/scenario.ts`): facoltativo, accanto alla mappa.
const SCENARIOS = import.meta.glob<Scenario>("../../../data/maps/*/scenario.json", { import: "default", eager: true });

export const DEFAULT_MAP_ID = "europe-1933";

/** Mappe disponibili (cartelle con `map.json`). */
export function availableMaps(): string[] {
  return Object.keys(FILES)
    .filter((k) => k.endsWith("/map.json"))
    .map((k) => k.split("/").at(-2)!);
}

function fileUrl(mapId: string, name: string): string {
  const url = FILES[`../../../data/maps/${mapId}/${name}`];
  if (!url) throw new Error(`Manca ${name} della mappa ${mapId}`);
  return url;
}

/** Scarica la mappa generata da `npm run map:build` (o dallo script del mondo) e proietta le forme in km. */
export async function loadMap(mapId = DEFAULT_MAP_ID): Promise<LoadedMap> {
  const [data, geo, navFile, linkFile, borderFile] = await Promise.all([
    fetchJson<MapData>(fileUrl(mapId, "map.json")),
    fetchJson<FeatureCollection<Polygon | MultiPolygon, { id: string }>>(fileUrl(mapId, "provinces.geojson")),
    fetchJson<NavFile>(fileUrl(mapId, "nav.json")),
    fetchJson<{ links: ProvinceLink[]; bridges?: Bridge[] }>(fileUrl(mapId, "links.json")),
    fetchJson<{ borders: RawBorder[] }>(fileUrl(mapId, "borders.json")),
  ]);
  setProjection(data.projection);
  const scenario = SCENARIOS[`../../../data/maps/${mapId}/scenario.json`];
  if (scenario) data.scenario = scenario;
  const shapes = geo.features.map((f) => projectShape(f.properties.id, f.geometry, project));
  return {
    data,
    nav: withLinks(decodeNav(navFile), linkFile),
    links: linkFile.links,
    provinces: new Map(data.provinces.map((p) => [p.id, p])),
    nations: new Map(data.nations.map((n) => [n.id, n])),
    shapes,
    shapeById: new Map(shapes.map((s) => [s.id, s])),
    borders: projectBorders(borderFile.borders, project),
    bounds: unionBounds(shapes.map((s) => s.bounds)),
    relief: { url: fileUrl(mapId, "relief.jpg"), ...RELIEF[`../../../data/maps/${mapId}/relief.json`]! },
  };
}

/** La rete fissa e i suoi ponti (dove le linee attraversano i fiumi) si aggiungono alla rete di movimento. */
function withLinks(nav: NavData, file: { links: ProvinceLink[]; bridges?: Bridge[] }): NavData {
  return { ...nav, links: file.links, bridges: [...nav.bridges.filter((b) => !b.network), ...(file.bridges ?? [])] };
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Impossibile caricare ${url} (${res.status})`);
  return (await res.json()) as T;
}
