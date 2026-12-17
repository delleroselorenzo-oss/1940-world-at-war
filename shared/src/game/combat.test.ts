import { describe, expect, it } from "vitest";
import { COMBAT } from "../data/combat.js";
import { MORALE } from "../data/morale.js";
import { UNIT_TYPES } from "../data/units.js";
import { flatKm } from "../nav/grid.js";
import { applyDamage, armyDamage, armyHealth, contactFraction, engagements, lerp } from "./combat.js";
import { atWar } from "./diplomacy.js";
import { advance, createGame } from "./engine.js";
import { armyPosition } from "./movement.js";
import { applyOrder, wouldStartWar, type Order, type World } from "./orders.js";
import type { Army, GameState } from "./state.js";
import { cell, testWorld } from "./testMaps.js";

const world = testWorld();
const { map } = world;
const center = (id: string) => map.provinces.find((p) => p.id === id)!.center;

function newGame(w: World = world) {
  const game = createGame(w.map, { playerNation: "AAA", realNowMs: 0 });
  // Scorte abbondanti solo al giocatore: con le scorte piene il bot di BBB arruolerebbe di continuo e cambierebbe le battaglie.
  const stock = game.nations.AAA!.stock;
  for (const r of Object.keys(stock)) stock[r as keyof typeof stock] = 100_000;
  return game;
}

function order(state: GameState, o: Order, nation = "AAA", w: World = world): GameState {
  const r = applyOrder(state, w, nation, o);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

/** L'armata ferma nel centro della provincia `id`. */
function armyAt(state: GameState, id: string): Army | undefined {
  return Object.values(state.armies).find((a) => !a.move && flatKm(a.position, center(id)) < 1);
}

function withoutArmy(state: GameState, id: string): GameState {
  const armies = { ...state.armies };
  delete armies[id];
  return { ...state, armies };
}

function army(owner: string, units: (keyof typeof UNIT_TYPES)[], hp?: number): Army {
  return {
    id: "x",
    owner,
    position: [0, 0],
    move: null,
    attacking: false,
    halted: null,
    assault: false,
    useRail: false,
    departure: null,
    task: null,
    units: units.map((type, i) => ({ id: `u${i}`, type, hp: hp ?? UNIT_TYPES[type].hp })),
  };
}

describe("guerra", () => {
  it("entrare senza accordi nel territorio altrui fa dichiarare guerra al padrone di casa", () => {
    let game = withoutArmy(newGame(), armyAt(newGame(), "B1")!.id);
    const mine = armyAt(game, "A1")!;
    expect(wouldStartWar(game, world.nav, "AAA", cell(16, 2))).toBe("BBB");
    game = order(game, { type: "move", army: mine.id, target: cell(16, 2) });
    expect(atWar(game, "AAA", "BBB")).toBe(false);
    game = advance(game, world, 2000);
    expect(atWar(game, "AAA", "BBB")).toBe(true);
    expect(game.events.find((e) => e.type === "war")).toMatchObject({ by: "BBB", against: "AAA" });
  });

  it("si può dichiarare guerra prima, ma una volta sola", () => {
    let game = newGame();
    game = order(game, { type: "declareWar", against: "BBB" });
    expect(atWar(game, "BBB", "AAA")).toBe(true);
    expect(applyOrder(game, world, "AAA", { type: "declareWar", against: "BBB" }).ok).toBe(false);
    expect(applyOrder(game, world, "AAA", { type: "declareWar", against: "AAA" }).ok).toBe(false);
  });

  it("con un accordo (diritto di passaggio) non succede nulla", () => {
    let game = withoutArmy(newGame(), armyAt(newGame(), "B1")!.id);
    game = { ...game, relations: { "AAA|BBB": { war: false, passage: true, sharedVision: false } } };
    expect(wouldStartWar(game, world.nav, "AAA", cell(16, 2))).toBeNull();
    game = order(game, { type: "move", army: armyAt(game, "A1")!.id, target: cell(16, 2) });
    game = advance(game, world, 2000);
    expect(atWar(game, "AAA", "BBB")).toBe(false);
  });

  it("il percorso non attraversa paesi terzi", () => {
    const w = testWorld({ neutralBetween: true });
    const game = newGame(w);
    const mine = armyAt(game, "A1")!;
    // Per arrivare in B1 bisognerebbe passare per A3, che è di CCC: non si può.
    expect(applyOrder(game, w, "AAA", { type: "move", army: mine.id, target: cell(16, 2) }).ok).toBe(false);
    // Verso A3 sì: è lì che si va (e si entrerà in guerra con CCC).
    expect(applyOrder(game, w, "AAA", { type: "move", army: mine.id, target: cell(12, 2) }).ok).toBe(true);
  });
});

describe("combattimento", () => {
  it("armate nemiche a contatto si fermano a 5 km e combattono", () => {
    let game = newGame();
    const mine = armyAt(game, "A1")!;
    const theirs = armyAt(game, "B1")!;
    game = order(game, { type: "move", army: mine.id, target: center("B1"), attack: true });
    game = advance(game, world, 2000);
    const a = game.armies[mine.id];
    // Chi marciava si è fermato al contatto, è andato all'assalto ed è stato respinto: chi difende è avvantaggiato.
    expect(game.events.some((e) => e.type === "battle")).toBe(true);
    expect(a).toBeUndefined();
    expect(game.events.find((e) => e.type === "armyDestroyed")).toMatchObject({ owner: "AAA", by: "BBB" });
    expect(game.armies[theirs.id]!.units.length).toBeGreaterThan(0);
    expect(game.provinces.B1!.owner).toBe("BBB");
  });

  it("al contatto l'attaccante si ferma alla distanza d'ingaggio", () => {
    let game = newGame();
    const mine = armyAt(game, "A1")!;
    game = order(game, { type: "move", army: mine.id, target: center("B1"), attack: true });
    // Si fa avanzare a piccoli passi finché l'armata non si ferma.
    while (game.armies[mine.id]!.move && game.time < 2000) game = advance(game, world, game.time + COMBAT.sampleMinutes);
    const a = game.armies[mine.id]!;
    expect(a.attacking).toBe(true);
    expect(flatKm(a.position, center("B1"))).toBeCloseTo(COMBAT.contactKm, 1);
  });

  it("vinto lo scontro, l'attaccante riprende la marcia e conquista la città", () => {
    let game = newGame();
    const mine = armyAt(game, "A1")!;
    const theirs = armyAt(game, "B1")!;
    // Difensori indeboliti: una sola fanteria malconcia.
    game = { ...game, armies: { ...game.armies, [theirs.id]: { ...theirs, units: [{ ...theirs.units[0]!, hp: 3 }] } } };
    game = order(game, { type: "move", army: mine.id, target: center("B1") });
    game = advance(game, world, 2000);
    expect(game.armies[theirs.id]).toBeUndefined();
    const a = game.armies[mine.id]!;
    expect(a.halted).toBeNull();
    expect(flatKm(a.position, center("B1"))).toBeLessThan(0.01);
    expect(game.provinces.B1!.owner).toBe("AAA");
  });

  it("ci si può ritirare: allontanandosi il combattimento finisce", () => {
    let game = newGame();
    const mine = armyAt(game, "A1")!;
    game = order(game, { type: "move", army: mine.id, target: center("B1") });
    while (game.armies[mine.id]!.move) game = advance(game, world, game.time + COMBAT.sampleMinutes);
    game = advance(game, world, game.time + 60); // un paio di tick di battaglia
    const hurt = armyHealth(game.armies[mine.id]!);
    expect(hurt).toBeLessThan(1);
    game = order(game, { type: "move", army: mine.id, target: center("A3") });
    game = advance(game, world, game.time + 600);
    const a = game.armies[mine.id]!;
    expect(a.units.length).toBeGreaterThan(0);
    expect(a.attacking).toBe(false);
    expect(flatKm(armyPosition(a, game.time), center("B1"))).toBeGreaterThan(COMBAT.contactKm);
  });

  it("danno: pieno fino a 10 unità, poi cala, oltre 20 non cresce", () => {
    const inf = (n: number) => armyDamage(army("AAA", Array(n).fill("infantry")), "soft", true);
    expect(inf(10)).toBeCloseTo(10 * UNIT_TYPES.infantry.attack.soft);
    expect(inf(15) - inf(10)).toBeLessThan(5 * UNIT_TYPES.infantry.attack.soft);
    expect(inf(15)).toBeGreaterThan(inf(10));
    expect(inf(30)).toBeCloseTo(inf(20));
  });

  it("efficienza: a metà salute il danno è il 60%", () => {
    const full = armyDamage(army("AAA", ["infantry", "infantry"]), "soft", false);
    const half = armyDamage(army("AAA", ["infantry", "infantry"], UNIT_TYPES.infantry.hp / 2), "soft", false);
    expect(half / full).toBeCloseTo(0.6);
  });

  it("dentro la classe il danno si divide tra i tipi di unità in base al loro numero (wiki del riferimento)", () => {
    const units = army("AAA", ["infantry", "infantry", "antiTank"]).units;
    applyDamage(units, { soft: 3, light: 0, heavy: 0 });
    // 2/3 alle fanterie (1 a testa), 1/3 all'anticarro.
    expect(units.map((u) => u.hp)).toEqual([UNIT_TYPES.infantry.hp - 1, UNIT_TYPES.infantry.hp - 1, UNIT_TYPES.antiTank.hp - 1]);
  });

  it("sopra metà vita il danno si divide in parti uguali e nessuno muore; sotto, le perdite arrivano una alla volta", () => {
    const hp = UNIT_TYPES.infantry.hp;
    const units = army("AAA", ["infantry", "infantry", "infantry", "infantry"]).units;
    // Fino a metà della vita del tipo (2 fanterie di danno): tutte e quattro vive, ognuna a metà.
    let left = applyDamage(units, { soft: 2 * hp, light: 0, heavy: 0 });
    expect(left).toHaveLength(4);
    expect(left.every((u) => Math.abs(u.hp - hp / 2) < 1e-9)).toBe(true);
    // Oltre: una alla volta.
    left = applyDamage(left, { soft: hp / 2, light: 0, heavy: 0 });
    expect(left).toHaveLength(3);
    expect(left.every((u) => Math.abs(u.hp - hp / 2) < 1e-9)).toBe(true);
  });

  it("il danno che avanza da un tipo distrutto passa agli altri tipi della classe", () => {
    const units = army("AAA", ["infantry", "antiTank"]).units;
    units[1]!.hp = 1;
    // 4 di danno: 2 a testa; l'anticarro ne assorbe solo 1 e muore, l'altro passa alla fanteria.
    const left = applyDamage(units, { soft: 4, light: 0, heavy: 0 });
    expect(left).toHaveLength(1);
    expect(left[0]!.hp).toBeCloseTo(UNIT_TYPES.infantry.hp - 3, 5);
  });

  it("un'armata fermata al contatto resta a contatto anche alle latitudini europee", () => {
    // Marce da varie direzioni verso un nemico fermo, dal Mediterraneo alla Scandinavia.
    const base = newGame();
    const relations = { "AAA|BBB": { war: true, passage: false, sharedVision: false } };
    for (const lat of [38, 45, 52.4, 60, 66])
      for (let deg = 0; deg < 360; deg += 15) {
        const foe: [number, number] = [16.9, lat];
        const rad = (deg * Math.PI) / 180;
        const a0: [number, number] = [16.9 + 0.2 * Math.cos(rad), lat + 0.1 * Math.sin(rad) + 0.01];
        const f = contactFraction(a0, foe, foe, foe, COMBAT.contactKm)!;
        const mine = { ...army("AAA", ["infantry"]), id: "m", position: lerp(a0, foe, f) };
        const theirs = { ...army("BBB", ["infantry"]), id: "t", position: foe };
        const game = { ...base, armies: { m: mine, t: theirs }, relations };
        expect(engagements(game, 0).get("m"), `lat ${lat}, ${deg}°`).toEqual(["t"]);
      }
  });

  it("contatto tra due armate che si vengono incontro", () => {
    // Distanti 20 km lungo l'equatore, ognuna fa 10 km verso l'altra: si toccano a 5 km, cioè a 3/4 del tragitto.
    const km = 1 / 111.32;
    const f = contactFraction([0, 0], [10 * km, 0], [20 * km, 0], [10 * km, 0], 5);
    expect(f).toBeCloseTo(0.75, 3);
    expect(contactFraction([0, 0], [0, 0], [3 * km, 0], [3 * km, 0], 5)).toBeNull(); // già vicine: nessun nuovo contatto
  });
});

describe("conquista", () => {
  it("passando per una provincia senza difensori la si conquista", () => {
    let game = withoutArmy(newGame(), armyAt(newGame(), "B1")!.id);
    game = { ...game, production: { B1: [{ unitType: "infantry", durationMinutes: 1500, finishesAt: 1500 }] } };
    game = order(game, { type: "move", army: armyAt(game, "A1")!.id, target: cell(19, 2) });
    game = advance(game, world, 1400); // prima del cambio giorno, quando il morale risale
    // B1 è la capitale di BBB: la sua caduta alza subito di qualche punto il morale delle province prese a BBB.
    expect(game.provinces.B1).toEqual({ owner: "AAA", morale: COMBAT.conqueredMorale + MORALE.capitalTakenBonus + MORALE.cityTakenBonus });
    expect(game.production.B1).toBeUndefined();
    expect(game.events.find((e) => e.type === "conquest")).toMatchObject({ province: "B1", from: "BBB", to: "AAA" });
  });

  it("dopo la conquista il morale risale ogni giorno", () => {
    let game = withoutArmy(newGame(), armyAt(newGame(), "B1")!.id);
    game = order(game, { type: "move", army: armyAt(game, "A1")!.id, target: cell(19, 2) });
    game = advance(game, world, 1440 * 4);
    const morale = game.provinces.B1!.morale;
    expect(morale).toBeGreaterThan(COMBAT.conqueredMorale);
    expect(morale).toBeLessThan(100);
  });

  it("un'armata ferma nel proprio territorio guarisce", () => {
    let game = newGame();
    const mine = armyAt(game, "A1")!;
    game = { ...game, armies: { ...game.armies, [mine.id]: { ...mine, units: mine.units.map((u) => ({ ...u, hp: 5 })) } } };
    const before = armyHealth(game.armies[mine.id]!);
    game = advance(game, world, 300);
    expect(armyHealth(game.armies[mine.id]!)).toBeGreaterThan(before);
  });

  it("combattere a passi o in un colpo dà lo stesso risultato", () => {
    let game = newGame();
    game = order(game, { type: "move", army: armyAt(game, "A1")!.id, target: center("B1") });
    game = order(game, { type: "recruit", province: "A1", unitType: "lightTank" });
    let stepped = game;
    for (let t = 0; t <= 2500; t += 11) stepped = advance(stepped, world, t);
    stepped = advance(stepped, world, 2500);
    const once = advance(game, world, 2500);
    expect(stepped.armies).toEqual(once.armies);
    expect(stepped.provinces).toEqual(once.provinces);
    expect(stepped.events).toEqual(once.events);
  });
});

describe("artiglieria: tiro a distanza", () => {
  const WAR = { "AAA|BBB": { war: true, passage: false, sharedVision: false } };
  const km = 1 / 111.32;
  const foeAt = center("B1");
  /** Artiglieria di AAA a `dist` km a ovest di un'armata di BBB (una fanteria) ferma al centro di B1. */
  function duel(dist: number, gun: Partial<Army> = {}): GameState {
    const guns = { ...army("AAA", ["artillery"]), id: "g", position: [foeAt[0] - dist * km, foeAt[1]] as [number, number], ...gun };
    const foe = { ...army("BBB", ["infantry"]), id: "f", position: foeAt };
    return { ...newGame(), relations: WAR, armies: { g: guns, f: foe } };
  }
  const foeHp = (game: GameState) => game.armies.f!.units[0]!.hp;

  it("colpisce entro la gittata senza risposta e abbassa il morale della provincia", () => {
    const game = advance(duel(10), world, 30);
    // La fanteria di BBB è in casa (B1 è core di BBB): subisce il 15% in meno.
    expect(foeHp(game)).toBeCloseTo(UNIT_TYPES.infantry.hp - UNIT_TYPES.artillery.attack.soft * (1 - COMBAT.homeDamageReduction));
    expect(game.armies.g!.units[0]!.hp).toBe(UNIT_TYPES.artillery.hp);
    expect(game.provinces.B1!.morale).toBeCloseTo(100 - UNIT_TYPES.artillery.moraleDamage!);
  });

  it("oltre la gittata non spara", () => {
    const game = advance(duel(UNIT_TYPES.artillery.rangeKm! + 2), world, 30);
    expect(foeHp(game)).toBe(UNIT_TYPES.infantry.hp);
  });

  it("spara solo dopo la messa in batteria", () => {
    let game = advance(duel(10, { settledAt: 15 }), world, 30);
    expect(foeHp(game)).toBe(UNIT_TYPES.infantry.hp);
    game = advance(game, world, 15 + COMBAT.setupMinutes + 15);
    expect(foeHp(game)).toBeLessThan(UNIT_TYPES.infantry.hp);
  });

  it("a contatto combatte normalmente, con i valori di difesa", () => {
    const game = advance(duel(3), world, 30);
    // La fanteria ferma difende e colpisce l'artiglieria; l'artiglieria ferma difende.
    // La fanteria di BBB difende in casa: colpisce il 15% in più e subisce il 15% in meno.
    expect(game.armies.g!.units[0]!.hp).toBeCloseTo(UNIT_TYPES.artillery.hp - UNIT_TYPES.infantry.defense.soft * (1 + COMBAT.homeDamageBonus));
    expect(foeHp(game)).toBeCloseTo(UNIT_TYPES.infantry.hp - UNIT_TYPES.artillery.defense.soft * (1 - COMBAT.homeDamageReduction));
  });

  it("il morale non scende sotto la soglia, e se è già più basso resta com'è", () => {
    const near = duel(10);
    let game = advance({ ...near, provinces: { ...near.provinces, B1: { owner: "BBB", morale: COMBAT.moraleFloor + 0.05 } } }, world, 30);
    expect(game.provinces.B1!.morale).toBe(COMBAT.moraleFloor);
    game = advance({ ...near, provinces: { ...near.provinces, B1: { owner: "BBB", morale: 15 } } }, world, 30);
    expect(game.provinces.B1!.morale).toBe(15);
  });

  it("controllo del fuoco: \"non sparare\" non spara, \"rispondi al fuoco\" solo dopo essere stata colpita", () => {
    expect(foeHp(advance(duel(10, { fire: "hold" }), world, 30))).toBe(UNIT_TYPES.infantry.hp);
    expect(foeHp(advance(duel(10, { fire: "return" }), world, 30))).toBe(UNIT_TYPES.infantry.hp);
    expect(foeHp(advance(duel(10, { fire: "return", lastHitAt: 0 }), world, 30))).toBeLessThan(UNIT_TYPES.infantry.hp);
  });

  it("controllo del fuoco: \"offensiva\" ferma la marcia quando un nemico entra a portata, poi spara", () => {
    // Fanteria già provata: con i valori del riferimento l'artiglieria a contatto perde, deve finirla prima che arrivi.
    let game = duel(30, { fire: "offensive" });
    game.armies.f!.units[0]!.hp = 5;
    game = order(game, { type: "move", army: "g", target: [foeAt[0] - 6 * km, foeAt[1]] });
    game = advance(game, world, 90);
    const g = game.armies.g!;
    expect(g.move).toBeNull();
    expect(g.halted).not.toBeNull();
    expect(foeHp(game)).toBeLessThan(5);
    // Distrutto il nemico, riprende la marcia e arriva.
    game = advance(game, world, 600);
    expect(game.armies.f).toBeUndefined();
    expect(game.armies.g!.halted).toBeNull();
  });

  it("difensori sommati: due armate ferme vicine rispondono come una sola (un solo colpo, limite di gruppo sull'insieme)", () => {
    const base = duel(3);
    // Difendono due sanità: con i valori del riferimento due fanterie distruggerebbero l'artiglieria al primo colpo.
    base.armies.f!.units = [{ ...base.armies.f!.units[0]!, type: "medic", hp: UNIT_TYPES.medic.hp }];
    const second = { ...army("BBB", ["medic"]), id: "f2", position: [foeAt[0] + 1 * km, foeAt[1]] as [number, number] };
    const game = advance({ ...base, armies: { ...base.armies, f2: second } }, world, 30);
    // Il colpo dell'unica artiglieria si divide tra le due (danno a più armate) e il gruppo difende con due fanterie.
    expect(game.armies.g!.units[0]!.hp).toBeCloseTo(UNIT_TYPES.artillery.hp - 2 * UNIT_TYPES.medic.defense.soft * (1 + COMBAT.homeDamageBonus));
    const split = (UNIT_TYPES.artillery.defense.soft / 2) * (1 - COMBAT.homeDamageReduction);
    expect(foeHp(game)).toBeCloseTo(UNIT_TYPES.medic.hp - split);
    expect(game.armies.f2!.units[0]!.hp).toBeCloseTo(UNIT_TYPES.medic.hp - split);
  });
});

