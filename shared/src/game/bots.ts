import { BOTS } from "../data/bots.js";
import type { MapData, NationId } from "../map/types.js";
import type { NavData } from "../nav/types.js";
import { attitudeOf, botWants, powerRatio, rulesOf } from "./botMind.js";
import { atWar, hasAgreement, hasEmbargo, isHuman, opinionOf, relationOf } from "./diplomacy.js";
import { applyOrder, type Order } from "./orders.js";
import type { AgreementKind, GameState, ProposalKind, StraitPolicy } from "./state.js";

// Diplomazia dei bot (5/12/2026, docs/game-design.md §11), una volta al giorno a mezzanotte. Per ogni altra nazione il bot
// guarda l'atteggiamento (opinione + paura) e, con le soglie del suo carattere (`data/bots.ts`):
//  - in guerra: propone tregua o pace quando le accetterebbe (dopo un po', o subito se sta perdendo);
//  - in pace: propone alleanza, passaggio, mappa condivisa (al massimo `BOTS.proposalsPerDay` al giorno, e non ripropone
//    per `BOTS.retryDays` dopo un rifiuto); a un giocatore ci pensa una volta ogni `BOTS.humanProposalEveryDays` (nel suo giorno) e,
//    dopo un no, non ripropone la stessa cosa per `BOTS.humanRetryDays`; revoca gli accordi quando l'atteggiamento crolla;
//  - mette e toglie l'embargo; fissa le regole negli stretti che controlla (pedaggio, sequestro);
//  - dichiara guerra a un confinante che detesta, se il suo blocco è molto più forte (solo con `BOTS.declareWars`).
// Tutto passa dagli stessi ordini dei giocatori (`applyOrder`): stesse regole, stesse notizie, stessi effetti sull'opinione.

/** Nazioni che confinano (almeno una provincia dell'una accanto a una dell'altra, con i padroni di adesso). */
function borders(state: GameState, map: MapData): Map<NationId, Set<NationId>> {
  const out = new Map<NationId, Set<NationId>>();
  for (const p of map.provinces) {
    const a = state.provinces[p.id]?.owner;
    if (!a) continue;
    for (const n of p.neighbors) {
      const b = state.provinces[n.id]?.owner;
      if (!b || b === a) continue;
      let set = out.get(a);
      if (!set) out.set(a, (set = new Set()));
      set.add(b);
    }
  }
  return out;
}

/** Una proposta uguale è stata rifiutata da poco (non si ripropone subito). */
function recentlyRejected(state: GameState, from: NationId, to: NationId, kind: ProposalKind, t: number): boolean {
  const days = isHuman(state, to) ? BOTS.humanRetryDays : BOTS.retryDays;
  return state.proposals.some(
    (p) => p.from === from && p.to === to && p.kind === kind && p.status !== "pending" && p.status !== "accepted" && t - (p.closedAt ?? p.time) < days * 1440,
  );
}

/**
 * `bot` può pensare a un accordo con il giocatore `human` oggi? Solo nel suo giorno della settimana (ogni bot il suo, così
 * non scrivono tutti la prima notte) e se non gli ha già proposto un accordo da meno di `BOTS.humanProposalEveryDays`.
 */
function mayOfferToday(state: GameState, bot: NationId, human: NationId, t: number): boolean {
  const every = BOTS.humanProposalEveryDays;
  let turn = 0;
  for (const c of bot + human) turn = (turn * 31 + c.charCodeAt(0)) % every;
  if ((Math.floor(t / 1440) + turn) % every !== 0) return false;
  return !state.proposals.some((p) => p.from === bot && p.to === human && p.kind !== "truce" && p.kind !== "peace" && t - p.time < every * 1440);
}

/** Le decisioni del giorno di `bot`, in ordine. */
export function botOrders(state: GameState, map: MapData, bot: NationId, t: number): Order[] {
  const rules = rulesOf(state, bot);
  const orders: Order[] = [];
  const near = borders(state, map).get(bot) ?? new Set<NationId>();
  const others = Object.keys(state.nations)
    .filter((n) => n !== bot && map.provinces.some((p) => state.provinces[p.id]?.owner === n))
    .sort();
  let proposals = 0;
  const propose = (to: NationId, kind: ProposalKind) => {
    if (proposals >= BOTS.proposalsPerDay || recentlyRejected(state, bot, to, kind, t)) return;
    // A un altro bot si propone solo quello che accetterebbe (ai giocatori sì: decidono loro).
    if (!isHuman(state, to) && !botWants(state, to, bot, kind).yes) return;
    // A un giocatore un bot non scrive tutti i giorni: ci pensa una volta ogni `humanProposalEveryDays`, nel suo giorno.
    if (isHuman(state, to) && kind !== "truce" && kind !== "peace" && !mayOfferToday(state, bot, to, t)) return;
    if (state.proposals.some((p) => p.status === "pending" && p.kind === kind && ((p.from === bot && p.to === to) || (p.from === to && p.to === bot)))) return;
    orders.push({ type: "propose", to, kind });
    proposals++;
  };
  for (const other of others) {
    const attitude = attitudeOf(state, bot, other);
    const r = relationOf(state, bot, other);
    if (r.war) {
      // Prima la pace, se la accetterebbe; altrimenti la tregua.
      if (botWants(state, bot, other, "peace").yes) propose(other, "peace");
      else if (botWants(state, bot, other, "truce").yes) propose(other, "truce");
      continue;
    }
    // Accordi da revocare: l'atteggiamento è crollato sotto la soglia (con un margine, per non fare avanti e indietro).
    for (const kind of ["alliance", "passage", "sharedVision"] as AgreementKind[]) {
      const own = kind === "alliance" ? r.alliance === true : r[kind];
      if (own && attitude < rules[kind] - 20) orders.push({ type: "revokeAgreement", with: other, kind });
    }
    // Accordi da proporre: il più importante che vorrebbe e non ha.
    for (const kind of ["alliance", "passage", "sharedVision"] as AgreementKind[]) {
      if (hasAgreement(state, bot, other, kind)) continue;
      if (botWants(state, bot, other, kind).yes) {
        propose(other, kind);
        break;
      }
    }
    // Embargo.
    const embargo = hasEmbargo(state, bot, other);
    if (!embargo && attitude <= rules.embargo) orders.push({ type: "setEmbargo", against: other, on: true });
    if (embargo && attitude > rules.embargo + 20) orders.push({ type: "setEmbargo", against: other, on: false });
    // Regole negli stretti (le mette comunque: contano solo quando controlla uno stretto).
    const want: StraitPolicy | null = attitude <= rules.seize ? { mode: "seize" } : attitude <= rules.toll ? { mode: "toll", rate: BOTS.tollRate } : null;
    const now = state.straitPolicies?.[bot]?.[other] ?? null;
    if (JSON.stringify(want) !== JSON.stringify(now)) orders.push({ type: "setStraitPolicy", against: other, policy: want });
    // Guerra: un confinante che detesta, se il suo blocco è molto più forte, e solo se non è già in guerra.
    if (
      BOTS.declareWars &&
      near.has(other) &&
      opinionOf(state, bot, other) <= rules.war &&
      powerRatio(state, bot, other) >= rules.warRatio &&
      !others.some((o) => atWar(state, bot, o))
    )
      orders.push({ type: "declareWar", against: other });
  }
  return orders;
}

/**
 * Giro di diplomazia dei bot al minuto `t` (a mezzanotte): ogni nazione senza giocatore prende le sue decisioni.
 * Modifica `s` (con gli stessi ordini dei giocatori). True se è cambiato qualcosa.
 */
export function botDiplomacy(s: GameState, world: { map: MapData; nav?: NavData }, t: number): boolean {
  if (!world.nav) return false;
  const w = { map: world.map, nav: world.nav };
  let changed = false;
  const bots = Object.keys(s.nations)
    .filter((n) => !isHuman(s, n) && world.map.provinces.some((p) => s.provinces[p.id]?.owner === n))
    .sort();
  for (const bot of bots)
    for (const order of botOrders(s, world.map, bot, t)) {
      const r = applyOrder(s, w, bot, order);
      if (!r.ok) continue;
      Object.assign(s, r.state);
      changed = true;
    }
  return changed;
}
