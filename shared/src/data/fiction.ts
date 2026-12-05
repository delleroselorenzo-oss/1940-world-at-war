// Partita "fiction" (5/12/2026, docs/game-design.md §13): le nazioni giocabili partono alla pari (game/fiction.ts).

export const FICTION = {
  /** Una città pesa tante volte una campagna nella divisione della produzione della nazione. */
  cityWeight: 3,
  /** La vocazione della nazione (la quinta città) rende tanto in più di quella risorsa. */
  vocationBonus: 0.25,
} as const;
