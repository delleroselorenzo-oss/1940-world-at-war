// Morale delle province (30/11/2026, docs/game-design.md §4): obiettivo con le influenze, guarnigione e milizia.

export const MORALE = {
  /** A ogni cambio giorno il morale si sposta di questa frazione della distanza dall'obiettivo. */
  dailyStep: 0.22,
  /** Base dell'obiettivo: province della propria nazione (core) e province conquistate. */
  coreBase: 100,
  conqueredBase: 70,
  /** La capitale tiene alto il proprio morale. */
  capitalBonus: 10,
  /**
   * Lontano dalla capitale si tiene meno. La lontananza è in ore di viaggio dalla capitale sulla rete delle strade,
   * passando solo per province proprie: in treno a `capitalRailKmh` dove c'è la ferrovia, altrimenti a `capitalRoadKmh`
   * (velocità vere, senza il fattore degli spostamenti). Una provincia tagliata fuori conta la distanza in linea d'aria a
   * `capitalRoadKmh`. Oltre `capitalFreeHours` si perde `capitalPointsPerHour` per ora, fino a `capitalMaxMalus`.
   */
  capitalRailKmh: 55,
  capitalRoadKmh: 40,
  capitalFreeHours: 4,
  capitalPointsPerHour: 1,
  capitalMaxMalus: 30,
  /**
   * Vicini: media sulle province confinanti, ognuna da −1 (di chi è in guerra con il padrone) a +1 (propria o alleata,
   * in proporzione al suo morale; le altre 0), per questi punti.
   */
  neighborsMax: 10,
  /** Pace: la nazione non è in guerra con nessuno, bonus su tutte le sue province. */
  peaceBonus: 5,
  /**
   * Ufficio di propaganda: ogni livello alza l'obiettivo di `propagandaPerLevel` e compensa `propagandaReliefPerLevel`
   * dei malus della provincia (lontananza, vicini in guerra, armata nemica, fame). In proporzione alla condizione.
   */
  propagandaPerLevel: 10,
  propagandaReliefPerLevel: 0.25,
  /** Un'armata nemica (in guerra con il padrone) dentro la provincia. */
  enemyArmyMalus: 15,
  /** Scorte di cibo a zero: malus su tutte le province della nazione. */
  foodShortageMalus: 30,
  /**
   * Guarnigione: forza delle armate del padrone ferme nella provincia, somma della difesa contro i non corazzati di ogni
   * unità in proporzione alla sua vita (una fanteria sana vale 3). Alza l'obiettivo di questi punti per punto di forza,
   * fino a `garrisonMax`, e combatte la milizia.
   */
  garrisonPointsPerStrength: 1,
  garrisonMax: 15,
  /**
   * Milizia (i partigiani): nelle province conquistate con il morale sotto `militiaBelow` la popolazione si arma contro il
   * padrone, con forza `militiaPerMillion` per milione di abitanti, in proporzione a quanto il morale è sotto la soglia.
   * A ogni cambio giorno, se è più forte della guarnigione, la provincia si ribella e torna alla nazione d'origine.
   */
  militiaBelow: 30,
  militiaPerMillion: 6,
  /**
   * Caduta della capitale (una volta sola, quando la nazione perde la propria): il morale di tutte le sue province scende
   * subito di `capitalFallMalus`; quello delle province che il conquistatore le ha tolto sale subito di `capitalTakenBonus`.
   */
  capitalFallMalus: 20,
  capitalTakenBonus: 10,
  /** Città conquistata (non con una rivolta): il morale delle province conquistate dal vincitore sale subito di tanto. */
  cityTakenBonus: 3,
} as const;
