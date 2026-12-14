import type { ProducibleId } from "./air.js";
import type { DoctrineId } from "./doctrines.js";

// Modelli storici per livello (14/12/2026, docs/game-design.md §6): ogni linea di ricerca ha 5 modelli per dottrina, dal
// livello 1 al 5, presi dalle nazioni di quella dottrina; dove nessuna ha costruito niente, prototipi, progetti o mezzi
// avuti da altri (prestiti, prede di guerra). I valori sono gli stessi per tutti: cambiano solo nome e foto
// (client/src/assets/units/<dottrina>/models/<linea>-<livello>.jpg, fonti nel fonti.md accanto).

export const UNIT_MODELS: Record<DoctrineId, Record<ProducibleId, readonly string[]>> = {
  allies: {
    infantry: ["Lee–Enfield", "Bren", "M1 Garand", "Thompson", "Bazooka M1"],
    motorized: ["Bedford MW", "Universal Carrier", "GMC CCKW", "M3 half-track", "Kangaroo"],
    armoredCar: ["Morris CS9", "Panhard 178", "Humber Armoured Car", "M8 Greyhound", "Staghound"],
    lightTank: ["Vickers Mk VI", "M2 light tank", "M3 Stuart", "M5 Stuart", "M24 Chaffee"],
    heavyTank: ["Matilda II", "Char B1", "Churchill", "M4 Sherman", "M26 Pershing"],
    artillery: ["QF 4.5-inch howitzer", "QF 25-pounder", "M2A1 105 mm", "BL 5.5-inch medium gun", "M1 155 mm"],
    antiTank: ["Hotchkiss 25 mm", "QF 2-pounder", "37 mm gun M3", "QF 6-pounder", "QF 17-pounder"],
    antiAircraft: ["QF 3-inch 20 cwt", "Bofors 40 mm", "QF 3.7-inch AA gun", "90 mm M1", "M16 MGMC"],
    engineer: ["Ponte Bailey", "Lanciafiamme M2", "Churchill AVRE"],
    medic: ["Ambulanza Austin K2/Y", "Ambulanza Dodge WC54", "Elicottero Sikorsky R-4"],
    fighter: ["Gloster Gladiator", "Hawker Hurricane", "Supermarine Spitfire", "P-47 Thunderbolt", "P-51 Mustang"],
    tacticalBomber: ["Fairey Battle", "Bristol Blenheim", "Douglas A-20 Havoc", "B-25 Mitchell", "B-26 Marauder"],
    torpedoBomber: ["TBD Devastator", "Fairey Swordfish", "Fairey Albacore", "Bristol Beaufighter", "TBF Avenger"],
    strategicBomber: ["Vickers Wellington", "Short Stirling", "B-17 Flying Fortress", "Avro Lancaster", "B-29 Superfortress"],
    recon: ["Westland Lysander", "Avro Anson", "Lockheed Hudson", "PBY Catalina", "Mosquito"],
    submarine: ["Classe S", "Classe T", "Classe Gato", "Classe Balao", "Classe Tench"],
    destroyer: ["Classe V e W", "Classe Tribal", "Classe J, K e N", "Classe Fletcher", "Classe Allen M. Sumner"],
    cruiser: ["Classe County", "Classe Leander", "Classe Town", "Classe Brooklyn", "Classe Baltimore"],
    battleship: ["Classe Queen Elizabeth", "Classe Nelson", "Classe King George V", "Classe North Carolina", "Classe Iowa"],
    carrier: ["Classe Courageous", "Ark Royal", "Classe Illustrious", "Classe Yorktown", "Classe Essex"],
  },
  nazi: {
    infantry: ["Karabiner 98k", "MG 34", "MP 40", "MG 42", "StG 44"],
    motorized: ["Krupp Protze", "Opel Blitz", "Fiat 626", "Sd.Kfz. 250", "Sd.Kfz. 251"],
    armoredCar: ["Sd.Kfz. 221", "Sd.Kfz. 222", "Sd.Kfz. 231", "AB 41", "Sd.Kfz. 234 Puma"],
    lightTank: ["Panzer I", "Panzer II", "L6/40", "Panzer 38(t)", "Hetzer"],
    heavyTank: ["Panzer III", "Panzer IV", "Panther", "Tiger I", "Tiger II"],
    artillery: ["7,5 cm leIG 18", "10.5 cm leFH 18", "Obice da 75/18", "15 cm sFH 18", "17 cm Kanone 18"],
    antiTank: ["3.7 cm Pak 36", "Cannone da 47/32", "5 cm Pak 38", "7.5 cm Pak 40", "8.8 cm Pak 43"],
    antiAircraft: ["2 cm FlaK 30", "3,7 cm FlaK", "8,8 cm FlaK", "2 cm Flakvierling 38", "12,8 cm FlaK 40"],
    engineer: ["Lanciafiamme 35", "Goliath", "Borgward IV"],
    medic: ["Ambulanza Steyr 1500", "Ambulanza L3000", "Elicottero Fl 282"],
    fighter: ["Fiat CR.42", "Bf 109", "Macchi C.202", "Fw 190", "Me 262"],
    tacticalBomber: ["Hs 123", "Do 17", "Ju 87 Stuka", "SM.79 Sparviero", "Ju 88"],
    torpedoBomber: ["He 59", "He 115", "CANT Z.506", "SM.84", "Fi 167"],
    strategicBomber: ["Ju 86", "He 111", "Fw 200 Condor", "Piaggio P.108", "He 177"],
    recon: ["Hs 126", "Fi 156 Storch", "Fw 189", "BV 138", "Ar 234"],
    submarine: ["U-Boot tipo II", "U-Boot tipo VII", "Classe Marcello", "U-Boot tipo IX", "U-Boot tipo XXI"],
    destroyer: ["Classe Navigatori", "Tipo 1934", "Classe Soldati", "Tipo 1936", "Tipo 1936A"],
    cruiser: ["Classe Königsberg", "Classe Condottieri", "Classe Deutschland", "Classe Zara", "Classe Admiral Hipper"],
    battleship: ["Classe Conte di Cavour", "Classe Scharnhorst", "Classe Littorio", "Classe Bismarck", "Classe H (progetto)"],
    carrier: ["Sparviero", "Graf Zeppelin", "Aquila", "Seydlitz (progetto)", "Flugzeugträger B (progetto)"],
  },
  communist: {
    infantry: ["Mosin–Nagant", "DP-27", "SVT-40", "PPSh-41", "PPS-43"],
    motorized: ["GAZ-AA", "GAZ-AAA", "ZIS-5", "ZIS-6", "Studebaker US6"],
    armoredCar: ["FAI", "BA-20", "BA-6", "BA-10", "BA-64"],
    lightTank: ["T-26", "BT-7", "T-60", "T-70", "T-80"],
    heavyTank: ["T-28", "KV-1", "T-34", "KV-85", "IS-2"],
    artillery: ["Cannone M1902/30", "Obice M1910/30", "Obice M-30", "ML-20", "Katjuša"],
    antiTank: ["53-K", "M-42", "ZiS-2", "ZiS-3", "BS-3"],
    antiAircraft: ["3-K", "72-K", "61-K", "52-K", "ZSU-37"],
    engineer: ["OT-130", "Lanciafiamme ROKS-2", "OT-34"],
    medic: ["Ambulanza GAZ-55", "Po-2 sanitario", "Li-2 sanitario"],
    fighter: ["I-15", "I-16", "Jak-1", "La-5", "Jak-3"],
    tacticalBomber: ["SB", "Su-2", "Pe-2", "Il-2 Šturmovik", "Il-10"],
    torpedoBomber: ["TB-1", "MBR-2", "DB-3", "Il-4", "Tu-2T"],
    strategicBomber: ["TB-3", "Er-2", "Pe-8", "B-25 (affitti e prestiti)", "Tu-4"],
    recon: ["R-5", "R-Z", "Jak-4", "Be-4", "Jak-9R"],
    submarine: ["Classe Ščuka", "Classe M (Maljutka)", "Classe L (Leninec)", "Classe S", "Classe K"],
    destroyer: ["Novik", "Classe Leningrad", "Classe Gnevnyj", "Classe Storoževoj", "Taškent"],
    cruiser: ["Classe Svetlana", "Krasnyj Kavkaz", "Classe Kirov", "Classe Čapaev", "Classe Kronštadt"],
    battleship: ["Classe Gangut", "Classe Imperatrica Marija", "Arkhangelsk (ex Royal Sovereign)", "Novorossijsk (ex Giulio Cesare)", "Classe Sovetskij Sojuz (progetto)"],
    carrier: ["Classe Courageous (prestito)", "Graf Zeppelin (preda di guerra)", "Classe Illustrious (prestito)", "Classe Yorktown (prestito)", "Classe Essex (prestito)"],
  },
  japanese: {
    infantry: ["Arisaka Type 38", "Type 11", "Type 96", "Arisaka Type 99", "Type 100"],
    motorized: ["Kurogane Type 95", "Type 98 So-Da", "Type 1 Ho-Ki", "Type 1 Ho-Ha", "Type 4 Ho-Ro"],
    armoredCar: ["Vickers Crossley", "Type 92 Jyu-Sokosha", "Type 94 tankette", "Type 97 Te-Ke", "Type 2 Ho-I"],
    lightTank: ["Ha-Go", "Ke-Ni", "Ke-To", "Ke-Nu", "Ke-Ho"],
    heavyTank: ["Chi-Ha", "Chi-He", "Chi-Nu", "Chi-To", "Chi-Ri"],
    artillery: ["Type 38 75 mm", "Type 90 75 mm", "Type 91 10 cm", "Type 96 15 cm", "Type 4 15 cm"],
    antiTank: ["Type 94 37 mm", "Type 97 20 mm", "Type 1 37 mm", "Type 1 47 mm", "Ho-Ni III"],
    antiAircraft: ["Type 88 75 mm", "Type 98 20 mm", "Type 96 25 mm", "Type 99 88 mm", "Type 3 12 cm"],
    engineer: ["Lanciafiamme Type 93", "Ka-Mi", "Ka-Chi"],
    medic: ["Nave ospedale Hikawa Maru", "Ki-57 sanitario", "L2D sanitario"],
    fighter: ["Ki-27", "A6M Zero", "Ki-43 Hayabusa", "Ki-84 Hayate", "N1K-J Shiden"],
    tacticalBomber: ["Ki-30", "Ki-48", "D3A", "D4Y Suisei", "Ki-102"],
    torpedoBomber: ["B4Y", "B5N", "G3M", "G4M", "B6N Tenzan"],
    strategicBomber: ["Ki-21", "Ki-49 Donryu", "H8K", "Ki-67 Hiryu", "G8N Renzan"],
    recon: ["Ki-15", "E13A", "H6K", "Ki-46", "C6N Saiun"],
    submarine: ["Classe Kaidai", "Tipo B1", "Tipo C", "Classe Kaichū", "Classe I-400"],
    destroyer: ["Classe Fubuki", "Classe Asashio", "Classe Kagerō", "Classe Yūgumo", "Classe Akizuki"],
    cruiser: ["Classe Furutaka", "Classe Myōkō", "Classe Takao", "Classe Mogami", "Classe Tone"],
    battleship: ["Classe Kongō", "Classe Fusō", "Classe Ise", "Classe Nagato", "Classe Yamato"],
    carrier: ["Hōshō", "Akagi", "Sōryū", "Classe Shōkaku", "Taihō"],
  },
};

/** Nome del modello dell'unità al livello dato, nella dottrina della nazione. */
export function modelName(doctrine: DoctrineId, unit: ProducibleId, level = 1): string | undefined {
  const list = UNIT_MODELS[doctrine]?.[unit];
  return list?.[Math.min(list.length, Math.max(1, Math.floor(level))) - 1];
}
