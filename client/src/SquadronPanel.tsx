import { useState, type ReactNode, type Ref } from "react";
import {
  AIR,
  AIRCRAFT_TYPES,
  repairSquadronOption,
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
  doctrineOf,
  type ProducibleId,
  type GameState,
  type Squadron,
  squadronIdle,
  upkeepNow,
  maxHpOf,
} from "@waw/shared";
import { levelLabel, levelsOf } from "./ui/units.js";
import type { LoadedMap } from "./map/loadMap.js";
import { CostList } from "./ui/CostList.js";
import { BottomPanel, CommandBar, CommandButton, ICONS, InfoSheet, SplitWindow, UnitTiles } from "./ui/BottomPanel.js";
import { topLevel, unitImageUrl } from "./ui/unitImages.js";
import { UnitSheet } from "./UnitSheet.js";
import { formatAmount, formatCountdown, formatDelay, realKmh } from "./ui/format.js";

// Pannello della squadriglia, in basso come quello dell'armata: barra dei comandi (Vola, Attacca, Annulla l'attacco,
// Dividi), stato (a terra, in rifornimento, in volo), caselle degli aerei con la foto (toccandole la scheda), salute,
// base; "Basi" apre l'elenco delle basi entro la portata (anche una portaerei), "i" la composizione e il mantenimento.

/** Cosa farà il prossimo tocco sulla mappa: scegliere la base d'arrivo o il bersaglio. */
export type SquadronMode = "fly" | "strike" | "patrol" | null;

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
  /** Fa rientrare la squadriglia dalla pattuglia. */
  onStopPatrol(): void;
  /** Ripara gli aerei danneggiati (a terra, a pagamento). */
  onRepair(): void;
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
  onStopPatrol,
  onRepair,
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
  const hp = sq.aircraft.reduce((n, a) => n + a.hp, 0) / sq.aircraft.reduce((n, a) => n + maxHpOf(a), 0);
  const upkeep: Record<string, number> = {};
  for (const a of sq.aircraft) for (const [r, n] of Object.entries(upkeepNow(AIRCRAFT_TYPES[a.type].upkeepPerDay, squadronIdle(sq)))) upkeep[r] = (upkeep[r] ?? 0) + (n ?? 0);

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

  const [info, setInfo] = useState(false);
  const [sheet, setSheet] = useState<string | null>(null);
  const [showBases, setShowBases] = useState(false);
  const [split, setSplit] = useState(false);
  const doctrine = doctrineOf(sq.owner);
  const hpNow = sq.aircraft.reduce((n, a) => n + a.hp, 0);
  const hpMax = sq.aircraft.reduce((n, a) => n + maxHpOf(a), 0);
  const hint =
    mode === "fly"
      ? "Tocca una tua base: quelle evidenziate sono entro la portata, le altre con scali o a terra come convoglio"
      : mode === "strike"
        ? `Tocca un'armata, una flotta o una provincia nemica (raggio d'azione ${formatAmount(range / 2)} km; più lontano fa scalo)`
        : mode === "patrol"
          ? `Tocca il punto da pattugliare (entro ${formatAmount(range / 2)} km): ci gira intorno ${AIR.patrolMinutes} min e attacca i nemici nel cerchio`
          : null;
  const repair = mine ? repairSquadronOption(game, sq) : null;

  const commands = mine ? (
    <CommandBar
      label="Ordini della squadriglia"
      hint={hint}
      above={
        split ? (
          <SplitWindow
            items={sq.aircraft.map((a) => ({ id: a.id, type: a.type, name: AIRCRAFT_TYPES[a.type].name }))}
            disabledReason={sq.flight || sq.mission ? "La squadriglia si divide solo a terra, nella sua base." : null}
            onSplit={onSplit}
            onClose={() => setSplit(false)}
          />
        ) : null
      }
    >
      {!sq.flight && (
        <CommandButton
          label="Vola"
          tip={refueling ? `In rifornimento: pronta tra ${countdown(sq.readyAt)}` : "Vola verso un'altra base"}
          tone="move"
          active={mode === "fly"}
          disabled={refueling}
          onClick={() => onMode(mode === "fly" ? null : "fly")}
        >
          {ICONS.move}
        </CommandButton>
      )}
      <CommandButton label="Attacca" tone="attack" active={mode === "strike"} onClick={() => onMode(mode === "strike" ? null : "strike")}>
        {ICONS.attack}
      </CommandButton>
      <CommandButton
        label="Pattuglia"
        tip={`Pattuglia: gira ${AIR.patrolMinutes} min in un cerchio di ${AIR.patrolRadiusKm} km e attacca da sola aerei e armate nemiche`}
        active={mode === "patrol"}
        disabled={refueling}
        onClick={() => onMode(mode === "patrol" ? null : "patrol")}
      >
        {ICONS.patrol}
      </CommandButton>
      {sq.patrol && (
        <CommandButton label="Fine pattuglia" tip="Fine pattuglia: la squadriglia rientra" onClick={onStopPatrol}>
          {ICONS.cancel}
        </CommandButton>
      )}
      {repair && typeof repair !== "string" && (
        <CommandButton label="Ripara" tip={`Ripara gli aerei in ${formatDelay(repair.minutes)}`} onClick={onRepair}>
          {ICONS.repair}
        </CommandButton>
      )}
      {mission && (
        <CommandButton label="Annulla l'attacco" tip="Annulla l'attacco: la squadriglia rientra" onClick={onCancelStrike}>
          {ICONS.cancel}
        </CommandButton>
      )}
      {!sq.flight && !sq.mission && (
        <CommandButton label="Dividi" active={split} disabled={sq.aircraft.length < 2} tip={sq.aircraft.length < 2 ? "Un solo aereo: niente da dividere" : "Dividi"} onClick={() => setSplit(!split)}>
          {ICONS.split}
        </CommandButton>
      )}
    </CommandBar>
  ) : null;

  const status =
    sq.road ? (
      <>
        A terra come convoglio verso {link(sq.road.to)} · arriva tra {countdown(sq.road.move.times[sq.road.move.times.length - 1]!)}
      </>
    ) : sq.patrol ? (
      sq.patrol.since === null ? (
        <>Verso il punto da pattugliare · arriva tra {countdown(sq.flight!.arriveAt)}</>
      ) : (
        <>In pattuglia · rientra tra {countdown(sq.flight!.arriveAt)}</>
      )
    ) : sq.flight?.base === null ? (
      <>In volo verso il bersaglio · arriva tra {countdown(sq.flight.arriveAt)}</>
    ) : sq.flight ? (
      <>In volo verso {game.fleets[sq.flight.base] ? "la portaerei" : link(sq.flight.base)} · atterra tra {countdown(sq.flight.arriveAt)}</>
    ) : refueling ? (
      <>A terra {onBase(sq.base)} · in rifornimento, pronta tra {countdown(sq.readyAt)}</>
    ) : (
      <>A terra {onBase(sq.base)} · pronta al decollo</>
    );

  // Note brevi: l'attacco in corso, gli scali.
  const notes: ReactNode[] = [];
  if (sq.road) notes.push(<span key="c">convoglio indifeso: un'armata nemica che lo raggiunge distrugge gli aerei</span>);
  if (sq.transfer && (sq.transfer.hops.length > 0 || sq.transfer.road))
    notes.push(
      <span key="t">
        trasferimento:{sq.transfer.hops.length > 0 && <> scalo a {sq.transfer.hops.map((id) => name(id)).join(", ")}</>}
        {sq.transfer.road && <> poi a terra fino a {name(sq.transfer.road)}</>}
      </span>,
    );
  if (repair && typeof repair !== "string")
    notes.push(
      <span key="r" className="repair-note">
        Ripara: <CostList cost={repair.cost} stock={game.nations[sq.owner]?.stock} /> · {formatDelay(repair.minutes)}
      </span>,
    );
  if (mission) {
    notes.push(
      <span key="m">
        Attacco:{" "}
        {target
          ? `armata di ${map.nations.get(target.owner)?.name ?? target.owner} (${target.units.length} unità)`
          : mission.target in game.provinces
            ? `edifici e morale di ${name(mission.target)}`
          : targetFleet
            ? `${targetFleet.convoy ? "convoglio" : targetFleet.transport ? "trasporto" : "flotta"} di ${map.nations.get(targetFleet.owner)?.name ?? targetFleet.owner}${targetZone ? `, ${targetZone}` : ""}`
            : "—"}
        {targetProvince && <> presso {link(targetProvince)}</>}
        {mission.via.length > 0 && <> · scalo a {mission.via.map((id) => name(id)).join(", ")}</>}
      </span>,
    );
  }

  return (
    <BottomPanel
      ref={ref}
      label="Dettagli squadriglia"
      commands={commands}
      nation={sq.owner}
      nationName={nation?.name ?? sq.owner}
      nationColor={nation?.color ?? "#888"}
      title={`Squadriglia · ${sq.aircraft.length} ${sq.aircraft.length === 1 ? "aereo" : "aerei"}`}
      tag={mine ? "la tua squadriglia" : null}
      headerButtons={
        mine && !sq.flight ? (
          <button className="header-button" aria-expanded={showBases} onClick={() => setShowBases(!showBases)} title="Basi entro la portata">
            Basi {showBases ? "▴" : "▾"}
          </button>
        ) : null
      }
      onInfo={() => setInfo(true)}
      onClose={onClose}
      status={status}
      overlays={
        <>
          {info && (
            <InfoSheet title="Info squadriglia" onClose={() => setInfo(false)}>
              <p className="muted">
                {speed} km/h · portata {formatAmount(range)} km (raggio d'azione {formatAmount(range / 2)} km)
              </p>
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
                    const health = aircraft.reduce((n, a) => n + a.hp, 0) / aircraft.reduce((n, a) => n + maxHpOf(a), 0);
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
                <p className="muted small-print">In evidenza i limiti della squadriglia: vola alla velocità del più lento, fin dove arriva quello con meno portata.</p>
              )}
              <h3>Mantenimento al giorno</h3>
              <CostList cost={upkeep} />
              <p className="muted small-print">Il rifornimento non costa altro: è compreso nel mantenimento.</p>
            </InfoSheet>
          )}
          {sheet && <UnitSheet unit={sheet as ProducibleId} doctrine={doctrine} level={topLevel(sq.aircraft, sheet)} onClose={() => setSheet(null)} />}
        </>
      }
    >
      <div className="army-banner-body">
        <UnitTiles
          groups={groups.map(({ type, aircraft }) => ({
            type,
            name: levelLabel(levelsOf(aircraft)) ? `${AIRCRAFT_TYPES[type].name} (${levelLabel(levelsOf(aircraft))})` : AIRCRAFT_TYPES[type].name,
            count: aircraft.length,
            health: aircraft.reduce((n, a) => n + a.hp, 0) / aircraft.reduce((n, a) => n + maxHpOf(a), 0),
            image: unitImageUrl(doctrine, type, topLevel(aircraft, type)),
          }))}
          onOpen={setSheet}
        />
        <div className="army-banner-health" title={`Salute ${Math.round(hp * 100)}%`}>
          <strong>
            {formatAmount(Math.round(hpNow * 10) / 10)}/{hpMax}
          </strong>
          <span className="muted small">
            {speed} km/h · portata {formatAmount(range)} km
          </span>
        </div>
        <dl className="army-banner-facts">
          <dt>Base</dt>
          <dd>{link(sq.base)}</dd>
          {sq.flight?.base && (
            <>
              <dt>Meta</dt>
              <dd>{link(sq.flight.base)}</dd>
            </>
          )}
        </dl>
      </div>
      {notes.length > 0 && <p className="army-banner-notes">{notes}</p>}
      {mine && !sq.flight && showBases && (
        <ul className="place-list">
          {bases.length === 0 && <li className="muted small">Nessuna altra base entro la portata. Il genio può costruire un aeroporto in qualsiasi tua provincia.</li>}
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
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </BottomPanel>
  );
}
