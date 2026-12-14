import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_SERVER_PORT } from "@waw/shared";
import { loadWorld } from "./maps.js";
import { Match } from "./match.js";
import { startServer } from "./server.js";
import { loadMatch, saveMatch } from "./storage.js";

// Avvio del server della partita condivisa (milestone 5):
//   npm run server -- [--mode fiction|historic] [--map id] [--speed 1] [--nations GER,FRA] [--port 8790]
//                             [--host 127.0.0.1] [--save saves/partita.json] [--new]
// Se il salvataggio esiste si riprende quella partita (le opzioni della partita nuova vengono ignorate), altrimenti se ne
// crea una. `--new` ricomincia da capo sovrascrivendo il salvataggio.

const MAP_OF_MODE = { historic: "world-1939", fiction: "europe-1933" } as const;

const { values } = parseArgs({
  options: {
    mode: { type: "string", default: "fiction" },
    map: { type: "string" },
    speed: { type: "string", default: "1" },
    nations: { type: "string" },
    victory: { type: "string" },
    port: { type: "string", default: String(process.env.PORT ?? DEFAULT_SERVER_PORT) },
    host: { type: "string" },
    save: { type: "string", default: "saves/partita.json" },
    new: { type: "boolean", default: false },
  },
});

const mode = values.mode === "historic" ? "historic" : values.mode === "fiction" ? "fiction" : null;
if (!mode) throw new Error(`--mode deve essere fiction o historic, non ${values.mode}`);
const savePath = resolve(values.save);
const saved = values.new ? null : await loadMatch(savePath);
const mapId = saved?.state.mapId ?? values.map ?? MAP_OF_MODE[mode];
console.log(`Carico la mappa ${mapId}…`);
const world = await loadWorld(mapId);

let match: Match;
if (saved) {
  match = new Match(world, saved);
  console.log(`Riprendo la partita di ${savePath} (giorno ${Math.floor(match.state.time / 1440) + 1}).`);
} else {
  const speed = Number(values.speed);
  if (!(speed > 0)) throw new Error(`--speed non valida: ${values.speed}`);
  match = Match.create(
    world,
    {
      mode,
      speed,
      ...(values.nations ? { playable: values.nations.split(",").map((s) => s.trim()) } : {}),
      ...(values.victory ? { victoryPercent: Number(values.victory) } : {}),
    },
    Date.now(),
  );
  console.log(`Nuova partita ${mode} sulla mappa ${mapId}, velocità x${speed}.`);
}
console.log(`Nazioni giocabili: ${match.playable.join(", ")}`);

// Salvataggio: poco dopo ogni cambiamento, comunque ogni minuto e alla chiusura.
let saving: Promise<void> = Promise.resolve();
let pending: NodeJS.Timeout | null = null;
const save = () => {
  saving = saving.then(() => saveMatch(savePath, match.toSaved())).catch((e: unknown) => console.error(`Salvataggio non riuscito: ${String(e)}`));
  return saving;
};
const saveSoon = () => {
  pending ??= setTimeout(() => {
    pending = null;
    void save();
  }, 2000);
};
await save();
setInterval(() => void save(), 60_000);

const server = await startServer(match, {
  port: Number(values.port),
  ...(values.host ? { host: values.host } : {}),
  onChange: saveSoon,
  log: (line) => console.log(line),
});
console.log(`Server in ascolto su ws://localhost:${server.port}/ws (salvataggio in ${savePath}).`);
console.log(`Per giocare: avvia il client e apri http://localhost:5173/?server=ws://localhost:${server.port}/ws`);

const shutdown = async () => {
  console.log("Chiusura: salvo la partita…");
  await server.close();
  if (pending) clearTimeout(pending);
  match.catchUp(Date.now());
  await save();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
