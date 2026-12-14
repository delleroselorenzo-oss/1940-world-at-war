import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { SavedMatch } from "./match.js";

// Salvataggio della partita in un file JSON (per ora: Supabase arriverà con il login). Si scrive prima un file temporaneo
// e poi lo si rinomina, così un'interruzione a metà non lascia un salvataggio rotto.

export async function loadMatch(path: string): Promise<SavedMatch | null> {
  if (!existsSync(path)) return null;
  const saved = JSON.parse(await readFile(path, "utf8")) as SavedMatch;
  if (saved.version !== 1) throw new Error(`Salvataggio ${path} di una versione sconosciuta (${String(saved.version)}).`);
  return saved;
}

export async function saveMatch(path: string, match: SavedMatch): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  await writeFile(tmp, JSON.stringify(match));
  await rename(tmp, path);
}
