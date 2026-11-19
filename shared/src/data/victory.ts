// Punti vittoria (vedi docs/game-design.md, §10, deciso il 18/11/2026): ogni città vale gli stessi punti, capitali comprese;
// vince chi arriva alla soglia (percentuale dei punti di tutta la mappa, scelta da chi crea la partita) o resta l'ultima
// nazione giocabile con delle città.

export const VICTORY = {
  cityPoints: 10,
  /** Soglia di partenza, in percentuale dei punti della mappa. */
  defaultPercent: 35,
  /** Limiti della soglia che si può scegliere. */
  minPercent: 10,
  maxPercent: 100,
  /** Nazioni giocabili di partenza: quelle con almeno tante città. */
  playableMinCities: 5,
} as const;
