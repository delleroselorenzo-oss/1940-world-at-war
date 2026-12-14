# 1940 World at War

*English · [Italiano](README.it.md)*

A real-time grand strategy game set in the Second World War, played in the browser. Each player leads a nation and manages its economy, buildings, armies, air force and navy, diplomacy, trade and fog of war. Games are persistent: they last days or weeks, and players check in a few times a day.

There are two kinds of game:

- **Historical**: the whole world on 1 June 1939, colonies included, with the borders, armies, fleets, air forces, oil reserves and leaders of that day. The eight great powers are playable (United Kingdom, France, Germany, Italy, Soviet Union, United States, Japan, China); every other nation is run by a bot.
- **Fiction**: Europe with its 1933 borders, where the playable nations start as equals in production, stockpiles and land army, and the bots have no historical character.

![The New game screen: Historical or Fiction, then the nation to play](docs/screenshots/new-game-1939.jpg)

It is a hobby project, built to play with a small group of friends. **No in-game purchases and no way to pay to get ahead.**

**▶ Play the demo:** <https://delleroselorenzo-oss.github.io/1940-world-at-war/> (single player, runs entirely in your browser; the interface is in Italian; the demo has the Europe map only, so Fiction games)

![A Historical game on the world map, zoomed in on Europe on 1 June 1939: nations, provinces, capitals, roads and forces](docs/screenshots/europe-1939.jpg)

| | |
|---|---|
| ![Painted tokens for British, French and Belgian armies, aircraft and a fleet around the English Channel](docs/screenshots/tokens-1939.jpg) | ![The London province panel](docs/screenshots/province-1939.jpg) |
| Armies, squadrons and fleets are painted miniatures on a painted terrain, with a tag showing troops, health and flag. | Every province has its own population, resources, buildings and morale. |

![The Production panel with the armoured units and their costs](docs/screenshots/production-1939.jpg)

*The Production panel: pick a unit, see its cost and training time, then choose where to recruit it.*

## What is in it

- **Maps built from real data**: a world map of June 1939 with about 1,500 provinces and 350 cities, and a map of Europe in 1933 with about 360 provinces. Every city is a small province of its own worth victory points. Terrain is computed from elevation and land cover, with rivers, roads, railways, sea zones and straits. The world map wraps around in longitude.
- **Economy**: food, goods, metal, oil, money and manpower, produced by provinces according to their population and level of development; real industrial and mining basins; oil only from real oil fields, a foreign market and synthetic fuel.
- **Land warfare**: armies move along roads and railways with real travel times. Combat is automatic and deterministic, with no dice. There are ranged artillery, terrain effects, morale, conquest and revolts, plus engineers who build bridges, fortifications, airfields and ports.
- **Air and sea**: squadrons with range and refuelling, air strikes and anti-aircraft fire. At sea there are fleets, submarines and detection, troop transports and amphibious landings, naval blockades, and merchant convoys that can be sunk.
- **Diplomacy and trade**: war, peace, truces, shared maps, right of passage, alliances, embargoes, chat, and a market where nations trade with each other.
- **Fog of war**, and map modes for politics, terrain, morale and diplomacy.
- **Bots** for the nations nobody plays, in four layers: diplomacy, defence, economy and attack.
- **Historical leaders** for every nation from 1933 to 1945, four doctrines (Allied, Japanese, Nazi, Communist) that decide the look of the units, and period photos for every unit, shown as they are, without retouching.

## How it is built

TypeScript monorepo:

```
client/   interface (React) and map rendering (PixiJS)
shared/   game engine: rules, balance data and the movement network, written as pure functions with unit tests
data/     map data and the scripts that build it from public geographic datasets
server/   multiplayer server (in progress)
docs/     game design, guides, image credits
```

- **Deterministic engine.** `advance(state, world, minutes)` processes events in time order. Catching up on many hours at once gives exactly the same result as playing them step by step, and tests check this. The multiplayer server will be the single source of truth: clients only send orders, which `shared/src/game/orders.ts` validates.
- **Pathfinding.** A* over a 0.1° grid combined with the road and rail networks; rivers can only be crossed on bridges, and the sea has its own router.
- **Map pipeline.** Scripts in `data/scripts/` build provinces, terrain, the movement network and the relief map from CShapes, Natural Earth, elevation tiles and MODIS land cover.
- **Tests.** About 360 unit tests (Vitest) cover the engine, the movement network and the map logic.

The game design, the balance values and the decisions taken are written down in [docs/game-design.md](docs/game-design.md). The roadmap is in [CLAUDE.md](CLAUDE.md), a map of the code in [docs/architettura.md](docs/architettura.md) and the open to-do list in [docs/da-fare.md](docs/da-fare.md), all in Italian.

### Built with AI assistance

I designed and directed the project: the game design and balance, the historical research, the art direction and the architecture decisions. Most of the code was written with [Claude Code](https://claude.com/claude-code), Anthropic's AI coding assistant, which is why most commits are co-authored. The painted tokens were generated with an image model from prompts kept in [docs/pedine.md](docs/pedine.md).

## Running it locally

Requires Node.js 24.

The quickest way is `./start.command` (or `npm start`, or a double click in the macOS Finder): it checks Node, installs what is missing, builds the Europe map if needed and opens the game in the browser. `--check` also runs tests and type checks, `--map` rebuilds the map.

By hand:

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests
npm run typecheck  # TypeScript
```

The world map used by Historical games is generated, not stored in git: build it with `npm run build:world -w data` (see [docs/architettura.md](docs/architettura.md) for the data it needs). The painted terrain and city tiles are optional and built with `build:terrain` and `build:cities`.

## Status

Playable in single player, saved in the browser, against bots that handle diplomacy, defence, economy and attack. Work in progress, in open pull requests not yet merged:

- **Multiplayer server** ([#1](https://github.com/delleroselorenzo-oss/1940-world-at-war/pull/1)): a shared game on a Node server, players connected over WebSocket, orders validated by the server. Accounts and saves on Supabase come later.
- **Smarter bots** ([#2](https://github.com/delleroselorenzo-oss/1940-world-at-war/pull/2)): measured industry, campaigns, mixed armed forces, navy and air force.
- **Research** ([#3](https://github.com/delleroselorenzo-oss/1940-world-at-war/pull/3)): levels 2–5 for every unit and a Research panel.

After that: generals, historical events for Historical games, and time skips in single player.

## Licences

- **Code**: [GNU AGPL 3.0](LICENSE).
- **Map data** (`data/maps/`): derived from CShapes 2.0 and licensed under **CC BY-NC-SA 4.0**, for non-commercial use only. All sources are listed in the [map README](data/maps/europe-1933/README.md).
- **Historical photos and portraits**: from Wikimedia Commons, either public domain or under Creative Commons licences. The source, author and licence of every image are listed in [docs/crediti/](docs/crediti/).
- **Painted tokens and resource icons**: made for this project.
