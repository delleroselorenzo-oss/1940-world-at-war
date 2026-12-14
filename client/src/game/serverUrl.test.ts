import { describe, expect, it } from "vitest";
import { normalizeServerUrl } from "./useServerGame.js";

describe("indirizzo del server", () => {
  it("un nome di dominio diventa un WebSocket cifrato su /ws", () => {
    expect(normalizeServerUrl("partita.esempio.it")).toBe("wss://partita.esempio.it/ws");
    expect(normalizeServerUrl(" https://mac.tail1234.ts.net/ ")).toBe("wss://mac.tail1234.ts.net/ws");
  });

  it("in casa resta senza cifratura", () => {
    expect(normalizeServerUrl("localhost:8790")).toBe("ws://localhost:8790/ws");
    expect(normalizeServerUrl("192.168.1.20:8790")).toBe("ws://192.168.1.20:8790/ws");
    expect(normalizeServerUrl("macbook:8790")).toBe("ws://macbook:8790/ws");
  });

  it("un indirizzo completo resta com'è", () => {
    expect(normalizeServerUrl("ws://localhost:8790/ws")).toBe("ws://localhost:8790/ws");
    expect(normalizeServerUrl("wss://partita.esempio.it/altro")).toBe("wss://partita.esempio.it/altro");
  });
});
