import { levelStrength, maxHpOf } from "../data/research.js";
import { BOTS, PERSONALITIES, personalityOf, type PersonalityRules } from "../data/bots.js";
import { UNIT_TYPES } from "../data/units.js";
import type { NationId } from "../map/types.js";
import { atWar, enemiesOf, hasAgreement, opinionOf, relationOf } from "./diplomacy.js";
import type { GameState, ProposalKind } from "./state.js";

// Come ragiona un bot (5/12/2026, docs/game-design.md §11): forza dei blocchi, paura, atteggiamento e risposte alle
// proposte. Le decisioni di ogni giorno stanno in bots.ts.

/** Regole del carattere della nazione. */
export function rulesOf(state: Pick<GameState, "mode">, nation: NationId): PersonalityRules {
  return PERSONALITIES[personalityOf(nation, state.mode)];
}

/** Forza militare della nazione: armate (attacco e difesa contro i non corazzati, per la vita), navi e aerei. */
export function nationPower(state: GameState, nation: NationId): number {
  let power = 0;
  for (const a of Object.values(state.armies)) {
    if (a.owner !== nation) continue;
    for (const u of a.units) {
      const t = UNIT_TYPES[u.type];
      power += (t.attack.soft + t.defense.soft) * levelStrength(u.level) * (u.hp / maxHpOf(u));
    }
  }
  for (const f of Object.values(state.fleets)) if (f.owner === nation) power += f.ships.length * BOTS.shipPower;
  for (const sq of Object.values(state.squadrons)) if (sq.owner === nation) power += sq.aircraft.length * BOTS.aircraftPower;
  return power;
}

/** Forza del blocco: la nazione più i suoi alleati. */
export function blocPower(state: GameState, nation: NationId): number {
  let power = nationPower(state, nation);
  for (const other of Object.keys(state.nations)) if (other !== nation && hasAgreement(state, nation, other, "alliance")) power += nationPower(state, other);
  return power;
}

/** Rapporto tra il blocco di `a` e quello di `b` (più di 1: `a` è più forte). */
export function powerRatio(state: GameState, a: NationId, b: NationId): number {
  return (blocPower(state, a) + 1) / (blocPower(state, b) + 1);
}

/** Paura di `bot` verso `other`: punti di atteggiamento in più se il blocco dell'altro è più forte (mai negativa). */
export function fearOf(state: GameState, bot: NationId, other: NationId): number {
  const ratio = powerRatio(state, other, bot);
  if (ratio <= 1) return 0;
  return Math.min(BOTS.fearMax, Math.log2(ratio) * BOTS.fearPerDouble * rulesOf(state, bot).fear);
}

/** Atteggiamento di `bot` verso `other`: opinione più paura (si cede ai forti). */
export function attitudeOf(state: GameState, bot: NationId, other: NationId): number {
  return opinionOf(state, bot, other) + fearOf(state, bot, other);
}

/** Ore di guerra in corso tra le due nazioni (0 se in pace). */
function warHours(state: GameState, a: NationId, b: NationId): number {
  const r = relationOf(state, a, b);
  return r.war && r.warSince !== undefined ? (state.time - r.warSince) / 60 : 0;
}

/** `bot` sta perdendo la guerra con `other`: il suo blocco è molto più debole. */
export function losing(state: GameState, bot: NationId, other: NationId): boolean {
  return powerRatio(state, bot, other) < BOTS.losingRatio;
}

/** `bot` sta vincendo nettamente la guerra con `other`: il suo blocco è molto più forte. */
export function winning(state: GameState, bot: NationId, other: NationId): boolean {
  return powerRatio(state, bot, other) >= BOTS.winningRatio;
}

/** Hanno un nemico in comune. */
function commonEnemy(state: GameState, a: NationId, b: NationId): boolean {
  const theirs = new Set(enemiesOf(state, b));
  return enemiesOf(state, a).some((e) => theirs.has(e));
}

/**
 * Il bot vuole (proporre o accettare) `kind` con `other`? Con il motivo, per la chat. Le stesse regole valgono per le
 * risposte e per le proposte che il bot fa da solo.
 */
export function botWants(state: GameState, bot: NationId, other: NationId, kind: ProposalKind): { yes: boolean; reason: string } {
  const rules = rulesOf(state, bot);
  const attitude = attitudeOf(state, bot, other);
  const hours = warHours(state, bot, other);
  switch (kind) {
    case "truce":
      if (losing(state, bot, other)) return { yes: true, reason: "Accettiamo la tregua: è il momento di fermarsi." };
      if (winning(state, bot, other)) return { yes: false, reason: "La guerra va bene per noi: niente tregua." };
      return hours >= rules.truceHours ? { yes: true, reason: "Accettiamo la tregua." } : { yes: false, reason: "È troppo presto per una tregua." };
    case "peace":
      if (!atWar(state, bot, other)) return { yes: true, reason: "Accettiamo la pace." };
      if (losing(state, bot, other)) return { yes: true, reason: "Accettiamo la pace: la guerra non ci conviene più." };
      // Chi vince nettamente aspetta il doppio prima di fermarsi.
      if (winning(state, bot, other))
        return hours >= rules.peaceDays * 24 * 2 ? { yes: true, reason: "Abbiamo ottenuto abbastanza: facciamo la pace." } : { yes: false, reason: "Stiamo vincendo: non ancora." };
      return hours >= rules.peaceDays * 24 || attitude > 0
        ? { yes: true, reason: "Accettiamo la pace." }
        : { yes: false, reason: "Non siamo ancora pronti a fare la pace." };
    case "sharedVision":
      return attitude >= rules.sharedVision
        ? { yes: true, reason: "Condividiamo volentieri le nostre mappe." }
        : { yes: false, reason: "Non ci fidiamo abbastanza per mostrarvi le nostre carte." };
    case "passage":
      if (hasAgreement(state, bot, other, "alliance")) return { yes: true, reason: "Agli alleati il passaggio è concesso." };
      return attitude >= rules.passage
        ? { yes: true, reason: "Il passaggio è concesso." }
        : { yes: false, reason: "Non vogliamo truppe straniere sul nostro suolo." };
    case "alliance": {
      const enemy = commonEnemy(state, bot, other);
      if (attitude >= rules.alliance && enemy) return { yes: true, reason: "Contro il nemico comune, siamo con voi." };
      if (attitude >= rules.alliance + 30) return { yes: true, reason: "Siamo amici: alleiamoci." };
      return { yes: false, reason: enemy ? "Non ci fidiamo ancora abbastanza di voi." : "Non vediamo motivi per un'alleanza." };
    }
  }
}

/** Risposta di un bot a una proposta: il motivo serve per la chat. */
export function botAnswer(state: GameState, bot: NationId, from: NationId, kind: ProposalKind): { accept: boolean; reason: string } {
  const w = botWants(state, bot, from, kind);
  return { accept: w.yes, reason: w.reason };
}
