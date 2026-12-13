import { describe, expect, it } from "vitest";
import { hasAgreement } from "./diplomacy.js";
import { createGame } from "./engine.js";
import { alignWithMap } from "./migrate.js";
import { testWorld } from "./testMaps.js";

describe("salvataggi di una mappa più vecchia", () => {
  const w = testWorld();
  const game = createGame(w.map, { playerNation: "AAA", realNowMs: 0 });
  const [first, second] = w.map.provinces;

  it("una partita già allineata resta la stessa", () => {
    expect(alignWithMap(game, w.map)).toBe(game);
  });

  it("le province nuove si aggiungono come all'inizio della partita, le vecchie si tolgono", () => {
    const provinces: typeof game.provinces = { ...game.provinces, OLD_gone: game.provinces[first!.id]! };
    delete provinces[second!.id];
    const old = { ...game, provinces: { ...provinces, [first!.id]: { ...game.provinces[first!.id]!, morale: 40 } } };
    const aligned = alignWithMap(old, w.map);
    expect(aligned.provinces[second!.id]).toEqual(game.provinces[second!.id]);
    expect(aligned.provinces.OLD_gone).toBeUndefined();
    // Le province che c'erano restano come erano nella partita.
    expect(aligned.provinces[first!.id]!.morale).toBe(40);
  });

  it("una nazione nuova entra con le sue scorte e i suoi rapporti di partenza", () => {
    const map = { ...w.map, scenario: { name: "Prova", date: "1939-06-01", relations: [{ a: "AAA", b: "BBB", alliance: true }] } };
    const full = createGame(map, { playerNation: "AAA", realNowMs: 0 });
    const { BBB: _, ...nations } = full.nations;
    const aligned = alignWithMap({ ...full, nations, relations: {} }, map);
    expect(aligned.nations.BBB).toEqual(full.nations.BBB);
    expect(hasAgreement(aligned, "AAA", "BBB", "alliance")).toBe(true);
  });
});
