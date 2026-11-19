import { describe, expect, it } from "vitest";
import { SHIP_TYPES } from "../data/naval.js";
import { applyShipDamage } from "./navalCombat.js";
import type { Ship } from "./state.js";

// Ripartizione del danno del wiki del riferimento anche per le navi (gli aerei usano la stessa `spreadDamage`).

const ship = (id: string, type: Ship["type"]): Ship => ({ id, type, hp: SHIP_TYPES[type].hp });

describe("danno alle navi come nel wiki", () => {
  it("tra i tipi in base al numero, in parti uguali sopra metà vita", () => {
    const ships = [ship("a", "destroyer"), ship("b", "destroyer"), ship("c", "cruiser")];
    const left = applyShipDamage(ships, { surface: 30, sub: 0 });
    expect(left).toHaveLength(3);
    // 2/3 ai cacciatorpediniere (10 a testa), 1/3 all'incrociatore.
    expect(left.map((s) => s.hp)).toEqual([SHIP_TYPES.destroyer.hp - 10, SHIP_TYPES.destroyer.hp - 10, SHIP_TYPES.cruiser.hp - 10]);
  });

  it("sotto metà vita del tipo le navi affondano una alla volta", () => {
    const hp = SHIP_TYPES.destroyer.hp;
    const ships = [ship("a", "destroyer"), ship("b", "destroyer")];
    const left = applyShipDamage(ships, { surface: hp * 1.5, sub: 0 });
    expect(left).toHaveLength(1);
    expect(left[0]!.hp).toBeCloseTo(hp / 2, 5);
  });
});
