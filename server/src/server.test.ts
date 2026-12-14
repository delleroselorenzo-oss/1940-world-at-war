import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { atWar, PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from "@waw/shared";
import { testWorld } from "../../shared/src/game/testMaps.js";
import { Match } from "./match.js";
import { startServer, type GameServer } from "./server.js";

/** Un client di prova: manda messaggi e aspetta quello del tipo voluto. */
async function connect(port: number) {
  const socket = new WebSocket(`ws://localhost:${port}/ws`);
  const inbox: ServerMessage[] = [];
  const waiters: (() => void)[] = [];
  socket.on("message", (data) => {
    inbox.push(JSON.parse(data.toString()) as ServerMessage);
    waiters.splice(0).forEach((w) => w());
  });
  await new Promise((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  return {
    send: (msg: ClientMessage) => socket.send(JSON.stringify(msg)),
    async next<T extends ServerMessage["type"]>(type: T): Promise<Extract<ServerMessage, { type: T }>> {
      for (;;) {
        const i = inbox.findIndex((m) => m.type === type);
        if (i >= 0) return inbox.splice(i, 1)[0] as Extract<ServerMessage, { type: T }>;
        await new Promise<void>((resolve) => waiters.push(resolve));
      }
    },
    close: () => socket.close(),
  };
}

let server: GameServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

describe("server WebSocket", () => {
  it("due giocatori entrano, uno dichiara guerra e l'altro lo vede", async () => {
    const match = Match.create(testWorld(), { mode: "historic", speed: 1, playable: ["AAA", "BBB"] }, Date.now());
    server = await startServer(match, { port: 0 });
    const a = await connect(server.port);
    const b = await connect(server.port);

    a.send({ type: "hello", protocol: PROTOCOL_VERSION });
    const lobby = await a.next("lobby");
    expect(lobby.lobby.nations.map((n) => n.id)).toEqual(["AAA", "BBB"]);

    a.send({ type: "join", nation: "AAA" });
    const joined = await a.next("joined");
    expect(joined.nation).toBe("AAA");
    await a.next("state");

    b.send({ type: "hello", protocol: PROTOCOL_VERSION });
    b.send({ type: "join", nation: "AAA" });
    expect((await b.next("error")).message).toMatch(/già di un altro/);
    b.send({ type: "join", nation: "BBB" });
    await b.next("joined");
    const first = await b.next("state");
    expect(first.state.humans).toEqual(["AAA", "BBB"]);

    a.send({ type: "order", id: 7, order: { type: "declareWar", against: "BBB" } });
    expect(await a.next("orderResult")).toEqual({ type: "orderResult", id: 7, error: null });
    const update = await b.next("state");
    expect(atWar(update.state, "AAA", "BBB")).toBe(true);

    // Un ordine sbagliato torna con l'errore del motore e non cambia nulla.
    a.send({ type: "order", id: 8, order: { type: "stop", army: "inesistente" } });
    expect((await a.next("orderResult")).error).not.toBeNull();

    a.close();
    b.close();
  });

  it("rifiuta un client di un'altra versione e i messaggi senza senso", async () => {
    const match = Match.create(testWorld(), { mode: "historic", speed: 1, playable: ["AAA", "BBB"] }, Date.now());
    server = await startServer(match, { port: 0 });
    const c = await connect(server.port);
    c.send("ciao" as never);
    expect((await c.next("error")).message).toBe("Messaggio non valido.");
    c.send({ type: "order", id: 1, order: { type: "declareWar", against: "BBB" } });
    expect((await c.next("orderResult")).error).toBe("Prima scegli una nazione.");
    c.send({ type: "hello", protocol: PROTOCOL_VERSION + 1 });
    expect((await c.next("error")).message).toMatch(/Versione/);
  });
});
