import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";
import { decodeNav, type MapData, type Nation, type NavData, type NavFile, type Province, type ProvinceLink } from "@waw/shared";
import bordersUrl from "../../../data/maps/europe-1933/borders.json?url";
import linksUrl from "../../../data/maps/europe-1933/links.json?url";
import mapUrl from "../../../data/maps/europe-1933/map.json?url";
import navUrl from "../../../data/maps/europe-1933/nav.json?url";
import shapesUrl from "../../../data/maps/europe-1933/provinces.geojson?url";
import reliefPlacement from "../../../data/maps/europe-1933/relief.json";
import reliefUrl from "../../../data/maps/europe-1933/relief.jpg?url";
import type { Bounds } from "./camera.js";
import { projectShape, unionBounds, type ProjectedShape } from "./geometry.js";
import { projectBorders, type BorderEdge, type RawBorder } from "./nationBorders.js";
import { project } from "./projection.js";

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

/** Scarica la mappa generata da `npm run map:build` e proietta le forme in km. */
export async function loadMap(): Promise<LoadedMap> {
  const [data, geo, navFile, linkFile, borderFile] = await Promise.all([
    fetchJson<MapData>(mapUrl),
    fetchJson<FeatureCollection<Polygon | MultiPolygon, { id: string }>>(shapesUrl),
    fetchJson<NavFile>(navUrl),
    fetchJson<{ links: ProvinceLink[] }>(linksUrl),
    fetchJson<{ borders: RawBorder[] }>(bordersUrl),
  ]);
  const shapes = geo.features.map((f) => projectShape(f.properties.id, f.geometry, project));
  return {
    data,
    nav: { ...decodeNav(navFile), links: linkFile.links },
    links: linkFile.links,
    provinces: new Map(data.provinces.map((p) => [p.id, p])),
    nations: new Map(data.nations.map((n) => [n.id, n])),
    shapes,
    shapeById: new Map(shapes.map((s) => [s.id, s])),
    borders: projectBorders(borderFile.borders, project),
    bounds: unionBounds(shapes.map((s) => s.bounds)),
    relief: { url: reliefUrl, ...reliefPlacement },
  };
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Impossibile caricare ${url} (${res.status})`);
  return (await res.json()) as T;
}
