import { describe, expect, it } from "vitest";
import { VICTORY } from "../data/victory.js";
import { advance, createGame } from "./engine.js";
import { checkVictory, isCity, totalVictoryPoints, victoryPoints, victoryTarget } from "./victory.js";
import { testWorld } from "./testMaps.js";

// Punti vittoria: 10 per città; vince chi arriva alla soglia scelta, o l'ultima nazione giocabile con delle città.

const world = testWorld();
const cities = world.map.provinces.filter(isCity);

describe("punti vittoria", () => {
  it("ogni città vale gli stessi punti; la soglia è la percentuale scelta dei punti della mappa", () => {
    const game = createGame(world.map, { playerNation: "AAA", realNowMs: 0, victoryPercent: 50, playable: ["AAA", "BBB"] });
    expect(totalVictoryPoints(world.map)).toBe(cities.length * VICTORY.cityPoints);
    expect(victoryTarget(game, world.map)).toBe(Math.ceil((cities.length * VICTORY.cityPoints) / 2));
    const own = cities.filter((p) => p.nation === "AAA").length * VICTORY.cityPoints;
    expect(victoryPoints(game, world.map).get("AAA") ?? 0).toBe(own);
  });

  it("vince chi raggiunge la soglia, una volta sola", () => {
    const game = createGame(world.map, { playerNation: "AAA", realNowMs: 0, victoryPercent: 100, playable: ["AAA", "BBB"] });
    expect(checkVictory(game, world.map, 0)).toBe(false);
    for (const p of cities) game.provinces[p.id] = { owner: "AAA", morale: 100 };
    expect(checkVictory(game, world.map, 10)).toBe(true);
    expect(game.victory).toMatchObject({ winner: "AAA", wonAt: 10 });
    expect(game.events.at(-1)).toMatchObject({ type: "victory", nation: "AAA" });
    expect(checkVictory(game, world.map, 20)).toBe(false);
  });

  it("si controlla da sola mentre la partita avanza", () => {
    let game = createGame(world.map, { playerNation: "AAA", realNowMs: 0, victoryPercent: VICTORY.minPercent, playable: ["AAA", "BBB"] });
    game = advance(game, world, 10);
    expect(game.victory?.winner).toBeTruthy();
  });
});
