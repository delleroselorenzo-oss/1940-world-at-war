// Bot delle nazioni senza giocatore: carattere e soglie della diplomazia (5/12/2026, docs/game-design.md §11).
// Ogni giorno un bot guarda, per ogni altra nazione, l'opinione che ne ha più la paura (quanto l'altro blocco è più forte
// del suo) e decide: proposte, risposte, embargo, regole negli stretti, revoca degli accordi, guerra.

export type BotPersonality = "aggressive" | "opportunist" | "cautious" | "neutral";

export const PERSONALITY_NAMES: Record<BotPersonality, string> = {
  aggressive: "aggressiva",
  opportunist: "opportunista",
  cautious: "prudente",
  neutral: "neutrale",
};

/** Soglie di un carattere. Le soglie si confrontano con l'atteggiamento: opinione + paura (tranne la guerra: solo opinione). */
export interface PersonalityRules {
  /** Dichiara guerra a un confinante con l'opinione sotto questa soglia, se il suo blocco è `warRatio` volte più forte. */
  war: number;
  warRatio: number;
  /** Propone o accetta un'alleanza da questo atteggiamento (con un nemico in comune, o 30 punti più su senza). */
  alliance: number;
  /** Propone o accetta il diritto di passaggio (gli alleati sempre). */
  passage: number;
  /** Propone o accetta la mappa condivisa. */
  sharedVision: number;
  /** Mette l'embargo sotto questa soglia (lo toglie 20 punti più su). */
  embargo: number;
  /** Negli stretti che controlla: pedaggio sotto `toll`, sequestro sotto `seize`. */
  toll: number;
  seize: number;
  /** Accetta (o propone) la tregua dopo tante ore di guerra, la pace dopo tanti giorni; prima se sta perdendo. */
  truceHours: number;
  peaceDays: number;
  /** Quanto pesa la paura: 0 = mai, 1 = normale, 2 = molto. */
  fear: number;
}

export const PERSONALITIES: Record<BotPersonality, PersonalityRules> = {
  aggressive: { war: -40, warRatio: 1.5, alliance: 40, passage: 45, sharedVision: 30, embargo: -30, toll: -20, seize: -50, truceHours: 48, peaceDays: 5, fear: 0.5 },
  opportunist: { war: -30, warRatio: 2, alliance: 30, passage: 40, sharedVision: 25, embargo: -25, toll: -15, seize: -45, truceHours: 24, peaceDays: 3, fear: 1 },
  cautious: { war: -70, warRatio: 3, alliance: 25, passage: 40, sharedVision: 20, embargo: -40, toll: -40, seize: -70, truceHours: 12, peaceDays: 2, fear: 1.5 },
  neutral: { war: -1000, warRatio: Infinity, alliance: 70, passage: 60, sharedVision: 40, embargo: -60, toll: -30, seize: -1000, truceHours: 6, peaceDays: 1, fear: 2 },
};

/** Carattere di partenza per nazione nella partita storica (le altre: prudenti). Cambierà con gli eventi. */
const NATION_PERSONALITIES: Record<string, BotPersonality> = {
  GER: "aggressive",
  SOV: "aggressive",
  JPN: "aggressive",
  ITA: "opportunist",
  HUN: "opportunist",
  BGR: "opportunist",
  ROU: "opportunist",
  ALB: "opportunist",
  CHE: "neutral",
  SWE: "neutral",
  IRL: "neutral",
  PRT: "neutral",
  TUR: "neutral",
  ESP: "neutral",
};

/** Nella fiction la storia non conta: tutti con lo stesso carattere (12/12/2026). */
const FICTION_PERSONALITY: BotPersonality = "opportunist";

export function personalityOf(nation: string, mode: "historic" | "fiction" = "historic"): BotPersonality {
  if (mode === "fiction") return FICTION_PERSONALITY;
  return NATION_PERSONALITIES[nation] ?? "cautious";
}

export const BOTS = {
  /** I bot dichiarano guerra da soli (acceso dal 5/12/2026, con lo strato "attacco"). */
  declareWars: true,
  /** Paura: punti di atteggiamento per ogni raddoppio della forza dell'altro blocco sul proprio (× il peso del carattere), fino a `fearMax`. */
  fearPerDouble: 12,
  fearMax: 40,
  /** Sta perdendo una guerra: il suo blocco è sotto questa frazione di quello nemico (tregua e pace subito). */
  losingRatio: 0.6,
  /** Sta vincendo nettamente: il suo blocco è almeno tante volte quello nemico (rifiuta la tregua, la pace aspetta il doppio). */
  winningRatio: 1.5,
  /** Dopo un rifiuto non ripropone la stessa cosa alla stessa nazione per tanti giorni. */
  retryDays: 7,
  /** Al massimo tante proposte nuove al giorno per bot (così non riempiono di messaggi i giocatori). */
  proposalsPerDay: 1,
  /**
   * Un bot pensa a un accordo con un giocatore umano una volta ogni tanti giorni, nel suo giorno (diverso per ogni bot), e
   * non più spesso qualunque sia stata la risposta (15/12/2026: prima ogni bot poteva scrivergli ogni giorno, 53 messaggi in
   * 3 giorni). Qualsiasi bot può farlo, quando lo vuole davvero; tregua e pace restano libere.
   */
  humanProposalEveryDays: 7,
  /** A un giocatore che ha rifiutato (o lasciato scadere) una proposta, lo stesso bot non la ripete per tanti giorni. */
  humanRetryDays: 14,
  /** Pedaggio che mette un bot negli stretti. */
  tollRate: 0.2,
  /** Forza: ogni nave vale tanti punti, ogni aereo tanti (le armate: attacco + difesa contro i non corazzati, per la vita). */
  shipPower: 6,
  aircraftPower: 3,
} as const;

/**
 * Bot, strato 2: difesa (5/12/2026). Ogni `everyMinutes` il bot guarda il pericolo (pace, tensione, guerra), tiene una
 * guarnigione in ogni città (forza = difesa contro i non corazzati per la vita, come per il morale: una fanteria sana vale 3),
 * arruola dove manca (solo se gli resta una riserva di risorse), risponde alle invasioni che vede e ripara gli edifici.
 */
export const BOT_DEFENSE = {
  everyMinutes: 60,
  /** Guarnigione da tenere in ogni città: in pace, in tensione (un vicino più forte gli è ostile), in guerra lontano dal fronte e al fronte. */
  garrisonPeace: 6,
  garrisonTension: 9,
  garrisonWar: 9,
  garrisonFront: 15,
  /** In più nella capitale. */
  capitalExtra: 6,
  /** Un'armata conta come guarnigione di una città se è ferma entro tanti km dal suo nodo. */
  garrisonKm: 5,
  /** Una città è al fronte se un'armata nemica vista o una provincia nemica è entro tanti km. */
  frontKm: 120,
  /** Le armate libere entro tanti km rispondono a un'invasione. */
  responseKm: 200,
  /** Si contrattacca se le armate che rispondono sono almeno tante volte più forti dell'invasore. */
  counterRatio: 1.3,
  /** Forza stimata per unità di un'armata nemica di cui non si conosce la composizione. */
  unknownUnitPower: 5,
  /** Riserva: dopo aver pagato, ogni scorta deve bastare per tanti giorni di mantenimento (con la nuova unità). */
  reserveDays: 5,
  /** In guerra, al fronte, ogni tante fanterie in guarnigione si arruola un'artiglieria (se la città ha la fabbrica). */
  artilleryEvery: 3,
} as const;

/**
 * Bot, strato 3: economia (5/12/2026). Ogni `everyMinutes` il bot guarda il saldo giornaliero di ogni risorsa (produzione,
 * mantenimento, importazioni) e: aggiusta i contratti col mercato estero, costruisce una cosa secondo il bisogno, vende in
 * borsa quello che avanza molto e compra quello che manca. Spende solo oltre `reserveDays` di mantenimento (la difesa,
 * che viene prima, si ferma a `BOT_DEFENSE.reserveDays`).
 */
export const BOT_ECONOMY = {
  everyMinutes: 360,
  reserveDays: 10,
  /** Contratto per coprire un saldo negativo: il buco × questo (arrotondato a 100). */
  importCover: 1.2,
  /** Un contratto si riduce quando il saldo con il contratto supera questo (e una parte del contratto). */
  importSlack: 500,
  /** Propaganda nelle province con il morale sotto questo. */
  propagandaBelow: 60,
  /** Ufficio di reclutamento se la manodopera in scorta basta per meno di tante fanterie. */
  manpowerInfantry: 3,
  /** Carburante sintetico se manca petrolio e il metallo avanza di almeno tante volte quello che consuma un livello. */
  syntheticMetalMargin: 1.5,
  /** Borsa: vende la parte (`sellShare`) che supera `surplusDays` di mantenimento (e almeno `surplusMin`), al prezzo del mercato estero. */
  surplusDays: 30,
  surplusMin: 20_000,
  sellShare: 0.25,
  /** Borsa: compra tre giorni del buco che i contratti non coprono, pagando il prezzo del mercato estero × questo. */
  buyDays: 3,
  buyPremium: 1.1,
} as const;

/**
 * Bot, strato 4: attacco (5/12/2026). In guerra, ogni `everyMinutes`, un bot non neutrale sceglie la città nemica più
 * conveniente (vicina e poco difesa), riunisce un gruppo con le armate che non servono alle guarnigioni e attacca se è
 * almeno `superiority` volte più forte della difesa che vede; altrimenti arruola per l'attacco nella sua città più vicina.
 */
export const BOT_ATTACK = {
  everyMinutes: 60,
  superiority: 1.5,
  /** Difesa stimata di una città nemica che non vede (le guarnigioni di partenza: due fanterie). */
  unknownCityDefense: 10,
  /** Le armate nemiche entro tanti km dal nodo di una città la difendono. */
  defenseKm: 15,
  /** Città nemiche considerate: entro tanti km da una sua città o da una sua armata. */
  maxTargetKm: 450,
  /** Nella scelta dell'obiettivo un punto di difesa pesa come tanti km di strada. */
  kmPerDefense: 15,
  /** Un'armata che marcia all'attacco conta per la città se la sua meta è entro tanti km dal nodo. */
  committedKm: 20,
} as const;
