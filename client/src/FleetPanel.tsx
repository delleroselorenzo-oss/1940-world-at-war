import { ReachNote } from "./ui/ReachNote.js";
import { useState, type Ref } from "react";
import {
  AIRCRAFT_TYPES,
  carrierCapacity,
  CONVOY,
  convoyCargoLeft,
  RESOURCE_IDS,
  RESOURCE_NAMES,
  fleetHealth,
  fleetPosition,
  fleetSightKm,
  fleetSpeedKmh,
  flatKm,
  atWar,
  fleetReachKm,
  harborOf,
  isSubmerged,
  mayDock,
  NAVAL,
  provinceIdAt,
  UNIT_TYPE_IDS,
  UNIT_TYPES,
  seaZoneAt,
  SHIP_TYPE_IDS,
  SHIP_TYPES,
  fleetInBattle,
  straitAt,
  voyageArrival,
  doctrineOf,
  type ProducibleId,
  type Fleet,
  type GameState,
  type LngLat,
  fleetIdle,
  upkeepNow,
  maxHpOf,
} from "@waw/shared";
import { levelLabel, levelsOf } from "./ui/units.js";
import type { LoadedMap } from "./map/loadMap.js";
import { CostList } from "./ui/CostList.js";
import { BottomPanel, CommandBar, CommandButton, ICONS, InfoSheet, SplitWindow, UnitTiles } from "./ui/BottomPanel.js";
import { topLevel, unitImageUrl } from "./ui/unitImages.js";
import { UnitSheet } from "./UnitSheet.js";
import { ResourceIcon } from "./ui/ResourceIcon.js";
import { formatAmount, formatCountdown, realKmh } from "./ui/format.js";

// Pannello della flotta, in basso come quello dell'armata: barra dei comandi (Naviga: il prossimo tocco sulla mappa dà la
// meta, un punto di mare o una provincia costiera dove la flotta va al suo approdo; Dividi; Ferma), stato, caselle delle
// navi con la foto (toccandole la scheda), salute, dove e meta; "Porti" apre i porti amici vicini, "i" composizione,
// aerei a bordo e mantenimento. Convogli e trasporti hanno lo stesso pannello senza comandi.

/** Cosa farà il prossimo tocco sulla mappa. */
export type FleetMode = "sail" | null;

/** Porti amici più vicini mostrati nell'elenco. */
const NEAR_PORTS = 6;

interface FleetPanelProps {
  map: LoadedMap;
  fleet: Fleet;
  game: GameState;
  now: number;
  error: string | null;
  mode: FleetMode;
  onMode(mode: FleetMode): void;
  onSail(to: LngLat): void;
  onStop(): void;
  /** Stacca le navi indicate in una flotta nuova. */
  onSplit(ships: string[]): void;
  onSelectSquadron(id: string): void;
  onSelectProvince(id: string): void;
  onClose(): void;
  ref?: Ref<HTMLElement>;
}

export function FleetPanel(props: FleetPanelProps) {
  if (props.fleet.convoy) return <ConvoyPanel {...props} />;
  return props.fleet.transport ? <TransportPanel {...props} /> : <WarFleetPanel {...props} />;
}

/** Convoglio mercantile: porta le importazioni del giorno dalla porta sull'oceano al porto; qui si vede dove va e quanto carico è rimasto. */
function ConvoyPanel({ map, fleet, game, now, onSelectProvince, onClose, ref }: FleetPanelProps) {
  const convoy = fleet.convoy!;
  const nation = map.nations.get(fleet.owner);
  const mine = fleet.owner === game.playerNation;
  const arrival = voyageArrival(fleet);
  const where = seaZoneAt(map.nav, fleetPosition(fleet, now))?.name;
  const gate = map.nav.sea?.gates?.find((g) => g.id === convoy.gate)?.name;
  const left = convoyCargoLeft(convoy);
  const cargo = RESOURCE_IDS.filter((r) => (left[r] ?? 0) >= 0.5);
  return (
    <BottomPanel
      ref={ref}
      label="Dettagli convoglio"
      nation={fleet.owner}
      nationName={nation?.name ?? fleet.owner}
      nationColor={nation?.color ?? "#888"}
      title="Convoglio mercantile"
      tag={mine ? "il tuo convoglio" : null}
      onClose={onClose}
      status={
        <>
          In navigazione{where ? ` · ${where}` : ""} verso il porto di{" "}
          <button className="link" onClick={() => onSelectProvince(convoy.to)}>
            {map.provinces.get(convoy.to)?.name ?? convoy.to}
          </button>
          {arrival !== null && <>, arriva tra {formatCountdown(((arrival - now) * 60) / game.clock.speed)}</>}
        </>
      }
    >
      <div className="army-banner-body">
        {mine ? (
          <ul className="plain-list convoy-cargo">
            {cargo.map((r) => (
              <li key={r}>
                <ResourceIcon resource={r} /> {formatAmount(left[r] ?? 0)} {RESOURCE_NAMES[r].toLowerCase()}
              </li>
            ))}
          </ul>
        ) : (
          <span />
        )}
        <div className="army-banner-health">
          <strong className={fleetHealth(fleet) < 0.5 ? "warning" : undefined}>Integrità {Math.round(fleetHealth(fleet) * 100)}%</strong>
          <span className="muted small">{CONVOY.kmh} km/h</span>
        </div>
        <dl className="army-banner-facts">{gate && <><dt>Entrato da</dt><dd>{gate}</dd></>}</dl>
      </div>
      <p className="army-banner-notes">
        Non spara: lo attaccano navi, artiglieria della costa e aerei nemici; arriva solo il carico rimasto. Una scorta vicina combatte per lui.
      </p>
    </BottomPanel>
  );
}

/** Trasporto delle truppe: segue da solo imbarco, navigazione e sbarco; qui si vede a che punto è e chi porta. */
function TransportPanel({ map, fleet, game, now, mode, onMode, onStop, onSelectProvince, onClose, ref }: FleetPanelProps) {
  const [sheet, setSheet] = useState<string | null>(null);
  const tr = fleet.transport!;
  const nation = map.nations.get(fleet.owner);
  const mine = fleet.owner === game.playerNation;
  const countdown = (t: number) => formatCountdown(((t - now) * 60) / game.clock.speed);
  const link = (id: string) => (
    <button className="link" onClick={() => onSelectProvince(id)}>
      {map.provinces.get(id)?.name ?? id}
    </button>
  );
  const landProvince = provinceIdAt(map.nav, tr.landPoint);
  const where = seaZoneAt(map.nav, fleetPosition(fleet, now))?.name;
  const units = UNIT_TYPE_IDS.map((t) => ({ type: t, n: tr.army.units.filter((u) => u.type === t).length })).filter((g) => g.n > 0);
  const doctrine = doctrineOf(fleet.owner);
  // In mare il trasporto si comanda come un'armata: Muovi (un punto di mare, dove resta, o la terra, dove sbarca) e Fermati.
  const free = tr.phase === "sailing" || tr.phase === "afloat";
  const commands =
    mine && free ? (
      <CommandBar label="Ordini del trasporto" hint={mode === "sail" ? "Tocca un punto di mare (il trasporto resta lì) o la terra (sbarca sulla costa più vicina)" : null}>
        <CommandButton label="Muovi" tone="move" active={mode === "sail"} onClick={() => onMode(mode === "sail" ? null : "sail")}>
          {ICONS.sail}
        </CommandButton>
        {tr.phase === "sailing" && (
          <CommandButton label="Fermati" tip="Fermati qui, in mare" onClick={onStop}>
            {ICONS.stop}
          </CommandButton>
        )}
      </CommandBar>
    ) : null;
  return (
    <BottomPanel
      ref={ref}
      commands={commands}
      label="Dettagli trasporto"
      nation={fleet.owner}
      nationName={nation?.name ?? fleet.owner}
      nationColor={nation?.color ?? "#888"}
      title={`Trasporto · ${tr.army.units.length} unità`}
      tag={mine ? "il tuo trasporto" : null}
      onClose={onClose}
      status={
        tr.phase === "boarding" ? (
          <>
            Imbarco nel porto di {link(tr.embark)} · parte tra {countdown(tr.until)}
          </>
        ) : tr.phase === "afloat" ? (
          <>In mare{where ? ` · ${where}` : ""} · in attesa di ordini</>
        ) : tr.phase === "sailing" && tr.atSea ? (
          <>
            In navigazione{where ? ` · ${where}` : ""} · resta in mare all'arrivo, tra {countdown(tr.until)}
          </>
        ) : tr.phase === "sailing" ? (
          <>
            In navigazione{where ? ` · ${where}` : ""} · sbarca {landProvince ? <>presso {link(landProvince)}</> : "sulla costa"}, arriva tra{" "}
            {countdown(tr.until)}
          </>
        ) : (
          <>
            Sbarco in corso {landProvince ? <>presso {link(landProvince)}</> : ""} · a terra tra {countdown(tr.until)}
          </>
        )
      }
      overlays={sheet && <UnitSheet unit={sheet as ProducibleId} doctrine={doctrine} level={topLevel(tr.army.units, sheet)} onClose={() => setSheet(null)} />}
    >
      <div className="army-banner-body">
        <UnitTiles
          groups={units.map(({ type, n }) => {
            const of = tr.army.units.filter((u) => u.type === type);
            return { type, name: UNIT_TYPES[type].name, count: n, health: of.reduce((x, u) => x + u.hp, 0) / of.reduce((x, u) => x + maxHpOf(u), 0), image: unitImageUrl(doctrine, type, topLevel(of, type)) };
          })}
          onOpen={setSheet}
        />
        <div className="army-banner-health">
          <span className="muted small">{NAVAL.transportKmh} km/h</span>
        </div>
        <dl className="army-banner-facts" />
      </div>
      <p className="army-banner-notes">
        Non spara: in mare lo colpiscono navi e aerei nemici, durante imbarco e sbarco anche le armate nemiche vicine alla costa.
      </p>
    </BottomPanel>
  );
}

function WarFleetPanel({ map, fleet, game, now, error, mode, onMode, onSail, onStop, onSplit, onSelectSquadron, onSelectProvince, onClose, ref }: FleetPanelProps) {
  const [info, setInfo] = useState(false);
  const [sheet, setSheet] = useState<string | null>(null);
  const [showPorts, setShowPorts] = useState(false);
  const [split, setSplit] = useState(false);
  const nation = map.nations.get(fleet.owner);
  const mine = fleet.owner === game.playerNation;
  // Sulle schede le velocità vere (realistiche): il gioco le moltiplica per `MOVEMENT.speedFactor`.
  const speed = realKmh(fleetSpeedKmh(fleet));
  const health = fleetHealth(fleet);
  const countdown = (t: number) => formatCountdown(((t - now) * 60) / game.clock.speed);
  const link = (id: string) => (
    <button className="link" onClick={() => onSelectProvince(id)}>
      {map.provinces.get(id)?.name ?? id}
    </button>
  );
  const here = fleetPosition(fleet, now);
  const where = (at: LngLat) => straitAt(map.nav, at)?.name ?? seaZoneAt(map.nav, at)?.name ?? "in mare";
  const arrival = voyageArrival(fleet);
  const destination = fleet.voyage ? fleet.voyage.points[fleet.voyage.points.length - 1]! : null;
  const destinationPort = destination ? harborProvince(map, game, fleet, destination) : null;

  // Flotte nemiche a tiro in questo momento (il combattimento è automatico).
  const inBattle = Object.values(game.fleets).some(
    (f) => atWar(game, fleet.owner, f.owner) && flatKm(fleetPosition(f, now), here) <= Math.max(fleetReachKm(fleet), fleetReachKm(f)),
  );
  const capacity = carrierCapacity(fleet);
  const aboard = Object.values(game.squadrons).filter((sq) => sq.base === fleet.id && !sq.flight);
  const groups = SHIP_TYPE_IDS.map((t) => ({ type: t, ships: fleet.ships.filter((s) => s.type === t) })).filter((g) => g.ships.length > 0);
  const upkeep: Record<string, number> = {};
  for (const s of fleet.ships) for (const [r, n] of Object.entries(upkeepNow(SHIP_TYPES[s.type].upkeepPerDay, fleetIdle(fleet)))) upkeep[r] = (upkeep[r] ?? 0) + (n ?? 0);

  // Porti amici più vicini in linea d'aria (la rotta vera può essere più lunga).
  const ports = mine
    ? map.data.provinces
        .filter((p) => p.id !== fleet.port && mayDock(game, fleet.owner, game.provinces[p.id]?.owner ?? ""))
        .map((p) => ({ province: p, at: harborOf(map.nav, p.id) }))
        .filter((p): p is { province: typeof p.province; at: LngLat } => p.at !== null)
        .map((p) => ({ ...p, km: flatKm(here, p.at) }))
        .sort((a, b) => a.km - b.km)
        .slice(0, NEAR_PORTS)
    : [];

  const doctrine = doctrineOf(fleet.owner);
  const hpNow = fleet.ships.reduce((n, x) => n + x.hp, 0);
  const hpMax = fleet.ships.reduce((n, x) => n + maxHpOf(x), 0);
  const commands = mine ? (
    <CommandBar
      label="Ordini della flotta"
      hint={mode === "sail" ? "Tocca un punto di mare o una provincia costiera (la flotta va al suo approdo)" : null}
      above={
        split ? (
          <SplitWindow
            items={fleet.ships.map((x) => ({ id: x.id, type: x.type, name: SHIP_TYPES[x.type].name }))}
            disabledReason={fleetInBattle(game, fleet, now) ? "In battaglia non si può dividere la flotta." : null}
            onSplit={onSplit}
            onClose={() => setSplit(false)}
          />
        ) : null
      }
    >
      <CommandButton label="Naviga" tone="move" active={mode === "sail"} onClick={() => onMode(mode === "sail" ? null : "sail")}>
        {ICONS.sail}
      </CommandButton>
      <CommandButton label="Dividi" active={split} disabled={fleet.ships.length < 2} tip={fleet.ships.length < 2 ? "Una sola nave: niente da dividere" : "Dividi"} onClick={() => setSplit(!split)}>
        {ICONS.split}
      </CommandButton>
      {fleet.voyage && (
        <CommandButton label="Ferma" tip="Fermati qui" onClick={onStop}>
          {ICONS.stop}
        </CommandButton>
      )}
    </CommandBar>
  ) : null;
  const notes: string[] = [];
  if (mine && isSubmerged(fleet))
    notes.push(
      (fleet.revealedUntil ?? 0) > now
        ? `scoperta dopo l'attacco: il nemico la vede ancora per ${countdown(fleet.revealedUntil!)}`
        : "in immersione: il nemico la vede solo se la scopre un cacciatorpediniere o un aereo, o quando attacca",
    );
  if (capacity > 0) notes.push(`aerei a bordo ${aboard.reduce((n, sq) => n + sq.aircraft.length, 0)}/${capacity}`);

  return (
    <BottomPanel
      ref={ref}
      label="Dettagli flotta"
      commands={commands}
      nation={fleet.owner}
      nationName={nation?.name ?? fleet.owner}
      nationColor={nation?.color ?? "#888"}
      title={`Flotta · ${fleet.ships.length} ${fleet.ships.length === 1 ? "nave" : "navi"}`}
      tag={mine ? "la tua flotta" : null}
      headerButtons={
        mine && ports.length > 0 ? (
          <button className="header-button" aria-expanded={showPorts} onClick={() => setShowPorts(!showPorts)} title="Porti amici più vicini">
            Porti {showPorts ? "▴" : "▾"}
          </button>
        ) : null
      }
      onInfo={() => setInfo(true)}
      onClose={onClose}
      status={
        fleet.voyage && arrival !== null ? (
          <>
            In navigazione · {where(here)} · arriva tra {countdown(arrival)}
          </>
        ) : fleet.port ? (
          <>Ormeggiata nel porto di {link(fleet.port)}</>
        ) : (
          <>Ferma in mare · {where(here)}</>
        )
      }
      overlays={
        <>
          {info && (
            <InfoSheet title="Info flotta" onClose={() => setInfo(false)}>
              <p className="muted">
                {speed} km/h · vista {fleetSightKm(fleet)} km
              </p>
              <h3>Composizione</h3>
              <table className="composition">
                <thead>
                  <tr>
                    <th>Navi</th>
                    <th>Salute</th>
                    <th title="Velocità in km/h">km/h</th>
                    <th title="Vista in km">Vista</th>
                    <th title="Gittata in km">Gitt.</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map(({ type, ships }) => {
                    const t = SHIP_TYPES[type];
                    const h = ships.reduce((n, x) => n + x.hp, 0) / ships.reduce((n, x) => n + maxHpOf(x), 0);
                    return (
                      <tr key={type}>
                        <td>
                          {ships.length}× {t.name}
                        </td>
                        <td>
                          <span className="progress health mini" title={`${Math.round(h * 100)}%`}>
                            <span style={{ width: `${h * 100}%` }} />
                          </span>
                        </td>
                        <td className={groups.length > 1 && t.speedKmh === speed ? "slowest" : undefined}>{t.speedKmh}</td>
                        <td>{Math.round(t.sightKm)}</td>
                        <td>{t.rangeKm ? Math.round(t.rangeKm) : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {groups.length > 1 && <p className="muted small-print">In evidenza il limite della flotta: naviga alla velocità della nave più lenta.</p>}
              {capacity > 0 && (
                <>
                  <h3>
                    Aerei a bordo · {aboard.reduce((n, sq) => n + sq.aircraft.length, 0)}/{capacity}
                  </h3>
                  {aboard.length === 0 ? (
                    <p className="muted small">
                      Nessuno. Caccia, bombardieri tattici e aerosiluranti possono trasferirsi qui da una base entro la loro portata ("Vola" della
                      squadriglia).
                    </p>
                  ) : (
                    <ul className="neighbors">
                      {aboard.map((sq) => (
                        <li key={sq.id}>
                          <button
                            onClick={() => {
                              setInfo(false);
                              onSelectSquadron(sq.id);
                            }}
                          >
                            <span className="neighbor-name">
                              {[...new Set(sq.aircraft.map((x) => x.type))]
                                .map((t) => `${sq.aircraft.filter((x) => x.type === t).length}× ${AIRCRAFT_TYPES[t].name}`)
                                .join(", ")}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
              <h3>Mantenimento al giorno</h3>
              <CostList cost={upkeep} />
            </InfoSheet>
          )}
          {sheet && <UnitSheet unit={sheet as ProducibleId} doctrine={doctrine} level={topLevel(fleet.ships, sheet)} onClose={() => setSheet(null)} />}
        </>
      }
    >
      <div className="army-banner-body">
        <UnitTiles
          groups={groups.map(({ type, ships }) => ({
            type,
            name: levelLabel(levelsOf(ships)) ? `${SHIP_TYPES[type].name} (${levelLabel(levelsOf(ships))})` : SHIP_TYPES[type].name,
            count: ships.length,
            health: ships.reduce((n, x) => n + x.hp, 0) / ships.reduce((n, x) => n + maxHpOf(x), 0),
            image: unitImageUrl(doctrine, type, topLevel(ships, type)),
          }))}
          onOpen={setSheet}
        />
        <div className="army-banner-health" title={`Salute ${Math.round(health * 100)}%`}>
          <strong>
            {formatAmount(Math.round(hpNow * 10) / 10)}/{hpMax}
          </strong>
          <span className="muted small">
            {speed} km/h · vista {fleetSightKm(fleet)} km
          </span>
        </div>
        <dl className="army-banner-facts">
          <dt>Dove</dt>
          <dd>{fleet.port ? link(fleet.port) : where(here)}</dd>
          {destination && (
            <>
              <dt>Meta</dt>
              <dd>{destinationPort ? link(destinationPort) : where(destination)}</dd>
            </>
          )}
        </dl>
      </div>
      {inBattle && <p className="error-text">In combattimento con una flotta nemica</p>}
      {notes.length > 0 && <p className="army-banner-notes">{notes.join(" · ")}</p>}
      {!mine && <ReachNote map={map} game={game} owner={fleet.owner} at={here} target="fleet" now={now} />}
      {mine && showPorts && (
        <ul className="place-list">
          {ports.map(({ province, at, km }) => (
            <li key={province.id}>
              <div className="recruit-head">
                {link(province.id)}
                <span className="muted small">
                  {formatAmount(km)} km in linea d'aria
                  {game.provinces[province.id]?.owner !== fleet.owner && " · amico"}
                </span>
                <button className="button small" onClick={() => onSail(at)}>
                  Naviga
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </BottomPanel>
  );
}

/** Provincia amica il cui approdo è la meta della flotta, se c'è. */
function harborProvince(map: LoadedMap, game: GameState, fleet: Fleet, at: LngLat): string | null {
  for (const p of map.data.provinces) {
    const h = harborOf(map.nav, p.id);
    if (h && h[0] === at[0] && h[1] === at[1] && mayDock(game, fleet.owner, game.provinces[p.id]?.owner ?? "")) return p.id;
  }
  return null;
}
