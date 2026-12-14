import { describe, expect, it } from "vitest";
import { RESEARCH, buildingStrength, levelStrength, maxHpOf, maxLevelOf, researchCost, unitCostAt } from "../data/research.js";
import { modelName } from "../data/unitModels.js";
import { UNIT_TYPES } from "../data/units.js";
import { applyDamage, armyDamage } from "./combat.js";
import { researchChoice } from "./botEconomy.js";
import { advance, createGame } from "./engine.js";
import { applyOrder, type Order } from "./orders.js";
import { nextResearch, researchLevel, researchMissing } from "./research.js";
import type { Army, GameState } from "./state.js";
import { testWorld } from "./testMaps.js";
import { roleSpeed, workMinutes } from "./works.js";

const world = testWorld();
const DAY = 1440;

function newGame(): GameState {
  const game = createGame(world.map, { playerNation: "AAA", realNowMs: 0 });
  for (const n of Object.values(game.nations)) for (const r of Object.keys(n.stock)) n.stock[r as keyof typeof n.stock] = 1_000_000;
  return { ...game, armies: {} };
}

function order(state: GameState, o: Order, nation = "AAA"): GameState {
  const r = applyOrder(state, world, nation, o);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

function army(units: Army["units"]): Army {
  return { id: "x", owner: "AAA", units, position: [0, 0], move: null, attacking: false, halted: null, assault: false, useRail: false, departure: null, task: null };
}

describe("ricerca", () => {
  it("si paga all'inizio e a fine tempo la linea sale di livello", () => {
    let game = order(newGame(), { type: "research", line: "infantry" });
    const { cost, hours } = researchCost("infantry", 2);
    expect(game.nations.AAA!.stock.money).toBe(1_000_000 - cost.money!);
    expect(game.nations.AAA!.research!.active).toHaveLength(1);
    game = advance(game, world, hours * 60 - 1);
    expect(researchLevel(game, "AAA", "infantry")).toBe(1);
    game = advance(game, world, hours * 60);
    expect(researchLevel(game, "AAA", "infantry")).toBe(2);
    expect(game.nations.AAA!.research!.active).toHaveLength(0);
    expect(game.events.some((e) => e.type === "researched" && e.by === "AAA" && e.line === "infantry" && e.level === 2)).toBe(true);
  });

  it("i livelli si aprono per giorno di partita e uno dopo l'altro", () => {
    let game = newGame();
    game = { ...game, nations: { ...game.nations, AAA: { ...game.nations.AAA!, research: { levels: { infantry: 2 }, active: [] } } } };
    expect(nextResearch(game, "AAA", "infantry")!.level).toBe(3);
    expect(researchMissing(game, "AAA", "infantry")).toContain(`dal giorno ${RESEARCH.availableDay[3]}`);
    game = advance(game, world, (RESEARCH.availableDay[3]! - 1) * DAY);
    expect(researchMissing(game, "AAA", "infantry")).toBeNull();
  });

  it("al massimo due ricerche insieme, mai due volte la stessa linea; annullando si riprende tutto", () => {
    let game = order(newGame(), { type: "research", line: "infantry" });
    expect(applyOrder(game, world, "AAA", { type: "research", line: "infantry" }).ok).toBe(false);
    game = order(game, { type: "research", line: "artillery" });
    const third = applyOrder(game, world, "AAA", { type: "research", line: "lightTank" });
    expect(third.ok).toBe(false);
    game = order(game, { type: "cancelResearch", line: "artillery" });
    expect(game.nations.AAA!.stock.money).toBe(1_000_000 - researchCost("infantry", 2).cost.money!);
    expect(order(game, { type: "research", line: "lightTank" }).nations.AAA!.research!.active).toHaveLength(2);
  });

  it("le unità nascono al livello ricercato, costano di più e hanno più vita", () => {
    let game = newGame();
    game = { ...game, nations: { ...game.nations, AAA: { ...game.nations.AAA!, research: { levels: { infantry: 3 }, active: [] } } } };
    const before = game.nations.AAA!.stock.money;
    game = order(game, { type: "recruit", province: "A1", unitType: "infantry" });
    expect(before - game.nations.AAA!.stock.money).toBe(unitCostAt("infantry", 3).money);
    expect(unitCostAt("infantry", 3).money).toBe(UNIT_TYPES.infantry.cost.money! * 1.5);
    game = advance(game, world, 2 * DAY);
    const unit = Object.values(game.armies).filter((a) => a.owner === "AAA").flatMap((a) => a.units)[0]!;
    expect(unit.level).toBe(3);
    expect(unit.hp).toBe(UNIT_TYPES.infantry.hp * levelStrength(3));
  });

  it("un'unità di livello alto fa più danni e regge di più", () => {
    const low = army([{ id: "a", type: "infantry", hp: UNIT_TYPES.infantry.hp }]);
    const high = army([{ id: "b", type: "infantry", hp: maxHpOf({ type: "infantry", level: 5 }), level: 5 }]);
    expect(armyDamage(high, "soft")).toBeCloseTo(armyDamage(low, "soft") * 2);
    // Lo stesso danno toglie alla seconda la metà della vita in proporzione.
    const hit = { soft: 10, light: 0, heavy: 0 };
    const [a] = applyDamage(low.units.map((u) => ({ ...u })), hit);
    const [b] = applyDamage(high.units.map((u) => ({ ...u })), hit);
    expect(a!.hp / UNIT_TYPES.infantry.hp).toBeCloseTo(1 / 3);
    expect(b!.hp / maxHpOf(b!)).toBeCloseTo(2 / 3);
  });

  it("i bot ricercano la linea delle unità che hanno di più", () => {
    const game = newGame();
    const bots: GameState = {
      ...game,
      armies: {
        x: { ...army([{ id: "a", type: "infantry", hp: 15 }, { id: "b", type: "infantry", hp: 15 }, { id: "c", type: "artillery", hp: 10 }]), owner: "BBB" },
      },
    };
    expect(researchChoice(bots, "BBB")).toBe("infantry");
  });
});

describe("linee corte", () => {
  it("genio e sanità si fermano al livello 3", () => {
    let game = newGame();
    game = { ...game, nations: { ...game.nations, AAA: { ...game.nations.AAA!, research: { levels: { medic: 3, engineer: 2 }, active: [] } } } };
    expect(nextResearch(game, "AAA", "medic")).toBeNull();
    expect(nextResearch(game, "AAA", "engineer")!.level).toBe(3);
  });
});

describe("genio e sanità", () => {
  it("il livello non cambia combattimento e vita, ma accelera il lavoro", () => {
    const medic = { id: "m", type: "medic" as const, hp: UNIT_TYPES.medic.hp, level: 3 };
    expect(maxHpOf(medic)).toBe(UNIT_TYPES.medic.hp);
    expect(armyDamage(army([medic]), "soft")).toBeCloseTo(armyDamage(army([{ ...medic, level: 1 }]), "soft"));
    const eng = army([{ id: "e", type: "engineer", hp: UNIT_TYPES.engineer.hp, level: 3 }]);
    expect(roleSpeed(eng, "engineer")).toBeCloseTo(1.5);
    expect(workMinutes("pontoon", 1, 1, roleSpeed(eng, "engineer"))).toBeCloseTo(workMinutes("pontoon", 1) / 1.5);
  });
});

describe("guastatori", () => {
  it("il genio di livello 3 attacca i corazzati più forte, ma non difende meglio", () => {
    const e1 = army([{ id: "e", type: "engineer", hp: UNIT_TYPES.engineer.hp }]);
    const e3 = army([{ id: "e", type: "engineer", hp: UNIT_TYPES.engineer.hp, level: 3 }]);
    expect(armyDamage(e3, "heavy", true)).toBeCloseTo(armyDamage(e1, "heavy", true) * 1.5);
    expect(armyDamage(e3, "soft", true)).toBeCloseTo(armyDamage(e1, "soft", true));
    expect(armyDamage(e3, "heavy", false)).toBeCloseTo(armyDamage(e1, "heavy", false));
    expect(buildingStrength({ type: "engineer", level: 3 })).toBe(2);
  });
});

describe("contraerea semovente", () => {
  it("è più veloce e corazzata della trainata, un po' meno forte contro gli aerei, e ha la sua linea di ricerca", () => {
    const towed = UNIT_TYPES.antiAircraft;
    const mobile = UNIT_TYPES.mobileAntiAir;
    expect(mobile.speedKmh).toBeGreaterThan(towed.speedKmh);
    expect(mobile.armor).toBe("light");
    expect(mobile.antiAir).toBeLessThan(towed.antiAir);
    expect(mobile.building).toBe("artilleryFactory");
    expect(maxLevelOf("mobileAntiAir")).toBe(5);
    expect(modelName("nazi", "mobileAntiAir", 5)).toBe("Ostwind");
  });
});
