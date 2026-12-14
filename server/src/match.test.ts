import { describe, expect, it } from "vitest";
import { atWar, isHuman } from "@waw/shared";
import { testWorld } from "../../shared/src/game/testMaps.js";
import { Match } from "./match.js";

const start = Date.UTC(2026, 11, 14);
const newMatch = () => Match.create(testWorld(), { mode: "historic", speed: 1, playable: ["AAA", "BBB"] }, start);

describe("partita condivisa", () => {
  it("all'inizio tutte le nazioni sono dei bot; chi entra toglie la sua al bot", () => {
    const match = newMatch();
    expect(isHuman(match.state, "AAA")).toBe(false);
    const joined = match.join("AAA", undefined);
    expect(joined.ok).toBe(true);
    expect(isHuman(match.state, "AAA")).toBe(true);
    expect(isHuman(match.state, "BBB")).toBe(false);
  });

  it("una nazione presa si riprende solo con il suo token", () => {
    const match = newMatch();
    const first = match.join("AAA", undefined);
    if (!first.ok) throw new Error(first.error);
    expect(match.join("AAA", undefined).ok).toBe(false);
    expect(match.join("AAA", "sbagliato").ok).toBe(false);
    expect(match.join("AAA", first.token)).toEqual({ ok: true, token: first.token });
  });

  it("solo le nazioni giocabili", () => {
    const match = Match.create(testWorld(), { mode: "historic", speed: 1, playable: ["AAA"] }, start);
    expect(match.join("BBB", undefined).ok).toBe(false);
    expect(match.lobby(new Set()).nations.map((n) => n.id)).toEqual(["AAA"]);
    expect(() => Match.create(testWorld(), { mode: "historic", speed: 1, playable: ["ZZZ"] }, start)).toThrow();
  });

  it("gli ordini valgono solo per la propria nazione e passano dalle validazioni del motore", () => {
    const match = newMatch();
    match.join("AAA", undefined);
    const enemyArmy = Object.values(match.state.armies).find((a) => a.owner === "BBB")!;
    expect(match.order("BBB", { type: "stop", army: enemyArmy.id }, start)).toBe("Non guidi questa nazione.");
    expect(match.order("AAA", { type: "stop", army: enemyArmy.id }, start)).not.toBeNull();
    expect(match.order("AAA", { type: "declareWar", against: "BBB" }, start + 60_000)).toBeNull();
    expect(atWar(match.state, "AAA", "BBB")).toBe(true);
    expect(match.state.time).toBeCloseTo(1);
  });

  it("un ordine malformato non ferma la partita", () => {
    const match = newMatch();
    match.join("AAA", undefined);
    const before = match.state;
    expect(match.order("AAA", { type: "move", army: "nessuna", target: null } as never, start)).not.toBeNull();
    expect(match.order("AAA", { type: "inventato" } as never, start)).not.toBeNull();
    expect(match.state.armies).toBe(before.armies);
  });

  it("il tempo segue l'orologio reale e la velocità", () => {
    const match = Match.create(testWorld(), { mode: "historic", speed: 10, playable: ["AAA", "BBB"] }, start);
    match.catchUp(start + 3 * 60_000);
    expect(match.state.time).toBeCloseTo(30);
  });

  it("il salvataggio si riprende con le stesse nazioni prese", () => {
    const match = newMatch();
    const joined = match.join("BBB", undefined);
    if (!joined.ok) throw new Error(joined.error);
    const again = new Match(testWorld(), JSON.parse(JSON.stringify(match.toSaved())));
    expect(isHuman(again.state, "BBB")).toBe(true);
    expect(again.join("BBB", joined.token).ok).toBe(true);
    expect(again.lobby(new Set(["BBB"])).nations.find((n) => n.id === "BBB")).toMatchObject({ taken: true, online: true });
  });
});
