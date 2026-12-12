import { startProductionLines, type GameState } from "@waw/shared";

// Salvataggio della partita locale nel browser. Il salvataggio può non essere
// disponibile (navigazione privata, spazio pieno): in quel caso si gioca senza.

// Va aumentata quando cambia la forma di GameState: i salvataggi vecchi vengono ignorati.
const VERSION = 14;
const key = (mapId: string) => `waw.local-game.${mapId}.v${VERSION}`;

export function loadGame(mapId: string): GameState | null {
  try {
    const raw = localStorage.getItem(key(mapId));
    if (!raw) return null;
    const state = JSON.parse(raw) as GameState;
    if (state.mapId !== mapId) return null;
    // Salvataggi di quando la città aveva una sola linea di produzione: si avviano gli edifici rimasti fermi.
    for (const queue of Object.values(state.production)) startProductionLines(queue, state.time);
    return state;
  } catch {
    return null;
  }
}

export function saveGame(state: GameState): void {
  try {
    localStorage.setItem(key(state.mapId), JSON.stringify(state));
  } catch {
    // Ignorato: la partita continua in memoria.
  }
}

export function deleteGame(mapId: string): void {
  try {
    localStorage.removeItem(key(mapId));
  } catch {
    // Ignorato.
  }
}

/** Una partita salvata, per offrirla nella Nuova partita. */
export interface SavedGame {
  mapId: string;
  nationName: string;
  day: number;
}
const NATIONS_KEY = "waw.saved-nations";

/** Partite salvate sulle mappe indicate (nazione e giorno di gioco raggiunto all'ultimo salvataggio). */
export function savedGames(mapIds: readonly string[]): SavedGame[] {
  return mapIds.flatMap((mapId) => {
    const state = loadGame(mapId);
    return state ? [{ mapId, nationName: savedNationName(mapId) ?? state.playerNation, day: Math.floor(state.time / 1440) + 1 }] : [];
  });
}

/** Il nome della nazione non sta nel salvataggio (sta nella mappa, che può non essere quella caricata): si ricorda a parte. */
export function rememberNation(mapId: string, name: string): void {
  try {
    localStorage.setItem(NATIONS_KEY, JSON.stringify({ ...savedNames(), [mapId]: name }));
  } catch {
    // Ignorato: si mostrerà la sigla.
  }
}

function savedNames(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(NATIONS_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

function savedNationName(mapId: string): string | undefined {
  return savedNames()[mapId];
}
