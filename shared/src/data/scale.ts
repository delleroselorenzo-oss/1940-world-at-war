// Scala di gioco delle distanze di combattimento (5/12/2026). La mappa è in km veri, ma come nel gioco di riferimento
// gittate e vista sono allungate in proporzione alle province (larghe circa 120 km): l'artiglieria copre un terzo di
// provincia e i cerchi si leggono a occhio. Le schede mostrano i valori veri (come le velocità con `MOVEMENT.speedFactor`).

export const SCALE = {
  /** Gittate, vista e distanza di scoperta dei sottomarini sulla mappa = valori veri × questo. Gli aerei no (già lunghi). */
  combatKm: 3.5,
} as const;

/** Distanza di gioco (sulla mappa) da quella vera. */
export function gameKm(realKm: number): number {
  return realKm * SCALE.combatKm;
}
