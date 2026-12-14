import type { ProducibleId } from "../data/air.js";
import { maxLevelOf, RESEARCH, RESEARCH_BASE, researchCost } from "../data/research.js";
import type { NationId, ResourceId } from "../map/types.js";
import { logEvent } from "./diplomacy.js";
import { canAfford, pay, refund } from "./economy.js";
import type { GameState, NationResearch, ResearchProject } from "./state.js";

// Ricerca (docs/game-design.md, §6): una linea per unità, livelli 2–5 in ordine, ciascuno dal suo giorno di partita,
// al massimo `RESEARCH.slots` ricerche insieme. Si paga all'inizio; annullando si riprende tutto.

const EMPTY: NationResearch = { levels: {}, active: [] };

export function researchOf(state: Pick<GameState, "nations">, nation: NationId): NationResearch {
  return state.nations[nation]?.research ?? EMPTY;
}

/** Livello raggiunto dalla linea: le unità ordinate ora nascono a questo livello. */
export function researchLevel(state: Pick<GameState, "nations">, nation: NationId, line: ProducibleId): number {
  return researchOf(state, nation).levels[line] ?? 1;
}

/** Giorno di partita al minuto `t` (1 = il primo). */
export function gameDay(t: number): number {
  return Math.floor(t / 1440) + 1;
}

export interface ResearchOption {
  /** Livello che si ricerca. */
  level: number;
  cost: Partial<Record<ResourceId, number>>;
  minutes: number;
  /** Giorno da cui il livello si può ricercare. */
  availableDay: number;
}

/** Prossimo livello della linea, con costo e durata; null se la linea è già al massimo. */
export function nextResearch(state: Pick<GameState, "nations">, nation: NationId, line: ProducibleId): ResearchOption | null {
  const level = researchLevel(state, nation, line) + 1;
  if (level > maxLevelOf(line)) return null;
  const { cost, hours } = researchCost(line, level);
  return { level, cost, minutes: Math.round(hours * 60), availableDay: RESEARCH.availableDay[level] ?? 1 };
}

/** Perché la ricerca della linea non può partire ora (null = può). */
export function researchMissing(state: GameState, nation: NationId, line: ProducibleId): string | null {
  if (!(line in RESEARCH_BASE)) return "Linea di ricerca sconosciuta.";
  const r = researchOf(state, nation);
  if (r.active.some((p) => p.line === line)) return "Questa ricerca è già in corso.";
  const next = nextResearch(state, nation, line);
  if (!next) return "Livello massimo già raggiunto.";
  if (gameDay(state.time) < next.availableDay) return `Il livello ${next.level} si può ricercare dal giorno ${next.availableDay}.`;
  if (r.active.length >= RESEARCH.slots) return `Al massimo ${RESEARCH.slots} ricerche insieme.`;
  if (!canAfford(state.nations[nation]!.stock, next.cost)) return "Risorse insufficienti.";
  return null;
}

/** Avvia la ricerca del prossimo livello della linea (dopo `researchMissing`): nuovo stato. */
export function startResearch(state: GameState, nation: NationId, line: ProducibleId): GameState {
  const next = nextResearch(state, nation, line)!;
  const n = state.nations[nation]!;
  const stock = { ...n.stock };
  pay(stock, next.cost);
  const r = researchOf(state, nation);
  const project: ResearchProject = { line, level: next.level, startedAt: state.time, finishesAt: state.time + next.minutes, cost: next.cost };
  return {
    ...state,
    nations: { ...state.nations, [nation]: { ...n, stock, research: { levels: { ...r.levels }, active: [...r.active, project] } } },
  };
}

/** Annulla la ricerca in corso della linea e restituisce quanto pagato; null se non c'è. */
export function cancelResearch(state: GameState, nation: NationId, line: ProducibleId): GameState | null {
  const r = researchOf(state, nation);
  const project = r.active.find((p) => p.line === line);
  if (!project) return null;
  const n = state.nations[nation]!;
  const stock = { ...n.stock };
  refund(stock, project.cost);
  return {
    ...state,
    nations: { ...state.nations, [nation]: { ...n, stock, research: { levels: { ...r.levels }, active: r.active.filter((p) => p !== project) } } },
  };
}

/** Primo minuto in cui finisce una ricerca (Infinity se nessuna). */
export function nextResearchEvent(s: GameState): number {
  let t = Infinity;
  for (const n of Object.values(s.nations)) for (const p of n.research?.active ?? []) if (p.finishesAt < t) t = p.finishesAt;
  return t;
}

/** Ricerche finite entro il minuto `t`: la linea sale di livello. Modifica `s` (con copie nuove della ricerca). */
export function completeResearch(s: GameState, t: number): boolean {
  let changed = false;
  for (const [id, n] of Object.entries(s.nations)) {
    const r = n.research;
    if (!r || !r.active.some((p) => p.finishesAt <= t)) continue;
    const levels = { ...r.levels };
    const done = r.active.filter((p) => p.finishesAt <= t).sort((a, b) => a.finishesAt - b.finishesAt);
    for (const p of done) {
      levels[p.line] = Math.max(levels[p.line] ?? 1, p.level);
      logEvent(s, { time: p.finishesAt, type: "researched", by: id, line: p.line, level: p.level });
    }
    s.nations[id] = { ...n, research: { levels, active: r.active.filter((p) => p.finishesAt > t) } };
    changed = true;
  }
  return changed;
}
