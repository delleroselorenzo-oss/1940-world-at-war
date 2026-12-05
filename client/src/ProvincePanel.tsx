import type { Ref } from "react";
import {
  AIRCRAFT_TYPE_IDS,
  SHIP_TYPE_IDS,
  SHIP_TYPES,
  AIRCRAFT_TYPES,
  atWar,
  BUILDING_IDS,
  conditionOf,
  effectiveBuildings,
  repairOption,
  type BuildingId,
  BUILDING_TYPES,
  inTruce,
  knowsComposition,
  militiaStrength,
  MORALE,
  hasOilWells,
  provinceResource,
  moraleContext,
  moraleTarget,
  nextMorale,
  type MoraleFactorId,
  productionType,
  provinceIdAt,
  provinceProductionPerDay,
  syntheticPerDay,
  RESOURCE_IDS,
  RESOURCE_NAMES,
  TERRAIN_NAMES,
  TERRAIN_RULES,
  UNIT_TYPES,
  type GameState,
  type Province,
  type Vision,
} from "@waw/shared";
import type { LoadedMap } from "./map/loadMap.js";
import { CostList } from "./ui/CostList.js";
import { formatAmount, formatCountdown, formatDelay } from "./ui/format.js";
import { ResourceIcon } from "./ui/ResourceIcon.js";
import { groupUnits } from "./ui/units.js";

/** Nomi delle voci dell'obiettivo di morale. */
const MORALE_FACTOR_NAMES: Record<MoraleFactorId, string> = {
  base: "Base",
  capital: "Capitale",
  distance: "Lontananza dalla capitale",
  neighbors: "Province vicine",
  enemyArmy: "Armate nemiche nella provincia",
  food: "Mancanza di cibo",
  garrison: "Guarnigione",
  peace: "Pace",
  propaganda: "Propaganda",
  propagandaRelief: "Propaganda: malus compensati",
};

interface ProvincePanelProps {
  map: LoadedMap;
  province: Province;
  game: GameState | null;
  /** Nebbia di guerra: cosa vede il giocatore (null = tutto). */
  vision: Vision | null;
  now: number;
  error: string | null;
  onDeclareWar(nation: string): void;
  /** Apre la diplomazia con il padrone della provincia. */
  onDiplomacy(nation: string): void;
  onSelectArmy(id: string): void;
  onSelectSquadron(id: string): void;
  onSelectFleet(id: string): void;
  /** Apre gli edifici (o l'arruolamento) limitati a questa provincia. */
  onBuildings(): void;
  onProduction(): void;
  onCancelBuild(): void;
  /** Ripara un edificio danneggiato (tasto Ripara). */
  onRepair(building: BuildingId): void;
  onClose(): void;
  ref?: Ref<HTMLElement>;
}

const km = new Intl.NumberFormat("it-IT", { useGrouping: true });
const millions = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 1 });

/** Popolazione in migliaia → testo ("3,7 milioni", "520.000"). */
function formatPopulation(thousands: number): string {
  return thousands >= 1000 ? `${millions.format(thousands / 1000)} milioni` : km.format(thousands * 1000);
}

/** Sviluppo a parole dal PIL pro capite (dollari del 1990). */
function developmentLabel(gdpPerCapita: number): string {
  return gdpPerCapita >= 4500 ? "alto" : gdpPerCapita >= 2500 ? "medio" : "basso";
}

export function ProvincePanel({
  map,
  province,
  game,
  vision,
  now,
  error,
  onDeclareWar,
  onDiplomacy,
  onSelectArmy,
  onSelectSquadron,
  onSelectFleet,
  onBuildings,
  onProduction,
  onCancelBuild,
  onRepair,
  onClose,
  ref,
}: ProvincePanelProps) {
  const ps = game?.provinces[province.id];
  // Nella partita fiction la risorsa e i pozzi sono quelli dati all'inizio, non quelli della mappa.
  const resource = provinceResource(province, ps);
  const ownerId = ps?.owner ?? province.nation;
  const owner = map.nations.get(ownerId);
  const core = ownerId === province.nation;
  const isMine = game?.playerNation === ownerId;
  const production = ps ? provinceProductionPerDay(province, ps, game ? effectiveBuildings(game, province.id) : undefined) : null;
  const synthetic = ps ? syntheticPerDay(province, ps, game ? effectiveBuildings(game, province.id) : undefined) : null;
  const kind = province.isCapital ? "Capitale" : province.type === "urban" ? "Città" : "Provincia rurale";
  // Nella nebbia di guerra non si vedono armate, squadriglie, edifici e lavori; l'arruolamento solo dei propri (o di chi condivide la mappa).
  const visible = !vision || vision.provinces.has(province.id);
  const sharesMap = !vision || vision.viewers.has(ownerId);
  const armies = game
    ? Object.values(game.armies).filter((a) => !a.move && provinceIdAt(map.nav, a.position) === province.id && (!vision || vision.armies.has(a.id)))
    : [];
  const squadrons = game ? Object.values(game.squadrons).filter((s) => !s.flight && s.base === province.id && (!vision || vision.squadrons.has(s.id))) : [];
  const fleets = game ? Object.values(game.fleets).filter((f) => !f.voyage && f.port === province.id && (!vision || vision.fleets.has(f.id))) : [];
  const canRecruit = isMine && province.type === "urban";
  const queue = sharesMap ? (game?.production[province.id] ?? []) : [];
  const war = game && !isMine ? atWar(game, game.playerNation, ownerId) : false;
  const truce = game && !isMine ? inTruce(game, game.playerNation, ownerId) : false;
  const buildings = (visible && game?.buildings[province.id]) || {};
  const built = BUILDING_IDS.filter((b) => (buildings[b] ?? 0) > 0);
  const construction = visible ? game?.construction[province.id] : undefined;
  const countdown = (t: number) => (game ? formatCountdown(((t - now) * 60) / game.clock.speed) : "");
  // Morale: obiettivo e voci (solo per le proprie province: la guarnigione dice quante truppe ci sono), milizia.
  const goal = game && ps && isMine ? moraleTarget(moraleContext(game, map.data, map.nav, now), province.id) : null;
  const trend = goal && ps ? nextMorale(ps.morale, goal.target) - ps.morale : 0;
  const militia = game && ps && isMine ? militiaStrength(game, map.data, province.id) : 0;
  // A mezzanotte la milizia si misura con il morale del giorno dopo.
  const militiaAtMidnight = game && ps && goal ? militiaStrength(game, map.data, province.id, ps.morale + trend) : 0;

  return (
    <aside className="panel" aria-label="Dettagli provincia" ref={ref}>
      <header className="panel-header">
        <div>
          <p className="panel-kicker">
            <span className="swatch" style={{ background: owner?.color }} />
            {owner?.name ?? ownerId}
            {isMine && <span className="tag">la tua nazione</span>}
          </p>
          <h2>{province.name}</h2>
        </div>
        <button className="icon-button" onClick={onClose} aria-label="Chiudi">
          ×
        </button>
      </header>

      <div className="panel-body">
        <dl className="facts">
          <div>
            <dt>Tipo</dt>
            <dd>{kind}</dd>
          </div>
          {province.terrain && (
            <div>
              <dt>Terreno</dt>
              <dd>
                {TERRAIN_NAMES[province.terrain]}
                {province.type === "urban" && <span className="muted"> · Città entro {TERRAIN_RULES.cityRadiusKm} km dal centro</span>}
              </dd>
            </div>
          )}
          <div>
            <dt>Risorsa principale</dt>
            <dd>{resource ? RESOURCE_NAMES[resource] : <span className="muted">nessuna</span>}</dd>
          </div>
          <div>
            <dt>Popolazione</dt>
            <dd>{formatPopulation(province.population)}</dd>
          </div>
          <div>
            <dt>Sviluppo</dt>
            <dd>
              {developmentLabel(province.gdpPerCapita)} <span className="muted">({km.format(province.gdpPerCapita)} $ pro capite)</span>
            </dd>
          </div>
          <div>
            <dt>Superficie</dt>
            <dd>{km.format(province.areaKm2)} km²</dd>
          </div>
          <div>
            <dt>Costa</dt>
            <dd>{province.coastal ? "Sì" : "No"}</dd>
          </div>
          {ps && (
            <>
              <div>
                <dt>Morale</dt>
                <dd>
                  {Math.round(ps.morale)}%
                  {goal && Math.abs(trend) >= 0.05 && (
                    <span className={trend > 0 ? "trend up" : "trend down"}>
                      {" "}
                      {trend > 0 ? "▲" : "▼"} {formatAmount(Math.round(Math.abs(trend) * 10) / 10)} al giorno
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Provincia</dt>
                <dd>{core ? "Core" : "Conquistata"}</dd>
              </div>
            </>
          )}
        </dl>

        {game && !isMine && (
          <div className={war ? "relation war" : "relation"}>
            <span>
              {war ? "Sei in guerra con " : truce ? "Sei in tregua con " : "Sei in pace con "}
              <strong>{owner?.name ?? ownerId}</strong>
            </span>
            <span className="actions">
              <button className="button small secondary" onClick={() => onDiplomacy(ownerId)}>
                Diplomazia
              </button>
              {!war && (
                <button className="button small danger" onClick={() => onDeclareWar(ownerId)}>
                  Dichiara guerra
                </button>
              )}
            </span>
          </div>
        )}
        {isMine && (
          <div className="province-actions">
            <button className="button small" onClick={onBuildings}>
              Costruisci qui
            </button>
            {canRecruit && (
              <button className="button small" onClick={onProduction}>
                Arruola qui
              </button>
            )}
          </div>
        )}
        {goal && ps && (
          <details className="morale-details">
            <summary>
              Obiettivo di morale <strong>{Math.round(goal.target)}%</strong> · guarnigione {formatAmount(goal.garrison)}
            </summary>
            <table className="stats">
              <tbody>
                {goal.factors.map((f) => (
                  <tr key={f.id}>
                    <td>{MORALE_FACTOR_NAMES[f.id]}</td>
                    <td className={f.id === "base" ? undefined : f.value > 0 ? "good" : "bad"}>
                      {f.id === "base" ? "" : f.value > 0 ? "+" : "−"}
                      {formatAmount(Math.abs(f.value))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted small-print">
              Ogni giorno il morale si sposta del {Math.round(MORALE.dailyStep * 100)}% della distanza dall'obiettivo (tra 0 e 100). La
              guarnigione è la forza delle tue armate ferme qui (difesa delle unità in proporzione alla vita). La lontananza
              dalla capitale si conta in ore di viaggio passando per le tue province, in treno dove c'è la ferrovia.
            </p>
          </details>
        )}
        {(militia > 0 || militiaAtMidnight > 0) && goal && (
          <p className={militiaAtMidnight > goal.garrison ? "relation war" : "relation"}>
            Milizia ribelle (morale sotto il {MORALE.militiaBelow}%): forza {formatAmount(Math.round(militia * 10) / 10)}, guarnigione{" "}
            {formatAmount(goal.garrison)}.{" "}
            {militiaAtMidnight > goal.garrison
              ? `A mezzanotte, con il morale nuovo, avrà forza ${formatAmount(Math.round(militiaAtMidnight * 10) / 10)}: più della guarnigione, quindi la provincia si ribellerà e tornerà alla nazione d'origine, se non porti truppe.`
              : militiaAtMidnight > 0
                ? "La guarnigione la tiene a bada."
                : "A mezzanotte il morale sarà sopra la soglia: la milizia si scioglie."}
          </p>
        )}
        {!visible && <p className="fog-note">Nella nebbia di guerra: armate, squadriglie ed edifici non si vedono.</p>}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}

        {production && (
          <>
            <h3>Produzione al giorno</h3>
            <ul className="production">
              {RESOURCE_IDS.filter((r) => production[r] > 0).map((r) => (
                <li key={r}>
                  <ResourceIcon resource={r} />
                  <span>{RESOURCE_NAMES[r]}</span>
                  <strong>+{formatAmount(production[r])}</strong>
                </li>
              ))}
              {synthetic && synthetic.oil > 0 && (
                <li>
                  <ResourceIcon resource="oil" />
                  <span>Carburante sintetico</span>
                  <strong>
                    +{formatAmount(synthetic.oil)} petrolio, −{formatAmount(synthetic.metal)} metallo
                  </strong>
                </li>
              )}
            </ul>
            {hasOilWells(province, ps) && (
              <p className={ps?.wellsSabotaged ? "error-text" : "muted small"}>
                {ps?.wellsSabotaged
                  ? "Pozzi di petrolio sabotati: non producono finché il genio non li ripara."
                  : ps?.fiction
                    ? "Pozzi di petrolio (partita fiction)."
                    : `Giacimento di petrolio: ${millions.format(province.oilMtPerYear ?? 0)} milioni di tonnellate all'anno nel 1938.`}
              </p>
            )}
          </>
        )}

        {armies.length > 0 && (
          <>
            <h3>Armate presenti</h3>
            <ul className="neighbors">
              {armies.map((a) => (
                <li key={a.id}>
                  <button onClick={() => onSelectArmy(a.id)}>
                    <span className="swatch" style={{ background: map.nations.get(a.owner)?.color }} />
                    <span className="neighbor-name">
                      {!game || !vision || knowsComposition(game, vision, a, now)
                        ? groupUnits(a.units).map((g) => `${g.count}× ${g.name}`).join(", ")
                        : `Armata di ${map.nations.get(a.owner)?.name ?? a.owner}, composizione sconosciuta`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {squadrons.length > 0 && (
          <>
            <h3>Squadriglie a terra</h3>
            <ul className="neighbors">
              {squadrons.map((s) => (
                <li key={s.id}>
                  <button onClick={() => onSelectSquadron(s.id)}>
                    <span className="swatch" style={{ background: map.nations.get(s.owner)?.color }} />
                    <span className="neighbor-name">
                      {AIRCRAFT_TYPE_IDS.map((t) => [t, s.aircraft.filter((a) => a.type === t).length] as const)
                        .filter(([, n]) => n > 0)
                        .map(([t, n]) => `${n}× ${AIRCRAFT_TYPES[t].name}`)
                        .join(", ")}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {fleets.length > 0 && (
          <>
            <h3>Flotte in porto</h3>
            <ul className="neighbors">
              {fleets.map((f) => (
                <li key={f.id}>
                  <button onClick={() => onSelectFleet(f.id)}>
                    <span className="swatch" style={{ background: map.nations.get(f.owner)?.color }} />
                    <span className="neighbor-name">
                      {SHIP_TYPE_IDS.map((t) => [t, f.ships.filter((x) => x.type === t).length] as const)
                        .filter(([, n]) => n > 0)
                        .map(([t, n]) => `${n}× ${SHIP_TYPES[t].name}`)
                        .join(", ")}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {game && visible && (built.length > 0 || construction || isMine) && (
          <>
            <h3>Edifici</h3>
            {built.length > 0 ? (
              <ul className="buildings">
                {built.map((b) => (
                  <li key={b}>
                    <strong>{BUILDING_TYPES[b].name}</strong>
                    {BUILDING_TYPES[b].maxLevel > 1 && <span className="level">liv. {buildings[b]}</span>}
                    {(() => {
                      // Danneggiato: la condizione (l'effetto cala in proporzione) e, se è tuo, il tasto Ripara con il costo.
                      const condition = conditionOf(game, province.id, b);
                      if (condition >= 0.999) return null;
                      const repair = isMine ? repairOption(game, province.id, b) : null;
                      return (
                        <span className="building-damage">
                          <span className="progress health mini" title={`Condizione ${Math.round(condition * 100)}%: rende in proporzione`}>
                            <span style={{ width: `${condition * 100}%` }} />
                          </span>
                          <span className="muted small">{Math.round(condition * 100)}%</span>
                          {repair && !construction && (
                            <button className="button small" title={`Ripara in ${formatDelay(repair.minutes)}`} onClick={() => onRepair(b)}>
                              Ripara
                            </button>
                          )}
                          {repair && !construction && <CostList cost={repair.cost} stock={game.nations[game.playerNation]?.stock} />}
                        </span>
                      );
                    })()}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Nessun edificio.</p>
            )}
            {construction && (
              <div className="task">
                <p>
                  {construction.repair ? "In riparazione" : "In costruzione"}: {BUILDING_TYPES[construction.building].name}
                  {!construction.repair && construction.level > 1 && ` (livello ${construction.level})`} · finisce tra {countdown(construction.finishesAt)}
                </p>
                <span className="progress" aria-hidden>
                  <span
                    style={{
                      width: `${Math.min(100, ((now - construction.startedAt) / (construction.finishesAt - construction.startedAt)) * 100)}%`,
                    }}
                  />
                </span>
                {isMine && (
                  <button className="button small" onClick={onCancelBuild}>
                    Annulla (rimborso)
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {game && queue.length > 0 && (
          <>
            <h3>In produzione</h3>
            <ul className="queue">
                {queue.map((item, i) => {
                  const done = item.finishesAt !== null ? 1 - (item.finishesAt - now) / item.durationMinutes : 0;
                  return (
                    <li key={i}>
                      <span>{productionType(item.unitType).name}</span>
                      {item.finishesAt !== null ? (
                        <span className="muted">pronta tra {formatCountdown(((item.finishesAt - now) * 60) / game.clock.speed)}</span>
                      ) : (
                        <span className="muted">in coda</span>
                      )}
                      <span className="progress">
                        <span style={{ width: `${Math.min(100, Math.max(0, done * 100))}%` }} />
                      </span>
                    </li>
                  );
                })}
            </ul>
          </>
        )}
      </div>
    </aside>
  );
}
