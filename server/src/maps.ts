import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { attachLinks, decodeNav, type Bridge, type MapData, type NavFile, type ProvinceLink, type Scenario, type World } from "@waw/shared";

// Le mappe generate stanno in `data/maps/<id>/` (le stesse che usa il client): il server legge solo quello che serve al
// motore (province e nazioni, rete di movimento, collegamenti e scenario), non forme né immagini.

export const MAPS_DIR = fileURLToPath(new URL("../../data/maps/", import.meta.url));

export async function loadWorld(mapId: string, mapsDir = MAPS_DIR): Promise<World> {
  const dir = join(mapsDir, mapId);
  if (!existsSync(join(dir, "map.json"))) throw new Error(`Mappa ${mapId} non trovata in ${dir} (va generata prima: vedi docs/architettura.md).`);
  const read = async <T>(name: string): Promise<T> => JSON.parse(await readFile(join(dir, name), "utf8")) as T;
  const [map, navFile, linkFile] = await Promise.all([
    read<MapData>("map.json"),
    read<NavFile>("nav.json"),
    read<{ links: ProvinceLink[]; bridges?: Bridge[] }>("links.json"),
  ]);
  if (existsSync(join(dir, "scenario.json"))) map.scenario = await read<Scenario>("scenario.json");
  return { map, nav: attachLinks(decodeNav(navFile), linkFile) };
}
