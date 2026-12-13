import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";
import { attachLinks, decodeNav, projectionFor, type Bridge, type MapData, type NavFile, type ProvinceLink } from "@waw/shared";
import { checkLandings, type LandingCheck, type RawBorder } from "./landings.js";

const MAPS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "maps");

/** Mappe generate su questo computer che hanno la rete delle strade (il mondo è fuori da git: può mancare). */
export function mapsWithRoads(): string[] {
  return readdirSync(MAPS).filter((id) => ["map.json", "links.json", "nav.json", "provinces.geojson", "borders.json"].every((f) => existsSync(join(MAPS, id, f)))).sort();
}

/** Legge i file della mappa come fa il client e ne misura gli approdi. */
export function landingsOfMap(id: string): LandingCheck[] {
  const read = <T>(f: string) => JSON.parse(readFileSync(join(MAPS, id, f), "utf8")) as T;
  const map = read<MapData>("map.json");
  const nav = attachLinks(decodeNav(read<NavFile>("nav.json")), read<{ links: ProvinceLink[]; bridges?: Bridge[] }>("links.json"));
  const geo = read<FeatureCollection<Polygon | MultiPolygon, { id: string }>>("provinces.geojson");
  return checkLandings(map, nav, geo, read<{ borders: RawBorder[] }>("borders.json").borders, projectionFor(map.projection));
}
