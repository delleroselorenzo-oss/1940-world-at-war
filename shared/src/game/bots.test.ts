import { describe, expect, it } from "vitest";
import { BOTS, PERSONALITIES } from "../data/bots.js";
import { UNIT_TYPES, type UnitTypeId } from "../data/units.js";
import type { LngLat } from "../map/types.js";
import { attitudeOf, botAnswer, fearOf, powerRatio } from "./botMind.js";
import { botOrders } from "./bots.js";
import { hasEmbargo, opinionKey, pairKey } from "./diplomacy.js";
import { advance, createGame } from "./engine.js";
import type { Army, GameState } from "./state.js";
import { cell, testWorld } from "./testMaps.js";

// Diplomazia dei bot (5/12/2026): opinione + paura e le soglie del carattere (BBB è prudente).

const world = testWorld();
const RULES = PERSONALITIES.cautious;

function game(): GameState {
  return { ...createGame(world.map, { playerNation: "AAA", realNowMs: 0, seed: 0 }), armies: {} };
}

function army(g: GameState, id: string, owner: string, at: LngLat, n: number, type: UnitTypeId = "infantry"): void {
  const a: Army = { id, owner, position: at, move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null, units: Array.from({ length: n }, (_, i) => ({ id: `${id}u${i}`, type, hp: UNIT_TYPES[type].hp })) };
  g.armies[id] = a;
}

const withOpinion = (g: GameState, of: string, toward: string, value: number): GameState => ({ ...g, opinions: { ...g.opinions, [opinionKey(of, toward)]: value } });

describe("forza e paura", () => {
  it("il blocco più forte fa paura al più debole, non il contrario", () => {
    const g = game();
    army(g, "a", "AAA", cell(2, 2), 8);
    army(g, "b", "BBB", cell(17, 2), 2);
    expect(powerRatio(g, "AAA", "BBB")).toBeGreaterThan(3);
    expect(fearOf(g, "BBB", "AAA")).toBeGreaterThan(0);
    expect(fearOf(g, "AAA", "BBB")).toBe(0);
    expect(attitudeOf(g, "BBB", "AAA")).toBeGreaterThan(attitudeOf(g, "AAA", "BBB") - 1);
  });
});

describe("risposte dei bot", () => {
  it("il passaggio solo con un atteggiamento abbastanza buono; la paura aiuta", () => {
    let g = withOpinion(game(), "BBB", "AAA", 0);
    army(g, "a", "AAA", cell(2, 2), 1);
    army(g, "b", "BBB", cell(17, 2), 1);
    expect(botAnswer(g, "BBB", "AAA", "passage").accept).toBe(false);
    g = withOpinion(g, "BBB", "AAA", RULES.passage + 1);
    expect(botAnswer(g, "BBB", "AAA", "passage").accept).toBe(true);
    // Senza simpatia ma con un vicino molto più forte, il passaggio si concede per paura.
    g = withOpinion(g, "BBB", "AAA", 10);
    army(g, "a", "AAA", cell(2, 2), 40);
    expect(botAnswer(g, "BBB", "AAA", "passage").accept).toBe(true);
  });

  it("chi sta perdendo accetta subito tregua e pace", () => {
    const g = game();
    g.relations[pairKey("AAA", "BBB")] = { war: true, warSince: 0, passage: false, sharedVision: false };
    army(g, "b", "BBB", cell(17, 2), 3);
    expect(botAnswer(g, "BBB", "AAA", "truce").accept).toBe(false);
    army(g, "a", "AAA", cell(2, 2), 10);
    expect(botAnswer(g, "BBB", "AAA", "peace").accept).toBe(true);
  });
});

describe("decisioni del giorno", () => {
  it("con un'opinione molto bassa: embargo e regole negli stretti; guerra solo a un confinante e se è molto più forte", () => {
    const g = withOpinion(game(), "BBB", "AAA", -90);
    army(g, "b", "BBB", cell(17, 2), 40);
    const orders = botOrders(g, world.map, "BBB", 0);
    expect(orders).toContainEqual({ type: "setEmbargo", against: "AAA", on: true });
    expect(orders).toContainEqual({ type: "setStraitPolicy", against: "AAA", policy: { mode: "seize" } });
    // Nel mondo di prova B1 non confina con nessuno: niente guerra.
    expect(orders.some((o) => o.type === "declareWar")).toBe(false);
    // Con B1 confinante con A3: guerra (BOTS.declareWars è acceso).
    expect(BOTS.declareWars).toBe(true);
    const bordered = { ...world.map, provinces: world.map.provinces.map((p) => (p.id === "B1" ? { ...p, neighbors: [{ id: "A3", distanceKm: 55 }] } : p)) };
    expect(botOrders(g, bordered, "BBB", 0)).toContainEqual({ type: "declareWar", against: "AAA" });
    // Ma non se AAA è forte quanto lui.
    army(g, "a", "AAA", cell(2, 2), 40);
    expect(botOrders(g, bordered, "BBB", 0).some((o) => o.type === "declareWar")).toBe(false);
  });

  it("a mezzanotte il bot agisce: in guerra e perdente propone la pace al giocatore", () => {
    let g = game();
    g.relations[pairKey("AAA", "BBB")] = { war: true, warSince: 0, passage: false, sharedVision: false };
    army(g, "a", "AAA", cell(2, 2), 10);
    army(g, "b", "BBB", cell(17, 2), 1);
    g = advance(g, world, 1440);
    expect(g.proposals.find((p) => p.from === "BBB" && p.to === "AAA")).toMatchObject({ kind: "peace", status: "pending" });
  });

  it("con chi gli piace propone un accordo (al giocatore entro una settimana), una sola proposta e niente doppioni", () => {
    // Molta simpatia: l'opinione scende piano verso la base e resta sopra la soglia per tutta la settimana.
    let g = withOpinion(game(), "BBB", "AAA", 100);
    g = advance(g, world, (BOTS.humanProposalEveryDays + 1) * 1440);
    const mine = g.proposals.filter((p) => p.from === "BBB" && p.to === "AAA");
    expect(mine).toHaveLength(1);
    g = advance(g, world, (BOTS.humanProposalEveryDays + 3) * 1440);
    expect(g.proposals.filter((p) => p.from === "BBB" && p.to === "AAA")).toHaveLength(1);
  });

  it("a un giocatore un bot pensa a un accordo una volta a settimana, nel suo giorno; dopo un no (o nessuna risposta) quella cosa non torna per due settimane", () => {
    const g = withOpinion(game(), "BBB", "AAA", 60);
    const offer = (h: GameState, day: number) => botOrders(h, world.map, "BBB", day * 1440).find((o) => o.type === "propose" && o.to === "AAA");
    const week = BOTS.humanProposalEveryDays;
    const days = Array.from({ length: 2 * week }, (_, d) => d).filter((d) => offer(g, d));
    expect(days).toHaveLength(2);
    const [d] = days as [number];
    expect(days[1]).toBe(d + week);
    const kind = (offer(g, d) as { kind: "sharedVision" }).kind;
    // Senza risposta vale come un no: una settimana dopo quella cosa non torna, dopo tre sì.
    const expired = { ...g, proposals: [{ id: "x", from: "BBB", to: "AAA", kind, time: d * 1440, expiresAt: (d + 3) * 1440, status: "expired" as const, closedAt: (d + 3) * 1440 }] };
    expect(BOTS.humanRetryDays).toBeGreaterThan(week);
    expect(offer(expired, d + week)).toBeUndefined();
    expect(offer(expired, d + 3 * week)).toBeDefined();
  });

  it("l'embargo si toglie quando l'atteggiamento risale", () => {
    let g = withOpinion(game(), "BBB", "AAA", -90);
    g = advance(g, world, 1440);
    expect(hasEmbargo(g, "BBB", "AAA")).toBe(true);
    g = withOpinion(g, "BBB", "AAA", 30);
    g = advance(g, world, 2 * 1440);
    expect(hasEmbargo(g, "BBB", "AAA")).toBe(false);
  });
});
