import { describe, expect, it } from "vitest";
import type { ProvinceLink } from "@waw/shared";
import { ownPieces } from "./LinkLayer.js";

const link = (a: string, b: string): ProvinceLink => ({ a, b, km: 0, road: 1, detour: false, points: [], onRoad: [] });

describe("ownPieces", () => {
  it("disegna una volta sola il tratto in comune di due strade che confluiscono", () => {
    // Dal centro A verso est fino al bivio a 60 km, poi una a nord-est e una a sud-est.
    const first = { link: link("A", "B"), pts: [[0, 0], [100, 0]] as [number, number][] };
    const second = { link: link("A", "C"), pts: [[0, 0], [60, 0], [100, -40]] as [number, number][] };
    const [p1, p2] = ownPieces([first, second]);
    expect(p1).toEqual([{ a: [0, 0], b: [100, 0], s: 0 }]);
    // Della seconda resta solo il ramo dopo il bivio, con la distanza dall'inizio per il tratteggio.
    expect(p2).toHaveLength(1);
    expect(p2![0]!.a).toEqual([60, 0]);
    expect(p2![0]!.s).toBeCloseTo(60);
  });

  it("non tocca le strade senza un centro in comune, anche sulla stessa retta", () => {
    const first = { link: link("A", "B"), pts: [[0, 0], [100, 0]] as [number, number][] };
    const other = { link: link("C", "D"), pts: [[20, 0], [80, 0]] as [number, number][] };
    expect(ownPieces([first, other])[1]).toEqual([{ a: [20, 0], b: [80, 0], s: 0 }]);
  });

  it("toglie solo la parte coperta nel mezzo di un tratto", () => {
    const first = { link: link("A", "B"), pts: [[0, 0], [100, 0]] as [number, number][] };
    const inner = { link: link("A", "C"), pts: [[-50, 0], [30, 0], [50, 0], [150, 0]] as [number, number][] };
    const [, pieces] = ownPieces([first, inner]);
    expect(pieces!.map((p) => [p.a[0], p.b[0]])).toEqual([[-50, 0], [100, 150]]);
  });
});
