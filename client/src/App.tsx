import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  CALENDAR_START,
  calendarDate,
  airBases,
  arrivalTime,
  isAirBase,
  victoryPoints,
  victoryTarget,
  armyRangeKm,
  armyFireReach,
  fleetFireReach,
  reachKm,
  targetsInReach,
  type TargetsInReach,
  type FireReach,
  UNIT_TYPES,
  armyPosition,
  atWar,
  hasAgreement,
  inTruce,
  knowsComposition,
  provinceIdAt,
  visionOf,
  flatKm,
  squadronPosition,
  fleetPosition,
  harborOf,
  squadronRangeKm,
  ECONOMY,
  enemiesOf,
  engagements,
  wouldStartWar,
  destination,
  remainingVia,
  MAX_WAYPOINTS,
  type Army,
  type LngLat,
  type ResourceId,
  type BuildingId,
  type WorkType,
  type GameState,
  type Vision,
  planRoute,
  planTransport,
  seaLegs,
  snapToNetwork,
  attachToSeaNetwork,
  planVoyage,
  marchPlanVia,
  moverOf,
  scheduleRoute,
  formatGameTime,
  countRole,
  workMinutes,
  type Order,
} from "@waw/shared";
import { ArmyPanel, type ArmyMode } from "./ArmyPanel.js";
import { BuildingsPanel } from "./BuildingsPanel.js";
import { DiplomacyPanel } from "./DiplomacyPanel.js";
import { ListsPanel } from "./ListsPanel.js";
import { ProductionPanel } from "./ProductionPanel.js";
import { useLocalGame, type LocalGame } from "./game/useLocalGame.js";
import { serverUrlFromPage, switchServer, useServerGame, type ServerConnection } from "./game/useServerGame.js";
import { availableMaps, initialMapId, loadMap, rememberMap, type LoadedMap } from "./map/loadMap.js";
import { MapView, type MapViewHandle } from "./map/MapView.js";
import type { RangeView } from "./map/RangeLayer.js";
import type { MapWorks } from "./map/TerrainLayer.js";
import type { ProvinceStyle } from "./map/MapRenderer.js";
import type { MapMode, Standing } from "./map/mapModes.js";
import { MapModeSwitch } from "./ui/MapModeSwitch.js";
import { ServerLobby } from "./ui/ServerLobby.js";
import { ProvincePanel } from "./ProvincePanel.js";
import { SquadronPanel, type SquadronMode } from "./SquadronPanel.js";
import { FleetPanel, type FleetMode } from "./FleetPanel.js";
import { TradePanel } from "./TradePanel.js";
import { EventFeed } from "./ui/EventFeed.js";
import { FlagDate } from "./ui/Flag.js";
import { rememberNation, savedGames } from "./game/storage.js";
import { NationPicker } from "./ui/NationPicker.js";
import { OfflineBanner } from "./ui/OfflineBanner.js";
import { nationBalance } from "./ui/balance.js";
import { Dock, type DockItem } from "./ui/Dock.js";
import { ArmyOrderBar } from "./ui/ArmyOrderBar.js";
import { ResourceBar } from "./ui/ResourceBar.js";
import { DayCounter, LeaderCard, VictoryChip } from "./ui/TopBar.js";

/** Partita sul server (`?server=ws://…/ws`, milestone 5) invece di quella locale: si decide una volta, all'apertura della pagina. */
const SERVER_URL = serverUrlFromPage();

/** La partita: locale nel browser o condivisa sul server, con la stessa interfaccia. */
function useGame(map: LoadedMap, fresh: boolean): LocalGame & { server?: ServerConnection } {
  return SERVER_URL ? useServerGame(map, SERVER_URL) : useLocalGame(map, { fresh });
}

/** Velocità disponibili: x1 è quella vera; le altre servono solo per provare. */
const SPEEDS = [1, 60, 600];

type Selection =
  | { kind: "province"; id: string }
  | { kind: "army"; id: string }
  | { kind: "squadron"; id: string }
  | { kind: "fleet"; id: string }
  | { kind: "diplomacy"; nation: string | null }
  | { kind: "trade" }
  | { kind: "armies" }
  | { kind: "provinces" }
  /** `only`: limitato a una provincia (aperto dal suo pannello); `building`: edificio già scelto. */
  | { kind: "buildings"; only?: string; building?: BuildingId }
  | { kind: "production"; only?: string }
  | null;

const NO_HIGHLIGHT: ReadonlySet<string> = new Set();
const MAP_MODE_KEY = "waw.mapMode";

/** Rapporto di ogni nazione con il giocatore, per la mappa della diplomazia. */
function standingsOf(state: GameState, nations: string[]): Record<string, Standing> {
  const me = state.playerNation;
  const standing = (n: string): Standing =>
    n === me ? "self" : hasAgreement(state, me, n, "sharedVision") ? "shared" : atWar(state, me, n) ? "war" : inTruce(state, me, n) ? "truce" : "neutral";
  return Object.fromEntries(nations.map((n) => [n, standing(n)]));
}

/** Lavori sulla mappa che il giocatore vede: i propri (e di chi condivide la mappa) e quelli nelle province visibili. */
function visibleWorks(state: GameState, vision: Vision, map: LoadedMap): MapWorks {
  const seen = (at: LngLat) => {
    const id = provinceIdAt(map.nav, at);
    return id !== null && vision.provinces.has(id);
  };
  const bridgeAt = new Map(map.nav.bridges.map((b) => [b.id, b.at]));
  return {
    destroyedBridges: state.destroyedBridges.filter((id) => {
      const at = bridgeAt.get(id);
      return at !== undefined && seen(at);
    }),
    pontoons: Object.fromEntries(Object.entries(state.pontoons).filter(([, p]) => vision.viewers.has(p.owner) || seen(p.at))),
    hospitals: Object.fromEntries(Object.entries(state.hospitals).filter(([, h]) => vision.viewers.has(h.owner) || seen(h.at))),
  };
}

/** Come passare un fiume senza ponte: a guado, girando intorno o costruendo un ponte di barche (il genio). */
type Crossing = "ford" | "around" | "build";

export function App() {
  const [map, setMap] = useState<LoadedMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Mappa scelta (6/12/2026: Europa 1933 o Mondo 1939, nella Nuova partita); `fresh` = scelta dalla Nuova partita, quindi
  // si resta nella creazione della partita invece di riprendere un salvataggio di quella mappa.
  const [choice, setChoice] = useState(() => ({ mapId: initialMapId(), fresh: false }));

  useEffect(() => {
    setMap(null);
    loadMap(choice.mapId).then(setMap, (e: unknown) => setError(String(e)));
  }, [choice.mapId]);

  if (error)
    return (
      <Shell>
        <p className="status error">Errore nel caricamento della mappa: {error}</p>
      </Shell>
    );
  if (!map)
    return (
      <Shell>
        <p className="status">Caricamento della mappa…</p>
      </Shell>
    );
  return (
    <Game
      key={`${map.data.id}-${choice.fresh}`}
      map={map}
      fresh={choice.fresh}
      onChangeMap={(mapId) => {
        rememberMap(mapId);
        setChoice({ mapId, fresh: true });
      }}
      onResume={(mapId) => {
        rememberMap(mapId);
        setChoice({ mapId, fresh: false });
      }}
    />
  );
}

function Shell({ children, bar, date = CALENDAR_START }: { children: ReactNode; bar?: ReactNode; date?: string }) {
  return (
    <FlagDate value={date}>
      <div className="app">
        <header className={bar ? "topbar in-game" : "topbar"}>
          {bar ?? <h1>1940 World at War</h1>}
        </header>
        <main className="stage">{children}</main>
      </div>
    </FlagDate>
  );
}

function Game({ map, fresh, onChangeMap, onResume }: { map: LoadedMap; fresh: boolean; onChangeMap(mapId: string): void; onResume(mapId: string): void }) {
  const game = useGame(map, fresh);
  const { state } = game;
  // In rete la mappa la decide la partita del server.
  const serverMapId = game.server?.lobby?.mapId;
  useEffect(() => {
    if (serverMapId && serverMapId !== map.data.id) onResume(serverMapId);
  }, [serverMapId, map, onResume]);
  const playing = state?.playerNation;
  useEffect(() => {
    if (playing) rememberNation(map.data.id, map.nations.get(playing)?.name ?? playing);
  }, [map, playing]);
  // Le partite in corso, per riprenderle dalla Nuova partita (si leggono solo quando si apre).
  const saved = useMemo(() => (playing ? [] : savedGames(availableMaps())), [playing]);
  const [selection, setSelection] = useState<Selection>(null);
  const [orderError, setOrderError] = useState<string | null>(null);
  // In rete un ordine accettato qui può essere rifiutato dal server (un altro giocatore è arrivato prima): si mostra lo stesso.
  const serverError = game.server?.error ?? null;
  useEffect(() => {
    if (serverError) setOrderError(serverError);
  }, [serverError]);
  // Azione scelta nel pannello dell'armata: il prossimo tocco sulla mappa la esegue.
  const [armyMode, setArmyMode] = useState<ArmyMode>(null);
  const [delayMinutes, setDelayMinutes] = useState(0);
  // Scelta del treno: resta impostata finché il giocatore non la cambia.
  // Il treno si prende da solo dove conviene (dal 19/11/2026 non si sceglie più).
  const useRail = true;
  /** "Distruggi i ponti dopo il passaggio" per il prossimo ordine di marcia. */
  const [blowBridges, setBlowBridges] = useState(false);
  /**
   * Il percorso più rapido passa un fiume senza ponte: si sceglie tra il guado, il giro intorno e (con il genio) la
   * costruzione di un ponte di barche, con le frecce sulla mappa e l'orario d'arrivo. `around` è null se non c'è
   * un'altra strada, `build` se l'armata non ha il genio.
   */
  const [fordChoice, setFordChoice] = useState<{
    ford: { points: LngLat[]; eta: number };
    around: { points: LngLat[]; eta: number } | null;
    build: { points: LngLat[]; eta: number } | null;
    send(kind: Crossing): void;
  } | null>(null);
  // Pannello della squadriglia: il prossimo tocco sulla mappa sceglie la base d'arrivo ("Vola") o il bersaglio ("Attacca").
  const [squadronMode, setSquadronMode] = useState<SquadronMode>(null);
  // Pannello della flotta: il prossimo tocco sulla mappa dà la meta ("Naviga").
  const [fleetMode, setFleetMode] = useState<FleetMode>(null);
  // Province evidenziate dai pannelli Edifici e Produzione.
  const [highlighted, setHighlighted] = useState<ReadonlySet<string>>(NO_HIGHLIGHT);
  const mapRef = useRef<MapViewHandle>(null);
  // Armata a bordo del trasporto selezionato (per riselezionarla quando sbarca).
  const landedArmyRef = useRef<string | null>(null);
  const panelRef = useRef<HTMLElement>(null);

  const select = useCallback((next: Selection) => {
    setSelection(next);
    setOrderError(null);
    setArmyMode(null);
    setDelayMinutes(0);
    setSquadronMode(null);
    setFleetMode(null);
  }, []);

  // Centra la vista su una provincia tenendo conto del pannello, che copre una parte della mappa
  // (a destra su schermi larghi, in basso sul telefono).
  const focus = useCallback((id: string) => {
    const panel = (panelRef.current ?? document.querySelector<HTMLElement>(".panel"))?.getBoundingClientRect();
    const narrow = window.matchMedia("(max-width: 640px)").matches;
    // Il pannello dell'armata sta in basso anche sugli schermi larghi.
    const bottom = narrow || panelRef.current?.classList.contains("army-banner");
    const cover = panel ? (bottom ? { right: 0, bottom: panel.height + 16 } : { right: panel.width + 16, bottom: 0 }) : undefined;
    mapRef.current?.focus(id, cover);
  }, []);

  const selectProvinceAndFocus = useCallback(
    (id: string) => {
      select({ kind: "province", id });
      focus(id);
    },
    [select, focus],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Prima si annulla l'azione scelta, poi si chiude il pannello.
      if (armyMode) setArmyMode(null);
      else if (squadronMode) setSquadronMode(null);
      else if (fleetMode) setFleetMode(null);
      else select(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [select, armyMode, squadronMode, fleetMode]);

  const selectedArmy = selection?.kind === "army" ? state?.armies[selection.id] : undefined;

  const selectedProvince = selection?.kind === "province" ? map.provinces.get(selection.id) : undefined;
  const myArmySelected = !!selectedArmy && selectedArmy.owner === state?.playerNation;
  const selectedSquadron = selection?.kind === "squadron" ? state?.squadrons[selection.id] : undefined;
  const selectedFleet = selection?.kind === "fleet" ? state?.fleets[selection.id] : undefined;

  // Nebbia di guerra: cosa vede il giocatore (si aggiorna ogni secondo, col tempo di gioco).
  const vision = useMemo(() => (state ? visionOf(state, { map: map.data, nav: map.nav }, state.playerNation, game.now) : null), [map, state, game.now]);
  // Lo stesso insieme di province finché non cambia, così la mappa ridisegna la nebbia solo quando serve.
  const visibleRef = useRef<{ key: string; set: ReadonlySet<string> } | null>(null);
  const visibleProvinces = useMemo(() => {
    if (!vision) return null;
    const key = [...vision.provinces].sort().join(",");
    if (visibleRef.current?.key !== key) visibleRef.current = { key, set: vision.provinces };
    return visibleRef.current.set;
  }, [vision]);

  // Un'armata selezionata può essere sparita (si è unita a un'altra) o finita nella nebbia: si deseleziona.
  useEffect(() => {
    if (selection?.kind === "army" && state && !state.armies[selection.id]) {
      // L'armata si è imbarcata: si passa al suo trasporto.
      const transport = Object.values(state.fleets).find((f) => f.transport?.army.id === selection.id);
      setSelection(transport ? { kind: "fleet", id: transport.id } : null);
    } else if (selection?.kind === "army" && state && vision && !vision.armies.has(selection.id)) setSelection(null);
    if (selection?.kind === "squadron" && state && (!state.squadrons[selection.id] || (vision && !vision.squadrons.has(selection.id)))) setSelection(null);
    if (selection?.kind === "fleet" && state && !state.fleets[selection.id]) {
      // Il trasporto ha sbarcato: si torna all'armata.
      const army = landedArmyRef.current;
      setSelection(army && state.armies[army] ? { kind: "army", id: army } : null);
    } else if (selection?.kind === "fleet" && state && vision && !vision.fleets.has(selection.id)) setSelection(null);
    landedArmyRef.current = selection?.kind === "fleet" ? (state?.fleets[selection.id]?.transport?.army.id ?? null) : null;
  }, [selection, state, vision]);

  const mySquadronSelected = !!selectedSquadron && selectedSquadron.owner === state?.playerNation;
  const choosingBase = mySquadronSelected && squadronMode === "fly";
  const choosingTarget = mySquadronSelected && squadronMode === "strike";
  const choosingPatrol = mySquadronSelected && squadronMode === "patrol";
  const choosingSea = !!selectedFleet && selectedFleet.owner === state?.playerNation && fleetMode === "sail";
  // Punto del mare sotto il cursore mentre si sceglie dove navigare (per il cerchio della gittata da lì).
  const [seaHover, setSeaHover] = useState<LngLat | null>(null);
  // Anteprima della rotta (la rete del mare non si disegna, 5/12/2026): la freccia segue il cursore lungo la rotta che la
  // flotta farebbe fino al punto della rete più vicino al cursore, con l'orario d'arrivo.
  const [seaPreview, setSeaPreview] = useState<{ points: LngLat[]; eta: number } | null>(null);
  useEffect(() => {
    setSeaHover(null);
    setSeaPreview(null);
  }, [choosingSea, selectedFleet?.id]);

  const sailTo = useCallback(
    (at: LngLat) => {
      if (!selectedFleet) return;
      const error = game.order({ type: "sail", fleet: selectedFleet.id, target: at });
      setOrderError(error);
      if (!error) setFleetMode(null);
    },
    [selectedFleet, game],
  );

  // Basi dove la squadriglia selezionata può volare adesso: evidenziate sulla mappa mentre si sceglie.
  const reachableBases = useMemo(() => {
    if (!choosingBase || !state || !selectedSquadron || selectedSquadron.flight) return NO_HIGHLIGHT;
    const here = squadronPosition(state, selectedSquadron, map.data, state.time);
    const range = squadronRangeKm(selectedSquadron);
    return new Set(
      airBases(state, map.data, selectedSquadron.owner)
        .filter((p) => p.id !== selectedSquadron.base && flatKm(here, p.center) <= range)
        .map((p) => p.id),
    );
  }, [choosingBase, state, selectedSquadron, map]);

  const flyTo = useCallback(
    (base: string) => {
      if (!selectedSquadron) return;
      const error = game.order({ type: "fly", squadron: selectedSquadron.id, base });
      setOrderError(error);
      if (!error) setSquadronMode(null);
    },
    [selectedSquadron, game],
  );

  const strike = useCallback(
    (target: string) => {
      if (!selectedSquadron) return;
      const error = game.order({ type: "airStrike", squadron: selectedSquadron.id, target });
      setOrderError(error);
      if (!error) setSquadronMode(null);
    },
    [selectedSquadron, game],
  );

  // Marcia della tua armata selezionata verso un punto. Se il punto è di una nazione con cui
  // non sei in guerra e non hai accordi, entrarci vuol dire guerra: si chiede conferma.
  const marchTo = useCallback(
    (at: LngLat, attack: boolean) => {
      if (!state || !selectedArmy) return;
      // "Aggiungi tappa": la meta di adesso diventa l'ultima tappa e si prosegue fino al punto toccato,
      // con le stesse scelte della marcia in corso (assalto, treno, partenza ritardata).
      const now = game.nowExact();
      const current = destination(selectedArmy) ?? selectedArmy.departure?.target ?? null;
      const append = armyMode === "append" && current !== null;
      const via = append ? [...(selectedArmy.departure ? (selectedArmy.via ?? []) : remainingVia(selectedArmy, now)), current] : [];
      if (via.length > MAX_WAYPOINTS) return setOrderError(`Al massimo ${MAX_WAYPOINTS} tappe.`);
      const enemy = wouldStartWar(state, map.nav, state.playerNation, at);
      const name = enemy ? (map.nations.get(enemy)?.name ?? enemy) : "";
      if (enemy && !window.confirm(`${name}: entrare nel suo territorio senza accordi significa entrare in guerra. Vuoi procedere?`)) return;
      const delay = append ? (selectedArmy.departure ? Math.max(0, Math.ceil(selectedArmy.departure.at - now)) : 0) : delayMinutes;
      const rail = true;
      const blow = append ? (selectedArmy.blowBridges ?? false) : blowBridges;
      const orderOf = (kind: Crossing): Order => {
        const crossing = { ford: kind === "ford", build: kind === "build", blow };
        return append
          ? { type: "move", army: selectedArmy.id, target: at, attack: selectedArmy.assault, delayMinutes: delay, rail, via, ...crossing }
          : { type: "move", army: selectedArmy.id, target: at, attack, delayMinutes: delay, rail, ...crossing };
      };
      const send = (kind: Crossing) => {
        setFordChoice(null);
        const error = game.order(orderOf(kind));
        setOrderError(error);
        // Il pulsante vale per un solo ordine.
        if (!error) {
          setArmyMode(null);
          setDelayMinutes(0);
          setBlowBridges(false);
        }
      };
      // Guado, giro o ponte di barche: se il percorso più rapido passa un fiume senza ponte, il giocatore sceglie.
      const from = armyPosition(selectedArmy, now);
      const engineers = countRole(selectedArmy, "engineer");
      const moverFor = (kind: Crossing) =>
        moverOf(selectedArmy, rail, kind === "ford", kind === "build" && engineers > 0 ? workMinutes("pontoon", engineers) : undefined);
      const option = (kind: Crossing) => {
        const plan = marchPlanVia(state, map.nav, state.playerNation, from, via, at, moverFor(kind));
        if (typeof plan === "string") return null;
        return { points: plan.route.points, eta: scheduleRoute(plan.route, moverFor(kind), now + delay).times.at(-1)!, waits: plan.route.waits };
      };
      const viaFord = option("ford");
      if (viaFord?.waits?.some((w) => w > 0)) {
        const around = option("around");
        // Il ponte di barche si propone solo se conviene: se costruirlo costa più del giro, il percorso gira intorno.
        const built = engineers > 0 ? option("build") : null;
        const build = built?.waits?.some((w) => w > 0) ? built : null;
        if (!around || viaFord.eta < around.eta || (build && build.eta < around.eta)) {
          setFordChoice({ ford: viaFord, around, build, send });
          return;
        }
      }
      send("around");
    },
    [state, selectedArmy, map, game, delayMinutes, useRail, armyMode, blowBridges],
  );

  // La scelta tra guado e giro vale per l'armata e l'ordine di adesso.
  useEffect(() => setFordChoice(null), [selectedArmy?.id, armyMode]);

  // Anteprima della marcia: con Muovi o Attacca scelti, la freccia segue il cursore lungo le strade che l'armata farebbe
  // (fino al punto della rete sotto il cursore); il clic dà l'ordine e la freccia resta quella della marcia.
  const [preview, setPreview] = useState<{ points: LngLat[]; eta: number } | null>(null);
  const previewTarget = useRef<string>("");
  const previewing = myArmySelected && armyMode !== null;
  useEffect(() => {
    setPreview(null);
    previewTarget.current = "";
  }, [previewing, selectedArmy?.id, armyMode]);
  const onHoverPoint = useCallback(
    (at: LngLat) => {
      if (choosingSea && selectedFleet?.transport) {
        // Trasporto: un punto di mare (resta lì) o la terra (sbarca sulla costa più vicina e prosegue a piedi).
        const target = snapToNetwork(map.nav, at, at);
        if (seaHover && flatKm(seaHover, target) < 1) return;
        setSeaHover(target);
        if (!state) return;
        const now = game.nowExact();
        const p = planTransport(state, map.nav, selectedFleet, target, now);
        if (typeof p === "string") return setSeaPreview(null);
        const walk = p.plan.atSea || flatKm(p.plan.landPoint, target) < 0.5 ? null : planRoute(state, map.nav, state.playerNation, p.plan.landPoint, target, moverOf(selectedFleet.transport.army, false, false));
        setSeaPreview({ points: [...p.voyage.points, ...(p.plan.atSea ? [] : [p.plan.landPoint, ...(walk?.points.slice(1) ?? [])])], eta: now + p.minutes });
        return;
      }
      if (choosingSea) {
        const net = map.nav.sea?.network;
        const snapped = net ? (attachToSeaNetwork(net, at)?.at ?? at) : at;
        if (seaHover && flatKm(seaHover, snapped) < 1) return;
        setSeaHover(snapped);
        if (!state || !selectedFleet) return;
        const now = game.nowExact();
        const voyage = planVoyage(state, map.nav, selectedFleet, snapped, now);
        setSeaPreview(typeof voyage === "string" || voyage.points.length < 2 ? null : { points: voyage.points, eta: voyage.times.at(-1)! });
        return;
      }
      if (!previewing || !selectedArmy || !state || fordChoice) return;
      const now = game.nowExact();
      const current = destination(selectedArmy) ?? selectedArmy.departure?.target ?? null;
      const append = armyMode === "append" && current !== null;
      const start = (append ? current : null) ?? armyPosition(selectedArmy, now);
      const target = snapToNetwork(map.nav, start, at);
      const key = `${target[0].toFixed(4)},${target[1].toFixed(4)}`;
      if (key === previewTarget.current) return;
      previewTarget.current = key;
      const via = append && current ? [...(selectedArmy.departure ? (selectedArmy.via ?? []) : remainingVia(selectedArmy, now)), current] : [];
      const from = armyPosition(selectedArmy, now);
      const rail = true;
      const mover = moverOf(selectedArmy, rail, false);
      const plan = marchPlanVia(state, map.nav, state.playerNation, from, via, target, mover);
      if (typeof plan === "string") return setPreview(null);
      const delay = append ? 0 : delayMinutes;
      const atPort = scheduleRoute(plan.route, mover, now + delay).times.at(-1)!;
      // Con lo sbarco la freccia continua per mare fino alla costa e poi a piedi fino alla meta.
      const sea = plan.seaPlan ? seaLegs(state, map.nav, state.playerNation, plan.seaPlan, mover) : null;
      if (sea) return setPreview({ points: [...plan.route.points, ...sea.points], eta: atPort + sea.minutes });
      if (plan.route.km < 0.5) return setPreview(null);
      setPreview({ points: plan.route.points, eta: atPort });
    },
    [previewing, selectedArmy, state, fordChoice, game, armyMode, map, useRail, delayMinutes, choosingSea, seaHover, selectedFleet],
  );
  const routeChoices = useMemo(
    () =>
      fordChoice
        ? [
            ...(fordChoice.around ? [{ points: fordChoice.around.points, label: `Giro · ${formatGameTime(fordChoice.around.eta)}`, color: "#f2c14e" }] : []),
            { points: fordChoice.ford.points, label: `Guado · ${formatGameTime(fordChoice.ford.eta)}`, color: "#5aa9e6" },
            ...(fordChoice.build ? [{ points: fordChoice.build.points, label: `Ponte di barche · ${formatGameTime(fordChoice.build.eta)}`, color: "#b9874b" }] : []),
          ]
        : preview
          ? [{ points: preview.points, label: `Arrivo ${formatGameTime(preview.eta)}`, color: armyMode === "attack" ? "#e2473b" : "#f2c14e" }]
          : seaPreview && choosingSea
            ? [{ points: seaPreview.points, label: `Arrivo ${formatGameTime(seaPreview.eta)}`, color: "#5fb8f0" }]
            : [],
    [fordChoice, preview, armyMode, seaPreview, choosingSea],
  );

  // Gittate leggibili: con un'armata con artiglieria o una flotta selezionata, il cerchio della gittata e i bersagli a tiro;
  // mentre si sceglie dove andare (Muovi, Naviga), un secondo cerchio nel punto d'arrivo.
  const ranges = useMemo((): RangeView | null => {
    if (!state || !vision) return null;
    const me = state.playerNation;
    const t = game.now;
    let reach: FireReach;
    let at: LngLat;
    let color: string;
    let ahead: LngLat | null = null;
    if (myArmySelected && selectedArmy) {
      reach = armyFireReach(selectedArmy);
      at = armyPosition(selectedArmy, t);
      color = "#f2994a";
      ahead = preview?.points.at(-1) ?? null;
    } else if (selectedFleet && selectedFleet.owner === me && !selectedFleet.convoy && !selectedFleet.transport) {
      reach = fleetFireReach(selectedFleet);
      at = fleetPosition(selectedFleet, t);
      color = "#5fb8f0";
      ahead = choosingSea ? seaHover : null;
    } else return null;
    const km = reachKm(reach);
    if (km <= 0) return null;
    const world = { map: map.data, nav: map.nav };
    const points = (tg: TargetsInReach): LngLat[] => [
      ...tg.armies.map((id) => armyPosition(state.armies[id]!, t)),
      ...tg.fleets.map((id) => fleetPosition(state.fleets[id]!, t)),
      ...tg.provinces.map((p) => p.at),
    ];
    const here = points(targetsInReach(state, world, me, at, reach, t, vision));
    const there = ahead ? points(targetsInReach(state, world, me, ahead, reach, t, vision)) : [];
    return {
      rings: [{ at, km, color }, ...(ahead ? [{ at: ahead, km, color, dashed: true }] : [])],
      targets: here,
      previewTargets: there.filter((p) => !here.some((q) => flatKm(p, q) < 0.01)),
    };
  }, [state, vision, game.now, myArmySelected, selectedArmy, selectedFleet, preview, choosingSea, seaHover, map]);

  const targeting = myArmySelected && armyMode !== null;

  // Tocco sulla mappa: con un'azione scelta (Muovi, Attacca) è l'ordine; altrimenti si seleziona la provincia.
  const onMapProvince = useCallback(
    (id: string | null, at: LngLat) => {
      // Con la rete il tocco va al centro della provincia (o sul punto della strada toccata); dentro la provincia
      // dove l'armata si trova (o dell'ultima tappa) resta il punto toccato.
      if (targeting && selectedArmy) {
        // Per una tappa in fondo si parte dalla meta di adesso.
        const from =
          (armyMode === "append" ? (destination(selectedArmy) ?? selectedArmy.departure?.target) : null) ?? armyPosition(selectedArmy, game.nowExact());
        return marchTo(snapToNetwork(map.nav, from, at), armyMode === "attack");
      }
      if (choosingBase) {
        // Le basi evidenziate sono entro la portata; le altre basi si raggiungono con scali o a terra come convoglio.
        if (id && (reachableBases.has(id) || (state && isAirBase(state, id, state.playerNation)))) flyTo(id);
        else setOrderError("Tocca una tua base aerea: quelle evidenziate sono entro la portata.");
        return;
      }
      // Pattuglia: il punto toccato.
      if (choosingPatrol && selectedSquadron) {
        const error = game.order({ type: "patrol", squadron: selectedSquadron.id, at });
        setOrderError(error);
        if (!error) setSquadronMode(null);
        return;
      }
      // Una provincia nemica (anche vuota): si bombardano edifici e morale.
      if (choosingTarget) return id ? strike(id) : setOrderError("Tocca un'armata, una flotta o una provincia nemica.");
      // Toccando una provincia costiera la flotta va al suo approdo.
      if (choosingSea && selectedFleet?.transport) return sailTo(snapToNetwork(map.nav, at, at));
      if (choosingSea) return sailTo((id ? harborOf(map.nav, id) : null) ?? at);
      select(id ? { kind: "province", id } : null);
    },
    [targeting, selectedArmy, game, armyMode, marchTo, choosingBase, choosingTarget, choosingPatrol, selectedSquadron, reachableBases, flyTo, choosingSea, sailTo, map, select, state],
  );

  // Tocco su un'armata: con un'azione scelta diventa il bersaglio (o la meta, se è tua: le armate si uniscono).
  const onMapArmy = useCallback(
    (id: string) => {
      const other = state?.armies[id];
      if (targeting && other && id !== selectedArmy?.id) return marchTo(armyPosition(other, game.nowExact()), armyMode === "attack");
      if (choosingTarget) return strike(id);
      select({ kind: "army", id });
    },
    [state, targeting, armyMode, selectedArmy, marchTo, choosingTarget, strike, game, select],
  );

  // Tocco su una squadriglia: mentre si sceglie la base, conta come tocco sulla sua base.
  const onMapSquadron = useCallback(
    (id: string) => {
      const other = state?.squadrons[id];
      if (choosingBase && other && !other.flight && id !== selectedSquadron?.id) return onMapProvince(other.base, map.provinces.get(other.base)!.center);
      select({ kind: "squadron", id });
    },
    [state, choosingBase, selectedSquadron, onMapProvince, map, select],
  );

  // Tocco su una flotta: mentre si sceglie la meta, si va dove si trova; per una squadriglia è la base (portaerei) o il bersaglio.
  const onMapFleet = useCallback(
    (id: string) => {
      const other = state?.fleets[id];
      if (choosingSea && other && id !== selectedFleet?.id) return sailTo(fleetPosition(other, game.nowExact()));
      if (choosingBase && other) return flyTo(id);
      if (choosingTarget) return strike(id);
      select({ kind: "fleet", id });
    },
    [state, choosingSea, selectedFleet, sailTo, choosingBase, flyTo, choosingTarget, strike, game, select],
  );

  const work = useCallback(
    (type: WorkType) => {
      if (selectedArmy) setOrderError(game.order({ type: "work", army: selectedArmy.id, work: type }));
    },
    [selectedArmy, game],
  );

  const declareWar = useCallback(
    (nation: string) => {
      const name = map.nations.get(nation)?.name ?? nation;
      if (window.confirm(`Vuoi davvero dichiarare guerra a ${name}?`)) setOrderError(game.order({ type: "declareWar", against: nation }));
    },
    [map, game],
  );

  const cancelBuild = useCallback(() => {
    if (selection?.kind !== "province") return;
    setOrderError(game.order({ type: "cancelBuild", province: selection.id }));
  }, [selection, game]);

  const setImport = useCallback(
    (resource: ResourceId, perDay: number) => setOrderError(game.order({ type: "setImport", resource, perDay })),
    [game],
  );

  const provinces = state?.provinces;
  const owners = useMemo(
    () => (provinces ? Object.fromEntries(Object.entries(provinces).map(([id, p]) => [id, p.owner])) : undefined),
    [provinces],
  );
  const armiesRecord = state?.armies;
  const squadronsRecord = state?.squadrons;
  // Sulla mappa solo armate e squadriglie che il giocatore vede; l'elenco cambia solo quando cambia qualcosa.
  const visibleArmyKey = vision ? [...vision.armies].sort().join(",") : "";
  const armies = useMemo(
    () => (armiesRecord ? Object.values(armiesRecord).filter((a) => !vision || vision.armies.has(a.id)) : []),
    [armiesRecord, visibleArmyKey],
  );
  const visibleSquadronKey = vision ? [...vision.squadrons].sort().join(",") : "";
  const squadrons = useMemo(
    () => (squadronsRecord ? Object.values(squadronsRecord).filter((sq) => !vision || vision.squadrons.has(sq.id)) : []),
    [squadronsRecord, visibleSquadronKey],
  );
  const fleetsRecord = state?.fleets;
  const visibleFleetKey = vision ? [...vision.fleets].sort().join(",") : "";
  const fleets = useMemo(
    () => (fleetsRecord ? Object.values(fleetsRecord).filter((f) => !vision || vision.fleets.has(f.id)) : []),
    [fleetsRecord, visibleFleetKey],
  );
  const works = useMemo(() => (state && vision ? visibleWorks(state, vision, map) : null), [state?.destroyedBridges, state?.pontoons, state?.hospitals, visibleProvinces]);

  // Modalità della mappa, ricordata nel browser.
  const [mapMode, setMapMode] = useState<MapMode>(() => {
    try {
      const saved = localStorage.getItem(MAP_MODE_KEY);
      return saved === "terrain" || saved === "morale" || saved === "diplomacy" ? saved : "political";
    } catch {
      return "political";
    }
  });
  const changeMapMode = useCallback((mode: MapMode) => {
    setMapMode(mode);
    try {
      localStorage.setItem(MAP_MODE_KEY, mode);
    } catch {
      // senza localStorage la scelta vale solo per questa visita
    }
  }, []);
  const morale = useMemo(() => (provinces ? Object.fromEntries(Object.entries(provinces).map(([id, p]) => [id, p.morale])) : {}), [provinces]);
  const relationsForStyle = state?.relations;
  const standings = useMemo(() => (state ? standingsOf(state, [...map.nations.keys()]) : {}), [map, relationsForStyle, state?.playerNation]);
  const provinceStyle = useMemo<ProvinceStyle | undefined>(
    () => (owners ? { mode: mapMode, owners, morale, standings, visible: visibleProvinces } : undefined),
    [mapMode, owners, morale, standings, visibleProvinces],
  );
  // Entrate e uscite giornaliere (produzione, mantenimento, commercio, carburante sintetico):
  // cambiano con province, armate, edifici, contratti e guerre, non a ogni tick.
  const playerNation = state?.playerNation;
  const buildingsRecord = state?.buildings;
  const imports = playerNation ? state?.nations[playerNation]?.imports : undefined;
  const relationsRecord = state?.relations;
  const balance = useMemo(
    () => (state && playerNation ? nationBalance(map.data, state, playerNation, map.nav) : null),
    [map, provinces, armiesRecord, squadronsRecord, playerNation, buildingsRecord, imports, relationsRecord],
  );

  // Chi combatte con chi in questo momento (si aggiorna ogni secondo, col tempo di gioco).
  const now = game.now;
  const engaged = useMemo(() => (state ? engagements(state, now) : new Map<string, string[]>()), [state, now]);
  const engagedSet = useMemo(() => new Set(engaged.keys()), [engaged]);
  const foes: Army[] = selectedArmy && state ? (engaged.get(selectedArmy.id) ?? []).map((id) => state.armies[id]!).filter(Boolean) : [];
  const relations = state?.relations;
  const enemies = useMemo(() => (state && relations ? enemiesOf(state, state.playerNation) : []), [relations, playerNation]);

  const player = state ? map.nations.get(state.playerNation) : undefined;
  const pendingProposals = state ? state.proposals.filter((p) => p.status === "pending" && p.to === state.playerNation).length : 0;
  const dockActive: DockItem | null =
    selection?.kind === "diplomacy" ||
    selection?.kind === "trade" ||
    selection?.kind === "buildings" ||
    selection?.kind === "production" ||
    selection?.kind === "armies" ||
    selection?.kind === "provinces"
      ? selection.kind
      : null;
  const openDock = useCallback(
    (item: DockItem) => {
      if (selection?.kind === item) return select(null);
      select(item === "diplomacy" ? { kind: "diplomacy", nation: null } : { kind: item });
    },
    [selection, select],
  );
  const secondsToTick = state ? ((Math.floor(game.now / ECONOMY.tickMinutes + 1) * ECONOMY.tickMinutes - game.now) * 60) / state.clock.speed : 0;

  const bar = state && player && balance && (
    <>
      <LeaderCard nation={player} minutes={game.now} startDate={state.startDate} />
      <ResourceBar stock={state.nations[state.playerNation]!.stock} balance={balance} />
      <DayCounter minutes={game.now} startDate={state.startDate} secondsToTick={secondsToTick} />
      {(() => {
        const points = victoryPoints(state, map.data);
        const others = [...points].filter(([n]) => n !== state.playerNation && (state.victory?.playable ?? []).includes(n)).sort((a, b) => b[1] - a[1]);
        const winner = state.victory?.winner ?? null;
        return (
          <VictoryChip
            points={points.get(state.playerNation) ?? 0}
            target={victoryTarget(state, map.data)}
            winner={winner ? (map.nations.get(winner)?.name ?? winner) : null}
            won={winner === state.playerNation}
            leader={others[0] ? { name: map.nations.get(others[0][0])?.name ?? others[0][0], points: others[0][1] } : null}
          />
        );
      })()}
      <div className="topbar-actions">
        {enemies.length > 0 && (
          <span className="wars" title="Nazioni con cui sei in guerra">
            ⚔ {enemies.map((id) => map.nations.get(id)?.name ?? id).join(", ")}
          </span>
        )}
        {game.server && (
          <button
            className="text-button online-chip"
            title={`Partita in rete su ${game.server.url}: tocca per tornare alla partita sul tuo computer`}
            onClick={() => {
              // La nazione resta tua: rientrando dallo stesso browser si torna da soli al proprio posto.
              if (window.confirm("Vuoi uscire dalla partita in rete e tornare a quella sul tuo computer?")) switchServer(null);
            }}
          >
            {game.server.status === "playing" ? "● In rete" : "○ Riconnessione…"} · {game.server.lobby?.nations.filter((n) => n.online).length ?? 0} in gioco
          </button>
        )}
        {!game.server && (
          <label className="speed" title="Velocità della partita: x60 e x600 servono solo per provare">
            Velocità
            <select value={state.clock.speed} onChange={(e) => game.setSpeed(Number(e.target.value))}>
              {SPEEDS.map((s) => (
                <option key={s} value={s}>
                  x{s}
                  {s > 1 ? " (prova)" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        {!game.server && (
          <button
            className="text-button"
            onClick={() => {
              if (window.confirm("Vuoi davvero abbandonare questa partita e iniziarne una nuova?")) {
                select(null);
                game.reset();
              }
            }}
          >
            Nuova partita
          </button>
        )}
      </div>
    </>
  );

  return (
    <Shell bar={bar} date={state ? calendarDate(game.now, state.startDate) : undefined}>
      <MapView
        ref={mapRef}
        map={map}
        provinceStyle={provinceStyle}
        armies={armies}
        squadrons={squadrons}
        fleets={fleets}
        engaged={engagedSet}
        playerNation={state?.playerNation ?? null}
        works={works}
        targeting={targeting || choosingBase || choosingTarget || choosingPatrol || choosingSea}
        selectedId={selectedProvince?.id ?? null}
        selectedArmyId={selectedArmy?.id ?? null}
        selectedSquadronId={selectedSquadron?.id ?? null}
        selectedFleetId={selectedFleet?.id ?? null}
        highlighted={choosingBase ? reachableBases : highlighted}
        ranges={ranges}
        routeChoices={routeChoices}
        squadronAim={choosingBase ? "fly" : choosingTarget ? "strike" : choosingPatrol ? "patrol" : null}
        onHoverPoint={onHoverPoint}
        now={game.nowExact}
        onSelect={onMapProvince}
        onSelectArmy={onMapArmy}
        onSelectSquadron={onMapSquadron}
        onSelectFleet={onMapFleet}
      />

      <MapModeSwitch
        mode={mapMode}
        onChange={changeMapMode}
        onZoomIn={() => mapRef.current?.zoomBy(1.6)}
        onZoomOut={() => mapRef.current?.zoomBy(1 / 1.6)}
        onFit={() => mapRef.current?.fit()}
      />

      {game.offline && <OfflineBanner report={game.offline} onClose={game.dismissOffline} />}

      {state && <EventFeed map={map} game={state} onSelectProvince={selectProvinceAndFocus} />}

      {selection?.kind === "trade" && state && (
        <TradePanel
          map={map}
          game={state}
          error={orderError}
          onSetImport={setImport}
          order={game.order}
          onSelectProvince={selectProvinceAndFocus}
          onClose={() => select(null)}
        />
      )}

      {(selection?.kind === "armies" || selection?.kind === "provinces") && state && (
        <ListsPanel
          map={map}
          game={state}
          now={game.now}
          kind={selection.kind}
          engaged={engagedSet}
          onSelectForce={(kind, id, at) => {
            select({ kind, id });
            // I pannelli di armata, squadriglia e flotta stanno in basso: si lascia libero il fondo dello schermo.
            mapRef.current?.focusPoint(at, { right: 0, bottom: 260 });
          }}
          onSelectProvince={selectProvinceAndFocus}
          onClose={() => select(null)}
        />
      )}

      {selection?.kind === "diplomacy" && state && (
        <DiplomacyPanel
          map={map}
          game={state}
          now={game.now}
          nation={selection.nation}
          onNation={(nation) => select({ kind: "diplomacy", nation })}
          order={game.order}
          onClose={() => select(null)}
        />
      )}

      {selection?.kind === "buildings" && state && (
        <BuildingsPanel
          map={map}
          game={state}
          now={game.now}
          initialBuilding={selection.building}
          only={selection.only}
          order={game.order}
          onFocusProvince={focus}
          onHighlight={setHighlighted}
          onClearOnly={() => select({ kind: "buildings" })}
          onClose={() => select(null)}
        />
      )}

      {selection?.kind === "production" && state && (
        <ProductionPanel
          map={map}
          game={state}
          now={game.now}
          only={selection.only}
          order={game.order}
          onFocusProvince={focus}
          onHighlight={setHighlighted}
          onBuild={(building) => select({ kind: "buildings", building })}
          onClearOnly={() => select({ kind: "production" })}
          onClose={() => select(null)}
        />
      )}

      {fordChoice && (
        <div className="ford-choice" role="dialog" aria-label="Fiume senza ponte">
          <p>Il percorso più rapido passa un fiume senza ponte.</p>
          <div className="ford-choice-buttons">
            <button className="ford" onClick={() => fordChoice.send("ford")}>
              Guado
              <small>arrivo {formatGameTime(fordChoice.ford.eta)}</small>
            </button>
            {fordChoice.build && (
              <button className="build" onClick={() => fordChoice.send("build")}>
                Costruisci ponte di barche
                <small>arrivo {formatGameTime(fordChoice.build.eta)}</small>
              </button>
            )}
            {fordChoice.around && (
              <button className="around" onClick={() => fordChoice.send("around")}>
                Giro intorno
                <small>arrivo {formatGameTime(fordChoice.around.eta)}</small>
              </button>
            )}
            <button className="cancel" onClick={() => setFordChoice(null)}>
              Annulla
            </button>
          </div>
        </div>
      )}
      {state && !selectedArmy && !selectedSquadron && !selectedFleet && <Dock active={dockActive} pending={pendingProposals} onOpen={openDock} />}

      {selectedProvince && (
        <ProvincePanel
          ref={panelRef}
          map={map}
          province={selectedProvince}
          game={state}
          vision={vision}
          now={game.now}
          error={orderError}
          onDeclareWar={declareWar}
          onDiplomacy={(nation) => select({ kind: "diplomacy", nation })}
          onSelectArmy={(id) => select({ kind: "army", id })}
          onSelectSquadron={(id) => select({ kind: "squadron", id })}
          onSelectFleet={(id) => select({ kind: "fleet", id })}
          onBuildings={() => select({ kind: "buildings", only: selectedProvince.id })}
          onProduction={() => select({ kind: "production", only: selectedProvince.id })}
          onCancelBuild={cancelBuild}
          onRepair={(building) => setOrderError(game.order({ type: "repairBuilding", province: selectedProvince.id, building }))}
          onClose={() => select(null)}
        />
      )}

      {selectedArmy && state && (
        <ArmyPanel
          ref={panelRef}
          map={map}
          army={selectedArmy}
          game={state}
          now={game.now}
          error={orderError}
          foes={foes}
          known={!vision || knowsComposition(state, vision, selectedArmy, game.now)}
          onWork={work}
          onCancelWork={() => setOrderError(game.order({ type: "cancelWork", army: selectedArmy.id }))}
          onStop={() => setOrderError(game.order({ type: "stop", army: selectedArmy.id }))}
          onRetreat={() => setArmyMode("move")}
          onSelectArmy={(id) => select({ kind: "army", id })}
          onSelectProvince={selectProvinceAndFocus}
          onClose={() => select(null)}
          commands={
            myArmySelected ? (
              <ArmyOrderBar
                mode={armyMode}
                marching={selectedArmy.move !== null || selectedArmy.halted !== null || selectedArmy.departure !== null}
                stops={selectedArmy.departure ? (selectedArmy.via ?? []).length : remainingVia(selectedArmy, game.now).length}
                maxStops={MAX_WAYPOINTS}
                onMode={(m) => {
                  setArmyMode(m);
                  setOrderError(null);
                }}
                onStop={() => setOrderError(game.order({ type: "stop", army: selectedArmy.id }))}
                blow={blowBridges}
                onBlow={setBlowBridges}
                guns={armyRangeKm(selectedArmy) > 0}
                fire={selectedArmy.fire ?? "free"}
                onFire={(mode) => setOrderError(game.order({ type: "fireMode", army: selectedArmy.id, mode }))}
                forced={selectedArmy.forced ?? false}
                moving={selectedArmy.move !== null || selectedArmy.halted !== null}
                onForced={(on) => setOrderError(game.order({ type: "forcedMarch", army: selectedArmy.id, on }))}
                splitItems={selectedArmy.units.map((u) => ({ id: u.id, type: u.type, name: UNIT_TYPES[u.type].name }))}
                splitDisabled={
                  foes.length > 0 ? "In battaglia non si può dividere l'armata." : selectedArmy.task ? "L'armata sta lavorando: prima annulla il lavoro." : null
                }
                onSplit={(units) => {
                  // Il gruppo staccato prende il prossimo id della partita: lo si seleziona per dargli subito un ordine.
                  const id = `a${state.nextId}`;
                  const err = game.order({ type: "splitArmy", army: selectedArmy.id, units });
                  setOrderError(err);
                  if (!err) select({ kind: "army", id });
                }}
                now={game.now}
                eta={selectedArmy.move ? arrivalTime(selectedArmy) : null}
                departureAt={selectedArmy.departure && !selectedArmy.move ? selectedArmy.departure.at : null}
                delayMinutes={delayMinutes}
                onDelay={(minutes) => {
                  // Ferma: vale per il prossimo ordine. In marcia (o in partenza): la stessa marcia riparte da qui dopo il ritardo.
                  const a = selectedArmy;
                  const target = a.departure && !a.move ? a.departure.target : destination(a);
                  if (!target) {
                    setDelayMinutes(minutes);
                    return;
                  }
                  const via = a.departure && !a.move ? (a.via ?? []) : remainingVia(a, game.now);
                  setOrderError(
                    game.order({
                      type: "move",
                      army: a.id,
                      target,
                      attack: a.assault,
                      delayMinutes: minutes,
                      rail: true,
                      via: via.length > 0 ? via : undefined,
                      ford: a.ford,
                      blow: a.blowBridges,
                      build: !!a.buildPontoons,
                    }),
                  );
                }}
              />
            ) : null
          }
        />
      )}

      {selectedSquadron && state && (
        <SquadronPanel
          ref={panelRef}
          map={map}
          squadron={selectedSquadron}
          game={state}
          now={game.now}
          error={orderError}
          mode={squadronMode}
          onMode={(m) => {
            setSquadronMode(m);
            setOrderError(null);
          }}
          onFly={flyTo}
          onCancelStrike={() => setOrderError(game.order({ type: "cancelStrike", squadron: selectedSquadron.id }))}
          onStopPatrol={() => setOrderError(game.order({ type: "stopPatrol", squadron: selectedSquadron.id }))}
          onRepair={() => setOrderError(game.order({ type: "repairSquadron", squadron: selectedSquadron.id }))}
          onSplit={(aircraft) => {
            const id = `s${state.nextId}`;
            const err = game.order({ type: "splitSquadron", squadron: selectedSquadron.id, aircraft });
            setOrderError(err);
            if (!err) select({ kind: "squadron", id });
          }}
          onSelectProvince={selectProvinceAndFocus}
          onClose={() => select(null)}
        />
      )}

      {selectedFleet && state && (
        <FleetPanel
          ref={panelRef}
          map={map}
          fleet={selectedFleet}
          game={state}
          now={game.now}
          error={orderError}
          mode={fleetMode}
          onMode={(m) => {
            setFleetMode(m);
            setOrderError(null);
          }}
          onSail={sailTo}
          onStop={() => setOrderError(game.order({ type: "stopFleet", fleet: selectedFleet.id }))}
          onSplit={(ships) => {
            const id = `f${state.nextId}`;
            const err = game.order({ type: "splitFleet", fleet: selectedFleet.id, ships });
            setOrderError(err);
            if (!err) select({ kind: "fleet", id });
          }}
          onSelectSquadron={(id) => select({ kind: "squadron", id })}
          onSelectProvince={selectProvinceAndFocus}
          onClose={() => select(null)}
        />
      )}

      {!state && game.server && <ServerLobby map={map} server={game.server} />}

      {!state && !game.server && (
        <NationPicker
          map={map}
          maps={availableMaps()}
          saved={saved}
          onChangeMap={onChangeMap}
          onResume={onResume}
          onPick={(nation, options) => {
            rememberMap(map.data.id);
            game.start(nation, options);
            const capital = map.nations.get(nation)?.capitalProvince;
            if (capital) {
              select({ kind: "province", id: capital });
              // Si centra dopo che il pannello è comparso, per tenerne conto.
              requestAnimationFrame(() => focus(capital));
            }
          }}
        />
      )}
    </Shell>
  );
}
