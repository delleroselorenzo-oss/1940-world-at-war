import { describe, expect, it } from "vitest";
import { COMBAT } from "../data/combat.js";
import { MORALE } from "../data/morale.js";
import { UNIT_TYPES, type UnitTypeId } from "../data/units.js";
import type { LngLat } from "../map/types.js";
import { advance, createGame } from "./engine.js";
import { applyCapitalFall, applyCityTaken, capitalHours, militiaStrength, moraleContext, moraleTarget, nextMorale } from "./morale.js";
import type { Army, GameState } from "./state.js";
import { cell, testWorld } from "./testMaps.js";

// Morale delle province (30/11/2026): obiettivo con le influenze, milizia contro guarnigione, caduta della capitale.

// Il mondo di prova con le confinanti in fila (A1–A2–A3–B1): la mappa di base non le ha.
const base = testWorld();
const CHAIN = ["A1", "A2", "A3", "B1"];
const world = {
  ...base,
  map: {
    ...base.map,
    provinces: base.map.provinces.map((p) => {
      const i = CHAIN.indexOf(p.id);
      const ids = i < 0 ? [] : [CHAIN[i - 1], CHAIN[i + 1]].filter((x): x is string => !!x);
      return { ...p, neighbors: ids.map((id) => ({ id, distanceKm: 55 })) };
    }),
  },
};
const WAR = { "AAA|BBB": { war: true, passage: false, sharedVision: false } };

function newGame(): GameState {
  const game = createGame(world.map, { playerNation: "AAA", realNowMs: 0, seed: 0 });
  for (const n of Object.values(game.nations)) for (const r of Object.keys(n.stock)) n.stock[r as keyof typeof n.stock] = 100_000;
  return { ...game, armies: {} };
}

function place(state: GameState, id: string, owner: string, at: LngLat, units: UnitTypeId[], health = 1): GameState {
  const army: Army = {
    id,
    owner,
    position: at,
    move: null,
    attacking: false,
    halted: null,
    assault: false,
    useRail: false,
    departure: null,
    task: null,
    units: units.map((type, i) => ({ id: `${id}u${i}`, type, hp: UNIT_TYPES[type].hp * health })),
  };
  return { ...state, armies: { ...state.armies, [id]: army } };
}

const target = (game: GameState, id: string) => moraleTarget(moraleContext(game, world.map, world.nav, game.time), id);
const factor = (game: GameState, id: string, f: string) => target(game, id).factors.find((x) => x.id === f)?.value ?? 0;
/** B1 (capitale di BBB) conquistata da AAA con questo morale. */
const conquered = (game: GameState, morale: number): GameState => ({ ...game, provinces: { ...game.provinces, B1: { owner: "AAA", morale } } });

describe("obiettivo di morale", () => {
  it("base piena in casa, più bassa nelle conquistate; la capitale ha il suo bonus", () => {
    const game = newGame();
    expect(factor(game, "A2", "base")).toBe(MORALE.coreBase);
    expect(factor(game, "A1", "capital")).toBe(MORALE.capitalBonus);
    expect(factor(conquered(game, 50), "B1", "base")).toBe(MORALE.conqueredBase);
  });

  it("l'obiettivo resta tra 0 e 100, ma una conquistata può arrivare in alto con vicini e guarnigione", () => {
    let game = conquered(newGame(), 50);
    const bare = target(game, "B1").target;
    expect(bare).toBeGreaterThan(MORALE.conqueredBase); // A3, vicina e propria al 100%, aiuta
    game = place(game, "g", "AAA", cell(17, 2), ["infantry", "infantry", "infantry", "infantry", "infantry"]);
    expect(factor(game, "B1", "garrison")).toBe(MORALE.garrisonMax);
    expect(target(game, "B1").target).toBe(Math.min(100, bare + MORALE.garrisonMax));
    expect(target(newGame(), "A1").target).toBe(100);
  });

  it("i vicini di chi è in guerra con il padrone pesano, un'armata nemica dentro pure", () => {
    let game = newGame();
    const peace = factor(game, "A3", "neighbors");
    game = { ...game, relations: WAR };
    expect(factor(game, "A3", "neighbors")).toBeLessThan(peace);
    expect(factor(game, "A3", "enemyArmy")).toBe(0);
    game = place(game, "y", "BBB", cell(12, 2), ["infantry"]);
    expect(factor(game, "A3", "enemyArmy")).toBe(-MORALE.enemyArmyMalus);
  });

  it("senza cibo tutte le province della nazione hanno il malus", () => {
    const game = newGame();
    game.nations.AAA!.stock.food = 0;
    expect(factor(game, "A2", "food")).toBe(-MORALE.foodShortageMalus);
    expect(factor(game, "B1", "food")).toBe(0);
  });

  it("la guarnigione conta la difesa delle unità in proporzione alla vita, solo le armate ferme del padrone", () => {
    let game = place(newGame(), "g", "AAA", cell(7, 2), ["infantry"], 0.5);
    expect(target(game, "A2").garrison).toBeCloseTo(UNIT_TYPES.infantry.defense.soft / 2, 1);
    game = place(game, "o", "BBB", cell(7, 3), ["infantry"]);
    expect(target(game, "A2").garrison).toBeCloseTo(UNIT_TYPES.infantry.defense.soft / 2, 1);
  });

  it("a ogni cambio giorno il morale si sposta di una parte della distanza dall'obiettivo", () => {
    const start = conquered(newGame(), COMBAT.conqueredMorale);
    const goal = target(start, "B1").target;
    const day = advance(start, world, 1440);
    expect(day.provinces.B1!.morale).toBeCloseTo(nextMorale(COMBAT.conqueredMorale, goal), 5);
    expect(nextMorale(50, 80)).toBeCloseTo(50 + 30 * MORALE.dailyStep);
    expect(nextMorale(79.8, 80)).toBe(80);
  });
});

describe("fattori positivi", () => {
  it("pace: bonus a tutte le province di chi non è in guerra con nessuno", () => {
    const game = newGame();
    expect(factor(game, "A2", "peace")).toBe(MORALE.peaceBonus);
    expect(factor({ ...game, relations: WAR }, "A2", "peace")).toBe(0);
  });

  it("propaganda: alza l'obiettivo e compensa una parte dei malus, in proporzione alla condizione", () => {
    let game: GameState = { ...newGame(), relations: WAR };
    game = place(game, "y", "BBB", cell(12, 2), ["infantry"]);
    const malus = target(game, "A3").factors.filter((f) => f.value < 0).reduce((n, f) => n - f.value, 0);
    expect(malus).toBeGreaterThan(0);
    const before = target(game, "A3").target;
    game = { ...game, buildings: { ...game.buildings, A3: { propaganda: 2 } } };
    expect(factor(game, "A3", "propaganda")).toBe(2 * MORALE.propagandaPerLevel);
    expect(factor(game, "A3", "propagandaRelief")).toBeCloseTo(2 * MORALE.propagandaReliefPerLevel * malus, 1);
    expect(target(game, "A3").target).toBeGreaterThan(before);
    // Danneggiato a metà vale la metà.
    game = { ...game, buildingCondition: { A3: { propaganda: 0.5 } } };
    expect(factor(game, "A3", "propaganda")).toBe(MORALE.propagandaPerLevel);
  });

  it("città conquistata: su subito il morale delle province conquistate dal vincitore, non delle sue", () => {
    const game = newGame();
    game.provinces.B1 = { owner: "AAA", morale: 40 };
    expect(applyCityTaken(game, world.map, "B1", "AAA")).toBe(true);
    expect(game.provinces.B1!.morale).toBe(40 + MORALE.cityTakenBonus);
    expect(game.provinces.A2!.morale).toBe(100);
    expect(applyCityTaken(game, world.map, "A2", "AAA")).toBe(false);
  });

  it("lontananza in ore di viaggio dalla capitale: senza rete in linea d'aria a velocità di treno", () => {
    const game = newGame();
    const ctx = moraleContext(game, world.map, world.nav, 0);
    expect(capitalHours(ctx, "AAA", "A1", "A1")).toBe(0);
    expect(capitalHours(ctx, "AAA", "A1", "A3")).toBeGreaterThan(capitalHours(ctx, "AAA", "A1", "A2"));
  });
});

describe("milizia e rivolte", () => {
  it("nelle conquistate sotto il 30% nasce la milizia, nelle province di casa mai", () => {
    const game = conquered(newGame(), 10);
    expect(militiaStrength(game, world.map, "B1")).toBeGreaterThan(0);
    expect(militiaStrength(conquered(newGame(), MORALE.militiaBelow), world.map, "B1")).toBe(0);
    const home = { ...newGame(), provinces: { ...newGame().provinces, A2: { owner: "AAA", morale: 5 } } };
    expect(militiaStrength(home, world.map, "A2")).toBe(0);
  });

  it("senza guarnigione la milizia vince: la provincia torna alla nazione d'origine, gli edifici perdono un livello", () => {
    const game = advance(conquered(newGame(), 0), world, 1440);
    expect(game.events.find((e) => e.type === "revolt")).toMatchObject({ province: "B1", from: "AAA", to: "BBB" });
    expect(game.provinces.B1!.owner).toBe("BBB");
    expect(game.buildings.B1).toEqual({ barracks: 1 });
  });

  it("una guarnigione più forte della milizia la tiene: niente rivolta e il morale sale", () => {
    let game = conquered(newGame(), 0);
    // B1 ha 2 milioni di abitanti: una sanità non basta, tre fanterie sì.
    const alone = place(game, "g", "AAA", cell(17, 2), ["medic"]);
    expect(advance(alone, world, 1440).provinces.B1!.owner).toBe("BBB");
    game = place(game, "g", "AAA", cell(17, 2), ["infantry", "infantry", "infantry"]);
    game = advance(game, world, 1440);
    expect(game.provinces.B1!.owner).toBe("AAA");
    expect(game.provinces.B1!.morale).toBeGreaterThan(0);
    expect(game.events.some((e) => e.type === "revolt")).toBe(false);
  });

  it("niente caso: a passi o in un colpo dà lo stesso risultato", () => {
    const start = conquered(newGame(), 0);
    let stepped = start;
    for (let t = 0; t <= 1440; t += 97) stepped = advance(stepped, world, t);
    stepped = advance(stepped, world, 1440);
    expect(stepped.provinces.B1).toEqual(advance(start, world, 1440).provinces.B1);
  });
});

describe("caduta della capitale", () => {
  it("una volta sola: giù il morale di chi la perde, su quello delle province che il conquistatore gli ha tolto", () => {
    const game = newGame();
    // BBB ha già preso A3 ad AAA, ora prende anche A1, la capitale di AAA.
    game.provinces.A3 = { owner: "BBB", morale: 40 };
    game.provinces.A1 = { owner: "BBB", morale: COMBAT.conqueredMorale };
    game.provinces.A2 = { owner: "AAA", morale: 90 };
    expect(applyCapitalFall(game, world.map, "A1", "AAA", "BBB")).toBe(true);
    expect(game.provinces.A2!.morale).toBe(90 - MORALE.capitalFallMalus);
    expect(game.provinces.A3!.morale).toBe(40 + MORALE.capitalTakenBonus);
    expect(game.provinces.A1!.morale).toBe(COMBAT.conqueredMorale + MORALE.capitalTakenBonus);
    // Le province di BBB che erano sue dall'inizio non cambiano.
    expect(game.provinces.B1!.morale).toBe(100);
  });

  it("non vale per una provincia che non è la capitale di chi la perde", () => {
    const game = newGame();
    expect(applyCapitalFall(game, world.map, "A2", "AAA", "BBB")).toBe(false);
    expect(applyCapitalFall(game, world.map, "B1", "AAA", "BBB")).toBe(false);
  });
});
