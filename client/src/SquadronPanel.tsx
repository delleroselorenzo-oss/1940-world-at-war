import type { Ref } from "react";
import {
  AIRCRAFT_TYPES,
  AIRCRAFT_TYPE_IDS,
  airBases,
  armyPosition,
  carrierBases,
  carrierCapacity,
  carrierLoad,
  fleetPosition,
  seaZoneAt,
  flatKm,
  flightMinutes,
  provinceIdAt,
  squadronPosition,
  squadronRangeKm,
  squadronSpeedKmh,
  transferMissing,
  type GameState,
  type Squadron,
} from "@waw/shared";
import type { LoadedMap } from "./map/loadMap.js";
import { CostList } from "./ui/CostList.js";
import { SplitForm } from "./ui/SplitForm.js";
import { formatAmount, formatCountdown, formatDelay, realKmh } from "./ui/format.js";

// Pannello della squadriglia: stato (a terra, in rifornimento, in volo), trasferimento a un'altra base, anche una portaerei
// (dall'elenco o toccando sulla mappa una delle basi evidenziate o la flotta), attacco a un'armata o a una flotta nemica
// (toccandola sulla mappa, anche mentre la squadriglia vola), composizione e mantenimento.

/** Cosa farà il prossimo tocco sulla mappa: scegliere la base d'arrivo o il bersaglio. */
export type SquadronMode = "fly" | "strike" | null;

interface SquadronPanelProps {
  map: LoadedMap;
  squadron: Squadron;
  game: GameState;
  now: number;
  error: string | null;
  mode: SquadronMode;
  onMode(mode: SquadronMode): void;
  onFly(base: string): void;
  onCancelStrike(): void;
  /** Stacca gli aerei indicati in una squadriglia nuova (solo a terra). */
  onSplit(aircraft: string[]): void;
  onSelectProvince(id: string): void;
  onClose(): void;
  ref?: Ref<HTMLElement>;
}

export function SquadronPanel({
  map,
  squadron: sq,
  game,
  now,
  error,
  mode,
  onMode,
  onFly,
  onCancelStrike,
  onSplit,
  onSelectProvince,
  onClose,
  ref,
}: SquadronPanelProps) {
  const nation = map.nations.get(sq.owner);
  const mine = sq.owner === game.playerNation;
  const range = squadronRangeKm(sq);
  // Sulle schede le velocità vere (realistiche): il gioco le moltiplica per `MOVEMENT.speedFactor`.
  const speed = realKmh(squadronSpeedKmh(sq));
  const countdown = (t: number) => formatCountdown(((t - now) * 60) / game.clock.speed);
  const name = (id: string) => map.provinces.get(id)?.name ?? id;
  const onBase = (id: string) => (game.fleets[id] ? "sulla portaerei" : <>a {link(id)}</>);
  // Una base può essere una provincia o una portaerei (una flotta).
  const link = (id: string) =>
    game.fleets[id] ? (
      <span>la portaerei</span>
    ) : (
      <button className="link" onClick={() => onSelectProvince(id)}>
        {name(id)}
      </button>
    );
  const groups = AIRCRAFT_TYPE_IDS.map((t) => ({ type: t, aircraft: sq.aircraft.filter((a) => a.type === t) })).filter((g) => g.aircraft.length > 0);
  const hp = sq.aircraft.reduce((n, a) => n + a.hp, 0) / sq.aircraft.reduce((n, a) => n + AIRCRAFT_TYPES[a.type].hp, 0);
  const upkeep: Record<string, number> = {};
  for (const a of sq.aircraft) for (const [r, n] of Object.entries(AIRCRAFT_TYPES[a.type].upkeepPerDay)) upkeep[r] = (upkeep[r] ?? 0) + n;

  // Basi raggiungibili dalla posizione attuale (aeroporti e portaerei), dalla più vicina.
  const here = squadronPosition(game, sq, map.data, now);
  const bases = mine
    ? [
        ...airBases(game, map.data, sq.owner).map((p) => ({ id: p.id, label: link(p.id), at: p.center, ally: game.provinces[p.id]?.owner !== sq.owner })),
        ...carrierBases(game, sq.owner).map((f) => {
          const at = fleetPosition(f, now);
          const zone = seaZoneAt(map.nav, at)?.name;
          return {
            id: f.id,
            label: <span>Portaerei{zone ? ` · ${zone}` : ""} ({carrierLoad(game, f.id)}/{carrierCapacity(f)} aerei)</span>,
            at,
            ally: f.owner !== sq.owner,
          };
        }),
      ]
        .filter((b) => b.id !== sq.base)
        .map((b) => ({ ...b, km: flatKm(here, b.at) }))
        .filter((b) => b.km <= range)
        .sort((a, b) => a.km - b.km)
    : [];
  const refueling = !sq.flight && sq.readyAt > now;
  const mission = sq.mission;
  const target = mission ? game.armies[mission.target] : undefined;
  const targetFleet = mission ? game.fleets[mission.target] : undefined;
  const targetProvince = target ? provinceIdAt(map.nav, armyPosition(target, now)) : null;
  const targetZone = targetFleet ? seaZoneAt(map.nav, fleetPosition(targetFleet, now))?.name : undefined;

  return (
    <aside className="panel army-panel" aria-label="Dettagli squadriglia" ref={ref}>
      <header className="panel-header">
        <div>
          <p className="panel-kicker">
            <span className="swatch" style={{ background: nation?.color }} />
            {nation?.name ?? sq.owner}
            {mine && <span className="tag">la tua squadriglia</span>}
          </p>
          <h2>Squadriglia · {sq.aircraft.length} aerei</h2>
        </div>
        <button className="icon-button" onClick={onClose} aria-label="Chiudi">
          ×
        </button>
      </header>

      <div className="panel-body">
        <div className="army-status">
          <p>
            {sq.flight?.base === null ? (
              <>In volo verso il bersaglio · arriva tra {countdown(sq.flight.arriveAt)}</>
            ) : sq.flight ? (
              <>
                In volo verso {game.fleets[sq.flight.base] ? "la portaerei" : link(sq.flight.base)} · atterra tra {countdown(sq.flight.arriveAt)}
              </>
            ) : refueling ? (
              <>
                A terra {onBase(sq.base)} · in rifornimento, pronta tra {countdown(sq.readyAt)}
              </>
            ) : (
              <>A terra {onBase(sq.base)} · pronta al decollo</>
            )}
          </p>
          <span className="progress health" aria-hidden>
            <span style={{ width: `${hp * 100}%` }} />
          </span>
          <p className="muted">
            Salute {Math.round(hp * 100)}% · {speed} km/h · portata {formatAmount(range)} km (raggio d'azione {formatAmount(range / 2)} km)
          </p>
        </div>

        {mine && (
          <div className="map-actions" role="group" aria-label="Azione sulla mappa">
            {!sq.flight && (
              <button
                className={mode === "fly" ? "action active" : "action"}
                aria-pressed={mode === "fly"}
                disabled={refueling}
                onClick={() => onMode(mode === "fly" ? null : "fly")}
              >
                Vola
              </button>
            )}
            <button
              className={mode === "strike" ? "action attack active" : "action attack"}
              aria-pressed={mode === "strike"}
              onClick={() => onMode(mode === "strike" ? null : "strike")}
            >
              Attacca
            </button>
          </div>
        )}
        {mine && (
          <div className="action-row">
            <SplitForm
              items={sq.aircraft.map((a) => ({ id: a.id, type: a.type, name: AIRCRAFT_TYPES[a.type].name }))}
              disabledReason={sq.flight || sq.mission ? "La squadriglia si divide solo a terra, nella sua base." : null}
              onSplit={onSplit}
            />
          </div>
        )}
        {mine && mode === "fly" && <p className="targeting">Tocca sulla mappa una delle basi evidenziate, entro il cerchio della portata.</p>}
        {mine && mode === "strike" && (
          <p className="targeting">
            Tocca sulla mappa un'armata o una flotta nemica entro il raggio d'azione ({formatAmount(range / 2)} km). Se è più lontana, la squadriglia farà scalo in
            una base più vicina.
          </p>
        )}

        {mission && (
          <div className="mission">
            <h3>Attacco in corso</h3>
            <p className="small">
              Bersaglio:{" "}
              {target
                ? `armata di ${map.nations.get(target.owner)?.name ?? target.owner} (${target.units.length} unità)`
                : targetFleet
                  ? `${targetFleet.convoy ? "convoglio" : targetFleet.transport ? "trasporto" : "flotta"} di ${map.nations.get(targetFleet.owner)?.name ?? targetFleet.owner}${targetFleet.ships.length > 0 ? ` (${targetFleet.ships.length} navi)` : ""}${targetZone ? `, ${targetZone}` : ""}`
                  : "—"}
              {targetProvince && <> presso {link(targetProvince)}</>}
            </p>
            {mission.via.length > 0 && (
              <p className="muted small">
                Scalo a{" "}
                {mission.via.map((id, i) => (
                  <span key={id}>
                    {i > 0 && ", poi "}
                    {link(id)}
                  </span>
                ))}
                , rifornimento e poi decollo per l'attacco.
              </p>
            )}
            {!sq.flight && mission.via.length === 0 && refueling && <p className="muted small">Decolla per l'attacco tra {countdown(sq.readyAt)}.</p>}
            <p className="muted small">
              La squadriglia insegue il bersaglio solo finché resta nel raggio d'azione; dopo l'attacco rientra alla base più vicina.
            </p>
            {mine && (
              <button className="button small" onClick={onCancelStrike}>
                Annulla l'attacco
              </button>
            )}
          </div>
        )}

        {mine && !sq.flight && (
          <section className="army-actions" aria-label="Trasferimento">
            <h3>Basi entro la portata</h3>
            {refueling && <p className="muted small">Potrà decollare a rifornimento finito.</p>}
            {bases.length === 0 ? (
              <p className="muted small">Nessuna altra base entro la portata. Il genio può costruire un aeroporto in qualsiasi tua provincia.</p>
            ) : (
              <ul className="place-list">
                {bases.map(({ id, label, at, ally, km }) => {
                  const missing = transferMissing({ ...game, time: now }, map.data, sq, id);
                  return (
                    <li key={id}>
                      <div className="recruit-head">
                        {label}
                        <span className="muted small">
                          {formatAmount(km)} km · {formatDelay(flightMinutes(sq, here, at))}
                          {ally && " · alleato"}
                        </span>
                        <button className="button small" disabled={missing !== null} title={missing ?? undefined} onClick={() => onFly(id)}>
                          Vola
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}

        <h3>Composizione</h3>
        <table className="composition">
          <thead>
            <tr>
              <th>Aerei</th>
              <th>Salute</th>
              <th title="Velocità in km/h">km/h</th>
              <th title="Portata in km">Portata</th>
              <th title="Rifornimento a terra">Rif.</th>
            </tr>
          </thead>
          <tbody>
            {groups.map(({ type, aircraft }) => {
              const t = AIRCRAFT_TYPES[type];
              const health = aircraft.reduce((n, a) => n + a.hp, 0) / (aircraft.length * t.hp);
              return (
                <tr key={type}>
                  <td>
                    {aircraft.length}× {t.name}
                  </td>
                  <td>
                    <span className="progress health mini" title={`${Math.round(health * 100)}%`}>
                      <span style={{ width: `${health * 100}%` }} />
                    </span>
                  </td>
                  <td className={groups.length > 1 && t.speedKmh === speed ? "slowest" : undefined}>{t.speedKmh}</td>
                  <td className={groups.length > 1 && t.rangeKm === range ? "slowest" : undefined}>{formatAmount(t.rangeKm)}</td>
                  <td>{formatDelay(t.refuelMinutes)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {groups.length > 1 && (
          <p className="muted small-print">
            In evidenza i limiti della squadriglia: vola alla velocità del più lento, fin dove arriva quello con meno portata.
          </p>
        )}

        <h3>Mantenimento al giorno</h3>
        <CostList cost={upkeep} />
        <p className="muted small-print">Il rifornimento non costa altro: è compreso nel mantenimento.</p>
      </div>
    </aside>
  );
}
