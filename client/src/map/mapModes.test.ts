import { describe, expect, it } from "vitest";
import { FILL_ALPHA, fillAlpha, moraleColor } from "./mapModes.js";

describe("colori del morale", () => {
  it("vanno dal rosso mattone allo 0% al verde salvia al 100%, passando per l'ocra", () => {
    expect(moraleColor(0)).toBe("#b86a55");
    expect(moraleColor(50)).toBe("#d9b66a");
    expect(moraleColor(100)).toBe("#86ab80");
  });

  it("restano entro i limiti anche con valori fuori scala", () => {
    expect(moraleColor(-10)).toBe(moraleColor(0));
    expect(moraleColor(130)).toBe(moraleColor(100));
  });
});

describe("forza dei colori delle province", () => {
  it("sul mondo si schiarisce da vicino, in Europa resta uguale", () => {
    expect(fillAlpha("political", 0.05, true)).toBe(FILL_ALPHA.political);
    expect(fillAlpha("political", 1, true)).toBeLessThan(0.6);
    expect(fillAlpha("political", 1, false)).toBe(FILL_ALPHA.political);
    expect(fillAlpha("terrain", 1, true)).toBe(0);
  });
});
