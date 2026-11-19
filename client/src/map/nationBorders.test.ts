import { describe, expect, it } from "vitest";
import { isNationBorder, projectBorders } from "./nationBorders.js";

describe("confini tra province e tra stati", () => {
  const edges = projectBorders(
    [
      { a: "A", b: "B", points: [[0, 0], [0, 1]] },
      { a: "A", b: "", points: [[0, 1], [1, 1]] },
      { a: "B", b: "*", points: [[1, 0], [2, 0]] },
    ],
    ([lng, lat]) => [lng * 10, -lat * 10],
  );

  it("proietta i punti e riconosce mare e terra straniera", () => {
    expect(edges[0]).toMatchObject({ province: "A", neighbor: "B", foreign: false, coords: [0, -0, 0, -10] });
    expect(edges[1]).toMatchObject({ neighbor: null, foreign: false });
    expect(edges[2]).toMatchObject({ neighbor: null, foreign: true });
  });

  it("è confine di stato tra proprietari diversi e con la terra straniera, mai sulla costa", () => {
    const same = (id: string) => ({ A: "X", B: "X" })[id];
    const split = (id: string) => ({ A: "X", B: "Y" })[id];
    expect(edges.map((e) => isNationBorder(e, same))).toEqual([false, false, true]);
    expect(edges.map((e) => isNationBorder(e, split))).toEqual([true, false, true]);
  });
});
