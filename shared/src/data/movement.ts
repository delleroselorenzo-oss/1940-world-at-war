// Valori di partenza per il movimento (vedi docs/game-design.md, §8).

export const MOVEMENT = {
  /**
   * Fattore di velocità degli spostamenti: moltiplica la velocità di armate (a piedi, su strada, in treno), navi, trasporti,
   * convogli e aerei. Le distanze restano vere, i tempi si accorciano (l'Europa è grande). Non tocca produzione,
   * costruzioni, lavori e rifornimenti. Anche le soste per salire e scendere dal treno si accorciano allo stesso modo,
   * così il treno conviene sulle stesse distanze di prima. Vedi docs/proposta-rete-strade.md.
   * Dal 19/11/2026 ×6 (prima ×3): il gioco scorreva poco. Le schede dell'interfaccia mostrano le velocità vere
   * (`realKmh` nel client); orari d'arrivo e percorsi usano quelle moltiplicate.
   */
  speedFactor: 6,
  /**
   * Marcia forzata (dal 19/11/2026, come nel gioco di riferimento): un'armata in marcia va più veloce di questo fattore
   * e ogni unità perde questa frazione dei suoi punti vita massimi all'ora di marcia, senza scendere sotto
   * `forcedMarchMinHealth` (la marcia forzata stanca, non uccide). Si spegne all'arrivo o fermandosi.
   */
  forcedMarchSpeed: 2,
  forcedMarchHpPerHour: 0.05,
  forcedMarchMinHealth: 0.1,
  /**
   * Armata malridotta (dal 30/11/2026, come nel gioco di riferimento): sotto questa frazione della vita complessiva
   * rallenta in proporzione, fino a `lowHealthMinSpeed` della velocità a vita zero.
   */
  lowHealthBelow: 0.5,
  lowHealthMinSpeed: 0.5,
  /**
   * In territorio nemico (province di chi è in guerra con lei) un'armata va a questa frazione della velocità,
   * su strada e fuori strada (dal 30/11/2026, come nel gioco di riferimento). Il treno non ci va comunque.
   */
  enemyTerritorySpeed: 0.5,
  /** Fuori strada si va a questa frazione della velocità dell'unità (0,5 fino al 5/12/2026). */
  offRoadFactor: 0.8,
  /**
   * Strada, terreno e territorio nemico insieme non portano mai un'armata sotto questa frazione della sua velocità
   * (5/12/2026, scala di gioco: rallentamenti pochi e chiari, come nel gioco di riferimento). La vita bassa conta a parte.
   */
  minLandShare: 0.5,
  /** Su strada si va alla velocità piena dell'unità. */
  roadFactor: 1,
  /** In treno tutte le unità vanno a questa velocità fissa (media di un convoglio militare con soste e incroci). */
  railSpeedKmh: 35,
  /** Nel proprio territorio, dove il morale della provincia è almeno `railHomeMinMorale`, il treno va più veloce. */
  railHomeSpeedKmh: 55,
  railHomeMinMorale: 70,
  /**
   * Salire o scendere dal treno: tanti minuti per unità, entro questi limiti (vale per ciascuna delle due operazioni).
   * Dal 19/11/2026 zero: il treno si prende da solo dove conviene e le soste rendevano il gioco poco scorrevole.
   */
  railBoardMinutesPerUnit: 0,
  railBoardMinMinutes: 0,
  railBoardMaxMinutes: 0,
  /**
   * Traghetto negli stretti della rete (Messina, Øresund…): sosta per imbarcarsi (accorciata dal fattore di velocità
   * come le soste del treno), poi la traversata alla velocità dei trasporti (`NAVAL.transportKmh`).
   */
  ferryBoardMinutes: 60,
  /**
   * Guado: passare un fiume dove non c'è un ponte (né storico né di barche) costa questa sosta (accorciata dal fattore di
   * velocità come le altre soste). Il percorso a guado si sceglie con l'ordine di marcia (`ford`).
   */
  fordMinutes: 360,
  /** Due armate della stessa nazione ferme entro questa distanza si uniscono. */
  mergeRadiusKm: 3,
} as const;

/** Velocità effettiva sulla mappa di una velocità di tabella (km/h): quella che usano il motore e l'interfaccia. */
export function travelKmh(kmh: number): number {
  return kmh * MOVEMENT.speedFactor;
}

/** Frazione della velocità a piedi su un tratto: strada o fuori strada per terreno e territorio, mai sotto il minimo. */
export function landShare(road: boolean, terrainAndTerritory: number): number {
  return Math.max(MOVEMENT.minLandShare, (road ? MOVEMENT.roadFactor : MOVEMENT.offRoadFactor) * terrainAndTerritory);
}
