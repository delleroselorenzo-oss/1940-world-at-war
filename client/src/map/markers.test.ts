import { describe, expect, it } from "vitest";
import { gatherMarkers, type MarkerSpot } from "./tokens.js";

// Segnalini della vista da lontano: ognuno sul suo punto, quelli vicini della stessa nazione riuniti con il totale.
function spot(owner: string, x: number, count: number | null, rank = 0) {
  const s = { owner, x, y: 0, count, rank, container: { visible: true }, marker: { shown: null as number | null, setCount(n: number | null) { this.shown = n; } } };
  return s as typeof s & MarkerSpot;
}

describe("segnalini da lontano", () => {
  it("riunisce i vicini della stessa nazione sul punto del più numeroso, senza spostarlo", () => {
    const [a, b, other] = [spot("ITA", 0, 3), spot("ITA", 50, 6), spot("GER", 50, 2)];
    const crowds = gatherMarkers([a, b, other], 0.1); // 50 km = 5 pixel
    expect([a.container.visible, b.container.visible, other.container.visible]).toEqual([false, true, true]);
    expect(b.marker.shown).toBe(9);
    expect(other.marker.shown).toBe(2);
    expect(crowds).toEqual([[50, 0]]);
  });

  it("avvicinandosi si separano; chi è selezionato resta visibile; i convogli non si contano", () => {
    const [a, b] = [spot("ITA", 0, 3, 3), spot("ITA", 50, 6)];
    gatherMarkers([a, b], 0.1);
    expect([a.container.visible, b.container.visible]).toEqual([true, false]);
    expect(gatherMarkers([a, b], 1)).toEqual([]);
    expect([a.marker.shown, b.marker.shown, b.container.visible]).toEqual([3, 6, true]);
    const convoy = spot("ITA", 0, null);
    gatherMarkers([a, convoy], 0.1);
    expect([convoy.container.visible, convoy.marker.shown, a.marker.shown]).toEqual([true, null, 3]);
  });
});
